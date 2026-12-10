import { useEffect, useState } from "react";
import { api } from "../lib/api";
import type { TranslationPreferences, TranslationSettings } from "../types";
import type {CourseAnalysisTemplate} from "../features/learning/types";
import {analysisTemplateLabels} from "../features/learning/analysisTemplates";

const defaults: TranslationPreferences = { providerOrder: ["deepseek", "baidu"], autoFallback: true, cacheEnabled: true, deepseekMonthlyLimit: 1_000_000 };

const endpointPresets: Array<{ id: string; label: string; baseUrl: string; textModel: string; visionModel: string; embeddingModel: string }> = [
  { id: "deepseek", label: "DeepSeek 默认", baseUrl: "", textModel: "", visionModel: "", embeddingModel: "" },
  { id: "openai", label: "OpenAI 官方", baseUrl: "https://api.openai.com/v1", textModel: "gpt-4o-mini", visionModel: "gpt-4o-mini", embeddingModel: "text-embedding-3-small" },
  { id: "gemini", label: "Google Gemini (OpenAI 兼容)", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", textModel: "gemini-2.5-flash", visionModel: "gemini-2.5-flash", embeddingModel: "text-embedding-004" },
  { id: "siliconflow", label: "硅基流动 SiliconFlow", baseUrl: "https://api.siliconflow.cn/v1", textModel: "deepseek-ai/DeepSeek-V3", visionModel: "Qwen/Qwen2.5-VL-72B-Instruct", embeddingModel: "BAAI/bge-m3" },
  { id: "ollama", label: "本机 Ollama (免密钥离线)", baseUrl: "http://127.0.0.1:11434/v1", textModel: "qwen2.5:7b", visionModel: "qwen2.5vl:7b", embeddingModel: "bge-m3" },
];

export function TranslationServiceOptions({ settings, reload, notify, defaultTemplateId="general", customTemplates=[], onDefaultTemplateChange }: { settings: TranslationSettings | null; reload: () => Promise<unknown>; notify: (message: string, error?: boolean) => void; defaultTemplateId?:string; customTemplates?:CourseAnalysisTemplate[]; onDefaultTemplateChange?:(id:string)=>void }) {
  const [key, setKey] = useState("");
  const [visionKey, setVisionKey] = useState("");
  const [showRouting, setShowRouting] = useState(false);
  const [preferences, setPreferences] = useState(defaults);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setPreferences(settings?.preferences ?? defaults); }, [settings?.preferences]);
  const run = async (operation: () => Promise<void>) => {
    setBusy(true);
    try { await operation(); await reload(); }
    catch (error) { notify(String(error), true); }
    finally { setBusy(false); }
  };
  const saveKey = async () => { await api.saveDeepseekCredentials(key); setKey(""); notify("DeepSeek 凭据已保存到 Windows 凭据管理器"); };
  const saveVisionKey = async () => {
    if (!api.saveVisionCredentials) return;
    await api.saveVisionCredentials(visionKey);
    setVisionKey("");
    notify("独立视觉服务凭据已保存到 Windows 凭据管理器");
  };
  const test = async () => {
    if (key.trim()) await saveKey();
    const result = await api.testTranslationService("deepseek");
    notify(result.message);
  };
  const applyPreset = (presetId: string) => {
    const preset = endpointPresets.find(item => item.id === presetId);
    if (!preset) return;
    setPreferences(value => ({
      ...value,
      openaiBaseUrl: preset.baseUrl,
      textModel: preset.textModel,
      visionBaseUrl: "",
      visionModel: preset.visionModel,
      embeddingBaseUrl: "",
      embeddingModel: preset.embeddingModel,
    }));
  };
  const hasCustomRouting = Boolean(
    preferences.openaiBaseUrl || preferences.textModel || preferences.visionBaseUrl || preferences.visionModel || preferences.embeddingBaseUrl || preferences.embeddingModel
  );
  const usage = settings?.usage;
  return <section className="translation-provider-options">
    <h3>视频分析设置</h3>
    <p>视频分析与翻译、创作共享 DeepSeek 凭据和本机月度额度。开始分析后会发送可用字幕和采样帧，不会上传整段视频；请求可能产生费用。</p>
    {onDefaultTemplateChange&&<label className="setting-row"><span>默认视频分析模板<small>修改后点击设置中心底部的“应用”保存</small></span><select aria-label="默认视频分析模板" value={defaultTemplateId} onChange={event=>onDefaultTemplateChange(event.target.value)}>{!analysisTemplateLabels[defaultTemplateId]&&!customTemplates.some(item=>item.id===defaultTemplateId)&&<option value={defaultTemplateId}>模板不可用（快捷分析将使用综合分析）</option>}{Object.entries(analysisTemplateLabels).map(([id,label])=><option key={id} value={id}>{label}</option>)}{customTemplates.map(item=><option key={item.id} value={item.id}>{item.name} · 自定义</option>)}</select></label>}
    <p>适用于 CG、UE 和 DCC 内容，继续使用专业术语库。API 按 Token 计费；翻译仅发送待翻译文字，AI 创作仅发送确认过的文字上下文，不上传媒体文件。</p>
    <label className="translation-key-field"><span>DeepSeek API Key</span><input aria-label="DeepSeek API Key" type="password" autoComplete="new-password" value={key} onChange={event => setKey(event.target.value)} placeholder={settings?.deepseekConfigured ? "已配置，输入新密钥可替换" : "填写自己的 DeepSeek API Key"} /></label>
    <div className="translation-settings-actions">
      <button className="primary-button" disabled={busy || !key.trim()} onClick={() => void run(saveKey)}>保存 DeepSeek 凭据</button>
      <button className="secondary-button" disabled={busy || (!key.trim() && !settings?.deepseekConfigured)} onClick={() => void run(test)}>{key.trim() ? "保存并测试 DeepSeek" : "测试 DeepSeek"}</button>
      <button className="secondary-button danger" disabled={busy || !settings?.deepseekConfigured} onClick={() => { if (window.confirm("删除本机 DeepSeek 凭据？")) void run(async () => { await api.deleteDeepseekCredentials(); notify("DeepSeek 凭据已删除"); }); }}>删除 DeepSeek 凭据</button>
    </div>
    <div className="setting-row">
      <span>多模型 OpenAI 兼容路由（视觉 / 向量 / 本地 Ollama）<small>{hasCustomRouting ? `当前已启用自定义模型路由（${preferences.textModel || "deepseek-flash"}）` : "默认使用 DeepSeek 官方端点；可自由切换 OpenAI / Gemini / 硅基流动 / 本地 Ollama"}</small></span>
      <button type="button" className="secondary-button" onClick={() => setShowRouting(v => !v)}>{showRouting || hasCustomRouting ? (showRouting ? "收起模型路由" : "编辑模型路由") : "展开多模型路由"}</button>
    </div>
    {(showRouting || hasCustomRouting) && <div className="ai-routing-box" style={{ display: "grid", gap: 10, padding: "12px 14px", borderRadius: 10, border: "1px solid var(--border-subtle, rgba(255,255,255,0.1))", background: "rgba(255,255,255,0.02)" }}>
      <div className="translation-settings-actions" style={{ flexWrap: "wrap", gap: 6 }}>
        <span style={{ fontSize: 12, opacity: 0.78, alignSelf: "center" }}>快捷预设：</span>
        {endpointPresets.map(preset => <button key={preset.id} type="button" className="secondary-button" onClick={() => applyPreset(preset.id)}>{preset.label}</button>)}
      </div>
      <label className="setting-row"><span>文本 / 主 API Base URL<small>留空默认 https://api.deepseek.com；远程强制 HTTPS，127.0.0.1 / localhost 支持免密钥 HTTP</small></span><input aria-label="主 API Base URL" value={preferences.openaiBaseUrl ?? ""} onChange={event => setPreferences(v => ({ ...v, openaiBaseUrl: event.target.value }))} placeholder="https://api.deepseek.com 或 http://127.0.0.1:11434/v1" /></label>
      <label className="setting-row"><span>文本 / 翻译模型 ID</span><input aria-label="文本模型 ID" value={preferences.textModel ?? ""} onChange={event => setPreferences(v => ({ ...v, textModel: event.target.value }))} placeholder="留空默认 deepseek-flash" /></label>
      <label className="setting-row"><span>视觉分析模型 ID（采样帧与缩略图理解）<small>配置支持 image_url 的多模态模型（如 gpt-4o-mini、Qwen2.5-VL、qwen2.5vl:7b）</small></span><input aria-label="视觉分析模型 ID" value={preferences.visionModel ?? ""} onChange={event => setPreferences(v => ({ ...v, visionModel: event.target.value }))} placeholder="留空继承文本模型" /></label>
      <label className="setting-row"><span>独立视觉 API Base URL（可选）<small>仅当主文本使用 DeepSeek 而视觉走另一服务商或本机 Ollama 时填写</small></span><input aria-label="独立视觉 API Base URL" value={preferences.visionBaseUrl ?? ""} onChange={event => setPreferences(v => ({ ...v, visionBaseUrl: event.target.value }))} placeholder="留空继承主 API Base URL" /></label>
      <label className="translation-key-field"><span>独立视觉 API Key（可选，留空复用主 API Key）</span><input aria-label="独立视觉 API Key" type="password" autoComplete="new-password" value={visionKey} onChange={event => setVisionKey(event.target.value)} placeholder={settings?.visionConfigured ? "已可用（独立密钥、主密钥或本机免密）" : "选填独立视觉服务 API Key"} /></label>
      <div className="translation-settings-actions">
        <button type="button" className="secondary-button" disabled={busy || !visionKey.trim()} onClick={() => void run(saveVisionKey)}>保存独立视觉凭据</button>
        <button type="button" className="secondary-button danger" disabled={busy} onClick={() => { if (api.deleteVisionCredentials && window.confirm("清除独立视觉 API Key（将继续回退使用主 API Key）？")) void run(async () => { await api.deleteVisionCredentials!(); notify("独立视觉凭据已清除"); }); }}>清除独立视觉凭据</button>
      </div>
      <label className="setting-row"><span>语义向量模型 ID（混合语义检索）<small>如 BAAI/bge-m3、text-embedding-3-small 或 Ollama 的 bge-m3 / nomic-embed-text</small></span><input aria-label="语义向量模型 ID" value={preferences.embeddingModel ?? ""} onChange={event => setPreferences(v => ({ ...v, embeddingModel: event.target.value }))} placeholder="填写后即可开启资产向量索引与混合语义搜索" /></label>
      <label className="setting-row"><span>独立向量 API Base URL（可选）</span><input aria-label="独立向量 API Base URL" value={preferences.embeddingBaseUrl ?? ""} onChange={event => setPreferences(v => ({ ...v, embeddingBaseUrl: event.target.value }))} placeholder="留空继承主 API Base URL" /></label>
    </div>}
    <h3>翻译顺序与共享用量</h3>
    <label className="setting-row"><span>服务优先级</span><select aria-label="翻译服务优先级" value={preferences.providerOrder[0]} onChange={event => setPreferences(value => ({ ...value, providerOrder: event.target.value === "deepseek" ? ["deepseek", "baidu"] : ["baidu", "deepseek"] }))}><option value="deepseek">DeepSeek → 百度</option><option value="baidu">百度 → DeepSeek</option></select></label>
    <label className="setting-row check"><span>额度不足、限流或临时故障时使用备用服务</span><input type="checkbox" checked={preferences.autoFallback} onChange={event => setPreferences(value => ({ ...value, autoFallback: event.target.checked }))} /></label>
    <label className="setting-row check"><span>复用本地成功译文缓存</span><input type="checkbox" checked={preferences.cacheEnabled} onChange={event => setPreferences(value => ({ ...value, cacheEnabled: event.target.checked }))} /></label>
    <label className="setting-row"><span>DeepSeek 本机月度 Token 上限</span><input aria-label="DeepSeek 本机月度 Token 上限" type="number" min={1} max={1_000_000_000} step={10000} value={preferences.deepseekMonthlyLimit} onChange={event => setPreferences(value => ({ ...value, deepseekMonthlyLimit: Number(event.target.value) }))} /></label>
    <p className="translation-usage">{usage?.month ?? "本月"} · DeepSeek {usage?.deepseekTokens.toLocaleString("zh-CN") ?? "0"} Token · 百度发送文字 {usage?.baiduCharacters.toLocaleString("zh-CN") ?? "0"} 字符<br />创作 {usage?.creativeTokens?.toLocaleString("zh-CN") ?? "0"} Token · 课程分析 {usage?.courseTokens?.toLocaleString("zh-CN") ?? "0"} Token · 翻译 {Math.max(0,(usage?.deepseekTokens??0)-(usage?.creativeTokens??0)-(usage?.courseTokens??0)).toLocaleString("zh-CN")} Token<br />缓存 {usage?.cacheEntries ?? 0} 段 · 本月复用 {usage?.cacheHits ?? 0} 次</p>
    <p>这是本软件的本机记录，并非服务商账户余额。Token 包含请求前预留值，超时或异常退出后会保守计入；百度字符数不包含服务内部重试。达到本机上限后暂停新请求，不切换服务绕过上限。每月自动重新计数。</p>
    <div className="translation-settings-actions">
      <button className="primary-button" disabled={busy || !Number.isSafeInteger(preferences.deepseekMonthlyLimit) || preferences.deepseekMonthlyLimit < 1 || preferences.deepseekMonthlyLimit > 1_000_000_000} onClick={() => void run(async () => { await api.saveTranslationPreferences(preferences); notify("翻译顺序与用量设置已保存"); })}>保存翻译设置</button>
      <button className="secondary-button" disabled={busy} onClick={() => void run(async () => { notify("翻译用量已刷新"); })}>刷新用量</button>
      <button className="secondary-button" disabled={busy || !usage?.cacheEntries} onClick={() => { if (window.confirm("清空本机译文缓存？已保存到素材中的译文不会删除，月度用量不会重置。")) void run(async () => { await api.clearTranslationCache(); notify("本机译文缓存已清空"); }); }}>清空译文缓存</button>
    </div>
  </section>;
}
