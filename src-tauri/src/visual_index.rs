use crate::{media, state::AppState};
use image::imageops::FilterType;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;
use tauri::State;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VisualIndexReport {
    pub indexed: usize,
    pub total_images: usize,
    pub indexed_total: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SimilarImageMatch {
    pub entry_id: String,
    pub name: String,
    pub thumbnail_file_id: Option<String>,
    pub distance: u32,
    pub similarity: f64,
    pub palette: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ColorImageMatch {
    pub entry_id: String,
    pub name: String,
    pub thumbnail_file_id: Option<String>,
    pub matched_hex: String,
    pub distance: f64,
    pub palette: Vec<String>,
}

pub fn compute_dhash(img: &image::DynamicImage) -> i64 {
    let gray = img.resize_exact(9, 8, FilterType::Triangle).to_luma8();
    let mut hash: u64 = 0;
    for y in 0..8 {
        for x in 0..8 {
            let left = gray.get_pixel(x, y)[0];
            let right = gray.get_pixel(x + 1, y)[0];
            if left > right {
                hash |= 1u64 << (y * 8 + x);
            }
        }
    }
    hash as i64
}

pub fn hamming_distance(a: i64, b: i64) -> u32 {
    ((a as u64) ^ (b as u64)).count_ones()
}

pub fn extract_palette(img: &image::DynamicImage, max_colors: usize) -> Vec<String> {
    let rgba = crate::images::to_display_rgba8(&img.thumbnail(96, 96));
    let mut buckets: HashMap<(u8, u8, u8), (u64, u64, u64, u64)> = HashMap::new();
    for px in rgba.pixels() {
        if px[3] < 32 {
            continue;
        }
        // Quantize into 5-bit per channel buckets (32^3 color space)
        let key = (px[0] >> 3, px[1] >> 3, px[2] >> 3);
        let entry = buckets.entry(key).or_insert((0, 0, 0, 0));
        entry.0 += u64::from(px[0]);
        entry.1 += u64::from(px[1]);
        entry.2 += u64::from(px[2]);
        entry.3 += 1;
    }
    let mut ranked: Vec<([u8; 3], u64)> = buckets
        .into_values()
        .filter(|v| v.3 > 0)
        .map(|(r, g, b, count)| {
            (
                [(r / count) as u8, (g / count) as u8, (b / count) as u8],
                count,
            )
        })
        .collect();
    ranked.sort_by(|a, b| b.1.cmp(&a.1));

    let mut chosen: Vec<[u8; 3]> = Vec::new();
    for (rgb, _) in ranked {
        if chosen.len() >= max_colors {
            break;
        }
        if chosen.iter().all(|c| rgb_distance(rgb, *c) >= 38.0) {
            chosen.push(rgb);
        }
    }
    chosen
        .into_iter()
        .map(|[r, g, b]| format!("#{r:02X}{g:02X}{b:02X}"))
        .collect()
}

pub fn parse_hex(raw: &str) -> Result<[u8; 3], String> {
    let s = raw.trim().trim_start_matches('#');
    if s.len() != 6 || !s.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("颜色格式须为 #RRGGBB".into());
    }
    let r = u8::from_str_radix(&s[0..2], 16).map_err(|_| "无效红色通道")?;
    let g = u8::from_str_radix(&s[2..4], 16).map_err(|_| "无效绿色通道")?;
    let b = u8::from_str_radix(&s[4..6], 16).map_err(|_| "无效蓝色通道")?;
    Ok([r, g, b])
}

fn rgb_distance(a: [u8; 3], b: [u8; 3]) -> f64 {
    // Redmean perceptual RGB approximation
    let rmean = (f64::from(a[0]) + f64::from(b[0])) * 0.5;
    let dr = f64::from(a[0]) - f64::from(b[0]);
    let dg = f64::from(a[1]) - f64::from(b[1]);
    let db = f64::from(a[2]) - f64::from(b[2]);
    (((2.0 + rmean / 256.0) * dr * dr)
        + (4.0 * dg * dg)
        + ((2.0 + (255.0 - rmean) / 256.0) * db * db))
        .sqrt()
}

pub fn index_single_entry_from_path(
    db: &Connection,
    entry_id: &str,
    image_path: &Path,
) -> Result<(), String> {
    let img = crate::images::open_any_image(image_path)?;
    let phash = compute_dhash(&img);
    let palette = extract_palette(&img, 5);
    let palette_json = serde_json::to_string(&palette).unwrap_or_else(|_| "[]".into());
    let now = chrono::Utc::now().to_rfc3339();
    db.execute(
        "INSERT INTO image_visual_index(entry_id,phash,palette_json,updated_at) VALUES(?1,?2,?3,?4)
         ON CONFLICT(entry_id) DO UPDATE SET phash=excluded.phash,palette_json=excluded.palette_json,updated_at=excluded.updated_at",
        params![entry_id, phash, palette_json, now],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn index_batch(
    db: &mut Connection,
    base_dir: &Path,
    limit: usize,
) -> Result<VisualIndexReport, String> {
    let cap = limit.clamp(1, 500) as i64;
    let total_images: usize = db
        .query_row(
            "SELECT COUNT(*) FROM media_entries WHERE kind='image' AND deleted_at IS NULL",
            [],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    let pending: Vec<(String, String)> = {
        let mut stmt = db
            .prepare(
                "SELECT e.id, COALESCE(
                    (SELECT f.rel_path FROM media_files f WHERE f.entry_id=e.id AND f.role='thumbnail' ORDER BY f.sort_order LIMIT 1),
                    (SELECT f.rel_path FROM media_files f WHERE f.id=e.primary_file_id)
                 ) AS rel_path
                 FROM media_entries e
                 LEFT JOIN image_visual_index v ON v.entry_id=e.id
                 WHERE e.kind='image' AND e.deleted_at IS NULL AND v.entry_id IS NULL
                 ORDER BY e.updated_at DESC
                 LIMIT ?1",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([cap], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?))
            })
            .map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for row in rows {
            let (id, rel) = row.map_err(|e| e.to_string())?;
            if let Some(rel) = rel {
                out.push((id, rel));
            }
        }
        out
    };
    let mut indexed = 0usize;
    let now = chrono::Utc::now().to_rfc3339();
    for (entry_id, rel_path) in pending {
        let Ok(path) = media::safe_relative(base_dir, &rel_path) else {
            continue;
        };
        let Ok(img) = image::open(&path) else {
            continue;
        };
        let phash = compute_dhash(&img);
        let palette = extract_palette(&img, 5);
        let palette_json = serde_json::to_string(&palette).unwrap_or_else(|_| "[]".into());
        db.execute(
            "INSERT INTO image_visual_index(entry_id,phash,palette_json,updated_at) VALUES(?1,?2,?3,?4)
             ON CONFLICT(entry_id) DO UPDATE SET phash=excluded.phash,palette_json=excluded.palette_json,updated_at=excluded.updated_at",
            params![entry_id, phash, palette_json, now],
        )
        .map_err(|e| e.to_string())?;
        indexed += 1;
    }
    let indexed_total: usize = db
        .query_row(
            "SELECT COUNT(*) FROM image_visual_index v JOIN media_entries e ON e.id=v.entry_id WHERE e.deleted_at IS NULL",
            [],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    Ok(VisualIndexReport {
        indexed,
        total_images,
        indexed_total,
    })
}

pub fn find_similar(
    db: &mut Connection,
    base_dir: &Path,
    entry_id: &str,
    max_distance: u32,
    limit: usize,
) -> Result<Vec<SimilarImageMatch>, String> {
    let target_hash: i64 = match db
        .query_row(
            "SELECT phash FROM image_visual_index WHERE entry_id=?1",
            [entry_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?
    {
        Some(h) => h,
        None => {
            let rel: String = db
                .query_row(
                    "SELECT COALESCE(
                        (SELECT f.rel_path FROM media_files f WHERE f.entry_id=e.id AND f.role='thumbnail' ORDER BY f.sort_order LIMIT 1),
                        (SELECT f.rel_path FROM media_files f WHERE f.id=e.primary_file_id)
                     ) FROM media_entries e WHERE e.id=?1 AND e.kind='image' AND e.deleted_at IS NULL",
                    [entry_id],
                    |r| r.get(0),
                )
                .optional()
                .map_err(|e| e.to_string())?
                .ok_or("图片不存在或已删除")?;
            let path = media::safe_relative(base_dir, &rel)?;
            let img = image::open(&path).map_err(|_| "无法读取图片以计算感知哈希")?;
            let phash = compute_dhash(&img);
            let palette = extract_palette(&img, 5);
            db.execute(
                "INSERT OR REPLACE INTO image_visual_index(entry_id,phash,palette_json,updated_at) VALUES(?1,?2,?3,?4)",
                params![
                    entry_id,
                    phash,
                    serde_json::to_string(&palette).unwrap_or_else(|_| "[]".into()),
                    chrono::Utc::now().to_rfc3339()
                ],
            )
            .map_err(|e| e.to_string())?;
            phash
        }
    };
    let mut stmt = db
        .prepare(
            "SELECT e.id, e.name,
                    (SELECT f.id FROM media_files f WHERE f.entry_id=e.id AND f.role='thumbnail' ORDER BY f.sort_order LIMIT 1),
                    v.phash, v.palette_json
             FROM image_visual_index v
             JOIN media_entries e ON e.id=v.entry_id
             WHERE e.deleted_at IS NULL AND e.kind='image' AND e.id<>?1",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([entry_id], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Option<String>>(2)?,
                r.get::<_, i64>(3)?,
                r.get::<_, String>(4)?,
            ))
        })
        .map_err(|e| e.to_string())?;
    let mut matches = Vec::new();
    for row in rows {
        let (id, name, thumb, hash, pal_json) = row.map_err(|e| e.to_string())?;
        let dist = hamming_distance(target_hash, hash);
        if dist <= max_distance {
            let palette: Vec<String> = serde_json::from_str(&pal_json).unwrap_or_default();
            matches.push(SimilarImageMatch {
                entry_id: id,
                name,
                thumbnail_file_id: thumb,
                distance: dist,
                similarity: ((64 - dist) as f64 / 64.0 * 100.0).round() / 100.0,
                palette,
            });
        }
    }
    matches.sort_by(|a, b| {
        a.distance
            .cmp(&b.distance)
            .then_with(|| a.name.cmp(&b.name))
    });
    matches.truncate(limit.clamp(1, 100));
    Ok(matches)
}

pub fn search_by_color(
    db: &Connection,
    hex: &str,
    tolerance: f64,
    limit: usize,
) -> Result<Vec<ColorImageMatch>, String> {
    let target = parse_hex(hex)?;
    let max_dist = tolerance.clamp(20.0, 420.0);
    let mut stmt = db
        .prepare(
            "SELECT e.id, e.name,
                    (SELECT f.id FROM media_files f WHERE f.entry_id=e.id AND f.role='thumbnail' ORDER BY f.sort_order LIMIT 1),
                    v.palette_json
             FROM image_visual_index v
             JOIN media_entries e ON e.id=v.entry_id
             WHERE e.deleted_at IS NULL AND e.kind='image'",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Option<String>>(2)?,
                r.get::<_, String>(3)?,
            ))
        })
        .map_err(|e| e.to_string())?;
    let mut matches = Vec::new();
    for row in rows {
        let (id, name, thumb, pal_json) = row.map_err(|e| e.to_string())?;
        let palette: Vec<String> = serde_json::from_str(&pal_json).unwrap_or_default();
        let mut best: Option<(String, f64)> = None;
        for color in &palette {
            if let Ok(rgb) = parse_hex(color) {
                let d = rgb_distance(target, rgb);
                if d <= max_dist && best.as_ref().is_none_or(|(_, prev)| d < *prev) {
                    best = Some((color.clone(), d));
                }
            }
        }
        if let Some((matched_hex, distance)) = best {
            matches.push(ColorImageMatch {
                entry_id: id,
                name,
                thumbnail_file_id: thumb,
                matched_hex,
                distance: (distance * 10.0).round() / 10.0,
                palette,
            });
        }
    }
    matches.sort_by(|a, b| {
        a.distance
            .partial_cmp(&b.distance)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    matches.truncate(limit.clamp(1, 200));
    Ok(matches)
}

#[tauri::command]
pub fn index_media_visual_features(
    state: State<AppState>,
    limit: Option<usize>,
) -> Result<VisualIndexReport, String> {
    state.with_library_mut(|db, base| index_batch(db, base, limit.unwrap_or(120)))
}

#[tauri::command]
pub fn find_similar_media_images(
    state: State<AppState>,
    entry_id: String,
    max_distance: Option<u32>,
    limit: Option<usize>,
) -> Result<Vec<SimilarImageMatch>, String> {
    state.with_library_mut(|db, base| {
        find_similar(
            db,
            base,
            &entry_id,
            max_distance.unwrap_or(16),
            limit.unwrap_or(24),
        )
    })
}

#[tauri::command]
pub fn search_media_by_color(
    state: State<AppState>,
    hex: String,
    tolerance: Option<f64>,
    limit: Option<usize>,
) -> Result<Vec<ColorImageMatch>, String> {
    state.with_library(|db, _| {
        search_by_color(db, &hex, tolerance.unwrap_or(135.0), limit.unwrap_or(60))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_dominant_palette_and_finds_perceptually_similar_images() {
        let mut grad = image::RgbImage::new(64, 64);
        for y in 0..64 {
            for x in 0..64 {
                grad.put_pixel(x, y, image::Rgb([(x * 4) as u8, 40, (y * 4) as u8]));
            }
        }
        let img1 = image::DynamicImage::ImageRgb8(grad.clone());
        let img2 = image::DynamicImage::ImageRgb8(image::imageops::resize(
            &grad,
            32,
            32,
            FilterType::Lanczos3,
        ));
        let h1 = compute_dhash(&img1);
        let h2 = compute_dhash(&img2);
        assert!(hamming_distance(h1, h2) <= 4);

        let solid_orange = image::DynamicImage::ImageRgb8(image::RgbImage::from_pixel(
            32,
            32,
            image::Rgb([230, 120, 30]),
        ));
        let palette = extract_palette(&solid_orange, 5);
        assert_eq!(palette.len(), 1);
        let rgb = parse_hex(&palette[0]).expect("valid hex");
        assert!(rgb_distance(rgb, [230, 120, 30]) < 5.0);
    }
}
