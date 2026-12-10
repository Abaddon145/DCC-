use serde::{Deserialize, Serialize};
use std::collections::HashMap;

pub fn default_content_language() -> String {
    "zh-CN".into()
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct LocalizedAssetText {
    pub name: String,
    pub description: String,
    pub tags: Vec<String>,
    pub license: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Category {
    pub id: String,
    pub name: String,
    pub parent_id: Option<String>,
    pub sort_order: i64,
    pub asset_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct FilterOptions {
    pub tags: Vec<String>,
    pub dcc_tools: Vec<String>,
    pub versions: Vec<String>,
    pub formats: Vec<String>,
    pub licenses: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryMeta {
    pub categories: Vec<Category>,
    pub filters: FilterOptions,
    pub total_assets: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchRequest {
    pub query: String,
    pub category_ids: Vec<String>,
    pub tags: Vec<String>,
    #[serde(default)]
    pub tag_ids: Vec<String>,
    pub dcc_tools: Vec<String>,
    pub versions: Vec<String>,
    pub formats: Vec<String>,
    pub licenses: Vec<String>,
    pub favorite_only: bool,
    pub recent_only: bool,
    #[serde(default)]
    pub health_issue: Option<String>,
    #[serde(default)]
    pub smart_collection_id: Option<String>,
    #[serde(default)]
    pub project_id: Option<String>,
    #[serde(default)]
    pub project_asset_status: Option<String>,
    pub sort: String,
    pub offset: i64,
    pub limit: i64,
    #[serde(default = "default_content_language")]
    pub content_language: String,
}

pub fn default_module_order() -> Vec<String> {
    [
        "library",
        "downloader",
        "browserCapture",
        "imageLibrary",
        "modelLibrary",
        "audioLibrary",
        "videoLibrary",
        "learningLibrary",
        "projects",
        "knowledge",
        "aiAssistant",
        "smartCollections",
        "favorites",
        "recent",
        "tagManager",
        "health",
        "reference",
        "trash",
    ]
    .into_iter()
    .map(str::to_string)
    .collect()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum MediaKind {
    Image,
    Model,
    Audio,
    Video,
}

impl MediaKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Image => "image",
            Self::Model => "model",
            Self::Audio => "audio",
            Self::Video => "video",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaFolder {
    pub id: String,
    pub kind: MediaKind,
    pub parent_id: Option<String>,
    pub name: String,
    pub sort_order: i64,
    pub entry_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaFile {
    pub storage_mode: String,
    pub source_revision: Option<i64>,
    pub id: String,
    pub entry_id: String,
    pub role: String,
    pub logical_path: String,
    pub original_name: String,
    pub mime_type: String,
    pub file_size: i64,
    pub checksum: String,
    pub width: Option<i64>,
    pub height: Option<i64>,
    pub duration_ms: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaEntry {
    pub id: String,
    pub kind: MediaKind,
    pub folder_id: Option<String>,
    pub name: String,
    pub description: String,
    pub author: String,
    pub source_url: String,
    pub license: String,
    pub favorite: bool,
    pub processing_status: String,
    pub processing_message: String,
    pub format: String,
    pub file_size: i64,
    pub tags: Vec<String>,
    pub thumbnail_file_id: Option<String>,
    pub primary_file_id: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaEntryDetail {
    #[serde(flatten)]
    pub entry: MediaEntry,
    pub files: Vec<MediaFile>,
    pub asset_ids: Vec<String>,
    pub project_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkedMediaPreview {
    pub id: String,
    pub kind: MediaKind,
    pub name: String,
    pub original_name: String,
    pub logical_path: String,
    pub primary_file_id: String,
    pub stream_file_id: String,
    pub thumbnail_file_id: Option<String>,
    pub processing_status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaSearchRequest {
    pub kind: MediaKind,
    #[serde(default)]
    pub query: String,
    pub folder_id: Option<String>,
    #[serde(default = "default_true_value")]
    pub include_child_folders: bool,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub formats: Vec<String>,
    #[serde(default)]
    pub favorite_only: bool,
    #[serde(default = "default_sort")]
    pub sort: String,
    #[serde(default)]
    pub offset: i64,
    #[serde(default = "default_media_limit")]
    pub limit: i64,
}

fn default_media_limit() -> i64 {
    80
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaImportRequest {
    pub kind: MediaKind,
    pub paths: Vec<String>,
    pub folder_id: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub favorite: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaImportRow {
    pub path: String,
    pub status: String,
    pub message: String,
    pub entry_id: Option<String>,
    pub duplicate_entry_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaImportReport {
    pub imported: usize,
    pub skipped: usize,
    pub failed: usize,
    pub rows: Vec<MediaImportRow>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MediaBatchUpdate {
    pub ids: Vec<String>,
    pub folder_id: Option<String>,
    #[serde(default)]
    pub clear_folder: bool,
    #[serde(default)]
    pub add_tags: Vec<String>,
    #[serde(default)]
    pub remove_tags: Vec<String>,
    pub favorite: Option<bool>,
}

fn default_theme() -> String {
    "graphite".into()
}
fn default_accent() -> String {
    "#D99A42".into()
}
fn default_density() -> String {
    "comfortable".into()
}
fn default_font_scale() -> f64 {
    1.0
}
fn default_sidebar_width() -> i64 {
    248
}
fn default_detail_width() -> i64 {
    420
}
fn default_true_value() -> bool {
    true
}
fn default_asset_view() -> String {
    "grid".into()
}
fn default_card_size() -> String {
    "medium".into()
}
fn default_cover_fit() -> String {
    "cover".into()
}
fn default_cover_aspect_ratio() -> String {
    "standard".into()
}
fn default_sort() -> String {
    "updated".into()
}
fn default_startup_module() -> String {
    "library".into()
}
fn default_context_pane_widths() -> HashMap<String, i64> {
    [
        ("library", 248),
        ("imageLibrary", 220),
        ("modelLibrary", 260),
        ("audioLibrary", 220),
        ("videoLibrary", 220),
    ]
    .into_iter()
    .map(|(key, value)| (key.into(), value))
    .collect()
}
fn default_collapsed_module_groups() -> Vec<String> {
    vec!["manage".into()]
}

pub fn default_shortcuts() -> HashMap<String, String> {
    [
        ("commandPalette", "Ctrl+P"),
        ("focusSearch", "Ctrl+K"),
        ("addAsset", "Ctrl+N"),
        ("quickAdd", "Ctrl+Shift+N"),
        ("settings", "Ctrl+,"),
        ("toggleSelection", "Ctrl+M"),
        ("selectAll", "Ctrl+A"),
        ("saveAsset", "Ctrl+S"),
        ("deleteSelected", "Delete"),
        ("noteSibling", "Enter"),
        ("noteIndent", "Tab"),
        ("notePromote", "Shift+Tab"),
        ("noteUndo", "Ctrl+Z"),
        ("noteRedo", "Ctrl+Y"),
        ("noteZoomIn", "Ctrl++"),
        ("noteZoomOut", "Ctrl+-"),
        ("noteFind", "Ctrl+F"),
        ("noteGlobalFind", "Ctrl+Shift+F"),
        ("noteScreenshot", "Ctrl+Shift+A"),
        ("noteBold", "Ctrl+B"),
        ("noteItalic", "Ctrl+I"),
        ("noteUnderline", "Ctrl+U"),
        ("noteStrike", "Ctrl+Enter"),
        ("noteLink", "Ctrl+K"),
        ("noteCode", "Alt+L"),
        ("noteHeading1", "Alt+1"),
        ("noteHeading2", "Alt+2"),
        ("noteHeading3", "Alt+3"),
        ("noteParagraph", "Alt+4"),
        ("noteSiblingsHeading1", "Alt+Shift+1"),
        ("noteSiblingsHeading2", "Alt+Shift+2"),
        ("noteSiblingsHeading3", "Alt+Shift+3"),
        ("noteSiblingsParagraph", "Alt+Shift+4"),
    ]
    .into_iter()
    .map(|(key, value)| (key.into(), value.into()))
    .collect()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GlobalPreferences {
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default = "default_accent")]
    pub accent_color: String,
    #[serde(default = "default_density")]
    pub density: String,
    #[serde(default = "default_font_scale")]
    pub font_scale: f64,
    #[serde(default = "default_density")]
    pub toolbar_density: String,
    #[serde(default)]
    pub reduce_motion: bool,
    #[serde(default = "default_sidebar_width")]
    pub sidebar_width: i64,
    #[serde(default = "default_detail_width")]
    pub detail_width: i64,
    #[serde(default = "default_shortcuts")]
    pub shortcuts: HashMap<String, String>,
}

impl Default for GlobalPreferences {
    fn default() -> Self {
        Self {
            theme: default_theme(),
            accent_color: default_accent(),
            density: default_density(),
            font_scale: default_font_scale(),
            toolbar_density: default_density(),
            reduce_motion: false,
            sidebar_width: default_sidebar_width(),
            detail_width: default_detail_width(),
            shortcuts: default_shortcuts(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CardFieldVisibility {
    #[serde(default = "default_true_value")]
    pub category: bool,
    #[serde(default = "default_true_value")]
    pub tags: bool,
    #[serde(default = "default_true_value")]
    pub software: bool,
    #[serde(default = "default_true_value")]
    pub version: bool,
    #[serde(default = "default_true_value")]
    pub format: bool,
    #[serde(default = "default_true_value")]
    pub link_status: bool,
}

impl Default for CardFieldVisibility {
    fn default() -> Self {
        Self {
            category: true,
            tags: true,
            software: true,
            version: true,
            format: true,
            link_status: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryPreferences {
    #[serde(default = "default_module_order")]
    pub module_order: Vec<String>,
    #[serde(default)]
    pub disabled_modules: Vec<String>,
    #[serde(default = "default_startup_module")]
    pub startup_module: String,
    #[serde(default)]
    pub remember_last_context: bool,
    #[serde(default = "default_asset_view")]
    pub asset_view: String,
    #[serde(default = "default_card_size")]
    pub card_size: String,
    #[serde(default = "default_cover_fit")]
    pub cover_fit: String,
    #[serde(default = "default_cover_aspect_ratio")]
    pub cover_aspect_ratio: String,
    #[serde(default)]
    pub card_fields: CardFieldVisibility,
    #[serde(default = "default_sort")]
    pub default_sort: String,
    #[serde(default)]
    pub remember_search: bool,
    #[serde(default = "default_true_value")]
    pub category_tree_expanded: bool,
    #[serde(default = "default_context_pane_widths")]
    pub context_pane_widths: HashMap<String, i64>,
    #[serde(default)]
    pub collapsed_context_panes: Vec<String>,
    #[serde(default = "default_collapsed_module_groups")]
    pub collapsed_module_groups: Vec<String>,
    #[serde(default)]
    pub last_context: Option<serde_json::Value>,
    #[serde(default)]
    pub workspace_contexts: HashMap<String, serde_json::Value>,
    #[serde(default = "default_true_value")]
    pub remember_workspace: bool,
    #[serde(default = "default_analysis_template_id")]
    pub default_analysis_template_id: String,
}

fn default_analysis_template_id() -> String {
    "general".into()
}

impl Default for LibraryPreferences {
    fn default() -> Self {
        Self {
            module_order: default_module_order(),
            disabled_modules: vec![],
            startup_module: default_startup_module(),
            remember_last_context: false,
            asset_view: default_asset_view(),
            card_size: default_card_size(),
            cover_fit: default_cover_fit(),
            cover_aspect_ratio: default_cover_aspect_ratio(),
            card_fields: CardFieldVisibility::default(),
            default_sort: default_sort(),
            remember_search: false,
            category_tree_expanded: true,
            context_pane_widths: default_context_pane_widths(),
            collapsed_context_panes: vec![],
            collapsed_module_groups: default_collapsed_module_groups(),
            last_context: None,
            workspace_contexts: HashMap::new(),
            remember_workspace: true,
            default_analysis_template_id: default_analysis_template_id(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersonalizationState {
    pub global: GlobalPreferences,
    pub library: LibraryPreferences,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SmartCollectionRule {
    pub query: String,
    pub category_ids: Vec<String>,
    pub tag_ids: Vec<String>,
    pub dcc_tools: Vec<String>,
    pub versions: Vec<String>,
    pub formats: Vec<String>,
    pub licenses: Vec<String>,
    pub favorite_only: bool,
    pub recent_only: bool,
    pub health_issue: Option<String>,
    pub sort: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SmartCollectionInput {
    pub id: Option<String>,
    pub name: String,
    pub icon: String,
    pub color: String,
    pub rule: SmartCollectionRule,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SmartCollection {
    pub id: String,
    pub name: String,
    pub icon: String,
    pub color: String,
    pub rule: SmartCollectionRule,
    pub sort_order: i64,
    pub invalid_conditions: Vec<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TagUsage {
    pub id: String,
    pub locale: String,
    pub name: String,
    pub usage_count: i64,
    pub asset_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TagMutationReport {
    pub affected_assets: usize,
    pub removed_tags: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryLocation {
    pub path: String,
    pub name: String,
    pub library_id: String,
    pub available: bool,
    pub is_current: bool,
    pub retained_copy: bool,
    pub size_bytes: u64,
    pub last_opened_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryLocationState {
    pub current: LibraryLocation,
    pub recent: Vec<LibraryLocation>,
    pub startup_warning: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageChangeRequest {
    pub mode: String,
    pub path: String,
    pub name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ParsedShareText {
    pub share_url: String,
    pub extraction_code: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct FabMetadata {
    pub canonical_url: String,
    pub listing_id: String,
    pub category_path: String,
    pub listing_type: String,
    pub suggested_category_path: Vec<String>,
    pub name: String,
    pub description: String,
    pub author: String,
    pub category: String,
    pub tags: Vec<String>,
    pub dcc_tools: Vec<String>,
    pub versions: Vec<String>,
    pub formats: Vec<String>,
    pub license: String,
    pub preview_images: Vec<FabPreviewImage>,
    pub image_warning: Option<String>,
    pub format_warning: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct FabPreviewImage {
    pub source_path: String,
    pub preview_data_url: String,
    pub original_name: String,
    pub remote_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateMatch {
    pub id: String,
    pub name: String,
    pub share_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FabDuplicateMatch {
    pub asset_id: String,
    pub asset_name: String,
    pub category_path: String,
    pub location: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchAssetUpdate {
    pub ids: Vec<String>,
    pub category_id: Option<String>,
    #[serde(default)]
    pub clear_category: bool,
    #[serde(default)]
    pub add_tags: Vec<String>,
    #[serde(default)]
    pub remove_tags: Vec<String>,
    pub favorite: Option<bool>,
    #[serde(default = "default_content_language")]
    pub content_language: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchUpdateReport {
    pub requested: usize,
    pub updated: usize,
    /// True only when every existing asset already had the requested values.
    #[serde(default)]
    pub identical: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveCategoryRequest {
    pub id: String,
    pub target_parent_id: Option<String>,
    pub target_index: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveResult {
    pub moved: usize,
    pub message: String,
    pub undo_token: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UndoMoveResult {
    pub restored: usize,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthCount {
    pub issue: String,
    pub label: String,
    pub count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthSummary {
    pub total_issues: i64,
    pub counts: Vec<HealthCount>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthIssueRequest {
    pub issue: String,
    pub offset: i64,
    pub limit: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkCheckTarget {
    pub id: String,
    pub share_url: String,
    pub normalized_share_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkCheckResult {
    pub asset_id: String,
    pub status: String,
    pub checked_at: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct LinkCheckProgress {
    pub checked: usize,
    pub total: usize,
    pub valid: usize,
    pub invalid: usize,
    pub error: usize,
    pub current_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct LinkCheckReport {
    pub total_assets: usize,
    pub unique_links: usize,
    pub checked_assets: usize,
    pub valid: usize,
    pub invalid: usize,
    pub error: usize,
    pub skipped: usize,
    pub cancelled: bool,
    pub stopped_reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetCard {
    pub id: String,
    pub name: String,
    pub category_name: Option<String>,
    pub tags: Vec<String>,
    pub dcc_tools: Vec<String>,
    pub versions: Vec<String>,
    pub formats: Vec<String>,
    pub favorite: bool,
    pub updated_at: String,
    pub last_viewed_at: Option<String>,
    pub cover_image_id: Option<String>,
    pub cover_media_id: Option<String>,
    pub cover_media_kind: Option<String>,
    pub content_language: String,
    pub language_fallback: bool,
    pub link_check_status: String,
    pub link_checked_at: Option<String>,
    pub link_check_message: String,
    pub has_share_link: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Page<T> {
    pub items: Vec<T>,
    pub total: i64,
    pub offset: i64,
    pub limit: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetImage {
    pub id: String,
    pub original_name: String,
    pub sort_order: i64,
    pub is_cover: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetMedia {
    pub id: String,
    pub asset_id: String,
    pub kind: String,
    pub original_name: String,
    pub mime_type: String,
    pub file_size: i64,
    pub duration_ms: Option<i64>,
    pub pixel_width: Option<i64>,
    pub pixel_height: Option<i64>,
    pub sort_order: i64,
    pub is_cover: bool,
    pub processing_status: String,
    pub processing_message: String,
    pub has_proxy: bool,
    pub has_thumbnail: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetDetail {
    #[serde(flatten)]
    pub card: AssetCard,
    pub description: String,
    pub category_id: Option<String>,
    pub size_bytes: Option<i64>,
    pub author: String,
    pub source_url: String,
    pub fab_listing_id: String,
    pub license: String,
    pub share_url: String,
    pub extraction_code: String,
    pub images: Vec<AssetImage>,
    pub media: Vec<AssetMedia>,
    pub media_library: Vec<LinkedMediaPreview>,
    pub created_at: String,
    pub localizations: HashMap<String, LocalizedAssetText>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub single_import_warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageInput {
    pub id: Option<String>,
    pub source_path: Option<String>,
    #[serde(default)]
    pub original_name: Option<String>,
    pub is_cover: bool,
    pub sort_order: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetInput {
    pub id: Option<String>,
    pub name: String,
    pub description: String,
    pub category_id: Option<String>,
    pub tags: Vec<String>,
    pub dcc_tools: Vec<String>,
    pub versions: Vec<String>,
    pub formats: Vec<String>,
    pub size_bytes: Option<i64>,
    pub author: String,
    pub source_url: String,
    #[serde(default)]
    pub fab_listing_id: Option<String>,
    #[serde(default)]
    pub auto_category_path: Vec<String>,
    pub license: String,
    pub share_url: String,
    pub extraction_code: String,
    pub favorite: bool,
    pub images: Vec<ImageInput>,
    #[serde(default)]
    pub localizations: HashMap<String, LocalizedAssetText>,
    #[serde(default = "default_content_language")]
    pub content_language: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranslationSettings {
    pub provider: String,
    pub baidu_configured: bool,
    pub deepseek_configured: bool,
    #[serde(default)]
    pub vision_configured: bool,
    pub preferences: crate::translation_service::TranslationPreferences,
    pub usage: crate::translation_service::TranslationUsage,
    pub configured: bool,
    pub fab_auto_translate: bool,
    pub content_language: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranslationRequest {
    pub source_language: String,
    pub target_language: String,
    pub fields: LocalizedAssetText,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct FormTranslationCostInput {
    pub localizations: HashMap<String, LocalizedAssetText>,
    pub id: Option<String>,
    pub source_url: String,
    pub complete_bilingual: bool,
    pub auto_translate: Option<bool>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct TranslationCostRequest {
    pub ids: Vec<String>,
    pub form: Option<FormTranslationCostInput>,
}

#[derive(Debug, Clone)]
pub(crate) struct TranslationQuery {
    pub from: String,
    pub to: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TranslationCostRow {
    pub asset_id: Option<String>,
    pub name: String,
    pub pending_fields: Vec<String>,
    pub status: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TranslationCostEstimate {
    pub pending_field_count: usize,
    pub characters: usize,
    pub cache_hits: usize,
    pub tokens_min: u64,
    pub tokens_max: u64,
    pub month: String,
    pub month_used: u64,
    pub month_limit: u64,
    pub would_exceed: bool,
    pub online_requests: usize,
    pub baidu_characters: usize,
    pub rows: Vec<TranslationCostRow>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranslationTermInput {
    pub id: Option<String>,
    pub source_language: String,
    pub target_language: String,
    pub source: String,
    pub target: String,
    pub mode: String,
    #[serde(default)]
    pub case_sensitive: bool,
    #[serde(default = "default_true_value")]
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranslationTerm {
    pub id: String,
    pub source_language: String,
    pub target_language: String,
    pub source: String,
    pub target: String,
    pub mode: String,
    pub case_sensitive: bool,
    pub enabled: bool,
    pub origin: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranslationTermApplication {
    pub field: String,
    pub source: String,
    pub target: String,
    pub mode: String,
    pub origin: String,
    pub count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TranslationTermImportReport {
    pub imported: usize,
    pub updated: usize,
    pub skipped: usize,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TranslationPreview {
    pub fields: LocalizedAssetText,
    pub character_count: usize,
    pub warnings: Vec<String>,
    pub failed_fields: Vec<String>,
    pub applied_terms: Vec<TranslationTermApplication>,
    pub protected_token_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranslationTestResult {
    pub success: bool,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportRowResult {
    pub row: usize,
    pub name: String,
    pub status: String,
    pub messages: Vec<String>,
    #[serde(default)]
    pub suggested_category_path: Option<String>,
    #[serde(default)]
    pub actual_category_path: Option<String>,
    #[serde(default)]
    pub duplicate_asset_id: Option<String>,
    #[serde(default)]
    pub duplicate_source: Option<String>,
    #[serde(default)]
    pub asset_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct BatchTranslationReport {
    pub completed: usize,
    pub pending: usize,
    pub skipped: usize,
    pub rows: Vec<BatchTranslationRow>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchTranslationRow {
    pub asset_id: String,
    pub name: String,
    pub status: String,
    pub messages: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportPreview {
    pub headers: Vec<String>,
    pub suggested_mapping: HashMap<String, String>,
    pub sample: Vec<HashMap<String, String>>,
    pub valid_count: usize,
    pub warning_count: usize,
    pub error_count: usize,
    pub duplicate_count: usize,
    pub rows: Vec<ImportRowResult>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub imported: usize,
    pub skipped: usize,
    pub failed: usize,
    pub rows: Vec<ImportRowResult>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ImportProgress {
    pub current: usize,
    pub total: usize,
    pub imported: usize,
    pub skipped: usize,
    pub failed: usize,
    pub current_name: String,
    pub phase: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetSelection {
    pub ids: Vec<String>,
    pub total: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteRequest {
    #[serde(default)]
    pub asset_ids: Vec<String>,
    pub category_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteResult {
    pub batch_id: String,
    pub label: String,
    pub asset_count: usize,
    pub category_count: usize,
    #[serde(default)]
    pub media_count: usize,
    #[serde(default)]
    pub media_folder_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashBatch {
    pub id: String,
    pub kind: String,
    pub label: String,
    pub asset_count: i64,
    pub category_count: i64,
    pub media_count: i64,
    pub media_folder_count: i64,
    pub created_at: String,
}

#[derive(Debug, Clone)]
pub struct ParsedImportRow {
    pub row: usize,
    pub values: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReferenceBoardSummary {
    pub id: String,
    pub name: String,
    pub background: String,
    pub item_count: i64,
    pub updated_at: String,
    pub last_opened_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReferenceBoardItem {
    pub id: String,
    pub board_id: String,
    pub original_name: String,
    pub pixel_width: i64,
    pub pixel_height: i64,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub rotation: f64,
    pub z_index: i64,
    pub source_asset_id: Option<String>,
    pub source_image_id: Option<String>,
    #[serde(default)]
    pub flip_x: bool,
    #[serde(default)]
    pub flip_y: bool,
    #[serde(default)]
    pub grayscale: bool,
    #[serde(default = "default_reference_opacity")]
    pub opacity: f64,
    #[serde(default)]
    pub locked: bool,
    #[serde(default)]
    pub note: String,
}

fn default_reference_opacity() -> f64 {
    1.0
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReferenceBoardDetail {
    pub id: String,
    pub name: String,
    pub background: String,
    pub view_x: f64,
    pub view_y: f64,
    pub view_scale: f64,
    pub created_at: String,
    pub updated_at: String,
    pub items: Vec<ReferenceBoardItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReferenceBoardItemTransform {
    pub id: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub rotation: f64,
    pub z_index: i64,
    #[serde(default)]
    pub flip_x: Option<bool>,
    #[serde(default)]
    pub flip_y: Option<bool>,
    #[serde(default)]
    pub grayscale: Option<bool>,
    #[serde(default)]
    pub opacity: Option<f64>,
    #[serde(default)]
    pub locked: Option<bool>,
    #[serde(default)]
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReferenceBoardChanges {
    pub board_id: String,
    pub name: Option<String>,
    pub background: Option<String>,
    pub view_x: Option<f64>,
    pub view_y: Option<f64>,
    pub view_scale: Option<f64>,
    #[serde(default)]
    pub items: Vec<ReferenceBoardItemTransform>,
    #[serde(default)]
    pub deleted_ids: Vec<String>,
    #[serde(default)]
    pub restored_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReferencePlacement {
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReferenceImageAddReport {
    pub items: Vec<ReferenceBoardItem>,
    pub skipped: usize,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReferenceExportOptions {
    pub scale: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectInput {
    pub id: Option<String>,
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub project_type: String,
    pub status: String,
    #[serde(default)]
    pub target_tools: Vec<String>,
    #[serde(default)]
    pub versions: Vec<String>,
    pub resolution_width: Option<i64>,
    pub resolution_height: Option<i64>,
    pub frame_rate: Option<f64>,
    pub cover_asset_id: Option<String>,
    #[serde(default)]
    pub cover_media_entry_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSummary {
    pub id: String,
    pub name: String,
    pub description: String,
    pub project_type: String,
    pub status: String,
    pub target_tools: Vec<String>,
    pub versions: Vec<String>,
    pub resolution_width: Option<i64>,
    pub resolution_height: Option<i64>,
    pub frame_rate: Option<f64>,
    pub cover_asset_id: Option<String>,
    pub cover_image_id: Option<String>,
    pub cover_media_entry_id: Option<String>,
    pub cover_media_file_id: Option<String>,
    pub asset_count: i64,
    pub unavailable_asset_count: i64,
    pub task_count: i64,
    pub completed_task_count: i64,
    pub review_task_count: i64,
    pub progress: i64,
    pub main_board_id: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub last_opened_at: Option<String>,
    pub archived_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectUnitInput {
    pub id: Option<String>,
    pub project_id: String,
    pub parent_id: Option<String>,
    pub kind: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub start_frame: Option<i64>,
    pub end_frame: Option<i64>,
    pub resolution_width: Option<i64>,
    pub resolution_height: Option<i64>,
    pub frame_rate: Option<f64>,
    pub sort_order: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectUnit {
    pub id: String,
    pub project_id: String,
    pub parent_id: Option<String>,
    pub kind: String,
    pub name: String,
    pub description: String,
    pub start_frame: Option<i64>,
    pub end_frame: Option<i64>,
    pub resolution_width: Option<i64>,
    pub resolution_height: Option<i64>,
    pub frame_rate: Option<f64>,
    pub video_media_entry_id: Option<String>,
    pub video_stream_file_id: Option<String>,
    pub video_name: Option<String>,
    pub sort_order: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectTaskInput {
    pub id: Option<String>,
    pub project_id: String,
    pub unit_id: Option<String>,
    pub title: String,
    #[serde(default)]
    pub description: String,
    pub status: String,
    pub priority: String,
    pub due_date: Option<String>,
    pub sort_order: Option<i64>,
    #[serde(default)]
    pub asset_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectTask {
    pub id: String,
    pub project_id: String,
    pub unit_id: Option<String>,
    pub title: String,
    pub description: String,
    pub status: String,
    pub priority: String,
    pub due_date: Option<String>,
    pub sort_order: i64,
    pub asset_ids: Vec<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectAssetLink {
    pub asset_id: String,
    pub name: String,
    pub cover_image_id: Option<String>,
    pub category_name: Option<String>,
    pub status: String,
    pub purpose: String,
    pub note: String,
    pub unit_ids: Vec<String>,
    pub unavailable: bool,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectAssetUpdate {
    pub project_id: String,
    pub asset_ids: Vec<String>,
    pub status: Option<String>,
    pub purpose: Option<String>,
    pub note: Option<String>,
    pub unit_ids: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectBoardLink {
    pub board_id: String,
    pub name: String,
    pub is_main: bool,
    pub sort_order: i64,
    pub item_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectPathInput {
    pub id: Option<String>,
    pub project_id: String,
    pub kind: String,
    pub label: String,
    pub path: String,
    pub path_type: String,
    pub sort_order: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectPathShortcut {
    pub id: String,
    pub project_id: String,
    pub kind: String,
    pub label: String,
    pub path: String,
    pub path_type: String,
    pub sort_order: i64,
    pub available: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectPathCheck {
    pub id: String,
    pub available: bool,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreativeProject {
    #[serde(flatten)]
    pub summary: ProjectSummary,
    pub units: Vec<ProjectUnit>,
    pub tasks: Vec<ProjectTask>,
    pub assets: Vec<ProjectAssetLink>,
    pub media: Vec<MediaEntry>,
    pub boards: Vec<ProjectBoardLink>,
    pub paths: Vec<ProjectPathShortcut>,
}
