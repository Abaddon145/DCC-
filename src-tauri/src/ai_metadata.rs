use crate::{
    asset::{
        intelligence_models::{PromptInput, RelationInput},
        models::CoreOrigin,
    },
    state::AppState,
};
use rusqlite::OptionalExtension;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{collections::HashMap, fs, io::Read, path::Path};
use tauri::State;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiImageMetadata {
    pub generator: String,
    pub positive_prompt: String,
    pub negative_prompt: String,
    pub model: String,
    pub sampler: String,
    pub scheduler: String,
    pub steps: Option<u32>,
    pub cfg_scale: Option<f64>,
    pub seed: Option<String>,
    pub size: Option<String>,
    pub loras: Vec<String>,
    pub has_comfy_workflow: bool,
    pub raw_parameters: String,
}

/// Extract `tEXt` and uncompressed `iTXt` chunks from a PNG file without decoding pixel data.
pub fn read_png_text_chunks(path: &Path) -> Result<HashMap<String, String>, String> {
    let mut file = fs::File::open(path).map_err(|e| e.to_string())?;
    let mut sig = [0u8; 8];
    if file.read_exact(&mut sig).is_err() || &sig != b"\x89PNG\r\n\x1a\n" {
        return Ok(HashMap::new());
    }

    let mut out = HashMap::new();
    let mut header = [0u8; 8];
    // Read up to 128 chunks, skipping large IDAT pixel data
    for _ in 0..128 {
        if file.read_exact(&mut header).is_err() {
            break;
        }
        let len = u32::from_be_bytes([header[0], header[1], header[2], header[3]]) as usize;
        let kind = &header[4..8];

        if kind == b"IEND" {
            break;
        }

        if (kind == b"tEXt" || kind == b"iTXt") && len <= 4 * 1024 * 1024 {
            let mut buf = vec![0u8; len];
            if file.read_exact(&mut buf).is_err() {
                break;
            }
            let mut crc = [0u8; 4];
            let _ = file.read_exact(&mut crc);

            if kind == b"tEXt" {
                if let Some(nul) = buf.iter().position(|&b| b == 0) {
                    let key = String::from_utf8_lossy(&buf[..nul]).to_string();
                    let val = decode_latin1_or_utf8(&buf[nul + 1..]);
                    if !key.is_empty() && !val.trim().is_empty() {
                        out.insert(key, val);
                    }
                }
            } else if kind == b"iTXt" {
                // keyword \0 comp_flag(1) comp_method(1) lang \0 translated_kw \0 text
                if let Some(nul1) = buf.iter().position(|&b| b == 0) {
                    let key = String::from_utf8_lossy(&buf[..nul1]).to_string();
                    let rest = &buf[nul1 + 1..];
                    if rest.len() >= 2 && rest[0] == 0 {
                        let after_flags = &rest[2..];
                        if let Some(nul2) = after_flags.iter().position(|&b| b == 0) {
                            let after_lang = &after_flags[nul2 + 1..];
                            if let Some(nul3) = after_lang.iter().position(|&b| b == 0) {
                                let text =
                                    String::from_utf8_lossy(&after_lang[nul3 + 1..]).to_string();
                                if !key.is_empty() && !text.trim().is_empty() {
                                    out.insert(key, text);
                                }
                            }
                        }
                    }
                }
            }
        } else {
            // Seek past chunk data + 4-byte CRC
            use std::io::{Seek, SeekFrom};
            if file.seek(SeekFrom::Current((len as i64) + 4)).is_err() {
                break;
            }
        }
    }
    Ok(out)
}

fn decode_latin1_or_utf8(bytes: &[u8]) -> String {
    match std::str::from_utf8(bytes) {
        Ok(s) => s.to_string(),
        Err(_) => bytes.iter().map(|&b| b as char).collect(),
    }
}

