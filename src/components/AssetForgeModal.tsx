import { useEffect, useMemo, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { Film, FlipVertical2, Grid3X3, Layers, Scaling, Sparkles, X } from "lucide-react";
import { api, mediaLibraryFileUrl } from "../lib/api";
import type { MediaEntry } from "../types";

export interface AssetForgeModalProps {
  initialTab?: "orm" | "normal" | "pot" | "tiling";
  selectedEntries?: MediaEntry[];
  libraryImages?: MediaEntry[];
  currentFolderId?: string | null;
  onClose: () => void;
  onCompleted?: () => void;
  onNotify: (message: string, error?: boolean) => void;
}

export function AssetForgeModal({
  initialTab = "orm",
  selectedEntries = [],
  libraryImages = [],
  currentFolderId = null,
  onClose,
  onCompleted,
  onNotify,
}: AssetForgeModalProps) {
  const [tab, setTab] = useState<"orm" | "normal" | "pot" | "tiling">(initialTab);
  const [pool, setPool] = useState<MediaEntry[]>(libraryImages);
  const [busy, setBusy] = useState(false);
  const [importToLibrary, setImportToLibrary] = useState(true);
  const [outputDir, setOutputDir] = useState("");
  const [resultMessage, setResultMessage] = useState("");

  // ORM state
  const [ormMode, setOrmMode] = useState<"pack" | "unpack">("pack");
  const [aoId, setAoId] = useState("");
  const [roughId, setRoughId] = useState("");
  const [metalId, setMetalId] = useState("");
  const [ormSourceId, setOrmSourceId] = useState("");
  const [ormSize, setOrmSize] = useState<number>(0);
  const [ormFormat, setOrmFormat] = useState("png");
  const [ormName, setOrmName] = useState("");

  // Normal flip state
  const [normalConvention, setNormalConvention] = useState<"opengl" | "directx">("opengl");
  const [normalFormat, setNormalFormat] = useState("keep");

  // POT resize & convert state
  const [potMaxSize, setPotMaxSize] = useState<number>(2048);
  const [forceSquarePot, setForceSquarePot] = useState(false);
  const [convertFormat, setConvertFormat] = useState("webp");

  // Tiling & Sequence state
  const [tileCount, setTileCount] = useState<2 | 3 | 4>(3);
  const [showTileSeams, setShowTileSeams] = useState(true);
  const [tilePreviewId, setTilePreviewId] = useState("");
  const [seqFps, setSeqFps] = useState<number>(24);
  const [seqFormat, setSeqFormat] = useState<"mp4" | "gif">("mp4");
  const [seqName, setSeqName] = useState("");

  useEffect(() => {
    if (libraryImages.length > 0) {
      setPool(libraryImages);
      return;
    }
    if (typeof api.searchMediaEntries === "function") {
      void api
        .searchMediaEntries({
          kind: "image",
          query: "",
          folderId: null,
          includeChildFolders: true,
          tags: [],
          formats: [],
          favoriteOnly: false,
          sort: "updated",
          offset: 0,
          limit: 160,
        })
        .then((page) => setPool(page.items))
        .catch(() => {});
    }
  }, [libraryImages]);

  const activeSelection = useMemo(() => {
    if (selectedEntries.length > 0) return selectedEntries;
    return pool.slice(0, 1);
  }, [selectedEntries, pool]);

  // Auto-detect AO / Roughness / Metallic from selected entries by filename convention
  useEffect(() => {
    const candidates = selectedEntries.length > 0 ? selectedEntries : pool.slice(0, 12);
    for (const entry of candidates) {
      const lower = entry.name.toLowerCase();
      if (!aoId && /(?:^|[_\-\s])(ao|ambientocclusion|occlusion)(?:$|[_\-\s.])/.test(lower)) {
        setAoId(entry.id);
      } else if (!roughId && /(?:^|[_\-\s])(rough|roughness|rgh)(?:$|[_\-\s.])/.test(lower)) {
        setRoughId(entry.id);
      } else if (!metalId && /(?:^|[_\-\s])(metal|metallic|metalness|mtl)(?:$|[_\-\s.])/.test(lower)) {
        setMetalId(entry.id);
      }
      if (!ormSourceId && /(?:^|[_\-\s])(orm|arm|rma)(?:$|[_\-\s.])/.test(lower)) {
        setOrmSourceId(entry.id);
      }
    }
    if (!tilePreviewId && (selectedEntries[0] || pool[0])) {
      setTilePreviewId((selectedEntries[0] || pool[0]).id);
    }
  }, [selectedEntries, pool]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const pickOutputDirectory = async () => {
    const picked = await open({ directory: true, title: "选择批处理贴图导出目录" });
    if (typeof picked === "string" && picked) setOutputDir(picked);
  };

  const runOrmAction = async () => {
    if (busy) return;
    setBusy(true);
    setResultMessage("");
    try {
      if (ormMode === "pack") {
        const res = await api.forgePackOrm({
          aoEntryId: aoId || null,
          roughnessEntryId: roughId || null,
          metallicEntryId: metalId || null,
          targetSize: ormSize > 0 ? ormSize : null,
          outputFormat: ormFormat,
          outputName: ormName.trim() || null,
          outputDir: outputDir.trim() || null,
          folderId: currentFolderId,
          importToLibrary,
        });
        setResultMessage(res.message);
        onNotify(res.message);
      } else {
        if (!ormSourceId) throw new Error("请选择要拆分的 ORM 贴图");
        const res = await api.forgeUnpackOrm({
          ormEntryId: ormSourceId,
          outputFormat: ormFormat,
          outputDir: outputDir.trim() || null,
          folderId: currentFolderId,
          importToLibrary,
        });
        setResultMessage(res.message);
        onNotify(res.message);
      }
      onCompleted?.();
    } catch (e) {
      onNotify(String(e), true);
    } finally {
      setBusy(false);
    }
  };

  const runNormalFlip = async () => {
    if (busy || activeSelection.length === 0) return;
    setBusy(true);
    setResultMessage("");
    try {
      const res = await api.forgeFlipNormalGreen({
        entryIds: activeSelection.map((e) => e.id),
        targetConvention: normalConvention,
        outputFormat: normalFormat === "keep" ? null : normalFormat,
        outputDir: outputDir.trim() || null,
        folderId: currentFolderId,
        importToLibrary,
      });
      setResultMessage(res.message);
      onNotify(res.message);
      onCompleted?.();
    } catch (e) {
      onNotify(String(e), true);
    } finally {
      setBusy(false);
    }
  };

  const runBatchConvert = async () => {
    if (busy || activeSelection.length === 0) return;
    setBusy(true);
    setResultMessage("");
    try {
      const res = await api.forgeBatchConvertTextures({
        entryIds: activeSelection.map((e) => e.id),
        maxSize: potMaxSize > 0 ? potMaxSize : null,
        forceSquarePot,
        outputFormat: convertFormat,
        outputDir: outputDir.trim() || null,
        folderId: currentFolderId,
        importToLibrary,
      });
      setResultMessage(res.message);
      onNotify(res.message);
      onCompleted?.();
    } catch (e) {
      onNotify(String(e), true);
    } finally {
      setBusy(false);
    }
  };

  const runSequenceCompose = async () => {
    if (busy) return;
    const targets = selectedEntries.length >= 2 ? selectedEntries : pool.slice(0, 24);
    if (targets.length < 2) {
      onNotify("请在图片库中多选至少 2 张序列帧图片", true);
      return;
    }
    setBusy(true);
    setResultMessage("");
    try {
      const res = await api.forgeComposeSequence({
        entryIds: targets.map((e) => e.id),
        fps: seqFps,
        outputFormat: seqFormat,
        maxWidth: 1920,
        outputName: seqName.trim() || null,
        outputDir: outputDir.trim() || null,
        folderId: currentFolderId,
        importToLibrary,
      });
      setResultMessage(res.message);
      onNotify(res.message);
      onCompleted?.();
    } catch (e) {
      onNotify(String(e), true);
    } finally {
      setBusy(false);
    }
  };

  const tilePreviewEntry = pool.find((e) => e.id === tilePreviewId) || selectedEntries[0] || null;
  const tilePreviewUrl = tilePreviewEntry
    ? mediaLibraryFileUrl(tilePreviewEntry.thumbnailFileId || tilePreviewEntry.primaryFileId)
    : "";

  return (
    <div
      className="studio-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="CG 贴图与媒体批处理工坊"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="studio-modal-card" style={{ width: "min(920px, 95vw)", maxHeight: "90vh" }}>
        <div className="studio-modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <strong style={{ fontSize: 15, display: "inline-flex", alignItems: "center", gap: 7 }}>
              <Sparkles size={16} style={{ color: "var(--accent)" }} />
              CG 贴图与媒体批处理工坊 (Asset Forge)
            </strong>
            <div className="studio-segmented" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={tab === "orm"}
                className={tab === "orm" ? "active" : ""}
                onClick={() => setTab("orm")}
              >
                <Layers size={13} /> UE ORM 通道
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "normal"}
                className={tab === "normal" ? "active" : ""}
                onClick={() => setTab("normal")}
              >
                <FlipVertical2 size={13} /> 法线 DX↔GL
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "pot"}
                className={tab === "pot" ? "active" : ""}
                onClick={() => setTab("pot")}
              >
                <Scaling size={13} /> POT 缩放/转格式
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "tiling"}
                className={tab === "tiling" ? "active" : ""}
                onClick={() => setTab("tiling")}
              >
                <Grid3X3 size={13} /> 无缝检视 & 序列帧
              </button>
            </div>
          </div>
          <button type="button" className="icon-button" aria-label="关闭工坊" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div style={{ padding: 18, overflowY: "auto", display: "flex", flexDirection: "column", gap: 16 }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              flexWrap: "wrap",
              padding: "10px 14px",
              borderRadius: 10,
              background: "rgba(255,255,255,0.025)",
              border: "1px solid var(--border)",
            }}
          >
            <span style={{ fontSize: 12.5 }}>
              当前选中贴图：<strong>{selectedEntries.length}</strong> 张
              {selectedEntries.length === 0 && pool.length > 0 && "（可在图片库多选后打开，或在下方直接指定）"}
            </span>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={importToLibrary}
                  onChange={(e) => setImportToLibrary(e.target.checked)}
                />
                生成后自动导入当前素材库
              </label>
              <div style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                <input
                  value={outputDir}
                  onChange={(e) => setOutputDir(e.target.value)}
                  placeholder="可选：额外导出到本地目录"
                  style={{
                    width: 210,
                    height: 30,
                    padding: "0 8px",
                    fontSize: 12,
                    borderRadius: 7,
                    border: "1px solid var(--border-light)",
                    background: "var(--field)",
                    color: "var(--text-primary)",
                  }}
                />
                <button type="button" className="secondary-button" style={{ height: 30, fontSize: 12 }} onClick={() => void pickOutputDirectory()}>
                  选择目录
                </button>
              </div>
            </div>
          </div>

          {tab === "orm" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <div>
                  <strong style={{ fontSize: 14 }}>Unreal Engine 标准 ORM 通道贴图合成 / 拆分</strong>
                  <p className="muted" style={{ margin: "3px 0 0", fontSize: 12 }}>
                    将环境光遮蔽 (R=AO)、粗糙度 (G=Roughness)、金属度 (B=Metallic) 合并为单张贴图，节省 2 个 Texture Sampler 与显存带宽。
                  </p>
                </div>
                <div className="studio-segmented">
                  <button type="button" className={ormMode === "pack" ? "active" : ""} onClick={() => setOrmMode("pack")}>
                    三合一打包 (Pack)
                  </button>
                  <button type="button" className={ormMode === "unpack" ? "active" : ""} onClick={() => setOrmMode("unpack")}>
                    单图拆分 (Unpack)
                  </button>
                </div>
              </div>

              {ormMode === "pack" ? (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 12 }}>
                  {[
                    { label: "R 通道 · AO (环境光遮蔽)", val: aoId, set: setAoId, fallback: "留空默认纯白 (255)" },
                    { label: "G 通道 · Roughness (粗糙度)", val: roughId, set: setRoughId, fallback: "留空默认中性 (128)" },
                    { label: "B 通道 · Metallic (金属度)", val: metalId, set: setMetalId, fallback: "留空默认非金属 (0)" },
                  ].map((slot) => (
                    <label
                      key={slot.label}
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: 6,
                        padding: 12,
                        borderRadius: 10,
                        border: "1px solid var(--border)",
                        background: "rgba(255,255,255,0.015)",
                        fontSize: 12,
                      }}
                    >
                      <strong>{slot.label}</strong>
                      <select
                        value={slot.val}
                        onChange={(e) => slot.set(e.target.value)}
                        style={{
                          height: 32,
                          padding: "0 8px",
                          borderRadius: 7,
                          border: "1px solid var(--border-light)",
                          background: "var(--field)",
                          color: "var(--text-primary)",
                        }}
                      >
                        <option value="">-- {slot.fallback} --</option>
                        {pool.map((img) => (
                          <option key={img.id} value={img.id}>
                            {img.name} ({img.format.toUpperCase()})
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
              ) : (
                <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12.5 }}>
                  选择待拆分的 ORM / ARM 贴图
                  <select
                    value={ormSourceId}
                    onChange={(e) => setOrmSourceId(e.target.value)}
                    style={{
                      height: 34,
                      padding: "0 8px",
                      borderRadius: 8,
                      border: "1px solid var(--border-light)",
                      background: "var(--field)",
                      color: "var(--text-primary)",
                    }}
                  >
                    <option value="">-- 请选择一张合成通道贴图 --</option>
                    {pool.map((img) => (
                      <option key={img.id} value={img.id}>
                        {img.name} ({img.format.toUpperCase()})
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-end" }}>
                {ormMode === "pack" && (
                  <>
                    <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                      输出分辨率
                      <select
                        value={ormSize}
                        onChange={(e) => setOrmSize(Number(e.target.value))}
                        style={{ height: 34, padding: "0 8px", borderRadius: 8, border: "1px solid var(--border-light)", background: "var(--field)", color: "var(--text-primary)" }}
                      >
                        <option value={0}>跟随输入贴图最大尺寸</option>
                        <option value={4096}>4096 × 4096 (4K POT)</option>
                        <option value={2048}>2048 × 2048 (2K POT)</option>
                        <option value={1024}>1024 × 1024 (1K POT)</option>
                        <option value={512}>512 × 512</option>
                      </select>
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, flex: 1, minWidth: 180 }}>
                      输出贴图命名（可选）
                      <input
                        value={ormName}
                        onChange={(e) => setOrmName(e.target.value)}
                        placeholder="例如：T_RockCliff_ORM"
                        style={{ height: 34, padding: "0 10px", borderRadius: 8, border: "1px solid var(--border-light)", background: "var(--field)", color: "var(--text-primary)" }}
                      />
                    </label>
                  </>
                )}
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                  无损格式
                  <select
                    value={ormFormat}
                    onChange={(e) => setOrmFormat(e.target.value)}
                    style={{ height: 34, padding: "0 8px", borderRadius: 8, border: "1px solid var(--border-light)", background: "var(--field)", color: "var(--text-primary)" }}
                  >
                    <option value="png">PNG (推荐)</option>
                    <option value="tga">TGA (UE/游戏工业标准)</option>
                    <option value="webp">WebP</option>
                  </select>
                </label>
                <button
                  type="button"
                  className="primary-button"
                  disabled={busy}
                  onClick={() => void runOrmAction()}
                >
                  {busy ? "处理中…" : ormMode === "pack" ? "一键合成 ORM 贴图" : "一键拆分为 3 张贴图"}
                </button>
              </div>
            </div>
          )}

          {tab === "normal" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div>
                <strong style={{ fontSize: 14 }}>法线贴图 DirectX ↔ OpenGL 绿通道 (Y+) 无损反转</strong>
                <p className="muted" style={{ margin: "3px 0 0", fontSize: 12 }}>
                  Unreal Engine / Substance 默认使用 DirectX (-Y)，而 Blender / Three.js / Unity 默认使用 OpenGL (+Y)。一键无损翻转 Green 通道（G = 255 - G）即可消除凹凸方向反相问题。
                </p>
              </div>
              <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-end" }}>
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                  目标坐标系后缀标记
                  <select
                    value={normalConvention}
                    onChange={(e) => setNormalConvention(e.target.value as "opengl" | "directx")}
                    style={{ height: 34, padding: "0 8px", borderRadius: 8, border: "1px solid var(--border-light)", background: "var(--field)", color: "var(--text-primary)" }}
                  >
                    <option value="opengl">转为 OpenGL (+Y · Blender / Three.js)</option>
                    <option value="directx">转为 DirectX (-Y · Unreal Engine 5)</option>
                  </select>
                </label>
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                  输出格式
                  <select
                    value={normalFormat}
                    onChange={(e) => setNormalFormat(e.target.value)}
                    style={{ height: 34, padding: "0 8px", borderRadius: 8, border: "1px solid var(--border-light)", background: "var(--field)", color: "var(--text-primary)" }}
                  >
                    <option value="keep">保持原格式 (PNG/TGA)</option>
                    <option value="png">PNG</option>
                    <option value="tga">TGA</option>
                    <option value="webp">WebP</option>
                  </select>
                </label>
                <button
                  type="button"
                  className="primary-button"
                  disabled={busy || activeSelection.length === 0}
                  onClick={() => void runNormalFlip()}
                >
                  {busy ? "反转中…" : `批量反转法线绿通道 (${activeSelection.length} 张)`}
                </button>
              </div>
            </div>
          )}

          {tab === "pot" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div>
                <strong style={{ fontSize: 14 }}>2 的幂次 (Power-of-Two) 贴图批量降采样与格式互转</strong>
                <p className="muted" style={{ margin: "3px 0 0", fontSize: 12 }}>
                  将 8K/4K 重型贴图批量规格化为 2048 / 1024 / 512，确保引擎正常生成 Mipmaps 与流送压缩，支持 PNG / TGA / WebP / JPG 互转。
                </p>
              </div>
              <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-end" }}>
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                  目标最大边长
                  <select
                    value={potMaxSize}
                    onChange={(e) => setPotMaxSize(Number(e.target.value))}
                    style={{ height: 34, padding: "0 8px", borderRadius: 8, border: "1px solid var(--border-light)", background: "var(--field)", color: "var(--text-primary)" }}
                  >
                    <option value={0}>保持原始分辨率（仅转换格式）</option>
                    <option value={4096}>4096 px (4K)</option>
                    <option value={2048}>2048 px (2K)</option>
                    <option value={1024}>1024 px (1K)</option>
                    <option value={512}>512 px</option>
                    <option value={256}>256 px</option>
                  </select>
                </label>
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                  目标格式
                  <select
                    value={convertFormat}
                    onChange={(e) => setConvertFormat(e.target.value)}
                    style={{ height: 34, padding: "0 8px", borderRadius: 8, border: "1px solid var(--border-light)", background: "var(--field)", color: "var(--text-primary)" }}
                  >
                    <option value="png">PNG</option>
                    <option value="tga">TGA</option>
                    <option value="webp">WebP</option>
                    <option value="jpg">JPG</option>
                  </select>
                </label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, height: 34, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={forceSquarePot}
                    onChange={(e) => setForceSquarePot(e.target.checked)}
                  />
                  强制正方形 1:1 POT (游戏引擎 Mipmap 规范)
                </label>
                <button
                  type="button"
                  className="primary-button"
                  disabled={busy || activeSelection.length === 0}
                  onClick={() => void runBatchConvert()}
                >
                  {busy ? "批量转换中…" : `开始批量处理 (${activeSelection.length} 张)`}
                </button>
              </div>
            </div>
          )}

          {tab === "tiling" && (
            <div style={{ display: "grid", gridTemplateColumns: "1.15fr 0.85fr", gap: 16 }}>
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                  <strong style={{ fontSize: 13.5 }}>无缝贴图连续平铺检视器</strong>
                  <div style={{ display: "inline-flex", gap: 8, alignItems: "center" }}>
                    <select
                      aria-label="选择平铺预览贴图"
                      value={tilePreviewId}
                      onChange={(e) => setTilePreviewId(e.target.value)}
                      style={{ maxWidth: 180, height: 28, fontSize: 11.5, borderRadius: 6, border: "1px solid var(--border-light)", background: "var(--field)", color: "var(--text-primary)" }}
                    >
                      {pool.map((img) => (
                        <option key={img.id} value={img.id}>
                          {img.name}
                        </option>
                      ))}
                    </select>
                    <div className="studio-segmented">
                      {([2, 3, 4] as const).map((n) => (
                        <button key={n} type="button" className={tileCount === n ? "active" : ""} onClick={() => setTileCount(n)}>
                          {n}×{n}
                        </button>
                      ))}
                    </div>
                    <label style={{ fontSize: 11.5, display: "inline-flex", alignItems: "center", gap: 4 }}>
                      <input type="checkbox" checked={showTileSeams} onChange={(e) => setShowTileSeams(e.target.checked)} />
                      接缝辅助线
                    </label>
                  </div>
                </div>
                <div
                  style={{
                    width: "100%",
                    aspectRatio: "1 / 1",
                    maxHeight: 330,
                    borderRadius: 10,
                    overflow: "hidden",
                    border: "1px solid var(--border)",
                    display: "grid",
                    gridTemplateColumns: `repeat(${tileCount}, 1fr)`,
                    gridTemplateRows: `repeat(${tileCount}, 1fr)`,
                    background: "#0d0e11",
                  }}
                >
                  {tilePreviewUrl ? (
                    Array.from({ length: tileCount * tileCount }).map((_, idx) => (
                      <div
                        key={idx}
                        style={{
                          backgroundImage: `url("${tilePreviewUrl}")`,
                          backgroundSize: "100% 100%",
                          outline: showTileSeams ? "1px dashed rgba(217, 154, 66, 0.55)" : "none",
                        }}
                      />
                    ))
                  ) : (
                    <div className="muted" style={{ gridColumn: "1 / -1", display: "flex", alignItems: "center", justifyContent: "center" }}>
                      暂无可预览的图片
                    </div>
                  )}
                </div>
              </div>

              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 12,
                  padding: 14,
                  borderRadius: 12,
                  border: "1px solid var(--border)",
                  background: "rgba(255,255,255,0.015)",
                }}
              >
                <strong style={{ fontSize: 13.5, display: "inline-flex", alignItems: "center", gap: 6 }}>
                  <Film size={15} style={{ color: "var(--accent)" }} />
                  渲染序列帧 → MP4 / 高清调色板 GIF
                </strong>
                <p className="muted" style={{ margin: 0, fontSize: 12, lineHeight: 1.55 }}>
                  在图片库中多选一组渲染序列帧（自动按 `frame_1 → frame_2 → frame_10` 自然序号排列），调用内置 FFmpeg 一键压制 H.264 视频或带 Palettegen 调色板的高清动图。
                </p>
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                  帧率 (FPS)
                  <select
                    value={seqFps}
                    onChange={(e) => setSeqFps(Number(e.target.value))}
                    style={{ height: 32, padding: "0 8px", borderRadius: 7, border: "1px solid var(--border-light)", background: "var(--field)", color: "var(--text-primary)" }}
                  >
                    <option value={12}>12 FPS (手绘/定格动画)</option>
                    <option value={24}>24 FPS (影视标准)</option>
                    <option value={30}>30 FPS (日常预览/转盘)</option>
                    <option value={60}>60 FPS (高帧率实机演示)</option>
                  </select>
                </label>
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                  封装格式
                  <select
                    value={seqFormat}
                    onChange={(e) => setSeqFormat(e.target.value as "mp4" | "gif")}
                    style={{ height: 32, padding: "0 8px", borderRadius: 7, border: "1px solid var(--border-light)", background: "var(--field)", color: "var(--text-primary)" }}
                  >
                    <option value="mp4">MP4 (H.264 · 自动入视频库)</option>
                    <option value="gif">GIF (Palettegen 高清调色板 · 自动入图片库)</option>
                  </select>
                </label>
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                  输出名称（可选）
                  <input
                    value={seqName}
                    onChange={(e) => setSeqName(e.target.value)}
                    placeholder="例如：Turntable_HeroProp_v01"
                    style={{ height: 32, padding: "0 8px", borderRadius: 7, border: "1px solid var(--border-light)", background: "var(--field)", color: "var(--text-primary)" }}
                  />
                </label>
                <button
                  type="button"
                  className="primary-button"
                  style={{ marginTop: "auto" }}
                  disabled={busy}
                  onClick={() => void runSequenceCompose()}
                >
                  {busy
                    ? "FFmpeg 合成中…"
                    : `一键合成 ${seqFormat.toUpperCase()} (${selectedEntries.length >= 2 ? selectedEntries.length : Math.min(24, pool.length)} 帧)`}
                </button>
              </div>
            </div>
          )}

          {resultMessage && (
            <div
              role="status"
              style={{
                padding: "10px 14px",
                borderRadius: 9,
                border: "1px solid var(--accent)",
                background: "var(--accent-bg)",
                color: "var(--accent-bright)",
                fontSize: 12.5,
              }}
            >
              {resultMessage}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
