use rusqlite::{Connection, OptionalExtension};
use sha2::{Digest, Sha256};

pub struct EmbeddingInput {
    pub asset_id: String,
    pub vector: Vec<f32>,
    pub model: String,
    pub input_fingerprint: String,
}

pub fn encode_vector_blob(vector: &[f32]) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(vector.len() * 4);
    for &value in vector {
        bytes.extend_from_slice(&value.to_le_bytes());
    }
    bytes
}

pub fn decode_vector(
    blob: Option<&[u8]>,
    text: &str,
    dimensions: usize,
) -> Result<Vec<f32>, String> {
    if let Some(raw) = blob.filter(|b| !b.is_empty()) {
        if raw.len() % 4 != 0 {
            return Err("二进制向量字节长度无效".into());
        }
        let mut out = Vec::with_capacity(raw.len() / 4);
        for chunk in raw.chunks_exact(4) {
            let val = f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]);
            if !val.is_finite() {
                return Err("二进制向量包含非有限数值".into());
            }
            out.push(val);
        }
        if dimensions > 0 && out.len() != dimensions {
            return Err("二进制向量维度与记录不一致".into());
        }
        return Ok(out);
    }
    let parsed: Vec<f32> = serde_json::from_str(text).map_err(|_| "JSON 向量解码失败")?;
    if parsed.is_empty() || parsed.iter().any(|v| !v.is_finite()) {
        return Err("JSON 向量为空或包含无效数值".into());
    }
    Ok(parsed)
}

pub fn store(db: &Connection, input: &EmbeddingInput) -> Result<(), String> {
    crate::asset::service::active_origin(db, &input.asset_id)?;
    if input.vector.is_empty()
        || input.vector.len() > 4096
        || input.vector.iter().any(|v| !v.is_finite())
        || input.model.trim().is_empty()
        || input.model.chars().count() > 200
        || input.input_fingerprint.is_empty()
        || input.input_fingerprint.len() > 256
    {
        return Err("向量记录超出限制或包含无效数值".into());
    }
    let blob = encode_vector_blob(&input.vector);
    let has_blob_col: bool = db
        .prepare("PRAGMA table_info(asset_embeddings)")
        .and_then(|mut s| {
            let cols = s
                .query_map([], |r| r.get::<_, String>(1))?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(cols.iter().any(|c| c == "vector_blob"))
        })
        .unwrap_or(false);
    if has_blob_col {
        db.execute(
            "INSERT INTO asset_embeddings(asset_id,model,input_fingerprint,vector,vector_blob,dimensions,updated_at)
             VALUES(?1,?2,?3,'[]',?4,?5,?6)
             ON CONFLICT(asset_id,model) DO UPDATE SET input_fingerprint=excluded.input_fingerprint,vector='[]',vector_blob=excluded.vector_blob,dimensions=excluded.dimensions,updated_at=excluded.updated_at",
            rusqlite::params![
                input.asset_id,
                input.model.trim(),
                input.input_fingerprint,
                blob,
                input.vector.len(),
                chrono::Utc::now().to_rfc3339()
            ],
        )
        .map_err(|e| e.to_string())?;
    } else {
        let vector = serde_json::to_string(&input.vector).map_err(|e| e.to_string())?;
        db.execute(
            "INSERT INTO asset_embeddings(asset_id,model,input_fingerprint,vector,dimensions,updated_at)
             VALUES(?1,?2,?3,?4,?5,?6)
             ON CONFLICT(asset_id,model) DO UPDATE SET input_fingerprint=excluded.input_fingerprint,vector=excluded.vector,dimensions=excluded.dimensions,updated_at=excluded.updated_at",
            rusqlite::params![
                input.asset_id,
                input.model.trim(),
                input.input_fingerprint,
                vector,
                input.vector.len(),
                chrono::Utc::now().to_rfc3339()
            ],
        )
        .map_err(|e| e.to_string())?;
    }
    crate::search::semantic::invalidate_vector_cache();
    Ok(())
}