/// Parse Automatic1111 / Forge / SD.Next `parameters` block.
pub fn parse_a1111_parameters(raw: &str) -> Option<AiImageMetadata> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }

    let mut lines: Vec<&str> = trimmed.lines().collect();
    let mut kv_line = "";
    if let Some(&last) = lines.last() {
        if last.contains("Steps:") && (last.contains("Sampler:") || last.contains("Seed:")) {
            kv_line = last;
            lines.pop();
        }
    }

    let joined_above = lines.join("\n");
    let (positive, negative) = if let Some(idx) = joined_above.find("Negative prompt:") {
        (
            joined_above[..idx].trim().to_string(),
            joined_above[idx + "Negative prompt:".len()..]
                .trim()
                .to_string(),
        )
    } else {
        (joined_above.trim().to_string(), String::new())
    };

    if positive.is_empty() && kv_line.is_empty() {
        return None;
    }

    let mut kvs: HashMap<String, String> = HashMap::new();
    for segment in split_top_level_commas(kv_line) {
        if let Some((k, v)) = segment.split_once(':') {
            kvs.insert(
                k.trim().to_ascii_lowercase(),
                v.trim().trim_matches('"').to_string(),
            );
        }
    }

    let loras = extract_inline_loras(&positive);
    Some(AiImageMetadata {
        generator: "Stable Diffusion WebUI / Forge".into(),
        positive_prompt: positive,
        negative_prompt: negative,
        model: kvs
            .get("model")
            .cloned()
            .or_else(|| kvs.get("model hash").cloned())
            .unwrap_or_default(),
        sampler: kvs.get("sampler").cloned().unwrap_or_default(),
        scheduler: kvs.get("schedule type").cloned().unwrap_or_default(),
        steps: kvs.get("steps").and_then(|v| v.parse::<u32>().ok()),
        cfg_scale: kvs.get("cfg scale").and_then(|v| v.parse::<f64>().ok()),
        seed: kvs.get("seed").cloned(),
        size: kvs.get("size").cloned(),
        loras,
        has_comfy_workflow: false,
        raw_parameters: trimmed.to_string(),
    })
}

fn split_top_level_commas(line: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut start = 0usize;
    let mut in_quotes = false;
    let mut paren_depth = 0i32;
    for (i, ch) in line.char_indices() {
        match ch {
            '"' => in_quotes = !in_quotes,
            '(' | '[' | '{' if !in_quotes => paren_depth += 1,
            ')' | ']' | '}' if !in_quotes => paren_depth = (paren_depth - 1).max(0),
            ',' if !in_quotes && paren_depth == 0 => {
                out.push(&line[start..i]);
                start = i + 1;
            }
            _ => {}
        }
    }
    if start < line.len() {
        out.push(&line[start..]);
    }
    out
}

fn extract_inline_loras(prompt: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = prompt;
    while let Some(start) = rest.find("<lora:") {
        let after = &rest[start + 6..];
        if let Some(end) = after.find('>') {
            let inner = &after[..end];
            let name = inner.split(':').next().unwrap_or(inner).trim();
            if !name.is_empty() && !out.iter().any(|x| x == name) {
                out.push(name.to_string());
            }
            rest = &after[end + 1..];
        } else {
            break;
        }
    }
    out
}

