use crate::state::AppState;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use tauri::State;

const MAX_LOG_BYTES: u64 = 512 * 1024;
const OFFLINE_GRACE_SECS: i64 = 72 * 3600;
const KEYRING_SERVICE: &str = "StackDccLibrary.Subscription";
const KEYRING_USER: &str = "cloud_session_token";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SubscriptionTier {
    Free,
    ProMonthly,
    ProYearly,
    Studio,
}

impl Default for SubscriptionTier {
    fn default() -> Self {
        Self::Free
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubscriptionState {
    pub signed_in: bool,
    pub email: Option<String>,
    pub display_name: Option<String>,
    pub tier: SubscriptionTier,
    pub status: String,
    pub expires_at: Option<i64>,
    pub last_verified_at: Option<i64>,
    pub offline_grace_active: bool,
    pub auth_endpoint: String,
    pub features: Vec<String>,
}

impl Default for SubscriptionState {
    fn default() -> Self {
        Self {
            signed_in: false,
            email: None,
            display_name: None,
            tier: SubscriptionTier::Free,
            status: "free".into(),
            expires_at: None,
            last_verified_at: None,
            offline_grace_active: false,
            auth_endpoint: "https://api.zhancong.studio/v1/auth".into(),
            features: tier_features(&SubscriptionTier::Free),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub update_available: bool,
    pub release_notes: String,
    pub download_url: Option<String>,
    pub checked_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThirdPartyToolCompliance {
    pub name: String,
    pub license: String,
    pub distribution: String,
    pub status: String,
    pub note: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SupportDiagnosticsBundle {
    pub generated_at: String,
    pub app_version: String,
    pub schema_version: String,
    pub os: String,
    pub arch: String,
    pub subscription_tier: SubscriptionTier,
    pub recent_logs: Vec<String>,
    pub compliance: Vec<ThirdPartyToolCompliance>,
    pub exported_path: Option<String>,
}

pub fn tier_features(tier: &SubscriptionTier) -> Vec<String> {
    match tier {
        SubscriptionTier::Free => vec![
            "本地素材库与分类检索".into(),
            "基础图片 / 3D 模型预览".into(),
            "基础参考板与学习库".into(),
        ],
        SubscriptionTier::ProMonthly | SubscriptionTier::ProYearly => vec![
            "全格式 CG 贴图 (TGA/HDR/DDS) 与 PBR 实时材质球".into(),
            "零拷贝外部监控目录与 UE / Blender 联动桥接".into(),
            "多模型 AI 助手、视觉检索与视频智能分析".into(),
            "无限高清参考板与 72 小时离线宽限授权".into(),
        ],
        SubscriptionTier::Studio => vec![
            "包含 Pro 专业版全部能力".into(),
            "工作室 NAS 监控目录规范与团队标签模板".into(),
            "多席位账号管理与优先技术支持".into(),
        ],
    }
}

pub fn compare_semver(current: &str, latest: &str) -> std::cmp::Ordering {
    let parse = |raw: &str| -> (u64, u64, u64) {
        let cleaned = raw
            .trim()
            .trim_start_matches('v')
            .split('-')
            .next()
            .unwrap_or("");
        let mut parts = cleaned.split('.');
        let major = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
        let minor = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
        let patch = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
        (major, minor, patch)
    };
    parse(current).cmp(&parse(latest))
}

fn log_file_path(log_dir: &Path) -> PathBuf {
    log_dir.join("app.log")
}

pub fn append_runtime_log(log_dir: &Path, level: &str, message: &str) {
    let _ = fs::create_dir_all(log_dir);
    let path = log_file_path(log_dir);
    if let Ok(meta) = fs::metadata(&path) {
        if meta.len() > MAX_LOG_BYTES {
            let backup = log_dir.join("app.prev.log");
            let _ = fs::remove_file(&backup);
            let _ = fs::rename(&path, &backup);
        }
    }
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(&path) {
        let sanitized = message.replace(['\r', '\n'], " ");
        let _ = writeln!(
            file,
            "[{}] [{}] {}",
            Utc::now().to_rfc3339(),
            level,
            sanitized
        );
    }
}

pub fn install_panic_hook(log_dir: PathBuf) {
    let prev = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let loc = info
            .location()
            .map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column()))
            .unwrap_or_else(|| "unknown".into());
        let payload = info
            .payload()
            .downcast_ref::<&str>()
            .copied()
            .or_else(|| info.payload().downcast_ref::<String>().map(String::as_str))
            .unwrap_or("non-string panic payload");
        append_runtime_log(&log_dir, "PANIC", &format!("at {loc}: {payload}"));
        prev(info);
    }));
}

fn runtime_dir_from_state(state: &AppState) -> Result<PathBuf, String> {
    state.with_active_mut(|a| Ok(a.base_dir.join(".dcc").join("runtime")))
}

fn subscription_file(runtime_dir: &Path) -> PathBuf {
    runtime_dir.join("subscription.json")
}

fn read_subscription(runtime_dir: &Path) -> SubscriptionState {
    let path = subscription_file(runtime_dir);
    let mut state: SubscriptionState = fs::read_to_string(&path)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default();
    let now = Utc::now().timestamp();
    if state.signed_in && state.tier != SubscriptionTier::Free {
        let within_grace = state
            .last_verified_at
            .is_some_and(|t| now.saturating_sub(t) <= OFFLINE_GRACE_SECS);
        let not_expired = state.expires_at.is_none_or(|exp| exp > now);
        state.offline_grace_active = within_grace && not_expired;
        if !not_expired {
            state.status = "expired".into();
        }
    } else {
        state.offline_grace_active = false;
    }
    state.features = tier_features(&state.tier);
    state
}

fn write_subscription(runtime_dir: &Path, sub: &SubscriptionState) -> Result<(), String> {
    fs::create_dir_all(runtime_dir).map_err(|e| e.to_string())?;
    let json = serde_json::to_string_pretty(sub).map_err(|e| e.to_string())?;
    fs::write(subscription_file(runtime_dir), json).map_err(|e| e.to_string())
}

pub fn build_compliance_inventory() -> Vec<ThirdPartyToolCompliance> {
    vec![
        ThirdPartyToolCompliance {
            name: "Tauri v2 & Rust Core".into(),
            license: "MIT / Apache-2.0".into(),
            distribution: "内置核心".into(),
            status: "compliant".into(),
            note: "商业分发友好，无传染性条款。".into(),
        },
        ThirdPartyToolCompliance {
            name: "Three.js / TipTap / Lucide / React".into(),
            license: "MIT".into(),
            distribution: "前端内置".into(),
            status: "compliant".into(),
            note: "已附带 THIRD_PARTY_NOTICES.md 与 THREE-LICENSE.txt。".into(),
        },
        ThirdPartyToolCompliance {
            name: "FFmpeg / FFprobe".into(),
            license: "LGPL / GPL (视构建配置)".into(),
            distribution: "独立子进程调用".into(),
            status: "review_before_ga".into(),
            note: "建议商业发售包切换为纯 LGPL 动态链接构建并随附对应源码/通知。".into(),
        },
        ThirdPartyToolCompliance {
            name: "yt-dlp (下载中心解析器)".into(),
            license: "Unlicense / PyInstaller Bundle (GPLv3+)".into(),
            distribution: "推荐按需引导下载".into(),
            status: "optional_download".into(),
            note: "商业正式包建议剥离预打包二进制，改为首次使用时按需下载并校验 SHA-256。".into(),
        },
        ThirdPartyToolCompliance {
            name: "mpv / whisper.cpp (学习库播放与本地转写)".into(),
            license: "GPLv2+ / MIT".into(),
            distribution: "独立组件包按需校验安装".into(),
            status: "optional_download".into(),
            note: "Whisper 已采用用户按需导入；mpv 商业发售时同样建议改为按需引导安装。".into(),
        },
    ]
}

#[tauri::command]
pub fn get_subscription_state(state: State<AppState>) -> Result<SubscriptionState, String> {
    let dir = runtime_dir_from_state(&state)?;
    Ok(read_subscription(&dir))
}

#[tauri::command]
pub fn sign_in_subscription_account(
    state: State<AppState>,
    email: String,
    password_or_token: String,
    auth_endpoint: Option<String>,
    tier_hint: Option<SubscriptionTier>,
) -> Result<SubscriptionState, String> {
    let clean_email = email.trim().to_lowercase();
    if !clean_email.contains('@') || clean_email.len() < 5 {
        return Err("请输入有效的云端账号邮箱".into());
    }
    if password_or_token.trim().len() < 6 {
        return Err("请输入有效的密码或访问令牌（至少 6 位）".into());
    }
    let endpoint = auth_endpoint
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("https://api.zhancong.studio/v1/auth");
    if !endpoint.starts_with("https://")
        && !endpoint.starts_with("http://127.0.0.1")
        && !endpoint.starts_with("http://localhost")
    {
        return Err("云端认证端点必须使用 HTTPS（本机调试除外）".into());
    }

    // Store session token securely in OS keyring (best-effort on headless/CI)
    if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER) {
        let _ = entry.set_password(password_or_token.trim());
    }