pub fn build_asset_embedding_material(
    db: &Connection,
    asset_id: &str,
    locale: &str,
) -> Result<(String, String), String> {
    let asset = crate::asset::repository::read_asset(db, asset_id, locale)?;
    let mut parts = vec![
        format!("名称: {}", asset.name.trim()),
        format!("类型: {}", asset.asset_type),
    ];
    if !asset.description.trim().is_empty() {
        parts.push(format!("描述: {}", asset.description.trim()));
    }
    if !asset.tags.is_empty() {
        parts.push(format!("标签: {}", asset.tags.join(", ")));
    }
    if let Some((content, model)) = db
        .query_row(
            "SELECT content, model FROM prompts WHERE asset_id=?1",
            [asset_id],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?
    {
        if !model.trim().is_empty() {
            parts.push(format!("生成模型: {}", model.trim()));
        }
        if !content.trim().is_empty() {
            parts.push(format!("提示词: {}", content.trim()));
        }
    }
    if let Some((desc, keywords, scene, style, mood)) = db
        .query_row(
            "SELECT description, keywords, scene, style, mood FROM asset_ai_analysis WHERE asset_id=?1 ORDER BY created_at DESC, id DESC LIMIT 1",
            [asset_id],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                ))
            },
        )
        .optional()
        .map_err(|e| e.to_string())?
    {
        if !desc.trim().is_empty() {
            parts.push(format!("AI分析: {}", desc.trim()));
        }
        if let Ok(kw) = serde_json::from_str::<Vec<String>>(&keywords) {
            if !kw.is_empty() {
                parts.push(format!("AI关键词: {}", kw.join(", ")));
            }
        }
        for (label, val) in [("场景", scene), ("风格", style), ("氛围", mood)] {
            if !val.trim().is_empty() {
                parts.push(format!("{label}: {}", val.trim()));
            }
        }
    }
    let mut text = parts.join("\n");
    if text.chars().count() > 4000 {
        text = text.chars().take(4000).collect();
    }
    let fingerprint = format!("{:x}", Sha256::digest(text.as_bytes()));
    Ok((text, fingerprint))
}

pub fn pending_embedding_assets(
    db: &Connection,
    model: &str,
    locale: &str,
    max_items: usize,
) -> Result<Vec<(String, String, String)>, String> {
    let candidates = crate::asset::repository::list_candidate_assets(
        db,
        &crate::asset::models::CoreSearchRequest {
            locale: locale.into(),
            query: String::new(),
            asset_type: None,
            source: None,
            project_id: None,
            offset: 0,
            limit: 200,
        },
    )?;
    let mut existing: std::collections::HashMap<String, String> = std::collections::HashMap::new();
    let mut stmt = db
        .prepare("SELECT asset_id, input_fingerprint FROM asset_embeddings WHERE model=?1")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([model.trim()], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })
        .map_err(|e| e.to_string())?;
    for row in rows {
        let (id, fp) = row.map_err(|e| e.to_string())?;
        existing.insert(id, fp);
    }
    let mut pending = Vec::new();
    let cap = max_items.clamp(1, 500);
    for asset in candidates {
        if pending.len() >= cap {
            break;
        }
        let (text, fp) = build_asset_embedding_material(db, &asset.id, locale)?;
        if existing.get(&asset.id).map(String::as_str) != Some(fp.as_str()) {
            pending.push((asset.id, text, fp));
        }
    }
    Ok(pending)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn embedding_rejects_nonfinite_empty_and_excessive_vectors() {
        let dir = tempfile::tempdir().unwrap();
        let db = crate::db::open_database(&dir.path().join("library.db")).unwrap();
        let owner = uuid::Uuid::new_v4().to_string();
        db.execute("INSERT INTO assets(id,name,share_url,created_at,updated_at) VALUES(?1,'资产','','now','now')",[&owner]).unwrap();
        let core = crate::asset::repository::register_origin(
            &db,
            &crate::asset::models::CoreOrigin {
                kind: "legacy".into(),
                id: owner,
            },
        )
        .unwrap();
        let mut input = EmbeddingInput {
            asset_id: core.clone(),
            vector: vec![0.1, 0.2],
            model: "local-record".into(),
            input_fingerprint: "input".into(),
        };
        store(&db, &input).unwrap();
        input.vector = vec![0.3, 0.4, 0.5];
        store(&db, &input).unwrap();
        assert_eq!(
            db.query_row(
                "SELECT dimensions FROM asset_embeddings WHERE asset_id=?1",
                [&core],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
            3
        );
        for vector in [vec![], vec![0.0; 4097], vec![f32::NAN], vec![f32::INFINITY]] {
            input.vector = vector;
            assert!(store(&db, &input).is_err());
        }
        input.vector = vec![1.0];
        input.asset_id = uuid::Uuid::new_v4().to_string();
        assert!(store(&db, &input).is_err());
        input.asset_id = core;
        input.model = String::new();
        assert!(store(&db, &input).is_err());
        assert!(!crate::search::semantic::available());
        assert!(crate::search::semantic::search(
            &db,
            &serde_json::from_value(serde_json::json!({})).unwrap()
        )
        .unwrap_err()
        .contains("未配置"));
    }
}
