use crate::{models::MediaImportRequest, state::AppState};
use image::{
    imageops::FilterType, DynamicImage, GenericImageView, ImageFormat, Rgb, RgbImage, Rgba,
};
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::{
    cmp::Ordering,
    fs,
    path::{Path, PathBuf},
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ForgeOutputResult {
    pub output_paths: Vec<String>,
    pub imported_count: usize,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrmPackRequest {
    pub ao_entry_id: Option<String>,
    pub roughness_entry_id: Option<String>,
    pub metallic_entry_id: Option<String>,
    pub target_size: Option<u32>,
    pub output_format: String,
    pub output_name: Option<String>,
    pub output_dir: Option<String>,
    pub folder_id: Option<String>,
    pub import_to_library: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrmUnpackRequest {
    pub orm_entry_id: String,
    pub output_format: String,
    pub output_dir: Option<String>,
    pub folder_id: Option<String>,
    pub import_to_library: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NormalFlipRequest {
    pub entry_ids: Vec<String>,
    pub target_convention: Option<String>,
    pub output_format: Option<String>,
    pub output_dir: Option<String>,
    pub folder_id: Option<String>,
    pub import_to_library: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchTextureConvertRequest {
    pub entry_ids: Vec<String>,
    pub max_size: Option<u32>,
    pub force_square_pot: bool,
    pub output_format: String,
    pub output_dir: Option<String>,
    pub folder_id: Option<String>,
    pub import_to_library: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SequenceComposeRequest {
    pub entry_ids: Vec<String>,
    pub fps: u32,
    pub output_format: String,
    pub max_width: Option<u32>,
    pub output_name: Option<String>,
    pub output_dir: Option<String>,
    pub folder_id: Option<String>,
    pub import_to_library: bool,
}

fn parse_texture_format(raw: &str) -> Result<(&'static str, ImageFormat), String> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "png" => Ok(("png", ImageFormat::Png)),
        "tga" => Ok(("tga", ImageFormat::Tga)),
        "webp" => Ok(("webp", ImageFormat::WebP)),
        "jpg" | "jpeg" => Ok(("jpg", ImageFormat::Jpeg)),
        other => Err(format!("不支持的导出贴图格式：{other}")),
    }
}

fn sanitize_stem(raw: &str) -> String {
    let cleaned: String = raw
        .trim()
        .chars()
        .map(|c| {
            if matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || c.is_control() {
                '_'
            } else {
                c
            }
        })
        .collect();
    let trimmed = cleaned.trim_matches('.').trim();
    if trimmed.is_empty() {
        "texture".into()
    } else {
        trimmed.to_string()
    }
}

fn resolve_entry_file(
    db: &Connection,
    base_dir: &Path,
    entry_id: &str,
) -> Result<(PathBuf, String), String> {
    let row: Option<(String, String)> = db
        .query_row(
            "SELECT e.name, f.rel_path
             FROM media_entries e
             JOIN media_files f ON f.id = e.primary_file_id
             WHERE e.id = ?1 AND e.deleted_at IS NULL",
            [entry_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let (name, rel) = row.ok_or_else(|| format!("找不到指定的媒体条目：{entry_id}"))?;
    let path = crate::media::safe_relative(base_dir, &rel)?;
    if !path.is_file() {
        return Err(format!("媒体原文件缺失：{}", path.display()));
    }
    let stem = Path::new(&name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(&name)
        .to_string();
    Ok((path, sanitize_stem(&stem)))
}

fn unique_target_path(dir: &Path, stem: &str, ext: &str) -> PathBuf {
    let base = dir.join(format!("{stem}.{ext}"));
    if !base.exists() {
        return base;
    }
    for idx in 1..1000 {
        let candidate = dir.join(format!("{stem}_{idx}.{ext}"));
        if !candidate.exists() {
            return candidate;
        }
    }
    dir.join(format!(
        "{stem}_{}.{ext}",
        &uuid::Uuid::new_v4().simple().to_string()[..6]
    ))
}

fn prepare_output_directory(
    custom_dir: Option<&str>,
    import_to_library: bool,
) -> Result<(Option<tempfile::TempDir>, PathBuf), String> {
    if let Some(dir_str) = custom_dir.map(str::trim).filter(|s| !s.is_empty()) {
        let dir = PathBuf::from(dir_str);
        fs::create_dir_all(&dir).map_err(|e| format!("无法创建导出目录：{e}"))?;
        Ok((None, dir))
    } else if import_to_library {
        let tmp = tempfile::tempdir().map_err(|e| format!("无法创建临时工坊目录：{e}"))?;
        let path = tmp.path().to_path_buf();
        Ok((Some(tmp), path))
    } else {
        Err("请勾选「自动导入到当前素材库」或指定本地导出文件夹".into())
    }
}

fn import_generated_files(
    state: &AppState,
    resource_dir: Option<&Path>,
    kind: &str,
    paths: &[PathBuf],
    folder_id: Option<String>,
    tags: Vec<String>,
) -> Result<usize, String> {
    if paths.is_empty() {
        return Ok(0);
    }
    let req: MediaImportRequest = serde_json::from_value(serde_json::json!({
        "kind": kind,
        "paths": paths.iter().map(|p| p.to_string_lossy().to_string()).collect::<Vec<_>>(),
        "folderId": folder_id,
        "tags": tags,
        "favorite": false
    }))
    .map_err(|e| e.to_string())?;
    let report = state
        .with_library_mut(|db, base| crate::media_library::import(db, base, resource_dir, req))?;
    Ok(report.imported)
}

pub fn pack_orm_images(
    ao: Option<&DynamicImage>,
    roughness: Option<&DynamicImage>,
    metallic: Option<&DynamicImage>,
    target_size: Option<u32>,
) -> Result<DynamicImage, String> {
    if ao.is_none() && roughness.is_none() && metallic.is_none() {
        return Err("请至少指定 AO、Roughness 或 Metallic 中的一张贴图".into());
    }
    let default_dims = [ao, roughness, metallic]
        .into_iter()
        .flatten()
        .map(|img| img.dimensions())
        .max_by_key(|(w, h)| (*w as u64) * (*h as u64))
        .unwrap_or((1024, 1024));

    let (w, h) = match target_size {
        Some(sz) => {
            let clamped = sz.clamp(64, 8192);
            (clamped, clamped)
        }
        None => default_dims,
    };
    if w == 0 || h == 0 {
        return Err("目标贴图尺寸无效".into());
    }

    let sample_channel = |opt: Option<&DynamicImage>, default_val: u8| -> Vec<u8> {
        match opt {
            None => vec![default_val; (w as usize) * (h as usize)],
            Some(img) => {
                let rgba = crate::images::to_display_rgba8(img);
                let resized = if rgba.width() == w && rgba.height() == h {
                    rgba
                } else {
                    DynamicImage::ImageRgba8(rgba)
                        .resize_exact(w, h, FilterType::Lanczos3)
                        .to_rgba8()
                };
                resized
                    .pixels()
                    .map(|px| {
                        // Use luminance for grayscale maps stored in RGB
                        let r = px[0] as u32;
                        let g = px[1] as u32;
                        let b = px[2] as u32;
                        ((r * 299 + g * 587 + b * 114 + 500) / 1000) as u8
                    })
                    .collect()
            }
        }
    };

    let r_ao = sample_channel(ao, 255);
    let g_rough = sample_channel(roughness, 128);
    let b_metal = sample_channel(metallic, 0);

    let mut out = RgbImage::new(w, h);
    for (idx, px) in out.pixels_mut().enumerate() {
        *px = Rgb([r_ao[idx], g_rough[idx], b_metal[idx]]);
    }
    Ok(DynamicImage::ImageRgb8(out))
}

pub fn unpack_orm_image(orm: &DynamicImage) -> (DynamicImage, DynamicImage, DynamicImage) {
    let rgba = crate::images::to_display_rgba8(orm);
    let (w, h) = rgba.dimensions();
    let mut ao = RgbImage::new(w, h);
    let mut rough = RgbImage::new(w, h);
    let mut metal = RgbImage::new(w, h);

    for y in 0..h {
        for x in 0..w {
            let px = rgba.get_pixel(x, y);
            ao.put_pixel(x, y, Rgb([px[0], px[0], px[0]]));
            rough.put_pixel(x, y, Rgb([px[1], px[1], px[1]]));
            metal.put_pixel(x, y, Rgb([px[2], px[2], px[2]]));
        }
    }
    (
        DynamicImage::ImageRgb8(ao),
        DynamicImage::ImageRgb8(rough),
        DynamicImage::ImageRgb8(metal),
    )
}

pub fn flip_normal_green(img: &DynamicImage) -> DynamicImage {
    let mut rgba = crate::images::to_display_rgba8(img);
    for px in rgba.pixels_mut() {
        *px = Rgba([px[0], 255u8.saturating_sub(px[1]), px[2], px[3]]);
    }
    DynamicImage::ImageRgba8(rgba)
}

pub fn resize_pot_or_max(
    img: &DynamicImage,
    max_size: Option<u32>,
    force_square_pot: bool,
) -> DynamicImage {
    let rgba = crate::images::to_display_rgba8(img);
    let (w, h) = rgba.dimensions();
    let base = DynamicImage::ImageRgba8(rgba);
    match max_size {
        None => {
            if force_square_pot {
                let side = w.max(h).next_power_of_two().clamp(64, 8192);
                base.resize_exact(side, side, FilterType::Lanczos3)
            } else {
                base
            }
        }
        Some(limit) => {
            let clamped = limit.clamp(64, 8192);
            if force_square_pot {
                let pot = clamped.next_power_of_two().clamp(64, 8192);
                base.resize_exact(pot, pot, FilterType::Lanczos3)
            } else if w <= clamped && h <= clamped {
                base
            } else {
                base.resize(clamped, clamped, FilterType::Lanczos3)
            }
        }
    }
}

/// Natural human sort comparator (`frame_2.png` < `frame_10.png`).
pub fn natural_cmp(a: &str, b: &str) -> Ordering {
    let mut ca = a.chars().peekable();
    let mut cb = b.chars().peekable();
    loop {
        match (ca.peek(), cb.peek()) {
            (None, None) => return Ordering::Equal,
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(&xa), Some(&xb)) if xa.is_ascii_digit() && xb.is_ascii_digit() => {
                let mut na = String::new();
                while let Some(&d) = ca.peek() {
                    if d.is_ascii_digit() {
                        na.push(d);
                        ca.next();
                    } else {
                        break;
                    }
                }
                let mut nb = String::new();
                while let Some(&d) = cb.peek() {
                    if d.is_ascii_digit() {
                        nb.push(d);
                        cb.next();
                    } else {
                        break;
                    }
                }
                let va = na.trim_start_matches('0');
                let vb = nb.trim_start_matches('0');
                match va.len().cmp(&vb.len()).then_with(|| va.cmp(vb)) {
                    Ordering::Equal => continue,
                    non_eq => return non_eq,
                }
            }
            _ => {
                let xa = ca.next().unwrap().to_ascii_lowercase();
                let xb = cb.next().unwrap().to_ascii_lowercase();
                match xa.cmp(&xb) {
                    Ordering::Equal => continue,
                    non_eq => return non_eq,
                }
            }
        }
    }
}

#[tauri::command]
pub async fn forge_pack_orm(
    app: tauri::AppHandle,
    request: OrmPackRequest,
) -> Result<ForgeOutputResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        use tauri::Manager;
        let state = app.state::<AppState>();
        let resource_dir = app.path().resource_dir().ok();
        let (ext, fmt) = parse_texture_format(&request.output_format)?;

        let (ao_path, rough_path, metal_path, auto_stem) = state.with_library(|db, base| {
            let ao = request
                .ao_entry_id
                .as_deref()
                .filter(|s| !s.is_empty())
                .map(|id| resolve_entry_file(db, base, id))
                .transpose()?;
            let rough = request
                .roughness_entry_id
                .as_deref()
                .filter(|s| !s.is_empty())
                .map(|id| resolve_entry_file(db, base, id))
                .transpose()?;
            let metal = request
                .metallic_entry_id
                .as_deref()
                .filter(|s| !s.is_empty())
                .map(|id| resolve_entry_file(db, base, id))
                .transpose()?;
            let stem = ao
                .as_ref()
                .or(rough.as_ref())
                .or(metal.as_ref())
                .map(|(_, s)| format!("{s}_ORM"))
                .unwrap_or_else(|| "Material_ORM".into());
            Ok((
                ao.map(|(p, _)| p),
                rough.map(|(p, _)| p),
                metal.map(|(p, _)| p),
                stem,
            ))
        })?;

        let ao_img = ao_path
            .as_deref()
            .map(crate::images::open_any_image)
            .transpose()?;
        let rough_img = rough_path
            .as_deref()
            .map(crate::images::open_any_image)
            .transpose()?;
        let metal_img = metal_path
            .as_deref()
            .map(crate::images::open_any_image)
            .transpose()?;

        let packed = pack_orm_images(
            ao_img.as_ref(),
            rough_img.as_ref(),
            metal_img.as_ref(),
            request.target_size,
        )?;

        let (_tmp_guard, out_dir) =
            prepare_output_directory(request.output_dir.as_deref(), request.import_to_library)?;
        let stem = request
            .output_name
            .as_deref()
            .map(sanitize_stem)
            .filter(|s| !s.is_empty() && s != "texture")
            .unwrap_or(auto_stem);
        let dest = unique_target_path(&out_dir, &stem, ext);
        packed
            .save_with_format(&dest, fmt)
            .map_err(|e| format!("保存 ORM 通道贴图失败：{e}"))?;

        let imported = if request.import_to_library {
            import_generated_files(
                &state,
                resource_dir.as_deref(),
                "image",
                std::slice::from_ref(&dest),
                request.folder_id,
                vec!["ORM".into(), "PBR".into()],
            )?
        } else {
            0
        };

        let out_str = if request.output_dir.is_some() {
            vec![dest.to_string_lossy().to_string()]
        } else {
            vec![dest
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .to_string()]
        };

        Ok(ForgeOutputResult {
            output_paths: out_str,
            imported_count: imported,
            message: format!(
                "已合成 UE ORM 贴图 ({}×{}) {}",
                packed.width(),
                packed.height(),
                if imported > 0 {
                    "并自动导入图片库"
                } else {
                    "并保存到指定目录"
                }
            ),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn forge_unpack_orm(
    app: tauri::AppHandle,
    request: OrmUnpackRequest,
) -> Result<ForgeOutputResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        use tauri::Manager;
        let state = app.state::<AppState>();
        let resource_dir = app.path().resource_dir().ok();
        let (ext, fmt) = parse_texture_format(&request.output_format)?;

        let (src_path, stem) =
            state.with_library(|db, base| resolve_entry_file(db, base, &request.orm_entry_id))?;
        let orm_img = crate::images::open_any_image(&src_path)?;
        let (ao, rough, metal) = unpack_orm_image(&orm_img);

        let (_tmp_guard, out_dir) =
            prepare_output_directory(request.output_dir.as_deref(), request.import_to_library)?;
        let base_stem = stem.trim_end_matches("_ORM").trim_end_matches("_orm");
        let p_ao = unique_target_path(&out_dir, &format!("{base_stem}_AO"), ext);
        let p_rough = unique_target_path(&out_dir, &format!("{base_stem}_Roughness"), ext);
        let p_metal = unique_target_path(&out_dir, &format!("{base_stem}_Metallic"), ext);

        ao.save_with_format(&p_ao, fmt)
            .map_err(|e| format!("保存 AO 贴图失败：{e}"))?;
        rough
            .save_with_format(&p_rough, fmt)
            .map_err(|e| format!("保存 Roughness 贴图失败：{e}"))?;
        metal
            .save_with_format(&p_metal, fmt)
            .map_err(|e| format!("保存 Metallic 贴图失败：{e}"))?;

        let files = vec![p_ao, p_rough, p_metal];
        let imported = if request.import_to_library {
            import_generated_files(
                &state,
                resource_dir.as_deref(),
                "image",
                &files,
                request.folder_id,
                vec!["PBR".into()],
            )?
        } else {
            0
        };

        Ok(ForgeOutputResult {
            output_paths: files
                .iter()
                .map(|p| p.to_string_lossy().to_string())
                .collect(),
            imported_count: imported,
            message: format!("已将 ORM 贴图拆分为 AO / Roughness / Metallic 三张独立通道图（入库 {imported} 张）"),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn forge_flip_normal_green(
    app: tauri::AppHandle,
    request: NormalFlipRequest,
) -> Result<ForgeOutputResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        use tauri::Manager;
        if request.entry_ids.is_empty() {
            return Err("请至少选择一张法线贴图".into());
        }
        let state = app.state::<AppState>();
        let resource_dir = app.path().resource_dir().ok();
        let sources = state.with_library(|db, base| {
            let mut list = Vec::new();
            for id in request.entry_ids.iter().take(200) {
                list.push(resolve_entry_file(db, base, id)?);
            }
            Ok(list)
        })?;

        let (_tmp_guard, out_dir) =
            prepare_output_directory(request.output_dir.as_deref(), request.import_to_library)?;
        let suffix = match request.target_convention.as_deref() {
            Some("opengl") => "OpenGL",
            Some("directx") => "DirectX",
            _ => "FlippedY",
        };

        let mut written = Vec::new();
        for (src, stem) in sources {
            let orig_ext = src
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("png")
                .to_ascii_lowercase();
            let chosen_fmt_str = request
                .output_format
                .as_deref()
                .filter(|s| !s.is_empty() && *s != "keep")
                .unwrap_or(orig_ext.as_str());
            let (ext, fmt) =
                parse_texture_format(chosen_fmt_str).unwrap_or(("png", ImageFormat::Png));
            let img = crate::images::open_any_image(&src)?;
            let flipped = flip_normal_green(&img);
            let dest = unique_target_path(&out_dir, &format!("{stem}_{suffix}"), ext);
            flipped
                .save_with_format(&dest, fmt)
                .map_err(|e| format!("保存反转法线贴图失败：{e}"))?;
            written.push(dest);
        }

        let imported = if request.import_to_library {
            import_generated_files(
                &state,
                resource_dir.as_deref(),
                "image",
                &written,
                request.folder_id,
                vec!["Normal".into(), suffix.into()],
            )?
        } else {
            0
        };

        Ok(ForgeOutputResult {
            output_paths: written
                .iter()
                .map(|p| p.to_string_lossy().to_string())
                .collect(),
            imported_count: imported,
            message: format!(
                "已完成 {} 张法线贴图绿通道反转（DirectX ↔ OpenGL）",
                written.len()
            ),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn forge_batch_convert_textures(
    app: tauri::AppHandle,
    request: BatchTextureConvertRequest,
) -> Result<ForgeOutputResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        use tauri::Manager;
        if request.entry_ids.is_empty() {
            return Err("请至少选择一张贴图进行批量缩放或格式转换".into());
        }
        let state = app.state::<AppState>();
        let resource_dir = app.path().resource_dir().ok();
        let (ext, fmt) = parse_texture_format(&request.output_format)?;

        let sources = state.with_library(|db, base| {
            let mut list = Vec::new();
            for id in request.entry_ids.iter().take(300) {
                list.push(resolve_entry_file(db, base, id)?);
            }
            Ok(list)
        })?;

        let (_tmp_guard, out_dir) =
            prepare_output_directory(request.output_dir.as_deref(), request.import_to_library)?;
        let mut written = Vec::new();
        for (src, stem) in sources {
            let img = crate::images::open_any_image(&src)?;
            let out = resize_pot_or_max(&img, request.max_size, request.force_square_pot);
            let size_tag = format!("{}x{}", out.width(), out.height());
            let dest = unique_target_path(&out_dir, &format!("{stem}_{size_tag}"), ext);
            if fmt == ImageFormat::Jpeg {
                DynamicImage::ImageRgb8(out.to_rgb8())
                    .save_with_format(&dest, fmt)
                    .map_err(|e| format!("导出 JPG 失败：{e}"))?;
            } else {
                out.save_with_format(&dest, fmt)
                    .map_err(|e| format!("导出贴图失败：{e}"))?;
            }
            written.push(dest);
        }

        let imported = if request.import_to_library {
            import_generated_files(
                &state,
                resource_dir.as_deref(),
                "image",
                &written,
                request.folder_id,
                vec![ext.to_ascii_uppercase()],
            )?
        } else {
            0
        };

        Ok(ForgeOutputResult {
            output_paths: written
                .iter()
                .map(|p| p.to_string_lossy().to_string())
                .collect(),
            imported_count: imported,
            message: format!(
                "已批量转换 {} 张贴图为 {} 格式{}",
                written.len(),
                ext.to_ascii_uppercase(),
                if imported > 0 {
                    format!("（已自动入库 {imported} 张）")
                } else {
                    String::new()
                }
            ),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn forge_compose_sequence(
    app: tauri::AppHandle,
    request: SequenceComposeRequest,
) -> Result<ForgeOutputResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        use tauri::Manager;
        if request.entry_ids.len() < 2 {
            return Err("合成序列帧至少需要选择 2 张图片".into());
        }
        let state = app.state::<AppState>();
        let resource_dir = app.path().resource_dir().ok();
        let ffmpeg = crate::runtime::tools::require(resource_dir.as_deref(), "ffmpeg")?;
        let fps = request.fps.clamp(1, 120);
        let fmt = match request.output_format.trim().to_ascii_lowercase().as_str() {
            "gif" => "gif",
            _ => "mp4",
        };

        let mut frames = state.with_library(|db, base| {
            let mut list = Vec::new();
            for id in request.entry_ids.iter().take(2000) {
                list.push(resolve_entry_file(db, base, id)?);
            }
            Ok(list)
        })?;
        frames.sort_by(|a, b| natural_cmp(&a.1, &b.1));

        let (_tmp_guard, out_dir) =
            prepare_output_directory(request.output_dir.as_deref(), request.import_to_library)?;
        let stem = request
            .output_name
            .as_deref()
            .map(sanitize_stem)
            .filter(|s| !s.is_empty() && s != "texture")
            .unwrap_or_else(|| format!("{}_seq", frames[0].1));
        let dest = unique_target_path(&out_dir, &stem, fmt);

        let work_tmp = tempfile::tempdir().map_err(|e| e.to_string())?;
        let list_file = work_tmp.path().join("concat.txt");
        let duration = 1.0_f64 / (fps as f64);
        let mut concat_body = String::new();
        for (idx, (frame_path, _)) in frames.iter().enumerate() {
            let clean = crate::native_drag::clean_win32_path_string(frame_path)
                .replace('\\', "/")
                .replace('\'', "'\\''");
            concat_body.push_str(&format!("file '{clean}'\n"));
            concat_body.push_str(&format!("duration {duration:.6}\n"));
            if idx + 1 == frames.len() {
                concat_body.push_str(&format!("file '{clean}'\n"));
            }
        }
        fs::write(&list_file, concat_body).map_err(|e| e.to_string())?;

        let max_w = request.max_width.unwrap_or(1920).clamp(128, 4096);
        let args: Vec<String> = if fmt == "gif" {
            vec![
                "-nostdin".into(),
                "-y".into(),
                "-v".into(),
                "error".into(),
                "-f".into(),
                "concat".into(),
                "-safe".into(),
                "0".into(),
                "-i".into(),
                list_file.to_string_lossy().to_string(),
                "-vf".into(),
                format!(
                    "fps={fps},scale='min({max_w},iw)':-1:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse"
                ),
                dest.to_string_lossy().to_string(),
            ]
        } else {
            vec![
                "-nostdin".into(),
                "-y".into(),
                "-v".into(),
                "error".into(),
                "-f".into(),
                "concat".into(),
                "-safe".into(),
                "0".into(),
                "-i".into(),
                list_file.to_string_lossy().to_string(),
                "-vf".into(),
                format!(
                    "scale='min({max_w},iw)':-2:flags=lanczos,pad=ceil(iw/2)*2:ceil(ih/2)*2"
                ),
                "-r".into(),
                fps.to_string(),
                "-c:v".into(),
                "libx264".into(),
                "-pix_fmt".into(),
                "yuv420p".into(),
                "-movflags".into(),
                "+faststart".into(),
                dest.to_string_lossy().to_string(),
            ]
        };

        crate::runtime::process::capture(
            &ffmpeg,
            &args,
            std::time::Duration::from_secs(180),
            &|| false,
            &mut |_| {},
        )
        .map_err(|e| format!("FFmpeg 合成序列帧失败：{e}"))?;

        let imported = if request.import_to_library {
            let target_kind = if fmt == "gif" { "image" } else { "video" };
            import_generated_files(
                &state,
                resource_dir.as_deref(),
                target_kind,
                std::slice::from_ref(&dest),
                if fmt == "gif" { request.folder_id } else { None },
                vec!["序列合成".into()],
            )?
        } else {
            0
        };

        Ok(ForgeOutputResult {
            output_paths: vec![dest.to_string_lossy().to_string()],
            imported_count: imported,
            message: format!(
                "已将 {} 帧按自然顺序合成为 {} ({fps} FPS){}",
                frames.len(),
                fmt.to_ascii_uppercase(),
                if imported > 0 {
                    if fmt == "gif" {
                        " 并导入图片库"
                    } else {
                        " 并导入视频库"
                    }
                } else {
                    ""
                }
            ),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn packs_and_unpacks_ue_orm_channels_accurately() {
        let ao = DynamicImage::ImageRgb8(RgbImage::from_pixel(16, 16, Rgb([240, 240, 240])));
        let rough = DynamicImage::ImageRgb8(RgbImage::from_pixel(16, 16, Rgb([180, 180, 180])));
        let metal = DynamicImage::ImageRgb8(RgbImage::from_pixel(16, 16, Rgb([32, 32, 32])));

        let orm = pack_orm_images(Some(&ao), Some(&rough), Some(&metal), Some(64)).unwrap();
        assert_eq!(orm.dimensions(), (64, 64));
        let px = orm.to_rgb8().get_pixel(10, 10).0;
        assert_eq!(px, [240, 180, 32]);

        let (u_ao, u_rough, u_metal) = unpack_orm_image(&orm);
        assert_eq!(u_ao.to_rgb8().get_pixel(0, 0).0[0], 240);
        assert_eq!(u_rough.to_rgb8().get_pixel(0, 0).0[0], 180);
        assert_eq!(u_metal.to_rgb8().get_pixel(0, 0).0[0], 32);
    }

    #[test]
    fn flips_normal_map_green_channel_losslessly() {
        let src = DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(
            8,
            8,
            Rgba([128, 200, 255, 255]),
        ));
        let flipped = flip_normal_green(&src);
        assert_eq!(flipped.to_rgba8().get_pixel(3, 3).0, [128, 55, 255, 255]);
    }

    #[test]
    fn resizes_to_square_pot_and_sorts_frames_naturally() {
        let src = DynamicImage::ImageRgb8(RgbImage::from_pixel(300, 180, Rgb([90, 120, 150])));
        let pot = resize_pot_or_max(&src, Some(256), true);
        assert_eq!(pot.dimensions(), (256, 256));

        let mut names = vec!["shot_10", "shot_2", "shot_1", "shot_20"];
        names.sort_by(|a, b| natural_cmp(a, b));
        assert_eq!(names, vec!["shot_1", "shot_2", "shot_10", "shot_20"]);
    }
}
