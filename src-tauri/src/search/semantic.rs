use crate::asset::{
    models::{Asset, CoreSearchRequest, Page},
    repository,
};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    sync::{Arc, OnceLock, RwLock},
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SemanticSearchStatus {
    pub configured: bool,
    pub model: Option<String>,
    pub indexed_assets: usize,
    pub total_assets: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EmbeddingIndexReport {
    pub model: String,
    pub indexed: usize,
    pub remaining: usize,
    pub total_assets: usize,
}

struct CachedVectorEntry {
    asset_id: String,
    unit_vector: Vec<f32>,
}

struct CachedVectorSnapshot {
    row_count: i64,
    max_updated_at: String,
    entries: Arc<Vec<CachedVectorEntry>>,
}

static VECTOR_INDEX_CACHE: OnceLock<RwLock<HashMap<String, CachedVectorSnapshot>>> =
    OnceLock::new();

fn vector_cache() -> &'static RwLock<HashMap<String, CachedVectorSnapshot>> {
    VECTOR_INDEX_CACHE.get_or_init(|| RwLock::new(HashMap::new()))
}

pub fn invalidate_vector_cache() {
    if let Ok(mut guard) = vector_cache().write() {
        guard.clear();
    }
}

fn normalize_unit(vec: &[f32]) -> Option<Vec<f32>> {
    if vec.is_empty() {
        return None;
    }
    let mut norm_sq = 0.0f64;
    for &v in vec {
        let vf = f64::from(v);
        norm_sq += vf * vf;
    }
    let norm = norm_sq.sqrt();
    if norm <= 1e-12 || !norm.is_finite() {
        return None;
    }
    let inv = (1.0 / norm) as f32;
    Some(vec.iter().map(|&v| v * inv).collect())
}

#[inline]
fn dot_product(a: &[f32], b: &[f32]) -> f32 {
    let mut sum = 0.0f32;
    for (&x, &y) in a.iter().zip(b.iter()) {
        sum += x * y;
    }
    sum
}

fn load_or_get_cached_vectors(
    db: &Connection,
    model: &str,
) -> Result<Arc<Vec<CachedVectorEntry>>, String> {
    let trimmed_model = model.trim();
    let db_path = db
        .path()
        .and_then(|s| (!s.is_empty()).then(|| s.to_string()));

    let (row_count, max_updated_at): (i64, String) = db
        .query_row(
            "SELECT COUNT(*), COALESCE(MAX(updated_at), '') FROM asset_embeddings WHERE model=?1",
            [trimmed_model],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(|e| e.to_string())?;

    let cache_key = db_path.map(|p| format!("{p}::{trimmed_model}"));
    if let Some(ref key) = cache_key {
        if let Ok(guard) = vector_cache().read() {
            if let Some(hit) = guard.get(key) {
                if hit.row_count == row_count && hit.max_updated_at == max_updated_at {
                    return Ok(Arc::clone(&hit.entries));
                }
            }
        }
    }

    let mut entries = Vec::with_capacity(row_count.max(0) as usize);
    let mut stmt = db
        .prepare(
            "SELECT asset_id, vector_blob, vector, dimensions FROM asset_embeddings WHERE model=?1",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([trimmed_model], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, Option<Vec<u8>>>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, usize>(3)?,
            ))
        })
        .map_err(|e| e.to_string())?;
    for row in rows {
        let (asset_id, blob, text, dims) = row.map_err(|e| e.to_string())?;
        if let Ok(raw_vec) = crate::ai::embedding::decode_vector(blob.as_deref(), &text, dims) {
            if let Some(unit_vector) = normalize_unit(&raw_vec) {
                entries.push(CachedVectorEntry {
                    asset_id,
                    unit_vector,
                });
            }
        }
    }

    let arc = Arc::new(entries);
    if let Some(key) = cache_key {
        if let Ok(mut guard) = vector_cache().write() {
            if guard.len() > 16 {
                guard.clear();
            }
            guard.insert(
                key,
                CachedVectorSnapshot {
                    row_count,
                    max_updated_at,
                    entries: Arc::clone(&arc),
                },
            );
        }
    }
    Ok(arc)
}