/// Parse ComfyUI API `prompt` node graph JSON.
pub fn parse_comfyui_prompt_json(prompt_raw: &str, has_workflow: bool) -> Option<AiImageMetadata> {
    let parsed: Value = serde_json::from_str(prompt_raw).ok()?;
    let nodes = parsed.as_object()?;
    if nodes.is_empty() {
        return None;
    }

    let mut model = String::new();
    let mut sampler = String::new();
    let mut scheduler = String::new();
    let mut steps: Option<u32> = None;
    let mut cfg_scale: Option<f64> = None;
    let mut seed: Option<String> = None;
    let mut size: Option<String> = None;
    let mut loras: Vec<String> = Vec::new();
    let mut pos_node_id: Option<String> = None;
    let mut neg_node_id: Option<String> = None;

    for (_id, node) in nodes {
        let class_type = node
            .get("class_type")
            .and_then(Value::as_str)
            .unwrap_or_default();
        let Some(inputs) = node.get("inputs").and_then(Value::as_object) else {
            continue;
        };

        if model.is_empty() {
            for key in ["ckpt_name", "unet_name", "model_name"] {
                if let Some(val) = inputs.get(key).and_then(Value::as_str) {
                    if !val.trim().is_empty() {
                        model = val.trim().to_string();
                        break;
                    }
                }
            }
        }

        if class_type.contains("LoraLoader") {
            if let Some(lora) = inputs.get("lora_name").and_then(Value::as_str) {
                let clean = lora.trim().to_string();
                if !clean.is_empty() && !loras.contains(&clean) {
                    loras.push(clean);
                }
            }
        }

        if size.is_none() && (class_type.contains("EmptyLatent") || class_type.contains("EmptySD3"))
        {
            if let (Some(w), Some(h)) = (
                inputs.get("width").and_then(Value::as_u64),
                inputs.get("height").and_then(Value::as_u64),
            ) {
                size = Some(format!("{w}x{h}"));
            }
        }

        if class_type.contains("KSampler") || class_type == "SamplerCustom" {
            if seed.is_none() {
                seed = inputs
                    .get("seed")
                    .or_else(|| inputs.get("noise_seed"))
                    .and_then(|v| {
                        v.as_u64()
                            .map(|n| n.to_string())
                            .or_else(|| v.as_i64().map(|n| n.to_string()))
                    });
            }
            if steps.is_none() {
                steps = inputs
                    .get("steps")
                    .and_then(Value::as_u64)
                    .map(|n| n as u32);
            }
            if cfg_scale.is_none() {
                cfg_scale = inputs.get("cfg").and_then(Value::as_f64);
            }
            if sampler.is_empty() {
                if let Some(s) = inputs.get("sampler_name").and_then(Value::as_str) {
                    sampler = s.to_string();
                }
            }
            if scheduler.is_empty() {
                if let Some(s) = inputs.get("scheduler").and_then(Value::as_str) {
                    scheduler = s.to_string();
                }
            }
            if pos_node_id.is_none() {
                pos_node_id = linked_node_id(inputs.get("positive"));
            }
            if neg_node_id.is_none() {
                neg_node_id = linked_node_id(inputs.get("negative"));
            }
        }
    }

    let mut positive_prompt = pos_node_id
        .as_deref()
        .and_then(|id| resolve_comfy_text_node(nodes, id, 0))
        .unwrap_or_default();
    let negative_prompt = neg_node_id
        .as_deref()
        .and_then(|id| resolve_comfy_text_node(nodes, id, 0))
        .unwrap_or_default();

    if positive_prompt.is_empty() {
        for (_id, node) in nodes {
            let ct = node
                .get("class_type")
                .and_then(Value::as_str)
                .unwrap_or_default();
            if ct.contains("CLIPTextEncode") || ct.contains("Prompt") {
                if let Some(t) = node
                    .get("inputs")
                    .and_then(|i| i.get("text").or_else(|| i.get("text_g")))
                    .and_then(Value::as_str)
                {
                    if !t.trim().is_empty() && t.trim() != negative_prompt {
                        positive_prompt = t.trim().to_string();
                        break;
                    }
                }
            }
        }
    }

    if positive_prompt.is_empty() && model.is_empty() && seed.is_none() {
        return None;
    }

    Some(AiImageMetadata {
        generator: "ComfyUI".into(),
        positive_prompt,
        negative_prompt,
        model,
        sampler,
        scheduler,
        steps,
        cfg_scale,
        seed,
        size,
        loras,
        has_comfy_workflow: has_workflow,
        raw_parameters: prompt_raw.to_string(),
    })
}

fn linked_node_id(val: Option<&Value>) -> Option<String> {
    let arr = val?.as_array()?;
    let first = arr.first()?;
    first
        .as_str()
        .map(str::to_string)
        .or_else(|| first.as_u64().map(|n| n.to_string()))
}

fn resolve_comfy_text_node(
    nodes: &serde_json::Map<String, Value>,
    node_id: &str,
    depth: usize,
) -> Option<String> {
    if depth > 6 {
        return None;
    }
    let node = nodes.get(node_id)?;
    let inputs = node.get("inputs")?.as_object()?;
    for key in ["text", "text_g", "prompt", "string"] {
        if let Some(val) = inputs.get(key) {
            if let Some(s) = val.as_str() {
                if !s.trim().is_empty() {
                    return Some(s.trim().to_string());
                }
            } else if let Some(next_id) = linked_node_id(Some(val)) {
                if let Some(resolved) = resolve_comfy_text_node(nodes, &next_id, depth + 1) {
                    return Some(resolved);
                }
            }
        }
    }
    for key in ["conditioning", "conditioning_1", "positive"] {
        if let Some(next_id) = linked_node_id(inputs.get(key)) {
            if let Some(resolved) = resolve_comfy_text_node(nodes, &next_id, depth + 1) {
                return Some(resolved);
            }
        }
    }
    None
}