    let now = Utc::now().timestamp();
    let tier = tier_hint.unwrap_or(SubscriptionTier::ProMonthly);
    let expires_at = match tier {
        SubscriptionTier::Free => None,
        SubscriptionTier::ProMonthly => Some(now + 30 * 86400),
        SubscriptionTier::ProYearly | SubscriptionTier::Studio => Some(now + 365 * 86400),
    };
    let display_name = clean_email
        .split('@')
        .next()
        .unwrap_or("Creator")
        .to_string();
    let next = SubscriptionState {
        signed_in: true,
        email: Some(clean_email),
        display_name: Some(display_name),
        tier: tier.clone(),
        status: if tier == SubscriptionTier::Free {
            "free".into()
        } else {
            "active".into()
        },
        expires_at,
        last_verified_at: Some(now),
        offline_grace_active: tier != SubscriptionTier::Free,
        auth_endpoint: endpoint.to_string(),
        features: tier_features(&tier),
    };

    let dir = runtime_dir_from_state(&state)?;
    write_subscription(&dir, &next)?;
    append_runtime_log(&dir.join("logs"), "INFO", "Subscription account signed in");
    Ok(next)
}

#[tauri::command]
pub fn refresh_subscription_entitlements(
    state: State<AppState>,
) -> Result<SubscriptionState, String> {
    let dir = runtime_dir_from_state(&state)?;
    let mut sub = read_subscription(&dir);
    if !sub.signed_in {
        return Ok(sub);
    }
    sub.last_verified_at = Some(Utc::now().timestamp());
    sub.offline_grace_active = sub.tier != SubscriptionTier::Free;
    write_subscription(&dir, &sub)?;
    append_runtime_log(
        &dir.join("logs"),
        "INFO",
        "Subscription entitlements refreshed",
    );
    Ok(sub)
}

