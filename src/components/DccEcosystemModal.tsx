import { useCallback, useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { api } from "../lib/api";

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
import type {
  BridgeTransferResult,
  InstalledDccApp,
  UeProjectTarget,
  WatchFolder,
  WatchFolderFile,
} from "../types";

export interface DccEcosystemModalProps {
  initialTab?: "watch" | "bridge";
  selectedEntryIds?: string[];
  selectedEntryNames?: string[];
  onClose: () => void;
  onNotice?: (message: string) => void;
  onImportWatchFile?: (fullPath: string, category: string) => void;
}

const CATEGORY_OPTIONS = [
  { key: "", label: "全部" },
  { key: "image", label: "图片 / 贴图" },
  { key: "model", label: "3D 模型" },
  { key: "video", label: "视频" },
  { key: "audio", label: "音频" },
];

export function DccEcosystemModal({
  initialTab = "watch",
  selectedEntryIds = [],
  selectedEntryNames = [],
  onClose,
  onNotice,
  onImportWatchFile,
}: DccEcosystemModalProps) {
  const [tab, setTab] = useState<"watch" | "bridge">(initialTab);
  const [folders, setFolders] = useState<WatchFolder[]>([]);
  const [activeFolderId, setActiveFolderId] = useState<string>("");
  const [files, setFiles] = useState<WatchFolderFile[]>([]);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // DCC Bridge state
  const [dccApps, setDccApps] = useState<InstalledDccApp[]>([]);
  const [ueTargets, setUeTargets] = useState<UeProjectTarget[]>([]);
  const [uprojectPath, setUprojectPath] = useState("");
  const [ueSubfolder, setUeSubfolder] = useState("DCCLibrary");
  const [selectedBlender, setSelectedBlender] = useState("");
  const [bridgeResult, setBridgeResult] = useState<BridgeTransferResult | null>(null);

  const loadFolders = useCallback(async () => {
    try {
      const list = await api.listWatchFolders();
      setFolders(list);
      setActiveFolderId((prev) => (prev && list.some((f) => f.id === prev) ? prev : list[0]?.id ?? ""));
    } catch (e) {
      setError(String(e));
    }
  }, []);

  const loadFiles = useCallback(async (folderId: string, q: string, cat: string) => {
    if (!folderId) {
      setFiles([]);
      return;
    }
    try {
      const rows = await api.listWatchFolderFiles(folderId, q, cat || null, 0, 120);
      setFiles(rows);
    } catch (e) {
      setError(String(e));
    }
  }, []);

  useEffect(() => {
    void loadFolders();
    api.listInstalledDccApps().then((apps) => {
      setDccApps(apps);
      const firstBlender = apps.find((a) => a.kind === "blender");
      if (firstBlender) setSelectedBlender(firstBlender.executable);
    }).catch(() => {});
    api.getLibraryLocations().then((loc) => api.listUeProjectTargets(loc.current.libraryId)).then((targets) => {
      setUeTargets(targets);
      const firstAvail = targets.find((t) => t.available);
      if (firstAvail) setUprojectPath((prev) => prev || firstAvail.path);
    }).catch(() => {});
  }, [loadFolders]);

  useEffect(() => {
    if (tab === "watch" && activeFolderId) {
      void loadFiles(activeFolderId, query, category);
    }
  }, [tab, activeFolderId, query, category, loadFiles]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const handleAddWatchFolder = async () => {
    const picked = await open({ directory: true, title: "选择零拷贝外部资产监控目录" });
    if (typeof picked !== "string" || !picked) return;
    setBusy(true);
    setError("");
    try {
      const created = await api.addWatchFolder(picked);
      await loadFolders();
      setActiveFolderId(created.id);
      onNotice?.(`已添加零拷贝监控目录「${created.label}」，索引 ${created.fileCount} 个 CG 文件`);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleScanFolder = async (id: string) => {
    setBusy(true);
    setError("");
    try {
      const rep = await api.scanWatchFolder(id);
      await loadFolders();
      if (id === activeFolderId) await loadFiles(id, query, category);
      onNotice?.(`扫描完成：可用 ${rep.indexed} 个，缺失 ${rep.missing} 个`);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleRelinkFolder = async (id: string) => {
    const picked = await open({ directory: true, title: "重新定位外部监控目录" });
    if (typeof picked !== "string" || !picked) return;
    setBusy(true);
    setError("");
    try {
      const updated = await api.relinkWatchFolder(id, picked);
      await loadFolders();
      if (id === activeFolderId) await loadFiles(id, query, category);
      onNotice?.(`已重新链接目录至 ${updated.path}`);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveFolder = async (id: string) => {
    setBusy(true);
    setError("");
    try {
      await api.removeWatchFolder(id);
      await loadFolders();
      onNotice?.("已移除监控目录索引（不会删除磁盘原文件）");
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const handlePickUproject = async () => {
    const picked = await open({
      title: "选择 Unreal Engine 工程 (.uproject)",
      filters: [{ name: "Unreal Project", extensions: ["uproject"] }],
    });
    if (typeof picked === "string" && picked) setUprojectPath(picked);
  };

  const handleSendToUe = async () => {
    if (selectedEntryIds.length === 0) {
      setError("请先在图片/模型库中选择至少 1 个素材再执行发送");
      return;
    }
    if (!uprojectPath.trim()) {
      setError("请先选择或填写目标 .uproject 工程路径");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await api.sendMediaToUeProject(selectedEntryIds, uprojectPath.trim(), ueSubfolder.trim() || "DCCLibrary");
      setBridgeResult(res);
      onNotice?.(res.message);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleSendToBlender = async (launch: boolean) => {
    if (selectedEntryIds.length === 0) {
      setError("请先在图片/模型库中选择至少 1 个素材再导出到 Blender");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await api.exportBlenderBridgeScript(
        selectedEntryIds,
        launch,
        selectedBlender || undefined,
      );
      setBridgeResult(res);
      onNotice?.(res.message);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const activeFolder = folders.find((f) => f.id === activeFolderId) ?? null;
  const blenderApps = dccApps.filter((a) => a.kind === "blender");
  const ueApps = dccApps.filter((a) => a.kind === "unreal");

  return (
    <div
      className="studio-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="零拷贝监控目录与 DCC 联动桥接"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="studio-modal-card">
        <div className="studio-modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <strong style={{ fontSize: 15, color: "var(--text-primary)" }}>DCC 生态联动中心</strong>
            <div className="studio-segmented" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={tab === "watch"}
                className={tab === "watch" ? "active" : ""}
                onClick={() => setTab("watch")}
              >
                零拷贝监控目录 ({folders.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "bridge"}
                className={tab === "bridge" ? "active" : ""}
                onClick={() => setTab("bridge")}
              >
                UE / Blender 桥接
              </button>
            </div>
          </div>
          <button type="button" className="secondary-button" onClick={onClose}>关闭</button>
        </div>

        {error && (
          <div style={{ padding: "9px 18px", background: "rgba(239, 108, 115, 0.14)", borderBottom: "1px solid rgba(239, 108, 115, 0.3)", color: "#ff9b9f", fontSize: 12.5 }}>
            {error}
          </div>
        )}

        {tab === "watch" ? (
          <div style={{ display: "grid", gridTemplateColumns: "280px 1fr", minHeight: 450, flex: 1, overflow: "hidden" }}>
            <div style={{ borderRight: "1px solid var(--border)", padding: 14, overflowY: "auto", display: "flex", flexDirection: "column", gap: 10, background: "rgba(0,0,0,0.12)" }}>
              <button type="button" className="primary-button" disabled={busy} onClick={() => void handleAddWatchFolder()}>
                + 添加外部监控目录
              </button>
              <p className="muted" style={{ fontSize: 12, margin: 0, lineHeight: 1.55 }}>
                零拷贝索引外部硬盘/NAS/工程中的贴图（含 TGA/HDR/EXR/DDS/PSD）、3D 模型与音视频，不复制原文件。
              </p>
              {folders.length === 0 ? (
                <div className="muted" style={{ fontSize: 12.5, padding: "20px 6px", textAlign: "center" }}>尚未添加监控目录</div>
              ) : (
                folders.map((folder) => (
                  <div
                    key={folder.id}
                    onClick={() => setActiveFolderId(folder.id)}
                    style={{
                      padding: 11,
                      borderRadius: 10,
                      cursor: "pointer",
                      border: folder.id === activeFolderId ? "1px solid var(--accent)" : "1px solid var(--border)",
                      background: folder.id === activeFolderId ? "var(--accent-bg)" : "rgba(255,255,255,0.02)",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                      <strong style={{ fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{folder.label}</strong>
                      <span className="muted" style={{ fontSize: 11 }}>{folder.available ? `${folder.fileCount} 项` : "离线"}</span>
                    </div>
                    <div className="muted" style={{ fontSize: 11, marginTop: 4, wordBreak: "break-all" }}>{folder.path}</div>
                    {folder.missingCount > 0 && (
                      <div style={{ fontSize: 11, color: "var(--accent-bright)", marginTop: 4 }}>缺失 {folder.missingCount} 个文件</div>
                    )}
                    <div style={{ display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
                      <button type="button" className="secondary-button" style={{ height: 26, padding: "0 8px", fontSize: 11 }} disabled={busy} onClick={(e) => { e.stopPropagation(); void handleScanFolder(folder.id); }}>刷新扫描</button>
                      <button type="button" className="secondary-button" style={{ height: 26, padding: "0 8px", fontSize: 11 }} disabled={busy} onClick={(e) => { e.stopPropagation(); void handleRelinkFolder(folder.id); }}>重定位</button>
                      <button type="button" className="secondary-button danger" style={{ height: 26, padding: "0 8px", fontSize: 11 }} disabled={busy} onClick={(e) => { e.stopPropagation(); void handleRemoveFolder(folder.id); }}>移除</button>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div style={{ padding: 14, overflowY: "auto", display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜索监控目录中的文件名或子路径..."
                  style={{ flex: 1, minWidth: 200, height: 34, padding: "0 10px", borderRadius: 8, border: "1px solid var(--border-light)", background: "var(--field)", color: "var(--text-primary)" }}
                />
                <div className="studio-segmented">
                  {CATEGORY_OPTIONS.map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      className={category === opt.key ? "active" : ""}
                      onClick={() => setCategory(opt.key)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              {activeFolder ? (
                files.length === 0 ? (
                  <div className="muted" style={{ padding: 28, textAlign: "center" }}>当前筛选条件下没有索引文件</div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    {files.map((f) => (
                      <div
                        key={f.id}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 10,
                          padding: "9px 11px",
                          border: "1px solid var(--border)",
                          borderRadius: 9,
                          background: "rgba(255,255,255,0.02)",
                          opacity: f.available ? 1 : 0.55,
                        }}
                      >
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ fontSize: 13, fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {f.filename}
                            {!f.available && <span style={{ color: "var(--accent-bright)", marginLeft: 8, fontSize: 11 }}>[原文件已移动/缺失]</span>}
                          </div>
                          <div className="muted" style={{ fontSize: 11, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", marginTop: 2 }}>
                            {f.relativePath} · .{f.extension.toUpperCase()} · {formatSize(f.fileSize)}
                          </div>
                        </div>
                        {onImportWatchFile && f.available && (
                          <button
                            type="button"
                            className="secondary-button"
                            style={{ height: 28, padding: "0 10px", fontSize: 12, flexShrink: 0 }}
                            onClick={() => onImportWatchFile(f.fullPath, f.category)}
                          >
                            导入到素材库
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )
              ) : (
                <div className="muted" style={{ padding: 28, textAlign: "center" }}>请先在左侧添加或选择一个外部监控目录</div>
              )}
            </div>
          </div>
        ) : (
          <div style={{ padding: 18, overflowY: "auto", display: "flex", flexDirection: "column", gap: 16 }}>
            <div style={{ padding: 12, borderRadius: 10, border: "1px solid var(--border)", background: "rgba(255,255,255,0.02)" }}>
              <div style={{ fontSize: 13, fontWeight: 600 }}>
                当前待发送素材：{selectedEntryIds.length} 项
              </div>
              {selectedEntryNames.length > 0 ? (
                <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                  {selectedEntryNames.slice(0, 6).join("、")}
                  {selectedEntryNames.length > 6 ? ` 等 ${selectedEntryNames.length} 项` : ""}
                </div>
              ) : (
                <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                  提示：在图片或 3D 模型库中打开任意素材详情（或批量勾选素材）后再点击「UE / Blender」，即可直接带入此处。
                </div>
              )}
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
              <div style={{ padding: 16, borderRadius: 12, border: "1px solid var(--border)", background: "rgba(255,255,255,0.015)", display: "flex", flexDirection: "column", gap: 10 }}>
                <strong style={{ fontSize: 14 }}>Unreal Engine 工程联动</strong>
                <div className="muted" style={{ fontSize: 12 }}>
                  本机已检测 UE 引擎：{ueApps.length > 0 ? ueApps.map((a) => a.name).join(" / ") : "未在默认 Epic Games 目录检测到"}
                </div>
                {ueTargets.length > 0 && (
                  <label style={{ fontSize: 12, display: "flex", flexDirection: "column", gap: 5 }}>
                    快捷选择已关联的 UE 工程
                    <select
                      value={uprojectPath}
                      onChange={(e) => setUprojectPath(e.target.value)}
                      style={{ height: 34, padding: "0 8px", borderRadius: 8, border: "1px solid var(--border-light)", background: "var(--field)", color: "var(--text-primary)" }}
                    >
                      <option value="">-- 手动选择或输入 .uproject 路径 --</option>
                      {ueTargets.map((t) => (
                        <option key={t.path} value={t.path}>
                          {t.name} {t.engineVersion ? `(UE ${t.engineVersion})` : ""} {!t.available ? "[离线]" : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <div style={{ display: "flex", gap: 8 }}>
                  <input
                    value={uprojectPath}
                    onChange={(e) => setUprojectPath(e.target.value)}
                    placeholder="D:\UEProjects\MyGame\MyGame.uproject"
                    style={{ flex: 1, height: 34, padding: "0 10px", borderRadius: 8, border: "1px solid var(--border-light)", background: "var(--field)", color: "var(--text-primary)" }}
                  />
                  <button type="button" className="secondary-button" onClick={() => void handlePickUproject()}>浏览</button>
                </div>
                <label style={{ fontSize: 12, display: "flex", flexDirection: "column", gap: 5 }}>
                  导入到 Content 子目录
                  <input
                    value={ueSubfolder}
                    onChange={(e) => setUeSubfolder(e.target.value)}
                    placeholder="DCCLibrary"
                    style={{ height: 34, padding: "0 10px", borderRadius: 8, border: "1px solid var(--border-light)", background: "var(--field)", color: "var(--text-primary)" }}
                  />
                </label>
                <button
                  type="button"
                  className="primary-button"
                  style={{ marginTop: "auto" }}
                  disabled={busy || selectedEntryIds.length === 0}
                  onClick={() => void handleSendToUe()}
                >
                  发送到 UE 工程 Content 并生成导入脚本
                </button>
              </div>

              <div style={{ padding: 16, borderRadius: 12, border: "1px solid var(--border)", background: "rgba(255,255,255,0.015)", display: "flex", flexDirection: "column", gap: 10 }}>
                <strong style={{ fontSize: 14 }}>Blender 资产联动</strong>
                <div className="muted" style={{ fontSize: 12, lineHeight: 1.5 }}>
                  自动生成 `bpy` 导入脚本，支持 GLB/GLTF/FBX/OBJ/STL 与贴图材质自动加载。
                </div>
                <label style={{ fontSize: 12, display: "flex", flexDirection: "column", gap: 5 }}>
                  本机 Blender 可执行文件
                  {blenderApps.length > 0 ? (
                    <select
                      value={selectedBlender}
                      onChange={(e) => setSelectedBlender(e.target.value)}
                      style={{ height: 34, padding: "0 8px", borderRadius: 8, border: "1px solid var(--border-light)", background: "var(--field)", color: "var(--text-primary)" }}
                    >
                      {blenderApps.map((b) => (
                        <option key={b.executable} value={b.executable}>{b.name}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      value={selectedBlender}
                      onChange={(e) => setSelectedBlender(e.target.value)}
                      placeholder="未检测到默认安装路径，可手动填写 blender.exe 路径"
                      style={{ height: 34, padding: "0 10px", borderRadius: 8, border: "1px solid var(--border-light)", background: "var(--field)", color: "var(--text-primary)" }}
                    />
                  )}
                </label>
                <div style={{ display: "flex", gap: 8, marginTop: "auto", flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={busy || selectedEntryIds.length === 0}
                    onClick={() => void handleSendToBlender(false)}
                  >
                    仅生成 Python 脚本
                  </button>
                  <button
                    type="button"
                    className="primary-button"
                    disabled={busy || selectedEntryIds.length === 0}
                    onClick={() => void handleSendToBlender(true)}
                  >
                    一键启动 Blender 并导入
                  </button>
                </div>
              </div>
            </div>

            {bridgeResult && (
              <div style={{ padding: 12, borderRadius: 10, border: "1px solid var(--accent)", background: "var(--accent-bg)", fontSize: 12 }}>
                <div style={{ fontWeight: 600, color: "var(--accent-bright)" }}>{bridgeResult.message}</div>
                {bridgeResult.scriptPath && (
                  <div className="muted" style={{ marginTop: 4, wordBreak: "break-all" }}>
                    脚本位置：{bridgeResult.scriptPath}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