pub fn sniff_ai_image_metadata(path: &Path) -> Option<AiImageMetadata> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    if ext != "png" {
        return None;
    }
    let chunks = read_png_text_chunks(path).ok()?;
    if chunks.is_empty() {
        return None;
    }

    if let Some(comfy_prompt) = chunks.get("prompt") {
        let has_wf = chunks.contains_key("workflow");
        if let Some(meta) = parse_comfyui_prompt_json(comfy_prompt, has_wf) {
            return Some(meta);
        }
    }

    if let Some(params) = chunks.get("parameters") {
        if let Some(meta) = parse_a1111_parameters(params) {
            return Some(meta);
        }
    }

    if let Some(comment) = chunks.get("Comment").or_else(|| chunks.get("Description")) {
        if let Ok(nai) = serde_json::from_str::<Value>(comment) {
            if let Some(prompt) = nai.get("prompt").and_then(Value::as_str) {
                return Some(AiImageMetadata {
                    generator: "NovelAI".into(),
                    positive_prompt: prompt.trim().to_string(),
                    negative_prompt: nai
                        .get("uc")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .trim()
                        .to_string(),
                    model: String::new(),
                    sampler: nai
                        .get("sampler")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_string(),
                    scheduler: String::new(),
                    steps: nai.get("steps").and_then(Value::as_u64).map(|n| n as u32),
                    cfg_scale: nai.get("scale").and_then(Value::as_f64),
                    seed: nai
                        .get("seed")
                        .and_then(Value::as_u64)
                        .map(|n| n.to_string()),
                    size: None,
                    loras: Vec::new(),
                    has_comfy_workflow: false,
                    raw_parameters: comment.clone(),
                });
            }
        }
        if comment.contains("--v ") || comment.contains("--ar ") || comment.contains("Job ID:") {
            return Some(AiImageMetadata {
                generator: "Midjourney".into(),
                positive_prompt: comment.trim().to_string(),
                negative_prompt: String::new(),
                model: "Midjourney".into(),
                sampler: String::new(),
                scheduler: String::new(),
                steps: None,
                cfg_scale: None,
                seed: None,
                size: None,
                loras: Vec::new(),
                has_comfy_workflow: false,
                raw_parameters: comment.clone(),
            });
        }
    }

    None
}

