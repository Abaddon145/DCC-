use super::{models::*, repository, scanner, service};
use crate::state::AppState;
use tauri::{Manager, State};
fn uuid(id: &str) -> Result<(), String> {
    uuid::Uuid::parse_str(id)
        .map(|_| ())
        .map_err(|_| "资产或文件标识无效".into())
}
fn current<T>(result: Result<Option<T>, String>) -> Result<T, String> {
    result?.ok_or("素材库已切换，未读取或修改旧库".into())
}
#[tauri::command]
pub fn upsert_shot_asset(
    state: State<AppState>,
    expected_library_id: String,
    input: super::intelligence_models::ShotInput,
) -> Result<super::intelligence_models::ShotAsset, String> {
    current(state.with_library_mut_if_id(&expected_library_id, |db, _| {
        super::shot::upsert(db, &input)
    }))
}
#[tauri::command]
pub fn get_shot_asset(
    state: State<AppState>,
    expected_library_id: String,
    asset_id: String,
) -> Result<super::intelligence_models::ShotAsset, String> {
    uuid(&asset_id)?;
    current(state.with_library_if_id(&expected_library_id, |db, _| {
        super::shot::get(db, &asset_id)
    }))
}
#[tauri::command]
pub fn list_project_shot_assets(
    state: State<AppState>,
    expected_library_id: String,
    project_id: String,
    offset: usize,
    limit: usize,
) -> Result<Page<super::intelligence_models::ShotAsset>, String> {
    uuid(&project_id)?;
    current(state.with_library_if_id(&expected_library_id, |db, _| {
        super::shot::list(db, &project_id, offset, limit)
    }))
}
#[tauri::command]
pub fn upsert_prompt_asset(
    state: State<AppState>,
    expected_library_id: String,
    input: super::intelligence_models::PromptInput,
) -> Result<super::intelligence_models::PromptAsset, String> {
    current(state.with_library_mut_if_id(&expected_library_id, |db, _| {
        super::prompt::upsert(db, &input)
    }))
}
#[tauri::command]
pub fn get_prompt_asset(
    state: State<AppState>,
    expected_library_id: String,
    asset_id: String,
) -> Result<super::intelligence_models::PromptAsset, String> {
    uuid(&asset_id)?;
    current(state.with_library_if_id(&expected_library_id, |db, _| {
        super::prompt::get(db, &asset_id)
    }))
}
#[tauri::command]
pub fn trash_text_assets(
    state: State<AppState>,
    expected_library_id: String,
    asset_ids: Vec<String>,
) -> Result<crate::models::DeleteResult, String> {
    current(state.with_library_mut_if_id(&expected_library_id, |db, _| {
        super::entities::trash(db, &asset_ids)
    }))
}
#[tauri::command]
pub async fn prepare_asset_analysis(
    app: tauri::AppHandle,
    expected_library_id: String,
    asset_id: String,
    mode: super::intelligence_models::AnalysisMode,
) -> Result<super::intelligence_models::AnalysisInputPreview, String> {
    uuid(&asset_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let prefs = state.translation_preferences()?;
        let active_model = if mode == super::intelligence_models::AnalysisMode::Visual {
            prefs.effective_vision_model()
        } else {
            prefs.effective_text_model()
        };
        let base =
            current(state.with_library_if_id(&expected_library_id, |_, base| Ok(base.to_owned())))?;
        let db = crate::tasks::open_media_worker_connection(&base.join("library.db"))?;
        let resource = app.path().resource_dir().ok();
        let stop =
            || state.active_library_id().ok().as_deref() != Some(expected_library_id.as_str());
        let preview = crate::ai::analyzer::prepare_with_model(
            &db,
            &base,
            resource.as_deref(),
            &asset_id,
            mode,
            Some(&active_model),
            &stop,
        )?;
        if stop() {
            return Err("素材库已切换，请在当前库重新预览".into());
        }
        Ok(preview)
    })
    .await
    .map_err(|_| "分析资料准备中断，请重试".to_string())?
}
#[tauri::command]
pub async fn get_asset_analysis(
    app: tauri::AppHandle,
    expected_library_id: String,
    asset_id: String,
    analysis_id: Option<String>,
) -> Result<Option<super::intelligence_models::AssetAnalysis>, String> {
    uuid(&asset_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let prefs = state.translation_preferences()?;
        let text_model = prefs.effective_text_model();
        let vision_model = prefs.effective_vision_model();
        let base =
            current(state.with_library_if_id(&expected_library_id, |_, base| Ok(base.to_owned())))?;
        let db = crate::tasks::open_media_worker_connection(&base.join("library.db"))?;
        let stop =
            || state.active_library_id().ok().as_deref() != Some(expected_library_id.as_str());
        let result = super::analysis::get_checked_for_models(
            &db,
            &base,
            &asset_id,
            analysis_id.as_deref(),
            Some((&text_model, &vision_model)),
            &stop,
        )?;
        if stop() {
            return Err("素材库已切换，未返回旧库分析".into());
        }
        Ok(result)
    })
    .await
    .map_err(|_| "分析核验中断，请重试".to_string())?
}
#[tauri::command]
pub fn apply_asset_analysis_tags(
    state: State<AppState>,
    expected_library_id: String,
    asset_id: String,
    analysis_id: String,
    locale: String,
    selected: Vec<String>,
) -> Result<(), String> {
    uuid(&asset_id)?;
    uuid(&analysis_id)?;
    current(state.with_library_mut_if_id(&expected_library_id, |db, _| {
        super::analysis::apply_keywords(db, &asset_id, &analysis_id, &locale, &selected)
    }))
}
#[tauri::command]
pub fn apply_asset_analysis_description(
    state: State<AppState>,
    expected_library_id: String,
    asset_id: String,
    analysis_id: String,
    locale: String,
) -> Result<(), String> {
    uuid(&asset_id)?;
    uuid(&analysis_id)?;
    current(state.with_library_mut_if_id(&expected_library_id, |db, _| {
        super::analysis::apply_description(db, &asset_id, &analysis_id, &locale)
    }))
}
#[tauri::command]
pub fn create_asset_relation(
    state: State<AppState>,
    expected_library_id: String,
    input: super::intelligence_models::RelationInput,
) -> Result<super::intelligence_models::AssetRelation, String> {
    current(state.with_library_if_id(&expected_library_id, |db, _| {
        super::relations::create(db, &input)
    }))
}
#[tauri::command]
pub fn delete_asset_relation(
    state: State<AppState>,
    expected_library_id: String,
    asset_id: String,
    relation_id: String,
) -> Result<(), String> {
    current(state.with_library_if_id(&expected_library_id, |db, _| {
        super::relations::delete(db, &asset_id, &relation_id)
    }))
}
#[tauri::command]
pub fn get_asset_graph(
    state: State<AppState>,
    expected_library_id: String,
    request: super::intelligence_models::GraphRequest,
) -> Result<super::intelligence_models::AssetGraph, String> {
    current(state.with_library_if_id(&expected_library_id, |db, _| {
        super::relations::graph(db, &request)
    }))
}
#[tauri::command]
pub fn search_core_assets(
    state: State<AppState>,
    expected_library_id: String,
    request: CoreSearchRequest,
) -> Result<Page<Asset>, String> {
    current(state.with_library_if_id(&expected_library_id, |db, _| {
        repository::search(db, &request)
    }))
}
#[tauri::command]
pub fn get_semantic_search_status(
    state: State<AppState>,
    expected_library_id: String,
    locale: String,
) -> Result<crate::search::semantic::SemanticSearchStatus, String> {
    let prefs = state.translation_preferences()?;
    let model = prefs.effective_embedding_model();
    current(state.with_library_if_id(&expected_library_id, |db, _| {
        crate::search::semantic::status(db, model.as_deref(), &locale)
    }))
}
#[tauri::command]
pub async fn index_asset_embeddings(
    app: tauri::AppHandle,
    expected_library_id: String,
    locale: String,
    batch_size: Option<usize>,
) -> Result<crate::search::semantic::EmbeddingIndexReport, String> {
    let state = app.state::<AppState>();
    let prefs = state.translation_preferences()?;
    let model = prefs
        .effective_embedding_model()
        .ok_or("请先在设置中心 → 在线服务 → 多模型路由中填写语义向量模型 ID")?;
    let limit = prefs.deepseek_monthly_limit;
    let cap = batch_size.unwrap_or(48).clamp(1, 160);
    let pending = current(state.with_library_if_id(&expected_library_id, |db, _| {
        crate::ai::embedding::pending_embedding_assets(db, &model, &locale, cap)
    }))?;
    let mut indexed = 0usize;
    for chunk in pending.chunks(16) {
        if state.active_library_id().ok().as_deref() != Some(expected_library_id.as_str()) {
            return Err("向量索引期间素材库已切换，已停止写入".into());
        }
        let texts: Vec<String> = chunk.iter().map(|(_, text, _)| text.clone()).collect();
        let (used_model, vectors) = state.translation_service.embed_texts(&texts, limit).await?;
        current(state.with_library_mut_if_id(&expected_library_id, |db, _| {
            let tx = db.transaction().map_err(|e| e.to_string())?;
            for ((asset_id, _, fp), vec) in chunk.iter().zip(vectors.into_iter()) {
                if crate::ai::embedding::store(
                    &tx,
                    &crate::ai::embedding::EmbeddingInput {
                        asset_id: asset_id.clone(),
                        vector: vec,
                        model: used_model.clone(),
                        input_fingerprint: fp.clone(),
                    },
                )
                .is_ok()
                {
                    indexed += 1;
                }
            }
            tx.commit().map_err(|e| e.to_string())
        }))?;
    }
    let st = current(state.with_library_if_id(&expected_library_id, |db, _| {
        crate::search::semantic::status(db, Some(&model), &locale)
    }))?;
    Ok(crate::search::semantic::EmbeddingIndexReport {
        model,
        indexed,
        remaining: st.total_assets.saturating_sub(st.indexed_assets),
        total_assets: st.total_assets,
    })
}
#[tauri::command]
pub async fn semantic_search_core_assets(
    app: tauri::AppHandle,
    expected_library_id: String,
    request: CoreSearchRequest,
) -> Result<Page<Asset>, String> {
    let state = app.state::<AppState>();
    if request.query.trim().is_empty() {
        return current(state.with_library_if_id(&expected_library_id, |db, _| {
            repository::search(db, &request)
        }));
    }
    let prefs = state.translation_preferences()?;
    let Some(model) = prefs.effective_embedding_model() else {
        return current(state.with_library_if_id(&expected_library_id, |db, _| {
            repository::search(db, &request)
        }));
    };
    let (_, vectors) = state
        .translation_service
        .embed_texts(
            &[request.query.trim().to_string()],
            prefs.deepseek_monthly_limit,
        )
        .await?;
    let Some(query_vec) = vectors.into_iter().next() else {
        return Err("查询向量生成失败".into());
    };
    current(state.with_library_if_id(&expected_library_id, |db, _| {
        crate::search::semantic::hybrid_search(db, &request, &query_vec, &model)
    }))
}
#[tauri::command]
pub fn get_core_asset(
    state: State<AppState>,
    expected_library_id: String,
    asset_id: String,
    locale: String,
) -> Result<CoreAssetDetail, String> {
    uuid(&asset_id)?;
    let mut detail = current(state.with_library_if_id(&expected_library_id, |db, base| {
        repository::get(db, base, &asset_id, &locale)
    }))?;
    let ids = [asset_id.as_str(), detail.asset.origin.id.as_str()];
    detail.processing_history = state
        .tasks
        .history_for_ids(&expected_library_id, &ids, 40)?;
    Ok(detail)
}
#[tauri::command]
pub fn get_asset_scan_page(
    state: State<AppState>,
    expected_library_id: String,
    task_id: String,
    offset: usize,
    limit: usize,
) -> Result<Page<ScanRow>, String> {
    uuid(&task_id)?;
    let task = state.tasks.get(&task_id)?;
    if task.library_id != expected_library_id
        || !matches!(task.payload, crate::tasks::TaskRequest::AssetScan { .. })
        || !matches!(task.status.as_str(), "completed" | "stopped")
    {
        return Err("扫描任务不属于当前库或尚未完成".into());
    }
    current(state.with_library_if_id(&expected_library_id, |db, base| {
        let mut page = scanner::read_page(&scanner::manifest_path(base, &task_id)?, offset, limit)?;
        for row in &mut page.items {
            service::mark_scan_duplicate(db, row)?;
        }
        Ok(page)
    }))
}
#[tauri::command]
pub fn set_core_asset_tags(
    state: State<AppState>,
    expected_library_id: String,
    asset_id: String,
    locale: String,
    tags: Vec<String>,
) -> Result<(), String> {
    uuid(&asset_id)?;
    current(state.with_library_mut_if_id(&expected_library_id, |db, _| {
        service::set_tags(db, &asset_id, &locale, &tags)
    }))
}
#[tauri::command]
pub fn set_core_tag_color(
    state: State<AppState>,
    expected_library_id: String,
    tag_id: String,
    color: String,
) -> Result<(), String> {
    uuid(&tag_id)?;
    current(state.with_library_if_id(&expected_library_id, |db, _| {
        service::set_tag_color(db, &tag_id, &color)
    }))
}
#[tauri::command]
pub fn link_core_asset_project(
    state: State<AppState>,
    expected_library_id: String,
    asset_id: String,
    project_id: String,
    link: bool,
) -> Result<(), String> {
    uuid(&asset_id)?;
    uuid(&project_id)?;
    current(state.with_library_mut_if_id(&expected_library_id, |db, _| {
        service::link_project(db, &asset_id, &project_id, link)
    }))
}
#[tauri::command]
pub fn attach_core_asset_file(
    state: State<AppState>,
    expected_library_id: String,
    asset_id: String,
    source: SourceFileRef,
) -> Result<AssetFile, String> {
    uuid(&asset_id)?;
    uuid(&source.id)?;
    current(state.with_library_if_id(&expected_library_id, |db, base| {
        service::attach_file(db, base, &asset_id, &source)
    }))
}
#[tauri::command]
pub fn create_core_asset_version(
    state: State<AppState>,
    expected_library_id: String,
    input: CoreVersionInput,
) -> Result<AssetVersion, String> {
    uuid(&input.asset_id)?;
    uuid(&input.file_id)?;
    current(state.with_library_if_id(&expected_library_id, |db, base| {
        service::create_version(db, base, &input)
    }))
}
#[tauri::command]
pub fn delete_core_asset_version(
    state: State<AppState>,
    expected_library_id: String,
    version_id: String,
) -> Result<(), String> {
    uuid(&version_id)?;
    current(state.with_library_if_id(&expected_library_id, |db, _| {
        service::delete_version(db, &version_id)
    }))
}
#[tauri::command]
pub fn add_core_asset_source(
    state: State<AppState>,
    expected_library_id: String,
    input: CoreSourceInput,
) -> Result<AssetSource, String> {
    uuid(&input.asset_id)?;
    current(state.with_library_if_id(&expected_library_id, |db, _| {
        service::add_source(db, &input)
    }))
}
#[tauri::command]
pub fn remove_core_asset_source(
    state: State<AppState>,
    expected_library_id: String,
    asset_id: String,
    source_id: String,
) -> Result<(), String> {
    uuid(&asset_id)?;
    uuid(&source_id)?;
    current(state.with_library_if_id(&expected_library_id, |db, _| {
        service::remove_source(db, &asset_id, &source_id)
    }))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn scoped_command_rejects_switched_library() {
        assert!(current::<()>(Ok(None)).is_err());
        assert!(uuid("../bad").is_err());
        assert!(crate::tasks::TaskRegistry::json_references(
            &serde_json::json!({"rows":[{"assetId":"a"}]}),
            &["a"]
        ));
        assert!(!crate::tasks::TaskRegistry::json_references(
            &serde_json::json!({"url":"https://example/a"}),
            &["a"]
        ));
    }
}
