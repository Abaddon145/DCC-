use crate::state::AppState;
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use tauri::State;
use uuid::Uuid;
use walkdir::WalkDir;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchFolder {
    pub id: String,
    pub path: String,
    pub label: String,
    pub available: bool,
    pub last_scanned_at: Option<String>,
    pub file_count: i64,
    pub missing_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchFolderFile {
    pub id: String,
    pub folder_id: String,
    pub relative_path: String,
    pub full_path: String,
    pub filename: String,
    pub extension: String,
    pub category: String,
    pub file_size: i64,
    pub modified_at: i64,
    pub available: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchFolderScanReport {
    pub folder_id: String,
    pub indexed: usize,
    pub missing: usize,
    pub total: usize,
}

pub fn classify_cg_extension(ext: &str) -> Option<&'static str> {
    match ext {
        "png" | "jpg" | "jpeg" | "webp" | "bmp" | "gif" | "tif" | "tiff" | "tga" | "hdr"
        | "exr" | "dds" | "psd" => Some("image"),
        "glb" | "gltf" | "fbx" | "obj" | "stl" | "blend" | "usd" | "usdz" | "abc" | "uasset" => {
            Some("model")
        }
        "mp4" | "mov" | "mkv" | "webm" => Some("video"),
        "mp3" | "wav" | "flac" | "ogg" | "m4a" => Some("audio"),
        _ => None,
    }
}

fn validate_folder_path(raw: &str, library_base: &Path) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.chars().any(char::is_control) {
        return Err("监控目录路径无效".into());
    }
    let path = PathBuf::from(trimmed);
    if !path.is_absolute() || path.parent().is_none() {
        return Err("请选择具体的非根目录本地文件夹".into());
    }
    if crate::asset::scanner::is_link(&path) {
        return Err("监控目录不接受符号链接或重解析目录".into());
    }
    let canonical = path
        .canonicalize()
        .map_err(|_| "监控目录不存在或无法访问")?;
    if !canonical.is_dir() {
        return Err("所选路径不是有效目录".into());
    }
    let lib = library_base.canonicalize().map_err(|e| e.to_string())?;
    if canonical.starts_with(&lib) || lib.starts_with(&canonical) {
        return Err("监控目录不能与当前素材库互相嵌套".into());
    }
    Ok(canonical)
}