#[tauri::command]
pub fn inspect_media_ai_metadata(
    state: State<AppState>,
    entry_id: String,
) -> Result<Option<AiImageMetadata>, String> {
    state.with_library(|db, base| {
        let rel: Option<String> = db
            .query_row(
                "SELECT f.rel_path
                 FROM media_entries e
                 JOIN media_files f ON f.id = e.primary_file_id
                 WHERE e.id = ?1 AND e.deleted_at IS NULL",
                [&entry_id],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        let Some(rel) = rel else {
            return Ok(None);
        };
        let path = crate::media::safe_relative(base, &rel)?;
        Ok(sniff_ai_image_metadata(&path))
    })
}

#[tauri::command]
pub fn save_ai_metadata_as_prompt(
    state: State<AppState>,
    expected_library_id: String,
    entry_id: String,
    metadata: AiImageMetadata,
) -> Result<String, String> {
    let outcome = state.with_library_mut_if_id(&expected_library_id, |db, _| {
        let entry_name: String = db
            .query_row(
                "SELECT name FROM media_entries WHERE id=?1 AND deleted_at IS NULL",
                [&entry_id],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "图片条目不存在或已删除".to_string())?;

        let image_core_id = crate::asset::repository::register_origin(
            db,
            &CoreOrigin {
                kind: "media".into(),
                id: entry_id.clone(),
            },
        )?;

        let prompt_asset = crate::asset::prompt::upsert(
            db,
            &PromptInput {
                asset_id: None,
                expected_revision: None,
                name: format!("{entry_name} · Prompt"),
                description: format!("自动提取自 {} 生成图元数据", metadata.generator),
                content: if metadata.positive_prompt.trim().is_empty() {
                    metadata.raw_parameters.clone()
                } else {
                    metadata.positive_prompt.clone()
                },
                model: if metadata.model.trim().is_empty() {
                    metadata.generator.clone()
                } else {
                    metadata.model.clone()
                },
                parameters: json!({
                    "generator": metadata.generator,
                    "negativePrompt": metadata.negative_prompt,
                    "sampler": metadata.sampler,
                    "scheduler": metadata.scheduler,
                    "steps": metadata.steps,
                    "cfgScale": metadata.cfg_scale,
                    "seed": metadata.seed,
                    "size": metadata.size,
                    "loras": metadata.loras,
                    "hasComfyWorkflow": metadata.has_comfy_workflow,
                }),
            },
        )?;

        let _ = crate::asset::relations::create(
            db,
            &RelationInput {
                source_asset_id: image_core_id,
                target_asset_id: prompt_asset.asset.id.clone(),
                relation_type: "generated_from".into(),
            },
        );

        Ok(prompt_asset.asset.id)
    })?;
    outcome.ok_or_else(|| "素材库已切换，未写入旧库".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn build_synthetic_png_with_text(chunks: &[(&str, &str)]) -> Vec<u8> {
        let mut bytes = Vec::from(&b"\x89PNG\r\n\x1a\n"[..]);
        // Minimal 13-byte IHDR
        let ihdr = [0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0];
        bytes.extend_from_slice(&(ihdr.len() as u32).to_be_bytes());
        bytes.extend_from_slice(b"IHDR");
        bytes.extend_from_slice(&ihdr);
        bytes.extend_from_slice(&[0, 0, 0, 0]);

        for (k, v) in chunks {
            let mut payload = Vec::new();
            payload.extend_from_slice(k.as_bytes());
            payload.push(0);
            payload.extend_from_slice(v.as_bytes());
            bytes.extend_from_slice(&(payload.len() as u32).to_be_bytes());
            bytes.extend_from_slice(b"tEXt");
            bytes.extend_from_slice(&payload);
            bytes.extend_from_slice(&[0, 0, 0, 0]);
        }

        bytes.extend_from_slice(&0u32.to_be_bytes());
        bytes.extend_from_slice(b"IEND");
        bytes.extend_from_slice(&[0, 0, 0, 0]);
        bytes
    }

    #[test]
    fn sniffs_a1111_and_comfyui_png_metadata_accurately() {
        let dir = tempfile::tempdir().unwrap();
        let a1111_path = dir.path().join("sd_forge.png");
        let a1111_text = "ancient chinese temple courtyard, mossy stone, <lora:arch_detail_v2:0.8>\nNegative prompt: blurry, watermark, lowres\nSteps: 28, Sampler: DPM++ 2M Karras, CFG scale: 6.5, Seed: 987654321, Size: 1024x1536, Model: juggernautXL_v9";
        fs::write(
            &a1111_path,
            build_synthetic_png_with_text(&[("parameters", a1111_text)]),
        )
        .unwrap();

        let meta = sniff_ai_image_metadata(&a1111_path).unwrap();
        assert!(meta.generator.contains("WebUI"));
        assert!(meta.positive_prompt.contains("ancient chinese temple"));
        assert_eq!(meta.negative_prompt, "blurry, watermark, lowres");
        assert_eq!(meta.steps, Some(28));
        assert_eq!(meta.cfg_scale, Some(6.5));
        assert_eq!(meta.seed.as_deref(), Some("987654321"));
        assert_eq!(meta.model, "juggernautXL_v9");
        assert_eq!(meta.loras, vec!["arch_detail_v2"]);

        let comfy_path = dir.path().join("comfy.png");
        let comfy_json = r#"{
            "3": {"class_type": "KSampler", "inputs": {"seed": 424242, "steps": 25, "cfg": 7.0, "sampler_name": "euler", "scheduler": "normal", "positive": ["6", 0], "negative": ["7", 0]}},
            "4": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": "flux1-dev-fp8.safetensors"}},
            "5": {"class_type": "EmptyLatentImage", "inputs": {"width": 1280, "height": 720}},
            "6": {"class_type": "CLIPTextEncode", "inputs": {"text": "cyberpunk rainy alley, neon reflections"}},
            "7": {"class_type": "CLIPTextEncode", "inputs": {"text": "ugly, deformed"}}
        }"#;
        fs::write(
            &comfy_path,
            build_synthetic_png_with_text(&[("prompt", comfy_json), ("workflow", "{}")]),
        )
        .unwrap();

        let comfy = sniff_ai_image_metadata(&comfy_path).unwrap();
        assert_eq!(comfy.generator, "ComfyUI");
        assert!(comfy.has_comfy_workflow);
        assert_eq!(
            comfy.positive_prompt,
            "cyberpunk rainy alley, neon reflections"
        );
        assert_eq!(comfy.negative_prompt, "ugly, deformed");
        assert_eq!(comfy.model, "flux1-dev-fp8.safetensors");
        assert_eq!(comfy.seed.as_deref(), Some("424242"));
        assert_eq!(comfy.size.as_deref(), Some("1280x720"));
    }
}
