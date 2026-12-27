use crate::state::AppState;
use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    process::Command,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TutorTurnInput {
    pub role: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AskLearningTutorRequest {
    pub expected_library_id: String,
    pub course_id: String,
    pub position_ms: i64,
    pub include_frame: bool,
    pub question: String,
    pub context_text: String,
    #[serde(default)]
    pub history: Vec<TutorTurnInput>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AskLearningTutorReply {
    pub answer: String,
    pub attached_frame_data_url: Option<String>,
    pub model: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubtitleCueToTranslate {
    pub id: String,
    pub text: String,
}

fn resolve_course_video_path(
    db: &Connection,
    base_dir: &Path,
    course_id: &str,
) -> Result<(String, PathBuf), String> {
    let row: Option<(String, String, Option<String>)> = db
        .query_row(
            "SELECT COALESCE(NULLIF(c.title_override,''), e.name),
                    f.rel_path,
                    x.canonical_path
             FROM learning_courses c
             JOIN media_entries e ON e.id = c.media_entry_id
             JOIN media_files f ON f.id = e.primary_file_id
             LEFT JOIN media_external_files x ON x.file_id = f.id
             WHERE c.id = ?1 AND e.deleted_at IS NULL",
            [course_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let (title, rel, ext_opt) = row.ok_or_else(|| "课程或对应视频不存在".to_string())?;
    let path = if let Some(raw) = ext_opt.filter(|s| !s.trim().is_empty()) {
        PathBuf::from(raw)
    } else {
        if rel.trim().is_empty() {
            return Err("托管视频路径缺失".into());
        }
        crate::media::safe_relative(base_dir, &rel)?
    };
    crate::media_access::reject_links(&path)?;
    if !path.is_file() {
        return Err("视频原文件当前离线或不可访问".into());
    }
    Ok((title, path))
}

fn sample_course_frame_jpeg(
    video_path: &Path,
    position_ms: i64,
    resource_dir: Option<&Path>,
) -> Result<String, String> {
    let ffmpeg = crate::runtime::tools::require(resource_dir, "ffmpeg")?;
    let sec = (position_ms.max(0) as f64) / 1000.0;
    let mut cmd = Command::new(&ffmpeg);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let output = cmd
        .args([
            "-nostdin",
            "-v",
            "error",
            "-ss",
            &format!("{sec:.3}"),
            "-i",
            &video_path.to_string_lossy(),
            "-vf",
            "scale='min(960,iw)':-2",
            "-frames:v",
            "1",
            "-q:v",
            "5",
            "-f",
            "image2pipe",
            "-vcodec",
            "mjpeg",
            "-",
        ])
        .output()
        .map_err(|e| format!("截取视频画面失败：{e}"))?;
    if !output.status.success() || output.stdout.is_empty() {
        return Err("当前时间点无法提取视频帧".into());
    }
    Ok(format!(
        "data:image/jpeg;base64,{}",
        STANDARD.encode(&output.stdout)
    ))
}

fn extract_answer_text(raw: &str) -> String {
    if let Ok(parsed) = serde_json::from_str::<Value>(raw) {
        if let Some(s) = parsed
            .get("answer")
            .or_else(|| parsed.get("text"))
            .and_then(Value::as_str)
        {
            if !s.trim().is_empty() {
                return s.trim().to_string();
            }
        }
    }
    raw.trim().to_string()
}

pub async fn ask_tutor(
    app: tauri::AppHandle,
    request: AskLearningTutorRequest,
) -> Result<AskLearningTutorReply, String> {
    use tauri::Manager;
    let question = request.question.trim().to_string();
    if question.is_empty() || question.chars().count() > 2000 {
        return Err("提问内容不能为空且不超过 2000 字".into());
    }
    let req_id = uuid::Uuid::new_v4().to_string();
    let (_lease, cancel) = crate::ai::acquire_request(&req_id)?;

    let state = app.state::<AppState>();
    let resource_dir = app.path().resource_dir().ok();
    let (course_title, video_path) = state
        .with_library_if_id(&request.expected_library_id, |db, base| {
            resolve_course_video_path(db, base, &request.course_id)
        })?
        .ok_or_else(|| "素材库已切换，请刷新后重试".to_string())?;

    let frame_data_url = if request.include_frame {
        let vp = video_path.clone();
        let pos = request.position_ms;
        let res = resource_dir.clone();
        tauri::async_runtime::spawn_blocking(move || {
            sample_course_frame_jpeg(&vp, pos, res.as_deref())
        })
        .await
        .ok()
        .and_then(Result::ok)
    } else {
        None
    };

    let prefs = state.translation_preferences()?;
    let use_vision = frame_data_url.is_some();
    let model = if use_vision {
        prefs.effective_vision_model()
    } else {
        prefs.effective_text_model()
    };

    let system_prompt = "你是资深 Unreal Engine 5 / Blender / DCC 制作导师。请结合课程上下文、多轮对话历史以及（如有）附带的当前教程画面截图，用清晰、接地气的中文解答学员提问。如果画面中包含蓝图节点、材质参数或软件菜单，请直接指出具体节点/参数名称与作用。只输出 JSON：{\"answer\":\"完整中文解答（支持换行与要点列表，不含 HTML）\"}。";

    let mut messages = vec![json!({
        "role": "system",
        "content": system_prompt,
    })];

    for turn in request.history.iter().rev().take(8).rev() {
        let role = if turn.role == "assistant" {
            "assistant"
        } else {
            "user"
        };
        let text: String = turn.text.chars().take(1800).collect();
        if !text.trim().is_empty() {
            if role == "assistant" {
                messages.push(json!({
                    "role": "assistant",
                    "content": json!({ "answer": text }).to_string(),
                }));
            } else {
                messages.push(json!({
                    "role": "user",
                    "content": text,
                }));
            }
        }
    }

    let context_clipped: String = request.context_text.chars().take(12_000).collect();
    let user_prompt_text = format!(
        "课程：{course_title}\n上下文资料：\n{context_clipped}\n\n学员当前提问：{question}"
    );

    if let Some(ref img_url) = frame_data_url {
        messages.push(json!({
            "role": "user",
            "content": [
                { "type": "text", "text": user_prompt_text },
                { "type": "image_url", "image_url": { "url": img_url } }
            ]
        }));
    } else {
        messages.push(json!({
            "role": "user",
            "content": user_prompt_text
        }));
    }

    let body = json!({
        "model": model,
        "stream": false,
        "max_tokens": 4096,
        "response_format": { "type": "json_object" },
        "messages": messages,
    });

    let raw = if use_vision {
        state
            .translation_service
            .course_json_with_usage(&body, prefs.deepseek_monthly_limit, &cancel, 1)
            .await?
            .content?
    } else {
        state
            .translation_service
            .creative_json(&body, prefs.deepseek_monthly_limit, &cancel)
            .await?
    };

    Ok(AskLearningTutorReply {
        answer: extract_answer_text(&raw),
        attached_frame_data_url: frame_data_url,
        model,
    })
}

pub async fn translate_subtitle_cues(
    app: tauri::AppHandle,
    expected_library_id: String,
    subtitle_id: String,
    cues: Vec<SubtitleCueToTranslate>,
) -> Result<HashMap<String, String>, String> {
    use tauri::Manager;
    if cues.is_empty() {
        return Ok(HashMap::new());
    }
    let state = app.state::<AppState>();
    let valid_sub: bool = state
        .with_library_if_id(&expected_library_id, |db, _| {
            db.query_row(
                "SELECT EXISTS(SELECT 1 FROM learning_subtitles WHERE id=?1)",
                [&subtitle_id],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())
        })?
        .ok_or_else(|| "素材库已切换".to_string())?;
    if !valid_sub {
        return Err("字幕记录不存在或已删除".into());
    }

    let req_id = uuid::Uuid::new_v4().to_string();
    let (_lease, cancel) = crate::ai::acquire_request(&req_id)?;
    let prefs = state.translation_preferences()?;

    let batch: Vec<&SubtitleCueToTranslate> = cues.iter().take(60).collect();
    let payload_items: Vec<Value> = batch
        .iter()
        .map(|c| {
            json!({
                "id": c.id,
                "text": c.text.replace('\r', " ").replace('\n', " ").trim()
            })
        })
        .collect();

    let body = json!({
        "model": prefs.effective_text_model(),
        "stream": false,
        "max_tokens": 4096,
        "response_format": { "type": "json_object" },
        "messages": [
            {
                "role": "system",
                "content": "你是 CG / Unreal Engine / Blender 专业课程双语字幕译者。请将输入的字幕数组逐条翻译为自然、准确的简体中文（保留关键节点名与 CG 专业术语）。严格只输出 JSON：{\"translations\":[{\"id\":\"原样返回输入id\",\"zh\":\"中文译文\"}]}，一一对应，不遗漏。"
            },
            {
                "role": "user",
                "content": serde_json::to_string(&payload_items).unwrap_or_else(|_| "[]".into())
            }
        ]
    });

    let raw = state
        .translation_service
        .creative_json(&body, prefs.deepseek_monthly_limit, &cancel)
        .await?;

    let mut out = HashMap::new();
    if let Ok(parsed) = serde_json::from_str::<Value>(&raw) {
        if let Some(arr) = parsed.get("translations").and_then(Value::as_array) {
            for item in arr {
                if let (Some(id), Some(zh)) = (
                    item.get("id").and_then(Value::as_str),
                    item.get("zh")
                        .or_else(|| item.get("text"))
                        .and_then(Value::as_str),
                ) {
                    if !id.trim().is_empty() && !zh.trim().is_empty() {
                        out.insert(id.trim().to_string(), zh.trim().to_string());
                    }
                }
            }
        }
    }

    if out.is_empty() {
        return Err("AI 未返回可解析的字幕翻译结果，请检查在线模型配置后重试".into());
    }

    let to_save = out.clone();
    let _ = state.with_library_mut_if_id(&expected_library_id, |db, _| {
        super::study_store::save_subtitle_translations(db, &subtitle_id, to_save)
    });

    Ok(out)
}
