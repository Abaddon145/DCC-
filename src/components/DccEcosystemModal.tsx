import { useCallback, useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { Box, ExternalLink, Eye, Grid3X3, List, PlugZap, RefreshCw, X } from "lucide-react";
import { api, watchFolderThumbUrl } from "../lib/api";
import type {
  BridgeTransferResult,
  InstalledDccApp,
  UeProjectTarget,
  WatchFolder,
  WatchFolderFile,
} from "../types";

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const THUMB_CAPABLE_EXTS = new Set([
  "png", "jpg", "jpeg", "webp", "bmp", "gif", "tif", "tiff", "tga",
  "hdr", "dds", "exr", "psd", "blend", "uasset", "mp4", "mov", "mkv", "webm",
]);

function WatchThumbnail({ file, size = 120 }: { file: WatchFolderFile; size?: number }) {
  const [failed, setFailed] = useState(false);
  const canThumb = file.available && THUMB_CAPABLE_EXTS.has(file.extension.toLowerCase());
  if (!canThumb || failed) {
    return (
      <div
        style={{
          width: "100%",
          height: size,
          borderRadius: 8,
          background: "rgba(255,255,255,0.03)",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 4,
          color: "var(--muted)",
          fontSize: 11,
        }}
      >
        <Box size={20} />
        <span>.{file.extension.toUpperCase()}</span>
      </div>
    );
  }
  return (
    <img
      src={watchFolderThumbUrl(file.id, file.modifiedAt)}
      alt={file.filename}
      loading="lazy"
      draggable={false}
      onError={() => setFailed(true)}
      style={{
        width: "100%",
        height: size,
        objectFit: "cover",
        borderRadius: 8,
        background: "#0d0e11",
      }}
    />
  );
}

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
  { key: "model", label: "3D / 工程" },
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
  const [watchView, setWatchView] = useState<"grid" | "list">("grid");
  const [previewFile, setPreviewFile] = useState<WatchFolderFile | null>(null);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // DCC Bridge & Live-Link state
  const [dccApps, setDccApps] = useState<InstalledDccApp[]>([]);
  const [ueTargets, setUeTargets] = useState<UeProjectTarget[]>([]);
  const [uprojectPath, setUprojectPath] = useState("");
  const [ueSubfolder, setUeSubfolder] = useState("DCCLibrary");
  const [selectedBlender, setSelectedBlender] = useState("");
  const [autoBuildPbr, setAutoBuildPbr] = useState(true);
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
      const rows = await api.listWatchFolderFiles(folderId, q, cat || null, 0, 160);
      setFiles(rows);
    } catch (e) {
      setError(String(e));
    }
  }, []);

  useEffect(() => {
    void loadFolders();
    api
      .listInstalledDccApps()
      .then((apps) => {
        setDccApps(apps);
        const firstBlender = apps.find((a) => a.kind === "blender");
        if (firstBlender) setSelectedBlender(firstBlender.executable);
      })
      .catch(() => {});
    api
      .getLibraryLocations()
      .then((loc) => api.listUeProjectTargets(loc.current.libraryId))
      .then((targets) => {
        setUeTargets(targets);
        const firstAvail = targets.find((t) => t.available);
        if (firstAvail) setUprojectPath((prev) => prev || firstAvail.path);
      })
      .catch(() => {});
  }, [loadFolders]);

  useEffect(() => {
    if (tab === "watch" && activeFolderId) {
      void loadFiles(activeFolderId, query, category);
    }
  }, [tab, activeFolderId, query, category, loadFiles]);

  // Auto-rescan active watch folder on window focus for zero-copy live updates
  useEffect(() => {
    if (tab !== "watch" || !activeFolderId) return;
    const onFocus = () => {
      void api
        .scanWatchFolder(activeFolderId)
        .then(() => {
          void loadFolders();
          void loadFiles(activeFolderId, query, category);
        })
        .catch(() => {});
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [tab, activeFolderId, query, category, loadFolders, loadFiles]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (previewFile) setPreviewFile(null);
        else onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, previewFile]);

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
      onNotice?.(`增量同步完成：可用 ${rep.indexed} 个，缺失 ${rep.missing} 个`);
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
      const res = await api.sendMediaToUeProject(
        selectedEntryIds,
        uprojectPath.trim(),
        ueSubfolder.trim() || "DCCLibrary",
        autoBuildPbr
      );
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
        autoBuildPbr
      );
      setBridgeResult(res);
      onNotice?.(res.message);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleLiveLinkPush = async (target: "blender" | "unreal") => {
    if (selectedEntryIds.length === 0) {
      setError("请先在图片/模型库中选择至少 1 个素材再推送 Live-Link");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await api.sendDccLiveLink(
        target,
        selectedEntryIds,
        ueSubfolder.trim() || "DCCLibrary",
        autoBuildPbr
      );
      setBridgeResult(res);
      onNotice?.(res.message);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleExportLiveLinkPlugin = async (target: "blender" | "unreal") => {
    const picked = await open({
      directory: true,
      title: `选择导出 ${target === "unreal" ? "UE5 Live-Link 脚本" : "Blender Live-Link 插件"} 的保存目录`,
    });
    if (typeof picked !== "string" || !picked) return;
    setBusy(true);
    setError("");
    try {
      const res = await api.exportDccLiveLinkPlugin(target, picked);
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
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="studio-modal-card" style={{ width: "min(1060px, 95vw)", maxHeight: "90vh" }}>
        <div className="studio-modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <strong style={{ fontSize: 15, color: "var(--text-primary)" }}>DCC 生态联动中心 2.0</strong>
            <div className="studio-segmented" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={tab === "watch"}
                className={tab === "watch" ? "active" : ""}
                onClick={() => setTab("watch")}
              >
                零拷贝可视化监控目录 ({folders.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "bridge"}
                className={tab === "bridge" ? "active" : ""}
                onClick={() => setTab("bridge")}
              >
                UE5 / Blender PBR Live-Link
              </button>
            </div>
          </div>
          <button type="button" className="secondary-button" onClick={onClose}>
            关闭
          </button>
        </div>

        {error && (
          <div
            style={{
              padding: "9px 18px",
              background: "rgba(239, 108, 115, 0.14)",
              borderBottom: "1px solid rgba(239, 108, 115, 0.3)",
              color: "#ff9b9f",
              fontSize: 12.5,
            }}
          >
            {error}
          </div>
        )}

        {tab === "watch" ? (
          <div style={{ display: "grid", gridTemplateColumns: "270px 1fr", minHeight: 480, flex: 1, overflow: "hidden" }}>
            <div
              style={{
                borderRight: "1px solid var(--border)",
                padding: 14,
                overflowY: "auto",
                display: "flex",
                flexDirection: "column",
                gap: 10,
                background: "rgba(0,0,0,0.12)",
              }}
            >
              <button type="button" className="primary-button" disabled={busy} onClick={() => void handleAddWatchFolder()}>
                + 添加外部监控目录
              </button>
              <p className="muted" style={{ fontSize: 11.5, margin: 0, lineHeight: 1.55 }}>
                零拷贝索引外部硬盘/NAS/工程中的贴图（含 EXR/PSD/TGA/HDR/DDS）、`.blend`、`.uasset`、3D 模型与视频；自动生成轻缩略图并支持直接拖出到 DCC。
              </p>
              {folders.length === 0 ? (
                <div className="muted" style={{ fontSize: 12.5, padding: "20px 6px", textAlign: "center" }}>
                  尚未添加监控目录
                </div>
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
                      <strong style={{ fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {folder.label}
                      </strong>
                      <span className="muted" style={{ fontSize: 11 }}>
                        {folder.available ? `${folder.fileCount} 项` : "离线"}
                      </span>
                    </div>
                    <div className="muted" style={{ fontSize: 11, marginTop: 4, wordBreak: "break-all" }}>
                      {folder.path}
                    </div>
                    {folder.missingCount > 0 && (
                      <div style={{ fontSize: 11, color: "var(--accent-bright)", marginTop: 4 }}>
                        缺失 {folder.missingCount} 个文件
                      </div>
                    )}
                    <div style={{ display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
                      <button
                        type="button"
                        className="secondary-button"
                        style={{ height: 26, padding: "0 8px", fontSize: 11 }}
                        disabled={busy}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleScanFolder(folder.id);
                        }}
                      >
                        <RefreshCw size={11} /> 同步
                      </button>
                      <button
                        type="button"
                        className="secondary-button"
                        style={{ height: 26, padding: "0 8px", fontSize: 11 }}
                        disabled={busy}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleRelinkFolder(folder.id);
                        }}
                      >
                        重定位
                      </button>
                      <button
                        type="button"
                        className="secondary-button danger"
                        style={{ height: 26, padding: "0 8px", fontSize: 11 }}
                        disabled={busy}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleRemoveFolder(folder.id);
                        }}
                      >
                        移除
                      </button>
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
                  style={{
                    flex: 1,
                    minWidth: 180,
                    height: 34,
                    padding: "0 10px",
                    borderRadius: 8,
                    border: "1px solid var(--border-light)",
                    background: "var(--field)",
                    color: "var(--text-primary)",
                  }}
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
                <div className="studio-segmented" role="group" aria-label="监控目录视图切换">
                  <button
                    type="button"
                    className={watchView === "grid" ? "active" : ""}
                    title="缩略图网格视图"
                    onClick={() => setWatchView("grid")}
                  >
                    <Grid3X3 size={14} />
                  </button>
                  <button
                    type="button"
                    className={watchView === "list" ? "active" : ""}
                    title="清单列表视图"
                    onClick={() => setWatchView("list")}
                  >
                    <List size={14} />
                  </button>
                </div>
              </div>

              {activeFolder ? (
                files.length === 0 ? (
                  <div className="muted" style={{ padding: 28, textAlign: "center" }}>
                    当前筛选条件下没有索引文件
                  </div>
                ) : watchView === "grid" ? (
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fill, minmax(176px, 1fr))",
                      gap: 10,
                    }}
                  >
                    {files.map((f) => (
                      <div
                        key={f.id}
                        style={{
                          border: "1px solid var(--border)",
                          borderRadius: 10,
                          padding: 8,
                          background: "rgba(255,255,255,0.02)",
                          display: "flex",
                          flexDirection: "column",
                          gap: 6,
                          opacity: f.available ? 1 : 0.55,
                        }}
                      >
                        <div
                          style={{ cursor: f.available ? "zoom-in" : "default" }}
                          onClick={() => f.available && setPreviewFile(f)}
                        >
                          <WatchThumbnail file={f} size={118} />
                        </div>
                        <div
                          title={f.relativePath}
                          style={{
                            fontSize: 12,
                            fontWeight: 600,
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {f.filename}
                        </div>
                        <div className="muted" style={{ fontSize: 11 }}>
                          .{f.extension.toUpperCase()} · {formatSize(f.fileSize)}
                        </div>
                        {f.available && (
                          <div style={{ display: "flex", gap: 5, marginTop: "auto" }}>
                            {typeof api.startNativeFileDrag === "function" && (
                              <button
                                type="button"
                                className="secondary-button"
                                style={{ height: 26, padding: "0 7px", fontSize: 11, flex: 1 }}
                                title="按住左键直接拖入 UE5 / Blender / PS"
                                onPointerDown={(e) => {
                                  if (e.button !== 0) return;
                                  e.preventDefault();
                                  void api.startNativeFileDrag({ watchFileIds: [f.id] }).catch(() => {});
                                }}
                              >
                                <ExternalLink size={11} /> 拖出
                              </button>
                            )}
                            {onImportWatchFile && (
                              <button
                                type="button"
                                className="secondary-button"
                                style={{ height: 26, padding: "0 7px", fontSize: 11, flex: 1 }}
                                onClick={() => onImportWatchFile(f.fullPath, f.category)}
                              >
                                入库
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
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
                          padding: "8px 11px",
                          border: "1px solid var(--border)",
                          borderRadius: 9,
                          background: "rgba(255,255,255,0.02)",
                          opacity: f.available ? 1 : 0.55,
                        }}
                      >
                        <div style={{ width: 44, flexShrink: 0 }}>
                          <WatchThumbnail file={f} size={40} />
                        </div>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ fontSize: 13, fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {f.filename}
                            {!f.available && (
                              <span style={{ color: "var(--accent-bright)", marginLeft: 8, fontSize: 11 }}>
                                [原文件已移动/缺失]
                              </span>
                            )}
                          </div>
                          <div className="muted" style={{ fontSize: 11, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", marginTop: 2 }}>
                            {f.relativePath} · .{f.extension.toUpperCase()} · {formatSize(f.fileSize)}
                          </div>
                        </div>
                        {f.available && (
                          <div style={{ display: "inline-flex", gap: 6, flexShrink: 0 }}>
                            <button
                              type="button"
                              className="secondary-button"
                              style={{ height: 28, padding: "0 8px", fontSize: 11.5 }}
                              onClick={() => setPreviewFile(f)}
                            >
                              <Eye size={12} /> 速览
                            </button>
                            {typeof api.startNativeFileDrag === "function" && (
                              <button
                                type="button"
                                className="secondary-button"
                                style={{ height: 28, padding: "0 9px", fontSize: 11.5 }}
                                title="按住左键直接拖出到外部软件"
                                onPointerDown={(e) => {
                                  if (e.button !== 0) return;
                                  e.preventDefault();
                                  void api.startNativeFileDrag({ watchFileIds: [f.id] }).catch(() => {});
                                }}
                              >
                                <ExternalLink size={12} /> 按住拖出
                              </button>
                            )}
                            {onImportWatchFile && (
                              <button
                                type="button"
                                className="secondary-button"
                                style={{ height: 28, padding: "0 10px", fontSize: 12 }}
                                onClick={() => onImportWatchFile(f.fullPath, f.category)}
                              >
                                导入到素材库
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )
              ) : (
                <div className="muted" style={{ padding: 28, textAlign: "center" }}>
                  请先在左侧添加或选择一个外部监控目录
                </div>
              )}
            </div>
          </div>
        ) : (
          <div style={{ padding: 18, overflowY: "auto", display: "flex", flexDirection: "column", gap: 14 }}>
            <div
              style={{
                padding: "12px 14px",
                borderRadius: 10,
                border: "1px solid var(--border)",
                background: "rgba(255,255,255,0.02)",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
                flexWrap: "wrap",
              }}
            >
              <div>
                <div style={{ fontSize: 13, fontWeight: 600 }}>当前待桥接素材：{selectedEntryIds.length} 项</div>
                <div className="muted" style={{ fontSize: 12, marginTop: 3 }}>
                  {selectedEntryNames.length > 0
                    ? `${selectedEntryNames.slice(0, 6).join("、")}${selectedEntryNames.length > 6 ? ` 等 ${selectedEntryNames.length} 项` : ""}`
                    : "提示：在图片或 3D 模型库中多选一整套 PBR 贴图（如 Albedo + Normal + ORM）或模型后再打开此处。"}
                </div>
              </div>
              <label
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 7,
                  fontSize: 12.5,
                  padding: "6px 10px",
                  borderRadius: 8,
                  background: "rgba(217, 154, 66, 0.10)",
                  border: "1px solid rgba(217, 154, 66, 0.35)",
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={autoBuildPbr}
                  onChange={(e) => setAutoBuildPbr(e.target.checked)}
                />
                <strong>自动识别 PBR 通道并组装完整材质球节点树</strong>
              </label>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
              <div
                style={{
                  padding: 16,
                  borderRadius: 12,
                  border: "1px solid var(--border)",
                  background: "rgba(255,255,255,0.015)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 10,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <strong style={{ fontSize: 14 }}>Unreal Engine 5 材质桥接 & Live-Link</strong>
                  <button
                    type="button"
                    className="secondary-button"
                    style={{ height: 26, fontSize: 11 }}
                    disabled={busy}
                    onClick={() => void handleExportLiveLinkPlugin("unreal")}
                  >
                    导出 UE5 Live-Link 脚本
                  </button>
                </div>
                <div className="muted" style={{ fontSize: 12 }}>
                  本机已检测 UE 引擎：{ueApps.length > 0 ? ueApps.map((a) => a.name).join(" / ") : "未在默认 Epic Games 目录检测到"}
                </div>
                {ueTargets.length > 0 && (
                  <label style={{ fontSize: 12, display: "flex", flexDirection: "column", gap: 5 }}>
                    快捷选择已关联的 UE 工程
                    <select
                      value={uprojectPath}
                      onChange={(e) => setUprojectPath(e.target.value)}
                      style={{
                        height: 34,
                        padding: "0 8px",
                        borderRadius: 8,
                        border: "1px solid var(--border-light)",
                        background: "var(--field)",
                        color: "var(--text-primary)",
                      }}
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
                    style={{
                      flex: 1,
                      height: 34,
                      padding: "0 10px",
                      borderRadius: 8,
                      border: "1px solid var(--border-light)",
                      background: "var(--field)",
                      color: "var(--text-primary)",
                    }}
                  />
                  <button type="button" className="secondary-button" onClick={() => void handlePickUproject()}>
                    浏览
                  </button>
                </div>
                <label style={{ fontSize: 12, display: "flex", flexDirection: "column", gap: 5 }}>
                  导入到 Content 子目录
                  <input
                    value={ueSubfolder}
                    onChange={(e) => setUeSubfolder(e.target.value)}
                    placeholder="DCCLibrary"
                    style={{
                      height: 34,
                      padding: "0 10px",
                      borderRadius: 8,
                      border: "1px solid var(--border-light)",
                      background: "var(--field)",
                      color: "var(--text-primary)",
                    }}
                  />
                </label>
                <div style={{ display: "flex", gap: 8, marginTop: "auto", flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="primary-button"
                    style={{ flex: 1 }}
                    disabled={busy || selectedEntryIds.length === 0}
                    onClick={() => void handleLiveLinkPush("unreal")}
                  >
                    <PlugZap size={14} /> Live-Link 实时推入 UE5
                  </button>
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={busy || selectedEntryIds.length === 0}
                    onClick={() => void handleSendToUe()}
                  >
                    复制到 Content + 脚本
                  </button>
                </div>
              </div>

              <div
                style={{
                  padding: 16,
                  borderRadius: 12,
                  border: "1px solid var(--border)",
                  background: "rgba(255,255,255,0.015)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 10,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <strong style={{ fontSize: 14 }}>Blender Principled BSDF & Live-Link</strong>
                  <button
                    type="button"
                    className="secondary-button"
                    style={{ height: 26, fontSize: 11 }}
                    disabled={busy}
                    onClick={() => void handleExportLiveLinkPlugin("blender")}
                  >
                    导出 Blender Add-on
                  </button>
                </div>
                <div className="muted" style={{ fontSize: 12, lineHeight: 1.5 }}>
                  支持 GLB/FBX/OBJ/STL/BLEND 导入，自动将 Normal / ORM / Roughness 设为 `Non-Color` 并连好 Principled BSDF 材质球。
                </div>
                <label style={{ fontSize: 12, display: "flex", flexDirection: "column", gap: 5 }}>
                  本机 Blender 可执行文件
                  {blenderApps.length > 0 ? (
                    <select
                      value={selectedBlender}
                      onChange={(e) => setSelectedBlender(e.target.value)}
                      style={{
                        height: 34,
                        padding: "0 8px",
                        borderRadius: 8,
                        border: "1px solid var(--border-light)",
                        background: "var(--field)",
                        color: "var(--text-primary)",
                      }}
                    >
                      {blenderApps.map((b) => (
                        <option key={b.executable} value={b.executable}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      value={selectedBlender}
                      onChange={(e) => setSelectedBlender(e.target.value)}
                      placeholder="未检测到默认安装路径，可手动填写 blender.exe 路径"
                      style={{
                        height: 34,
                        padding: "0 10px",
                        borderRadius: 8,
                        border: "1px solid var(--border-light)",
                        background: "var(--field)",
                        color: "var(--text-primary)",
                      }}
                    />
                  )}
                </label>
                <div style={{ display: "flex", gap: 8, marginTop: "auto", flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="primary-button"
                    style={{ flex: 1 }}
                    disabled={busy || selectedEntryIds.length === 0}
                    onClick={() => void handleLiveLinkPush("blender")}
                  >
                    <PlugZap size={14} /> Live-Link 实时推入 Blender
                  </button>
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={busy || selectedEntryIds.length === 0}
                    onClick={() => void handleSendToBlender(true)}
                  >
                    启动新 Blender 导入
                  </button>
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={busy || selectedEntryIds.length === 0}
                    onClick={() => void handleSendToBlender(false)}
                  >
                    仅导出脚本
                  </button>
                </div>
              </div>
            </div>

            {bridgeResult && (
              <div
                style={{
                  padding: 12,
                  borderRadius: 10,
                  border: "1px solid var(--accent)",
                  background: "var(--accent-bg)",
                  fontSize: 12,
                }}
              >
                <div style={{ fontWeight: 600, color: "var(--accent-bright)" }}>{bridgeResult.message}</div>
                {bridgeResult.scriptPath && (
                  <div className="muted" style={{ marginTop: 4, wordBreak: "break-all" }}>
                    文件位置：{bridgeResult.scriptPath}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {previewFile && (
        <div
          className="studio-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="监控文件速览"
          onClick={(e) => {
            e.stopPropagation();
            if (e.target === e.currentTarget) setPreviewFile(null);
          }}
        >
          <div className="studio-modal-card" style={{ width: "min(680px, 90vw)", padding: 18 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <div>
                <strong>{previewFile.filename}</strong>
                <div className="muted" style={{ fontSize: 11.5 }}>
                  {previewFile.fullPath} · {formatSize(previewFile.fileSize)}
                </div>
              </div>
              <button type="button" className="icon-button" onClick={() => setPreviewFile(null)}>
                <X size={16} />
              </button>
            </div>
            <WatchThumbnail file={previewFile} size={380} />
          </div>
        </div>
      )}
    </div>
  );
}