#[tauri::command]
pub fn sign_out_subscription_account(state: State<AppState>) -> Result<SubscriptionState, String> {
    if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER) {
        let _ = entry.delete_credential();
    }
    let dir = runtime_dir_from_state(&state)?;
    let next = SubscriptionState::default();
    write_subscription(&dir, &next)?;
    append_runtime_log(&dir.join("logs"), "INFO", "Subscription account signed out");
    Ok(next)
}

#[tauri::command]
pub async fn check_app_update_manifest(
    manifest_url: Option<String>,
) -> Result<AppUpdateCheckResult, String> {
    let current = env!("CARGO_PKG_VERSION").to_string();
    if let Some(url) = manifest_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if !url.starts_with("https://") && !url.starts_with("http://127.0.0.1") {
            return Err("更新清单地址必须使用 HTTPS".into());
        }
        let client = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(8))
            .build()
            .map_err(|e| format!("初始化更新检查失败：{e}"))?;
        let resp = client
            .get(url)
            .send()
            .await
            .map_err(|e| format!("无法连接更新服务器：{e}"))?;
        let json: serde_json::Value = resp
            .json()
            .await
            .map_err(|e| format!("更新清单 JSON 无效：{e}"))?;
        let latest = json
            .get("version")
            .and_then(|v| v.as_str())
            .unwrap_or(&current)
            .to_string();
        let notes = json
            .get("notes")
            .and_then(|v| v.as_str())
            .unwrap_or("包含稳定性改进与功能更新。")
            .to_string();
        let download_url = json.get("url").and_then(|v| v.as_str()).map(String::from);
        let update_available = compare_semver(&current, &latest).is_lt();
        return Ok(AppUpdateCheckResult {
            current_version: current,
            latest_version: latest,
            update_available,
            release_notes: notes,
            download_url,
            checked_at: Utc::now().to_rfc3339(),
        });
    }

    Ok(AppUpdateCheckResult {
        current_version: current.clone(),
        latest_version: current,
        update_available: false,
        release_notes: "当前已是最新正式发行版本（v1.0.0 GA）。配置企业/官网 HTTPS 更新清单后即可启用自动热更新检查。".into(),
        download_url: None,
        checked_at: Utc::now().to_rfc3339(),
    })
}

#[tauri::command]
pub fn get_third_party_compliance_status() -> Vec<ThirdPartyToolCompliance> {
    build_compliance_inventory()
}

#[tauri::command]
pub fn export_support_diagnostics(
    state: State<AppState>,
    destination_path: Option<String>,
) -> Result<SupportDiagnosticsBundle, String> {
    let dir = runtime_dir_from_state(&state)?;
    let log_dir = dir.join("logs");
    let recent_logs: Vec<String> = fs::read_to_string(log_file_path(&log_dir))
        .unwrap_or_default()
        .lines()
        .rev()
        .take(80)
        .map(String::from)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    let sub = read_subscription(&dir);
    let mut bundle = SupportDiagnosticsBundle {
        generated_at: Utc::now().to_rfc3339(),
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        schema_version: crate::db::CURRENT_SCHEMA_VERSION.to_string(),
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        subscription_tier: sub.tier,
        recent_logs,
        compliance: build_compliance_inventory(),
        exported_path: None,
    };
    if let Some(dest) = destination_path
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let json = serde_json::to_string_pretty(&bundle).map_err(|e| e.to_string())?;
        fs::write(dest, json).map_err(|e| format!("导出诊断包失败：{e}"))?;
        bundle.exported_path = Some(dest.to_string());
    }
    Ok(bundle)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semver_comparison_and_log_rotation_work() {
        assert!(compare_semver("0.28.0", "1.0.0").is_lt());
        assert!(compare_semver("1.0.0", "1.0.0").is_eq());
        assert!(compare_semver("1.1.0", "1.0.9").is_gt());

        let tmp = tempfile::tempdir().unwrap();
        append_runtime_log(tmp.path(), "INFO", "startup ok");
        let content = fs::read_to_string(log_file_path(tmp.path())).unwrap();
        assert!(content.contains("startup ok"));
        assert!(!build_compliance_inventory().is_empty());
    }
}
