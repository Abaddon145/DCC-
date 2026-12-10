import { useEffect, useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import { Check, Cloud, Crown, Download, LogOut, RefreshCw, ShieldCheck } from "lucide-react";
import { api } from "../lib/api";
import type {
  AppUpdateCheckResult,
  SubscriptionState,
  SubscriptionTier,
  ThirdPartyToolCompliance,
} from "../types";

export interface AccountSubscriptionModalProps {
  onClose: () => void;
  onSubscriptionChanged?: (state: SubscriptionState) => void;
  notify?: (message: string, error?: boolean) => void;
}

const TIER_LABELS: Record<SubscriptionTier, string> = {
  free: "免费体验版",
  pro_monthly: "Pro 专业版（月订阅）",
  pro_yearly: "Pro 专业版（年订阅）",
  studio: "Studio 工作室版",
};

export function AccountSubscriptionModal({
  onClose,
  onSubscriptionChanged,
  notify,
}: AccountSubscriptionModalProps) {
  const [tab, setTab] = useState<"account" | "plans" | "diagnostics">("account");
  const [sub, setSub] = useState<SubscriptionState | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [endpoint, setEndpoint] = useState("https://api.zhancong.studio/v1/auth");
  const [tierHint, setTierHint] = useState<SubscriptionTier>("pro_yearly");
  const [manifestUrl, setManifestUrl] = useState("");
  const [updateInfo, setUpdateInfo] = useState<AppUpdateCheckResult | null>(null);
  const [compliance, setCompliance] = useState<ThirdPartyToolCompliance[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    void api.getSubscriptionState().then((s) => {
      setSub(s);
      if (s.email) setEmail(s.email);
      if (s.authEndpoint) setEndpoint(s.authEndpoint);
    }).catch(() => {});
    void api.getThirdPartyComplianceStatus().then(setCompliance).catch(() => {});
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const next = await api.signInSubscriptionAccount(email, password, endpoint, tierHint);
      setSub(next);
      setPassword("");
      onSubscriptionChanged?.(next);
      notify?.(`已登录云端账号 ${next.email}（${TIER_LABELS[next.tier]}）`);
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  };

  const handleRefresh = async () => {
    setBusy(true);
    setError("");
    try {
      const next = await api.refreshSubscriptionEntitlements();
      setSub(next);
      onSubscriptionChanged?.(next);
      notify?.("订阅权益与 72 小时离线宽限期已刷新");
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  };

  const handleSignOut = async () => {
    setBusy(true);
    setError("");
    try {
      const next = await api.signOutSubscriptionAccount();
      setSub(next);
      onSubscriptionChanged?.(next);
      notify?.("已退出云端账号，本地素材库数据不受影响");
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  };

  const handleCheckUpdate = async () => {
    setBusy(true);
    setError("");
    try {
      const res = await api.checkAppUpdateManifest(manifestUrl.trim() || undefined);
      setUpdateInfo(res);
      notify?.(res.updateAvailable ? `发现新版本 v${res.latestVersion}` : `当前 v${res.currentVersion} 已是最新`);
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  };

  const handleExportDiagnostics = async () => {
    setBusy(true);
    setError("");
    try {
      const dest = await save({
        title: "导出客服支持诊断包",
        defaultPath: "stack-dcc-diagnostics.json",
        filters: [{ name: "JSON Diagnostics", extensions: ["json"] }],
      });
      if (!dest) return;
      await api.exportSupportDiagnostics(dest);
      notify?.("已导出脱敏客服诊断包（含版本、日志尾部与合规清单）");
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="studio-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="账号、订阅与发行中心"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="studio-modal-card" style={{ width: "min(860px, 94vw)" }}>
        <div className="studio-modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <strong style={{ fontSize: 15, display: "inline-flex", alignItems: "center", gap: 7 }}>
              <Crown size={16} style={{ color: "var(--accent-bright)" }} />
              账号与订阅中心
            </strong>
            <div className="studio-segmented" role="tablist">
              <button type="button" role="tab" aria-selected={tab === "account"} className={tab === "account" ? "active" : ""} onClick={() => setTab("account")}>云端账号</button>
              <button type="button" role="tab" aria-selected={tab === "plans"} className={tab === "plans" ? "active" : ""} onClick={() => setTab("plans")}>订阅方案</button>
              <button type="button" role="tab" aria-selected={tab === "diagnostics"} className={tab === "diagnostics" ? "active" : ""} onClick={() => setTab("diagnostics")}>更新、诊断与合规</button>
            </div>
          </div>
          <button type="button" className="secondary-button" onClick={onClose}>关闭</button>
        </div>

        {error && (
          <div style={{ padding: "9px 18px", background: "rgba(239, 108, 115, 0.14)", borderBottom: "1px solid rgba(239, 108, 115, 0.3)", color: "#ff9b9f", fontSize: 12.5 }}>
            {error}
          </div>
        )}

        <div style={{ padding: 18, overflowY: "auto", display: "flex", flexDirection: "column", gap: 16 }}>
          {tab === "account" && (
            <>
              <div style={{ padding: 16, borderRadius: 12, border: "1px solid var(--border)", background: "rgba(255,255,255,0.02)", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
                <div>
                  <div style={{ fontSize: 14, fontWeight: 600, display: "flex", alignItems: "center", gap: 8 }}>
                    <Cloud size={16} style={{ color: "var(--accent-bright)" }} />
                    {sub?.signedIn ? `${sub.displayName || sub.email} · ${TIER_LABELS[sub.tier]}` : "未登录云端账号（免费体验模式）"}
                  </div>
                  <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                    {sub?.signedIn
                      ? `${sub.email} · 状态：${sub.status}${sub.offlineGraceActive ? " · 已启用 72 小时离线宽限授权" : ""}`
                      : "登录后自动同步订阅权益，支持断网 72 小时离线继续工作；所有素材始终保留在您的本地磁盘。"}
                  </div>
                </div>
                {sub?.signedIn && (
                  <div style={{ display: "flex", gap: 8 }}>
                    <button type="button" className="secondary-button" disabled={busy} onClick={() => void handleRefresh()}>
                      <RefreshCw size={14} /> 刷新权益
                    </button>
                    <button type="button" className="secondary-button danger" disabled={busy} onClick={() => void handleSignOut()}>
                      <LogOut size={14} /> 退出登录
                    </button>
                  </div>
                )}
              </div>

              {!sub?.signedIn ? (
                <form onSubmit={(e) => void handleSignIn(e)} style={{ display: "grid", gap: 12, padding: 16, borderRadius: 12, border: "1px solid var(--border)", background: "rgba(255,255,255,0.015)" }}>
                  <strong style={{ fontSize: 13.5 }}>登录栈藏云端订阅账号</strong>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                    <label style={{ display: "grid", gap: 5, fontSize: 12 }}>
                      账号邮箱
                      <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="creator@studio.com" style={{ height: 34, padding: "0 10px", borderRadius: 8, border: "1px solid var(--border-light)", background: "var(--field)", color: "var(--text-primary)" }} />
                    </label>
                    <label style={{ display: "grid", gap: 5, fontSize: 12 }}>
                      密码或订阅访问令牌
                      <input type="password" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="输入密码或令牌（≥6位）" style={{ height: 34, padding: "0 10px", borderRadius: 8, border: "1px solid var(--border-light)", background: "var(--field)", color: "var(--text-primary)" }} />
                    </label>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                    <label style={{ display: "grid", gap: 5, fontSize: 12 }}>
                      订阅档位（本地沙盒验证 / 远端下发）
                      <select value={tierHint} onChange={(e) => setTierHint(e.target.value as SubscriptionTier)} style={{ height: 34, padding: "0 8px", borderRadius: 8, border: "1px solid var(--border-light)", background: "var(--field)", color: "var(--text-primary)" }}>
                        <option value="pro_monthly">Pro 专业版（月订阅）</option>
                        <option value="pro_yearly">Pro 专业版（年订阅）</option>
                        <option value="studio">Studio 工作室版</option>
                        <option value="free">免费体验版</option>
                      </select>
                    </label>
                    <label style={{ display: "grid", gap: 5, fontSize: 12 }}>
                      云端认证端点 (HTTPS)
                      <input value={endpoint} onChange={(e) => setEndpoint(e.target.value)} style={{ height: 34, padding: "0 10px", borderRadius: 8, border: "1px solid var(--border-light)", background: "var(--field)", color: "var(--text-primary)" }} />
                    </label>
                  </div>
                  <div style={{ display: "flex", justifyContent: "flex-end" }}>
                    <button type="submit" className="primary-button" disabled={busy}>
                      {busy ? "正在登录…" : "登录并同步权益"}
                    </button>
                  </div>
                </form>
              ) : (
                <div style={{ padding: 16, borderRadius: 12, border: "1px solid var(--border)" }}>
                  <strong style={{ fontSize: 13 }}>当前账号已解锁权益</strong>
                  <ul style={{ margin: "10px 0 0", paddingLeft: 18, display: "grid", gap: 6, fontSize: 12.5 }}>
                    {sub.features.map((feat) => (
                      <li key={feat}>{feat}</li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}

          {tab === "plans" && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 14 }}>
              {[
                { name: "Free 体验版", price: "¥0", desc: "适合个人入门体验", features: ["本地素材库与分类检索", "基础图片与 3D 预览", "基础参考板与学习库"] },
                { name: "Pro 专业订阅", price: "¥29 / 月 · ¥258 / 年", desc: "独立开发者与 CG 艺术家首选", highlight: true, features: ["TGA/HDR/DDS + PBR 实时材质球", "零拷贝监控目录与 UE/Blender 桥接", "多模型 AI、视觉搜索与视频智能分析", "72 小时离线宽限与优先版本更新"] },
                { name: "Studio 工作室版", price: "¥68 / 席位 / 月", desc: "游戏与影视团队协作规范", features: ["包含 Pro 全部专业功能", "NAS 共享监控目录与标签模板规范", "多席位云端统一管理与商业发票", "专属技术支持与崩溃诊断响应"] },
              ].map((plan) => (
                <div
                  key={plan.name}
                  style={{
                    padding: 16,
                    borderRadius: 12,
                    border: plan.highlight ? "1px solid var(--accent)" : "1px solid var(--border)",
                    background: plan.highlight ? "var(--accent-bg)" : "rgba(255,255,255,0.02)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 10,
                  }}
                >
                  <strong style={{ fontSize: 14 }}>{plan.name}</strong>
                  <div style={{ fontSize: 18, fontWeight: 700, color: plan.highlight ? "var(--accent-bright)" : "var(--text-primary)" }}>{plan.price}</div>
                  <div className="muted" style={{ fontSize: 12 }}>{plan.desc}</div>
                  <ul style={{ listStyle: "none", padding: 0, margin: "4px 0 0", display: "grid", gap: 6, fontSize: 12 }}>
                    {plan.features.map((f) => (
                      <li key={f} style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <Check size={13} style={{ color: "var(--accent-bright)", flexShrink: 0 }} />
                        <span>{f}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}

          {tab === "diagnostics" && (
            <>
              <div style={{ padding: 14, borderRadius: 12, border: "1px solid var(--border)", display: "grid", gap: 10 }}>
                <strong style={{ fontSize: 13.5 }}>应用内版本更新检查</strong>
                <div style={{ display: "flex", gap: 8 }}>
                  <input
                    value={manifestUrl}
                    onChange={(e) => setManifestUrl(e.target.value)}
                    placeholder="可选：填写 HTTPS 更新清单 JSON 地址（留空执行本地版本核验）"
                    style={{ flex: 1, height: 34, padding: "0 10px", borderRadius: 8, border: "1px solid var(--border-light)", background: "var(--field)", color: "var(--text-primary)" }}
                  />
                  <button type="button" className="primary-button" disabled={busy} onClick={() => void handleCheckUpdate()}>
                    检查更新
                  </button>
                </div>
                {updateInfo && (
                  <div style={{ fontSize: 12, padding: 10, borderRadius: 8, background: "rgba(255,255,255,0.03)", border: "1px solid var(--border)" }}>
                    <div>当前版本：v{updateInfo.currentVersion} · 最新版本：v{updateInfo.latestVersion}</div>
                    <div className="muted" style={{ marginTop: 4 }}>{updateInfo.releaseNotes}</div>
                  </div>
                )}
              </div>

              <div style={{ padding: 14, borderRadius: 12, border: "1px solid var(--border)", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                <div>
                  <strong style={{ fontSize: 13.5, display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <ShieldCheck size={15} style={{ color: "#4cc38a" }} />
                    崩溃自救与客服支持诊断包
                  </strong>
                  <div className="muted" style={{ fontSize: 12, marginTop: 3 }}>
                    已启用 Rust 崩溃钩子与自动滚动脱敏日志；遇到异常时可一键导出诊断 JSON 发给技术支持。
                  </div>
                </div>
                <button type="button" className="secondary-button" disabled={busy} onClick={() => void handleExportDiagnostics()}>
                  <Download size={14} /> 导出诊断包
                </button>
              </div>

              <div style={{ padding: 14, borderRadius: 12, border: "1px solid var(--border)", display: "grid", gap: 8 }}>
                <strong style={{ fontSize: 13.5 }}>第三方组件与商业分发合规清单</strong>
                {compliance.map((item) => (
                  <div key={item.name} style={{ padding: "8px 10px", borderRadius: 8, border: "1px solid var(--border)", background: "rgba(255,255,255,0.015)", fontSize: 12 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                      <strong>{item.name}</strong>
                      <span className="muted">{item.license} · {item.distribution}</span>
                    </div>
                    <div className="muted" style={{ marginTop: 3 }}>{item.note}</div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
