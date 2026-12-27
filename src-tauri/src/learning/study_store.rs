use base64::{engine::general_purpose::STANDARD, Engine};
use image::imageops::FilterType;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, fs, path::Path};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudyNoteRecord {
    pub id: String,
    pub course_id: String,
    pub time_ms: i64,
    pub kind: String,
    pub tag: String,
    pub text: String,
    pub has_frame: bool,
    pub frame_url: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpsertStudyNoteInput {
    pub id: Option<String>,
    pub course_id: String,
    pub time_ms: i64,
    pub kind: String,
    pub tag: Option<String>,
    pub text: String,
    pub frame_data_url: Option<String>,
    pub created_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomChapterRecord {
    pub id: String,
    pub course_id: String,
    pub start_ms: i64,
    pub title: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpsertCustomChapterInput {
    pub id: Option<String>,
    pub course_id: String,
    pub start_ms: i64,
    pub title: String,
    pub created_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FlashcardItem {
    pub id: String,
    pub course_id: Option<String>,
    pub media_id: Option<String>,
    pub course_title: Option<String>,
    pub time_ms: Option<i64>,
    pub front: String,
    pub back: String,
    pub stability: f64,
    pub difficulty: f64,
    pub interval_days: f64,
    pub repetitions: i64,
    pub lapses: i64,
    pub due_at: i64,
    pub last_reviewed_at: Option<i64>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewFlashcardInput {
    pub course_id: Option<String>,
    pub time_ms: Option<i64>,
    pub front: String,
    pub back: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FlashcardStats {
    pub total: i64,
    pub due_now: i64,
    pub mastered: i64,
    pub reviewed_today: i64,
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

fn safe_note_id(raw: Option<&str>) -> String {
    if let Some(candidate) = raw {
        let trimmed = candidate.trim();
        if !trimmed.is_empty()
            && trimmed.len() <= 80
            && trimmed
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        {
            return trimmed.to_string();
        }
    }
    Uuid::new_v4().to_string()
}

fn normalize_kind(kind: &str) -> &'static str {
    if kind == "bookmark" {
        "bookmark"
    } else {
        "note"
    }
}

fn normalize_tag(tag: Option<&str>, kind: &str) -> &'static str {
    match tag {
        Some("step") => "step",
        Some("question") => "question",
        Some("bookmark") => "bookmark",
        Some("point") => "point",
        _ => {
            if kind == "bookmark" {
                "bookmark"
            } else {
                "point"
            }
        }
    }
}

fn ensure_course_exists(db: &Connection, course_id: &str) -> Result<(), String> {
    let exists: bool = db
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM learning_courses WHERE id=?1)",
            [course_id],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    if !exists {
        return Err("课程不存在或已删除".into());
    }
    Ok(())
}

fn write_frame_webp(
    base_dir: &Path,
    note_id: &str,
    data_url: &str,
) -> Result<Option<String>, String> {
    let trimmed = data_url.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    let payload = if let Some((_, b64)) = trimmed.split_once(";base64,") {
        b64
    } else if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") {
        trimmed
    } else {
        return Ok(None);
    };
    let bytes = STANDARD
        .decode(payload.trim())
        .map_err(|e| format!("解析随堂截帧数据失败：{e}"))?;
    let decoded =
        image::load_from_memory(&bytes).map_err(|e| format!("解码随堂截帧图片失败：{e}"))?;
    if decoded.width() == 0 || decoded.height() == 0 {
        return Err("随堂截帧图片尺寸无效".into());
    }
    let display = crate::images::to_display_rgba8(&decoded);
    let resized = image::DynamicImage::ImageRgba8(display).resize(640, 640, FilterType::Lanczos3);
    let rel_path = format!("learning-data/note-frames/{note_id}.webp");
    let target = base_dir.join(&rel_path);
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    resized
        .save_with_format(&target, image::ImageFormat::WebP)
        .map_err(|e| format!("保存随堂截帧 WebP 失败：{e}"))?;
    Ok(Some(rel_path))
}

fn build_frame_url(note_id: &str, frame_rel_path: Option<&str>, updated_at: i64) -> Option<String> {
    frame_rel_path.filter(|p| !p.is_empty()).map(|_| {
        format!(
            "http://dcc-media.localhost/learning-frame/{}?rev={}",
            urlencoding_simple(note_id),
            updated_at
        )
    })
}

fn urlencoding_simple(id: &str) -> String {
    let mut out = String::with_capacity(id.len());
    for b in id.bytes() {
        if b.is_ascii_alphanumeric() || b == b'-' || b == b'_' {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

pub fn resolve_note_frame_path(
    db: &Connection,
    base_dir: &Path,
    note_id: &str,
) -> Result<(std::path::PathBuf, String), String> {
    let decoded_id = percent_encoding::percent_decode_str(note_id).decode_utf8_lossy();
    let rel: Option<String> = db
        .query_row(
            "SELECT frame_rel_path FROM learning_study_notes WHERE id=?1",
            [decoded_id.as_ref()],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .flatten();
    let rel = rel.ok_or_else(|| "随堂笔记不包含截帧图片".to_string())?;
    let path = super::files::learning_file(base_dir, &rel)?;
    Ok((path, "image/webp".into()))
}

pub fn list_study_notes(db: &Connection, course_id: &str) -> Result<Vec<StudyNoteRecord>, String> {
    let mut stmt = db
        .prepare(
            "SELECT id, course_id, time_ms, kind, tag, text, frame_rel_path, created_at, updated_at
             FROM learning_study_notes
             WHERE course_id=?1
             ORDER BY time_ms ASC, created_at ASC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([course_id], |r| {
            let id: String = r.get(0)?;
            let frame_rel: Option<String> = r.get(6)?;
            let updated_at: i64 = r.get(8)?;
            let has_frame = frame_rel.as_deref().is_some_and(|p| !p.is_empty());
            let frame_url = build_frame_url(&id, frame_rel.as_deref(), updated_at);
            Ok(StudyNoteRecord {
                id,
                course_id: r.get(1)?,
                time_ms: r.get(2)?,
                kind: r.get(3)?,
                tag: r.get(4)?,
                text: r.get(5)?,
                has_frame,
                frame_url,
                created_at: r.get(7)?,
                updated_at,
            })
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(rows)
}

pub fn upsert_study_note(
    db: &Connection,
    base_dir: &Path,
    input: UpsertStudyNoteInput,
) -> Result<StudyNoteRecord, String> {
    ensure_course_exists(db, &input.course_id)?;
    let trimmed = input.text.trim();
    if trimmed.is_empty() {
        return Err("随堂笔记内容不能为空".into());
    }
    let id = safe_note_id(input.id.as_deref());
    let kind = normalize_kind(&input.kind);
    let tag = normalize_tag(input.tag.as_deref(), kind);
    let time_ms = input.time_ms.max(0);
    let now = now_ms();
    let created_at = input.created_at.unwrap_or(now);

    let existing_frame: Option<String> = db
        .query_row(
            "SELECT frame_rel_path FROM learning_study_notes WHERE id=?1",
            [&id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .flatten();

    let frame_rel_path = match input.frame_data_url.as_deref() {
        Some(data_url) if !data_url.trim().is_empty() => write_frame_webp(base_dir, &id, data_url)?,
        _ => existing_frame,
    };

    db.execute(
        "INSERT INTO learning_study_notes(id, course_id, time_ms, kind, tag, text, frame_rel_path, created_at, updated_at)
         VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT(id) DO UPDATE SET
           time_ms=excluded.time_ms,
           kind=excluded.kind,
           tag=excluded.tag,
           text=excluded.text,
           frame_rel_path=COALESCE(excluded.frame_rel_path, learning_study_notes.frame_rel_path),
           updated_at=excluded.updated_at",
        params![
            id,
            input.course_id,
            time_ms,
            kind,
            tag,
            trimmed,
            frame_rel_path,
            created_at,
            now
        ],
    )
    .map_err(|e| e.to_string())?;

    let has_frame = frame_rel_path.as_deref().is_some_and(|p| !p.is_empty());
    let frame_url = build_frame_url(&id, frame_rel_path.as_deref(), now);
    Ok(StudyNoteRecord {
        id,
        course_id: input.course_id,
        time_ms,
        kind: kind.into(),
        tag: tag.into(),
        text: trimmed.into(),
        has_frame,
        frame_url,
        created_at,
        updated_at: now,
    })
}

pub fn import_legacy_study_notes(
    db: &mut Connection,
    base_dir: &Path,
    course_id: &str,
    items: Vec<UpsertStudyNoteInput>,
) -> Result<usize, String> {
    if items.is_empty() {
        return Ok(0);
    }
    ensure_course_exists(db, course_id)?;
    let mut imported = 0usize;
    for mut item in items {
        item.course_id = course_id.to_string();
        if item.text.trim().is_empty() {
            continue;
        }
        let id = safe_note_id(item.id.as_deref());
        let already: bool = db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM learning_study_notes WHERE id=?1)",
                [&id],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        if already {
            continue;
        }
        item.id = Some(id);
        if upsert_study_note(db, base_dir, item).is_ok() {
            imported += 1;
        }
    }
    Ok(imported)
}

pub fn delete_study_note(db: &Connection, base_dir: &Path, id: &str) -> Result<(), String> {
    let rel: Option<String> = db
        .query_row(
            "SELECT frame_rel_path FROM learning_study_notes WHERE id=?1",
            [id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .flatten();
    db.execute("DELETE FROM learning_study_notes WHERE id=?1", [id])
        .map_err(|e| e.to_string())?;
    if let Some(rel) = rel {
        if let Ok(path) = super::files::learning_file(base_dir, &rel) {
            let _ = fs::remove_file(path);
        }
    }
    Ok(())
}

pub fn list_custom_chapters(
    db: &Connection,
    course_id: &str,
) -> Result<Vec<CustomChapterRecord>, String> {
    let mut stmt = db
        .prepare(
            "SELECT id, course_id, start_ms, title, created_at
             FROM learning_custom_chapters
             WHERE course_id=?1
             ORDER BY start_ms ASC, created_at ASC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([course_id], |r| {
            Ok(CustomChapterRecord {
                id: r.get(0)?,
                course_id: r.get(1)?,
                start_ms: r.get(2)?,
                title: r.get(3)?,
                created_at: r.get(4)?,
            })
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(rows)
}

pub fn upsert_custom_chapter(
    db: &Connection,
    input: UpsertCustomChapterInput,
) -> Result<CustomChapterRecord, String> {
    ensure_course_exists(db, &input.course_id)?;
    let title = input.title.trim();
    if title.is_empty() {
        return Err("章节标题不能为空".into());
    }
    let id = safe_note_id(input.id.as_deref());
    let start_ms = input.start_ms.max(0);
    let created_at = input.created_at.unwrap_or_else(now_ms);
    db.execute(
        "INSERT INTO learning_custom_chapters(id, course_id, start_ms, title, created_at)
         VALUES(?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(id) DO UPDATE SET start_ms=excluded.start_ms, title=excluded.title",
        params![id, input.course_id, start_ms, title, created_at],
    )
    .map_err(|e| e.to_string())?;
    Ok(CustomChapterRecord {
        id,
        course_id: input.course_id,
        start_ms,
        title: title.into(),
        created_at,
    })
}

pub fn import_legacy_custom_chapters(
    db: &Connection,
    course_id: &str,
    items: Vec<UpsertCustomChapterInput>,
) -> Result<usize, String> {
    if items.is_empty() {
        return Ok(0);
    }
    ensure_course_exists(db, course_id)?;
    let mut imported = 0usize;
    for mut item in items {
        item.course_id = course_id.to_string();
        if item.title.trim().is_empty() {
            continue;
        }
        let id = safe_note_id(item.id.as_deref());
        let exists: bool = db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM learning_custom_chapters WHERE id=?1)",
                [&id],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        if exists {
            continue;
        }
        item.id = Some(id);
        if upsert_custom_chapter(db, item).is_ok() {
            imported += 1;
        }
    }
    Ok(imported)
}

pub fn delete_custom_chapter(db: &Connection, id: &str) -> Result<(), String> {
    db.execute("DELETE FROM learning_custom_chapters WHERE id=?1", [id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn get_subtitle_translations(
    db: &Connection,
    subtitle_id: &str,
) -> Result<HashMap<String, String>, String> {
    let mut stmt = db
        .prepare(
            "SELECT cue_id, translated_text
             FROM learning_subtitle_translations
             WHERE subtitle_id=?1",
        )
        .map_err(|e| e.to_string())?;
    let mut map = HashMap::new();
    let rows = stmt
        .query_map([subtitle_id], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })
        .map_err(|e| e.to_string())?;
    for row in rows {
        let (cue_id, text) = row.map_err(|e| e.to_string())?;
        map.insert(cue_id, text);
    }
    Ok(map)
}

pub fn save_subtitle_translations(
    db: &mut Connection,
    subtitle_id: &str,
    entries: HashMap<String, String>,
) -> Result<usize, String> {
    if entries.is_empty() {
        return Ok(0);
    }
    let exists: bool = db
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM learning_subtitles WHERE id=?1)",
            [subtitle_id],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    if !exists {
        return Err("字幕记录不存在或已删除".into());
    }
    let tx = db.transaction().map_err(|e| e.to_string())?;
    let now = chrono::Utc::now().to_rfc3339();
    let mut count = 0usize;
    {
        let mut stmt = tx
            .prepare(
                "INSERT INTO learning_subtitle_translations(subtitle_id, cue_id, translated_text, updated_at)
                 VALUES(?1, ?2, ?3, ?4)
                 ON CONFLICT(subtitle_id, cue_id) DO UPDATE SET
                   translated_text=excluded.translated_text,
                   updated_at=excluded.updated_at",
            )
            .map_err(|e| e.to_string())?;
        for (cue_id, text) in entries {
            let trimmed_cue = cue_id.trim();
            let trimmed_text = text.trim();
            if trimmed_cue.is_empty() || trimmed_text.is_empty() {
                continue;
            }
            stmt.execute(params![subtitle_id, trimmed_cue, trimmed_text, now])
                .map_err(|e| e.to_string())?;
            count += 1;
        }
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(count)
}

const FLASHCARD_SELECT: &str = "
    SELECT f.id,
           f.course_id,
           c.media_entry_id,
           CASE WHEN c.id IS NOT NULL THEN COALESCE(NULLIF(c.title_override,''), e.name) ELSE NULL END,
           f.time_ms,
           f.front,
           f.back,
           f.stability,
           f.difficulty,
           f.interval_days,
           f.repetitions,
           f.lapses,
           f.due_at,
           f.last_reviewed_at,
           f.created_at
    FROM learning_flashcards f
    LEFT JOIN learning_courses c ON c.id = f.course_id
    LEFT JOIN media_entries e ON e.id = c.media_entry_id AND e.deleted_at IS NULL
";

fn flashcard_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<FlashcardItem> {
    Ok(FlashcardItem {
        id: r.get(0)?,
        course_id: r.get(1)?,
        media_id: r.get(2)?,
        course_title: r.get(3)?,
        time_ms: r.get(4)?,
        front: r.get(5)?,
        back: r.get(6)?,
        stability: r.get(7)?,
        difficulty: r.get(8)?,
        interval_days: r.get(9)?,
        repetitions: r.get(10)?,
        lapses: r.get(11)?,
        due_at: r.get(12)?,
        last_reviewed_at: r.get(13)?,
        created_at: r.get(14)?,
    })
}

pub fn get_flashcard_stats(
    db: &Connection,
    course_id: Option<&str>,
) -> Result<FlashcardStats, String> {
    let now = now_ms();
    let day_start = now - (now.rem_euclid(86_400_000));
    let (total, due_now, mastered, reviewed_today): (i64, i64, i64, i64) = match course_id {
        Some(cid) => db
            .query_row(
                "SELECT
                   COUNT(*),
                   COALESCE(SUM(CASE WHEN due_at <= ?1 THEN 1 ELSE 0 END), 0),
                   COALESCE(SUM(CASE WHEN interval_days >= 21.0 THEN 1 ELSE 0 END), 0),
                   COALESCE(SUM(CASE WHEN last_reviewed_at IS NOT NULL AND last_reviewed_at >= ?2 THEN 1 ELSE 0 END), 0)
                 FROM learning_flashcards
                 WHERE course_id = ?3",
                params![now, day_start, cid],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .map_err(|e| e.to_string())?,
        None => db
            .query_row(
                "SELECT
                   COUNT(*),
                   COALESCE(SUM(CASE WHEN due_at <= ?1 THEN 1 ELSE 0 END), 0),
                   COALESCE(SUM(CASE WHEN interval_days >= 21.0 THEN 1 ELSE 0 END), 0),
                   COALESCE(SUM(CASE WHEN last_reviewed_at IS NOT NULL AND last_reviewed_at >= ?2 THEN 1 ELSE 0 END), 0)
                 FROM learning_flashcards",
                params![now, day_start],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .map_err(|e| e.to_string())?,
    };
    Ok(FlashcardStats {
        total,
        due_now,
        mastered,
        reviewed_today,
    })
}

pub fn list_flashcards(
    db: &Connection,
    course_id: Option<&str>,
    due_only: bool,
    limit: i64,
) -> Result<Vec<FlashcardItem>, String> {
    let now = now_ms();
    let limit = limit.clamp(1, 500);
    let mut sql = String::from(FLASHCARD_SELECT);
    let mut clauses = Vec::new();
    if course_id.is_some() {
        clauses.push("f.course_id = ?1");
    }
    if due_only {
        clauses.push(if course_id.is_some() {
            "f.due_at <= ?2"
        } else {
            "f.due_at <= ?1"
        });
    }
    if !clauses.is_empty() {
        sql.push_str(" WHERE ");
        sql.push_str(&clauses.join(" AND "));
    }
    sql.push_str(" ORDER BY f.due_at ASC, f.created_at ASC LIMIT ");
    sql.push_str(&limit.to_string());

    let mut stmt = db.prepare(&sql).map_err(|e| e.to_string())?;
    let rows = match (course_id, due_only) {
        (Some(cid), true) => stmt
            .query_map(params![cid, now], flashcard_row)
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>(),
        (Some(cid), false) => stmt
            .query_map(params![cid], flashcard_row)
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>(),
        (None, true) => stmt
            .query_map(params![now], flashcard_row)
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>(),
        (None, false) => stmt
            .query_map([], flashcard_row)
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>(),
    }
    .map_err(|e| e.to_string())?;
    Ok(rows)
}

pub fn create_flashcards(
    db: &mut Connection,
    cards: Vec<NewFlashcardInput>,
) -> Result<usize, String> {
    if cards.is_empty() {
        return Ok(0);
    }
    let tx = db.transaction().map_err(|e| e.to_string())?;
    let now = now_ms();
    let mut created = 0usize;
    for card in cards {
        let front = card.front.trim();
        let back = card.back.trim();
        if front.is_empty() || back.is_empty() {
            continue;
        }
        let valid_course = match card.course_id.as_deref() {
            Some(cid) if !cid.trim().is_empty() => {
                let ok: bool = tx
                    .query_row(
                        "SELECT EXISTS(SELECT 1 FROM learning_courses WHERE id=?1)",
                        [cid],
                        |r| r.get(0),
                    )
                    .map_err(|e| e.to_string())?;
                if ok {
                    Some(cid.to_string())
                } else {
                    None
                }
            }
            _ => None,
        };
        let dup: bool = match valid_course.as_deref() {
            Some(cid) => tx
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM learning_flashcards WHERE course_id=?1 AND front=?2)",
                    params![cid, front],
                    |r| r.get(0),
                )
                .map_err(|e| e.to_string())?,
            None => tx
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM learning_flashcards WHERE course_id IS NULL AND front=?1)",
                    params![front],
                    |r| r.get(0),
                )
                .map_err(|e| e.to_string())?,
        };
        if dup {
            continue;
        }
        let id = Uuid::new_v4().to_string();
        tx.execute(
            "INSERT INTO learning_flashcards(
               id, course_id, time_ms, front, back,
               stability, difficulty, interval_days, repetitions, lapses,
               due_at, last_reviewed_at, created_at
             ) VALUES(?1, ?2, ?3, ?4, ?5, 0.0, 5.0, 0.0, 0, 0, ?6, NULL, ?6)",
            params![
                id,
                valid_course,
                card.time_ms.map(|t| t.max(0)),
                front,
                back,
                now
            ],
        )
        .map_err(|e| e.to_string())?;
        created += 1;
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(created)
}

/// FSRS-inspired memory scheduling transition for `again` | `hard` | `good` | `easy`.
pub fn review_flashcard(db: &Connection, id: &str, grade: &str) -> Result<FlashcardItem, String> {
    let g: i32 = match grade {
        "again" => 1,
        "hard" => 2,
        "good" => 3,
        "easy" => 4,
        _ => return Err(format!("无效的复习评分：{grade}")),
    };
    let current = db
        .query_row(
            &format!("{FLASHCARD_SELECT} WHERE f.id=?1"),
            [id],
            flashcard_row,
        )
        .optional()
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "闪卡不存在或已删除".to_string())?;

    let now = now_ms();
    let day_ms = 86_400_000.0_f64;

    let (new_stability, new_difficulty, new_interval_days, new_reps, new_lapses, due_at) =
        if current.repetitions == 0 {
            match g {
                1 => (0.05, 7.2, 0.0, 0, current.lapses + 1, now + 10 * 60 * 1000),
                2 => (
                    0.5,
                    6.2,
                    0.5,
                    1,
                    current.lapses,
                    now + (0.5 * day_ms) as i64,
                ),
                3 => (
                    1.0,
                    5.0,
                    1.0,
                    1,
                    current.lapses,
                    now + (1.0 * day_ms) as i64,
                ),
                _ => (
                    4.0,
                    3.6,
                    4.0,
                    1,
                    current.lapses,
                    now + (4.0 * day_ms) as i64,
                ),
            }
        } else {
            let prev_s = current.stability.max(0.1);
            let elapsed_days = current
                .last_reviewed_at
                .map(|last| ((now - last).max(0) as f64) / day_ms)
                .unwrap_or(prev_s)
                .max(0.05);
            let retrievability = 1.0 / (1.0 + elapsed_days / (9.0 * prev_s));
            let next_d = (current.difficulty - 0.75 * ((g - 3) as f64)).clamp(1.0, 10.0);
            if g == 1 {
                let s = (prev_s * 0.25).clamp(0.1, 30.0);
                (
                    s,
                    next_d,
                    0.0,
                    current.repetitions,
                    current.lapses + 1,
                    now + 10 * 60 * 1000,
                )
            } else {
                let factor = match g {
                    2 => 1.25,
                    3 => 1.0 + (11.0 - next_d) * 0.24 * (1.15 - 0.45 * retrievability),
                    _ => 1.0 + (11.0 - next_d) * 0.38 * (1.30 - 0.45 * retrievability),
                };
                let s = (prev_s * factor).clamp(0.5, 3650.0);
                let interval = (s * 10.0).round() / 10.0;
                (
                    s,
                    next_d,
                    interval,
                    current.repetitions + 1,
                    current.lapses,
                    now + (interval * day_ms) as i64,
                )
            }
        };

    db.execute(
        "UPDATE learning_flashcards
         SET stability=?1,
             difficulty=?2,
             interval_days=?3,
             repetitions=?4,
             lapses=?5,
             due_at=?6,
             last_reviewed_at=?7
         WHERE id=?8",
        params![
            new_stability,
            new_difficulty,
            new_interval_days,
            new_reps,
            new_lapses,
            due_at,
            now,
            id
        ],
    )
    .map_err(|e| e.to_string())?;

    db.query_row(
        &format!("{FLASHCARD_SELECT} WHERE f.id=?1"),
        [id],
        flashcard_row,
    )
    .map_err(|e| e.to_string())
}

pub fn delete_flashcard(db: &Connection, id: &str) -> Result<(), String> {
    db.execute("DELETE FROM learning_flashcards WHERE id=?1", [id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    fn setup_course_db() -> (tempfile::TempDir, Connection, String) {
        let dir = tempdir().unwrap();
        let db = crate::db::open_database(&dir.path().join("library.db")).unwrap();
        let media_id = Uuid::new_v4().to_string();
        let file_id = Uuid::new_v4().to_string();
        db.execute(
            "INSERT INTO media_entries(id, kind, name, primary_file_id, created_at, updated_at)
             VALUES(?1, 'video', 'UE5 材质蓝图进阶', ?2, '2026-12-26T00:00:00Z', '2026-12-26T00:00:00Z')",
            params![media_id, file_id],
        )
        .unwrap();
        db.execute(
            "INSERT INTO media_files(id, entry_id, role, logical_path, original_name, rel_path, mime_type, file_size, checksum, duration_ms, created_at)
             VALUES(?1, ?2, 'main', 'primary', 'v.mp4', 'media/v.mp4', 'video/mp4', 1024, 'abc', 120000, '2026-12-26T00:00:00Z')",
            params![file_id, media_id],
        )
        .unwrap();
        let course = crate::learning::store::ensure_course(&db, &media_id).unwrap();
        (dir, db, course.id)
    }

    #[test]
    fn persists_study_notes_with_webp_frame_and_passes_learning_file_guard() {
        let (dir, mut db, course_id) = setup_course_db();
        let mut tiny = image::RgbaImage::new(8, 8);
        for px in tiny.pixels_mut() {
            *px = image::Rgba([217, 154, 66, 255]);
        }
        let mut png_bytes = Vec::new();
        image::DynamicImage::ImageRgba8(tiny)
            .write_to(
                &mut std::io::Cursor::new(&mut png_bytes),
                image::ImageFormat::Png,
            )
            .unwrap();
        let data_url = format!("data:image/png;base64,{}", STANDARD.encode(&png_bytes));

        let saved = upsert_study_note(
            &db,
            dir.path(),
            UpsertStudyNoteInput {
                id: Some("legacy-note-1".into()),
                course_id: course_id.clone(),
                time_ms: 42_500,
                kind: "note".into(),
                tag: Some("step".into()),
                text: "连接 Lerp 节点到 BaseColor".into(),
                frame_data_url: Some(data_url),
                created_at: Some(1_700_000_000_000),
            },
        )
        .unwrap();

        assert!(saved.has_frame);
        assert!(saved
            .frame_url
            .as_deref()
            .unwrap()
            .contains("learning-frame/legacy-note-1"));
        let (resolved, mime) = resolve_note_frame_path(&db, dir.path(), "legacy-note-1").unwrap();
        assert_eq!(mime, "image/webp");
        assert!(resolved.is_file());

        // Idempotent legacy import skips existing IDs
        let count = import_legacy_study_notes(
            &mut db,
            dir.path(),
            &course_id,
            vec![UpsertStudyNoteInput {
                id: Some("legacy-note-1".into()),
                course_id: course_id.clone(),
                time_ms: 42_500,
                kind: "note".into(),
                tag: Some("step".into()),
                text: "不应重复导入".into(),
                frame_data_url: None,
                created_at: None,
            }],
        )
        .unwrap();
        assert_eq!(count, 0);
        assert_eq!(list_study_notes(&db, &course_id).unwrap().len(), 1);

        delete_study_note(&db, dir.path(), "legacy-note-1").unwrap();
        assert!(!resolved.exists());
    }

    #[test]
    fn fsrs_flashcards_schedule_intervals_and_deduplicate() {
        let (_dir, mut db, course_id) = setup_course_db();
        let added = create_flashcards(
            &mut db,
            vec![
                NewFlashcardInput {
                    course_id: Some(course_id.clone()),
                    time_ms: Some(15_000),
                    front: "UE ORM 贴图三个通道分别代表什么？".into(),
                    back: "R = Ambient Occlusion, G = Roughness, B = Metallic".into(),
                },
                NewFlashcardInput {
                    course_id: Some(course_id.clone()),
                    time_ms: Some(15_000),
                    front: "UE ORM 贴图三个通道分别代表什么？".into(),
                    back: "重复卡片应自动去重".into(),
                },
            ],
        )
        .unwrap();
        assert_eq!(added, 1);

        let stats_before = get_flashcard_stats(&db, None).unwrap();
        assert_eq!(stats_before.total, 1);
        assert_eq!(stats_before.due_now, 1);

        let due = list_flashcards(&db, None, true, 20).unwrap();
        assert_eq!(due.len(), 1);
        assert_eq!(due[0].course_title.as_deref(), Some("UE5 材质蓝图进阶"));

        let after_good = review_flashcard(&db, &due[0].id, "good").unwrap();
        assert_eq!(after_good.repetitions, 1);
        assert!(after_good.interval_days >= 1.0);

        let after_easy = review_flashcard(&db, &due[0].id, "easy").unwrap();
        assert_eq!(after_easy.repetitions, 2);
        assert!(after_easy.interval_days > after_good.interval_days);

        let after_again = review_flashcard(&db, &due[0].id, "again").unwrap();
        assert_eq!(after_again.lapses, 1);
        assert_eq!(after_again.interval_days, 0.0);
    }
}