pub fn available() -> bool {
    false
}

pub fn search(_db: &Connection, _request: &CoreSearchRequest) -> Result<Page<Asset>, String> {
    Err("未配置语义检索".into())
}

pub fn status(
    db: &Connection,
    model: Option<&str>,
    locale: &str,
) -> Result<SemanticSearchStatus, String> {
    let candidates = repository::list_candidate_assets(
        db,
        &CoreSearchRequest {
            locale: locale.into(),
            query: String::new(),
            asset_type: None,
            source: None,
            project_id: None,
            offset: 0,
            limit: 200,
        },
    )?;
    let total_assets = candidates.len();
    let active_model = model.map(str::trim).filter(|v| !v.is_empty());
    let indexed_assets = if let Some(m) = active_model {
        let ids: std::collections::HashSet<&str> =
            candidates.iter().map(|a| a.id.as_str()).collect();
        let mut stmt = db
            .prepare("SELECT asset_id FROM asset_embeddings WHERE model=?1")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([m], |r| r.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        let mut count = 0usize;
        for row in rows {
            let id = row.map_err(|e| e.to_string())?;
            if ids.contains(id.as_str()) {
                count += 1;
            }
        }
        count
    } else {
        0
    };
    Ok(SemanticSearchStatus {
        configured: active_model.is_some(),
        model: active_model.map(str::to_string),
        indexed_assets,
        total_assets,
    })
}

#[allow(dead_code)]
pub fn cosine_similarity(a: &[f32], b: &[f32]) -> f32 {
    if a.is_empty() || a.len() != b.len() {
        return 0.0;
    }
    let mut dot = 0.0f64;
    let mut norm_a = 0.0f64;
    let mut norm_b = 0.0f64;
    for (&x, &y) in a.iter().zip(b.iter()) {
        let xf = f64::from(x);
        let yf = f64::from(y);
        dot += xf * yf;
        norm_a += xf * xf;
        norm_b += yf * yf;
    }
    let denom = norm_a.sqrt() * norm_b.sqrt();
    if denom <= 1e-12 || !denom.is_finite() {
        0.0
    } else {
        (dot / denom) as f32
    }
}

pub fn hybrid_search(
    db: &Connection,
    request: &CoreSearchRequest,
    query_vector: &[f32],
    model: &str,
) -> Result<Page<Asset>, String> {
    if request.query.trim().is_empty() {
        return repository::search(db, request);
    }
    let limit = request.limit.clamp(1, 200);
    let candidates = repository::list_candidate_assets(db, request)?;
    if candidates.is_empty() {
        return Ok(Page {
            items: vec![],
            total: 0,
            offset: request.offset,
            limit,
        });
    }
    let mut asset_map: HashMap<String, Asset> =
        candidates.into_iter().map(|a| (a.id.clone(), a)).collect();

    // 1. Keyword lexical recall (up to 200 top items)
    let mut lexical_req = request.clone();
    lexical_req.offset = 0;
    lexical_req.limit = 200;
    let lexical_page = repository::search(db, &lexical_req)?;
    let mut rrf_scores: HashMap<String, f64> = HashMap::new();
    for (rank, item) in lexical_page.items.iter().enumerate() {
        if asset_map.contains_key(&item.id) {
            *rrf_scores.entry(item.id.clone()).or_default() += 1.15 / (60.0 + (rank + 1) as f64);
        }
    }

    // 2. Fast in-memory pre-normalized vector inner-product recall
    let mut semantic_hits: Vec<(String, f32)> = Vec::new();
    if let Some(unit_query) = normalize_unit(query_vector) {
        let cached = load_or_get_cached_vectors(db, model)?;
        let qlen = unit_query.len();
        for entry in cached.iter() {
            if entry.unit_vector.len() == qlen && asset_map.contains_key(&entry.asset_id) {
                let sim = dot_product(&unit_query, &entry.unit_vector);
                if sim >= 0.22 {
                    semantic_hits.push((entry.asset_id.clone(), sim));
                }
            }
        }
    }

    semantic_hits.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
    for (rank, (asset_id, sim)) in semantic_hits.into_iter().take(200).enumerate() {
        *rrf_scores.entry(asset_id).or_default() +=
            (1.0 / (60.0 + (rank + 1) as f64)) + f64::from(sim) * 0.015;
    }

    let mut ranked: Vec<(String, f64)> = rrf_scores.into_iter().collect();
    ranked.sort_by(|a, b| {
        b.1.partial_cmp(&a.1)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.0.cmp(&b.0))
    });

    let total = ranked.len();
    let mut page_items: Vec<Asset> = ranked
        .into_iter()
        .skip(request.offset)
        .take(limit)
        .filter_map(|(id, _)| asset_map.remove(&id))
        .collect();
    repository::hydrate_page_assets(db, &mut page_items, &request.locale)?;
    Ok(Page {
        items: page_items,
        total,
        offset: request.offset,
        limit,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::embedding::{store, EmbeddingInput};

    #[test]
    fn hybrid_search_fuses_cached_unit_vectors_and_refreshes_on_store() {
        let dir = tempfile::tempdir().unwrap();
        let db = crate::db::open_database(&dir.path().join("library.db")).unwrap();
        let make_asset = |name: &str, desc: &str| -> String {
            let owner = uuid::Uuid::new_v4().to_string();
            db.execute(
                "INSERT INTO assets(id,name,description,share_url,created_at,updated_at) VALUES(?1,?2,?3,'','2026-01-01','2026-01-01')",
                rusqlite::params![owner, name, desc],
            )
            .unwrap();
            crate::asset::repository::register_origin(
                &db,
                &crate::asset::models::CoreOrigin {
                    kind: "legacy".into(),
                    id: owner,
                },
            )
            .unwrap()
        };
        let cyber = make_asset("霓虹雨夜街区", "赛博朋克潮湿沥青路面");
        let forest = make_asset("北欧松林植被", "自然针叶林与苔藓岩石");
        store(
            &db,
            &EmbeddingInput {
                asset_id: cyber.clone(),
                vector: vec![0.95, 0.05, 0.0],
                model: "bge-m3".into(),
                input_fingerprint: "fp1".into(),
            },
        )
        .unwrap();
        store(
            &db,
            &EmbeddingInput {
                asset_id: forest.clone(),
                vector: vec![0.02, 0.98, 0.0],
                model: "bge-m3".into(),
                input_fingerprint: "fp2".into(),
            },
        )
        .unwrap();
        let st = status(&db, Some("bge-m3"), "zh-CN").unwrap();
        assert!(st.configured);
        assert_eq!(st.indexed_assets, 2);
        assert_eq!(st.total_assets, 2);

        // First search warms the in-memory cache
        let req = CoreSearchRequest {
            locale: "zh-CN".into(),
            query: "未来科幻都市夜景".into(),
            asset_type: None,
            source: None,
            project_id: None,
            offset: 0,
            limit: 20,
        };
        let page = hybrid_search(&db, &req, &[0.96, 0.04, 0.0], "bge-m3").unwrap();
        assert_eq!(page.total, 1);
        assert_eq!(page.items[0].id, cyber);

        // Second search hits memory cache and adding a new vector invalidates automatically
        let desert = make_asset("撒哈拉沙丘", "风化黄沙地貌");
        store(
            &db,
            &EmbeddingInput {
                asset_id: desert.clone(),
                vector: vec![0.0, 0.0, 1.0],
                model: "bge-m3".into(),
                input_fingerprint: "fp3".into(),
            },
        )
        .unwrap();
        let page2 = hybrid_search(&db, &req, &[0.0, 0.0, 0.99], "bge-m3").unwrap();
        assert_eq!(page2.items[0].id, desert);
    }
}