pub fn list(db: &Connection) -> Result<Vec<WatchFolder>, String> {
    let mut stmt = db
        .prepare(
            "SELECT id, path, label, last_scanned_at, file_count, missing_count FROM watch_folders ORDER BY created_at DESC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            let path: String = r.get(1)?;
            Ok(WatchFolder {
                id: r.get(0)?,
                available: Path::new(&path).is_dir(),
                path,
                label: r.get(2)?,
                last_scanned_at: r.get(3)?,
                file_count: r.get(4)?,
                missing_count: r.get(5)?,
            })
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(rows)
}

pub fn add(
    db: &Connection,
    library_base: &Path,
    path: &str,
    label: Option<&str>,
) -> Result<WatchFolder, String> {
    let canonical = validate_folder_path(path, library_base)?;
    let path_str = canonical.to_string_lossy().to_string();
    let default_label = canonical
        .file_name()
        .and_then(|v| v.to_str())
        .unwrap_or("外部资产目录")
        .to_string();
    let final_label = label
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .map(str::to_string)
        .unwrap_or(default_label);
    let id = Uuid::new_v4().to_string();
    let now = Utc::now().to_rfc3339();
    db.execute(
        "INSERT INTO watch_folders(id,path,label,created_at,updated_at) VALUES(?1,?2,?3,?4,?4)",
        params![id, path_str, final_label, now],
    )
    .map_err(|e| format!("添加监控目录失败（可能已存在）：{e}"))?;
    Ok(WatchFolder {
        id,
        path: path_str,
        label: final_label,
        available: true,
        last_scanned_at: None,
        file_count: 0,
        missing_count: 0,
    })
}

pub fn remove(db: &Connection, id: &str) -> Result<(), String> {
    db.execute("DELETE FROM watch_folders WHERE id=?1", [id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn relink(
    db: &mut Connection,
    library_base: &Path,
    id: &str,
    new_path: &str,
) -> Result<WatchFolder, String> {
    let canonical = validate_folder_path(new_path, library_base)?;
    let path_str = canonical.to_string_lossy().to_string();
    let changed = db
        .execute(
            "UPDATE watch_folders SET path=?1, updated_at=?2 WHERE id=?3",
            params![path_str, Utc::now().to_rfc3339(), id],
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err("监控目录不存在".into());
    }
    scan(db, id)?;
    list(db)?
        .into_iter()
        .find(|f| f.id == id)
        .ok_or_else(|| "监控目录读取失败".into())
}

pub fn scan(db: &mut Connection, folder_id: &str) -> Result<WatchFolderScanReport, String> {
    let root_str: String = db
        .query_row(
            "SELECT path FROM watch_folders WHERE id=?1",
            [folder_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .ok_or("监控目录不存在")?;
    let root = PathBuf::from(&root_str);
    if !root.is_dir() {
        return Err("监控目录当前离线或已移动，请使用“重新定位目录”".into());
    }

    let mut seen_rel = HashSet::new();
    let mut found = Vec::new();
    for entry in WalkDir::new(&root)
        .follow_links(false)
        .max_depth(16)
        .into_iter()
        .filter_entry(|e| {
            let name = e.file_name().to_string_lossy().to_ascii_lowercase();
            !matches!(
                name.as_str(),
                ".git"
                    | ".dcc"
                    | "node_modules"
                    | "target"
                    | "saved"
                    | "intermediate"
                    | "deriveddatacache"
            )
        })
        .flatten()
    {
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        let Some(ext) = path
            .extension()
            .and_then(|v| v.to_str())
            .map(str::to_ascii_lowercase)
        else {
            continue;
        };
        let Some(category) = classify_cg_extension(&ext) else {
            continue;
        };
        let Ok(rel) = path.strip_prefix(&root) else {
            continue;
        };
        let rel_str = rel.to_string_lossy().replace('\\', "/");
        if !seen_rel.insert(rel_str.clone()) {
            continue;
        }
        let filename = path
            .file_name()
            .and_then(|v| v.to_str())
            .unwrap_or("file")
            .to_string();
        let meta = entry.metadata().ok();
        let size = meta.as_ref().map(|m| m.len() as i64).unwrap_or(0);
        let modified = meta
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        found.push((
            rel_str,
            path.to_string_lossy().to_string(),
            filename,
            ext,
            category.to_string(),
            size,
            modified,
        ));
        if found.len() >= 50_000 {
            break;
        }
    }

    let tx = db.transaction().map_err(|e| e.to_string())?;
    tx.execute(
        "UPDATE watch_folder_files SET available=0 WHERE folder_id=?1",
        [folder_id],
    )
    .map_err(|e| e.to_string())?;
    for (rel_path, full_path, filename, ext, category, size, modified) in &found {
        let id = Uuid::new_v4().to_string();
        tx.execute(
            "INSERT INTO watch_folder_files(id,folder_id,relative_path,full_path,filename,extension,category,file_size,modified_at,available)
             VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,1)
             ON CONFLICT(folder_id,relative_path) DO UPDATE SET
               full_path=excluded.full_path,
               filename=excluded.filename,
               extension=excluded.extension,
               category=excluded.category,
               file_size=excluded.file_size,
               modified_at=excluded.modified_at,
               available=1",
            params![id, folder_id, rel_path, full_path, filename, ext, category, size, modified],
        )
        .map_err(|e| e.to_string())?;
    }
    let missing: usize = tx
        .query_row(
            "SELECT COUNT(*) FROM watch_folder_files WHERE folder_id=?1 AND available=0",
            [folder_id],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    let now = Utc::now().to_rfc3339();
    tx.execute(
        "UPDATE watch_folders SET last_scanned_at=?1, file_count=?2, missing_count=?3, updated_at=?1 WHERE id=?4",
        params![now, found.len() as i64, missing as i64, folder_id],
    )
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(WatchFolderScanReport {
        folder_id: folder_id.into(),
        indexed: found.len(),
        missing,
        total: found.len() + missing,
    })
}

pub fn list_files(
    db: &Connection,
    folder_id: &str,
    query: &str,
    category: Option<&str>,
    offset: usize,
    limit: usize,
) -> Result<Vec<WatchFolderFile>, String> {
    let q = query.trim().to_lowercase();
    let lim = limit.clamp(1, 200) as i64;
    let off = offset as i64;
    let mut stmt = db
        .prepare(
            "SELECT id, folder_id, relative_path, full_path, filename, extension, category, file_size, modified_at, available
             FROM watch_folder_files
             WHERE folder_id=?1
               AND (?2 IS NULL OR category=?2)
               AND (?3='' OR instr(lower(filename),?3)>0 OR instr(lower(relative_path),?3)>0)
             ORDER BY available DESC, filename COLLATE NOCASE
             LIMIT ?4 OFFSET ?5",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![folder_id, category, q, lim, off], |r| {
            Ok(WatchFolderFile {
                id: r.get(0)?,
                folder_id: r.get(1)?,
                relative_path: r.get(2)?,
                full_path: r.get(3)?,
                filename: r.get(4)?,
                extension: r.get(5)?,
                category: r.get(6)?,
                file_size: r.get(7)?,
                modified_at: r.get(8)?,
                available: r.get::<_, i64>(9)? != 0,
            })
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(rows)
}

pub fn can_preview_watch_extension(ext: &str) -> bool {
    matches!(
        ext.to_ascii_lowercase().as_str(),
        "png"
            | "jpg"
            | "jpeg"
            | "webp"
            | "bmp"
            | "gif"
            | "tif"
            | "tiff"
            | "tga"
            | "hdr"
            | "dds"
            | "exr"
            | "psd"
            | "blend"
            | "uasset"
            | "mp4"
            | "mov"
            | "mkv"
            | "webm"
    )
}

pub fn resolve_or_build_watch_thumbnail(
    db: &Connection,
    base_dir: &Path,
    raw_file_id: &str,
) -> Result<(PathBuf, String), String> {
    let decoded_id = percent_encoding::percent_decode_str(raw_file_id).decode_utf8_lossy();
    let row: Option<(String, String, String, i64, i64)> = db
        .query_row(
            "SELECT wf.path, f.full_path, f.extension, f.modified_at, f.available
             FROM watch_folder_files f
             JOIN watch_folders wf ON wf.id = f.folder_id
             WHERE f.id = ?1",
            [decoded_id.as_ref()],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let (folder_root, full_path, ext, modified_at, available) =
        row.ok_or_else(|| "监控目录文件不存在".to_string())?;
    if available == 0 || !can_preview_watch_extension(&ext) {
        return Err("该监控文件暂不支持生成缩略图".into());
    }

    let root_path = PathBuf::from(folder_root);
    let file_path = PathBuf::from(full_path);
    crate::media_access::reject_links(&root_path)?;
    crate::media_access::reject_links(&file_path)?;
    let canon_root = root_path.canonicalize().map_err(|_| "监控根目录离线")?;
    let canon_file = file_path.canonicalize().map_err(|_| "监控文件离线")?;
    if !canon_file.starts_with(&canon_root) || !canon_file.is_file() {
        return Err("监控文件越界或不可读".into());
    }

    use sha2::{Digest, Sha256};
    let mut hasher = Sha256::new();
    hasher.update(decoded_id.as_bytes());
    hasher.update(b":");
    hasher.update(modified_at.to_string().as_bytes());
    let key = format!("{:x}", hasher.finalize());
    let cache_dir = base_dir.join(".dcc").join("cache").join("watch-thumbs");
    let cache_path = cache_dir.join(format!("{}.webp", &key[..28]));
    if cache_path.is_file() {
        return Ok((cache_path, "image/webp".into()));
    }

    std::fs::create_dir_all(&cache_dir).map_err(|e| e.to_string())?;
    let decoded = crate::cg_formats::extract_cg_thumbnail(&canon_file, None)?;
    let rgba = crate::images::to_display_rgba8(&decoded);
    let resized = image::DynamicImage::ImageRgba8(rgba).resize(
        360,
        360,
        image::imageops::FilterType::Triangle,
    );
    let tmp_path = cache_dir.join(format!("{}_{}.tmp", &key[..16], Uuid::new_v4().simple()));
    if let Err(err) = resized.save_with_format(&tmp_path, image::ImageFormat::WebP) {
        let _ = std::fs::remove_file(&tmp_path);
        return Err(format!("写入监控缩略图失败：{err}"));
    }
    let _ = std::fs::rename(&tmp_path, &cache_path);
    if cache_path.is_file() {
        Ok((cache_path, "image/webp".into()))
    } else {
        let _ = std::fs::remove_file(&tmp_path);
        Err("监控缩略图缓存落盘失败".into())
    }
}

#[tauri::command]
pub fn list_watch_folders(state: State<AppState>) -> Result<Vec<WatchFolder>, String> {
    state.with_library(|db, _| list(db))
}

#[tauri::command]
pub fn add_watch_folder(
    state: State<AppState>,
    path: String,
    label: Option<String>,
) -> Result<WatchFolder, String> {
    state.with_library_mut(|db, base| {
        let folder = add(db, base, &path, label.as_deref())?;
        let _ = scan(db, &folder.id);
        list(db)?
            .into_iter()
            .find(|f| f.id == folder.id)
            .ok_or_else(|| "监控目录读取失败".into())
    })
}

#[tauri::command]
pub fn remove_watch_folder(state: State<AppState>, id: String) -> Result<(), String> {
    state.with_library(|db, _| remove(db, &id))
}

#[tauri::command]
pub fn scan_watch_folder(
    state: State<AppState>,
    id: String,
) -> Result<WatchFolderScanReport, String> {
    state.with_library_mut(|db, _| scan(db, &id))
}

#[tauri::command]
pub fn relink_watch_folder(
    state: State<AppState>,
    id: String,
    new_path: String,
) -> Result<WatchFolder, String> {
    state.with_library_mut(|db, base| relink(db, base, &id, &new_path))
}

#[tauri::command]
pub fn list_watch_folder_files(
    state: State<AppState>,
    folder_id: String,
    query: Option<String>,
    category: Option<String>,
    offset: Option<usize>,
    limit: Option<usize>,
) -> Result<Vec<WatchFolderFile>, String> {
    state.with_library(|db, _| {
        list_files(
            db,
            &folder_id,
            query.as_deref().unwrap_or(""),
            category.as_deref(),
            offset.unwrap_or(0),
            limit.unwrap_or(100),
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn zero_copy_watch_folder_scans_cg_formats_and_detects_missing_files() {
        let dir = tempfile::tempdir().unwrap();
        let lib = dir.path().join("library");
        let ext_dir = dir.path().join("ExternalAssets");
        std::fs::create_dir_all(&lib).unwrap();
        std::fs::create_dir_all(ext_dir.join("Textures")).unwrap();
        std::fs::write(ext_dir.join("Textures/rock_albedo.tga"), b"tga").unwrap();
        std::fs::write(ext_dir.join("hero.fbx"), b"fbx").unwrap();
        std::fs::write(ext_dir.join("scene.blend"), b"blend").unwrap();
        std::fs::write(ext_dir.join("readme.txt"), b"ignored").unwrap();

        let mut db = crate::db::open_database(&lib.join("library.db")).unwrap();
        let folder = add(&db, &lib, &ext_dir.to_string_lossy(), Some("外部贴图库")).unwrap();
        let report = scan(&mut db, &folder.id).unwrap();
        assert_eq!(report.indexed, 3);
        assert_eq!(report.missing, 0);

        let models = list_files(&db, &folder.id, "", Some("model"), 0, 50).unwrap();
        assert_eq!(models.len(), 2);

        std::fs::remove_file(ext_dir.join("hero.fbx")).unwrap();
        let report2 = scan(&mut db, &folder.id).unwrap();
        assert_eq!(report2.indexed, 2);
        assert_eq!(report2.missing, 1);
    }
}
