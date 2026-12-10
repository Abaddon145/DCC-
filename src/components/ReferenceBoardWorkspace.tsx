import { useCallback, useEffect, useRef, useState } from "react";
import { open, save } from "@tauri-apps/plugin-dialog";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { AlignCenterHorizontal, AlignStartHorizontal, AlignStartVertical, ArrowDownToLine, ArrowLeft, ArrowUpToLine, BringToFront, ClipboardPaste, Contrast, Copy, Download, FlipHorizontal2, FlipVertical2, FolderOpen, Grid3X3, ImagePlus, Lock, Magnet, Maximize2, Pin, PinOff, Pipette, Play, Redo2, RotateCcw, SendToBack, Trash2, Undo2, Unlock, Unplug, X } from "lucide-react";
import type { ReferenceBoardDetail, ReferenceBoardItem, ReferenceBoardItemTransform } from "../types";
import { api } from "../lib/api";
import { alignItems, arrangeItems, cloneItems, reorderItems, type AlignMode, type BoardView } from "../lib/referenceBoard";
import { ReferenceCanvas, type ReferenceCanvasHandle } from "./ReferenceCanvas";
import {registerWorkspaceLeaveGuard} from "../lib/noteSaveGuard";

interface Props {
  initialBoard: ReferenceBoardDetail;
  floating?: boolean;
  onBack?: () => void;
  onDetach?: (boardId: string) => Promise<void>;
  onChanged?: () => void;
  initialItemId?: string | null;
  onLearnSource?: (boardId:string,itemId:string)=>Promise<void>;
  notify: (message: string, error?: boolean) => void;
}

export function ReferenceBoardWorkspace({ initialBoard, initialItemId, floating = false, onBack, onDetach, onChanged, onLearnSource, notify }: Props) {
  const [board, setBoard] = useState(initialBoard);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [toolbarVisible, setToolbarVisible] = useState(true);
  const [pinned, setPinned] = useState(true);
  const [openingSource,setOpeningSource]=useState(false);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [grayscaleMode, setGrayscaleMode] = useState(false);
  const [snapGrid, setSnapGrid] = useState(false);
  const [eyedropperMode, setEyedropperMode] = useState(false);
  const [exportScale, setExportScale] = useState<1 | 2 | 4>(1);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; item: ReferenceBoardItem } | null>(null);
  const sourceBusy=useRef(false);
  const canvas = useRef<ReferenceCanvasHandle>(null);
  const boardRef = useRef(board);
  const persistedIds = useRef(new Set(initialBoard.items.map(item => item.id)));
  const undoStack = useRef<ReferenceBoardItem[][]>([]);
  const redoStack = useRef<ReferenceBoardItem[][]>([]);
  const copiedIds = useRef<string[]>([]);
  const savingPromise = useRef<Promise<void> | null>(null);
  const revision = useRef(0);
  const savedRevision = useRef(0);
  const closeArmed = useRef(false);
  boardRef.current = board;

  const syncHistoryState = () => {
    setCanUndo(undoStack.current.length > 0);
    setCanRedo(redoStack.current.length > 0);
  };
  const markDirty = () => { revision.current += 1; setDirty(true); };
  const pushUndo = (items: ReferenceBoardItem[]) => {
    undoStack.current.push(cloneItems(items));
    if (undoStack.current.length > 50) undoStack.current.shift();
    redoStack.current = [];
    syncHistoryState();
  };
  const commitItems = (before: ReferenceBoardItem[], after: ReferenceBoardItem[]) => {
    if (sameTransforms(before, after)) return;
    pushUndo(before); setBoard(current => ({ ...current, items: cloneItems(after) })); markDirty();
  };
  const mutateItems = (change: (items: ReferenceBoardItem[]) => ReferenceBoardItem[]) => {
    const before = cloneItems(boardRef.current.items); const after = change(cloneItems(before)); commitItems(before, after);
  };

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [contextMenu]);

  const saveNow = useCallback(async () => {
    while (savingPromise.current) await savingPromise.current;
    if (revision.current === savedRevision.current) { setDirty(false); return; }
    const savingRevision = revision.current;
    const current = boardRef.current;
    const currentIds = new Set(current.items.map(item => item.id));
    const deletedIds = [...persistedIds.current].filter(id => !currentIds.has(id));
    const restoredIds = [...currentIds].filter(id => !persistedIds.current.has(id));
    const task = api.saveReferenceBoardChanges({
      boardId: current.id, background: current.background, viewX: current.viewX, viewY: current.viewY, viewScale: current.viewScale,
      items: current.items.map(toTransform), deletedIds, restoredIds
    }).then(() => {
      persistedIds.current = currentIds;
      savedRevision.current = savingRevision;
      setDirty(savedRevision.current !== revision.current);
      onChanged?.();
    }).finally(() => { savingPromise.current = null; setSaving(false); });
    savingPromise.current = task; setSaving(true); await task;
  }, [onChanged]);
  const saveBeforeLeaving=useCallback(async()=>{do{await saveNow();}while(savingPromise.current||revision.current!==savedRevision.current);},[saveNow]);
  useEffect(()=>floating?undefined:registerWorkspaceLeaveGuard(saveBeforeLeaving),[floating,saveBeforeLeaving]);
  useEffect(()=>{
    if(!initialItemId)return;
    if(!initialBoard.items.some(item=>item.id===initialItemId)){notify("参考图已不可用，参考板仍可查看",true);return;}
    setSelectedIds(new Set([initialItemId]));const frame=requestAnimationFrame(()=>canvas.current?.fitSelection());return()=>cancelAnimationFrame(frame);
  },[initialBoard.id,initialItemId]);

  useEffect(() => {
    if (!dirty) return;
    const timer = window.setTimeout(() => { void saveNow().catch(error => notify(`参考板自动保存失败：${String(error)}`, true)); }, 500);
    return () => window.clearTimeout(timer);
  }, [dirty, board, saveNow, notify]);

  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    let unlisten: (() => void) | undefined;
    getCurrentWebviewWindow().onDragDropEvent(event => {
      if (event.payload.type !== "drop") return;
      const paths = event.payload.paths.filter(path => /\.(png|jpe?g|webp|bmp|gif|tiff?)$/i.test(path));
      if (paths.length) {
        const ratio = window.devicePixelRatio || 1;
        const screenPoint = { x: event.payload.position.x / ratio, y: event.payload.position.y / ratio };
        const placement = canvas.current?.pointAt(screenPoint) || center();
        void addPaths(paths, placement);
      }
    }).then(dispose => { unlisten = dispose; }).catch(() => undefined);
    return () => unlisten?.();
  }, [board.id]);

  useEffect(() => {
    if (!floating || !("__TAURI_INTERNALS__" in window)) return;
    let unlisten: (() => void) | undefined;
    getCurrentWebviewWindow().onCloseRequested(async event => {
      if (closeArmed.current) return;
      event.preventDefault();
      try { await saveNow(); closeArmed.current = true; await api.attachReferenceWindow(boardRef.current.id); }
      catch (error) { notify(`关闭悬浮参考板失败：${String(error)}`, true); }
    }).then(dispose => { unlisten = dispose; });
    return () => unlisten?.();
  }, [floating, saveNow, notify]);

  const center = () => canvas.current?.centerPoint() || { x: 0, y: 0 };
  const addReport = (items: ReferenceBoardItem[], skipped: number, warnings: string[]) => {
    if (items.length) {
      pushUndo(boardRef.current.items); items.forEach(item => persistedIds.current.add(item.id));
      setBoard(current => ({ ...current, items: [...current.items, ...items] }));
      setSelectedIds(new Set(items.map(item => item.id))); onChanged?.();
    }
    const suffix = skipped ? `，跳过 ${skipped} 张` : "";
    notify(items.length ? `已加入 ${items.length} 张参考图${suffix}` : warnings[0] || "没有可加入的图片", !items.length);
  };
  const addPaths = async (paths: string[], placement = center()) => {
    try { const report = await api.importReferenceImages(boardRef.current.id, paths, placement); addReport(report.items, report.skipped, report.warnings); }
    catch (error) { notify(`添加参考图失败：${String(error)}`, true); }
  };
  const chooseImages = async () => {
    const result = await open({ multiple: true, filters: [{ name: "参考图片", extensions: ["png", "jpg", "jpeg", "webp", "bmp", "gif", "tif", "tiff"] }] });
    if (result) await addPaths(Array.isArray(result) ? result : [result]);
  };
  const pasteImage = async () => {
    try { const item = await api.pasteReferenceClipboardImage(boardRef.current.id, center()); addReport([item], 0, []); }
    catch (error) { notify(String(error), true); }
  };
  const duplicateSelected = async () => {
    if (!selectedIds.size) return;
    try {
      const before = cloneItems(boardRef.current.items); const items = await api.duplicateReferenceItems(boardRef.current.id, [...selectedIds]);
      pushUndo(before); items.forEach(item => persistedIds.current.add(item.id)); setBoard(current => ({ ...current, items: [...current.items, ...items] })); setSelectedIds(new Set(items.map(item => item.id))); onChanged?.();
    } catch (error) { notify(`复制参考图失败：${String(error)}`, true); }
  };
  const deleteSelected = () => {
    if (!selectedIds.size) return;
    const removable = new Set([...selectedIds].filter(id => !boardRef.current.items.find(i => i.id === id)?.locked));
    if (!removable.size) { notify("所选参考图已锁定，请先解锁再删除"); return; }
    mutateItems(items => items.filter(item => !removable.has(item.id)));
    setSelectedIds(new Set([...selectedIds].filter(id => !removable.has(id))));
  };
  const undo = () => {
    const previous = undoStack.current.pop(); if (!previous) return;
    redoStack.current.push(cloneItems(boardRef.current.items));
    syncHistoryState();
    setBoard(current => ({ ...current, items: previous })); setSelectedIds(new Set()); markDirty();
  };
  const redo = () => {
    const next = redoStack.current.pop(); if (!next) return;
    undoStack.current.push(cloneItems(boardRef.current.items));
    syncHistoryState();
    setBoard(current => ({ ...current, items: next })); setSelectedIds(new Set()); markDirty();
  };
  const reorder = (direction: "front" | "back" | "forward" | "backward") => mutateItems(items => reorderItems(items, selectedIds, direction));
  const arrange = () => mutateItems(items => arrangeItems(items, selectedIds));
  const align = (mode: AlignMode) => mutateItems(items => alignItems(items, selectedIds, mode));
  const toggleSelectedProp = (prop: "flipX" | "flipY" | "grayscale" | "locked") => {
    if (!selectedIds.size) return;
    mutateItems(items => {
      const selected = items.filter(item => selectedIds.has(item.id));
      const nextVal = prop === "locked" ? !selected.every(i => Boolean(i.locked)) : undefined;
      return items.map(item => {
        if (!selectedIds.has(item.id)) return item;
        if (prop !== "locked" && item.locked) return item;
        return { ...item, [prop]: nextVal !== undefined ? nextVal : !item[prop] };
      });
    });
  };
  const handleSampleColor = (hex: string) => {
    void navigator.clipboard?.writeText(hex).catch(() => undefined);
    notify(`已取色并复制：${hex}`);
    setEyedropperMode(false);
  };
  const exportPng = async () => {
    const path = await save({ defaultPath: `${safeFilename(boardRef.current.name)}_${exportScale}x.png`, filters: [{ name: "PNG 图片", extensions: ["png"] }] }); if (!path) return;
    try { await saveBeforeLeaving(); await api.exportReferenceBoard(boardRef.current.id, path, { scale: exportScale }); notify(`参考板 ${exportScale}x PNG 已导出`); }
    catch (error) { notify(`导出失败：${String(error)}`, true); }
  };
  const detach = async () => {
    if (!onDetach) return;
    try { await saveBeforeLeaving(); await onDetach(boardRef.current.id); }
    catch (error) { notify(String(error), true); }
  };
  const attach = async () => {
    try { await saveBeforeLeaving(); closeArmed.current = true; await api.attachReferenceWindow(boardRef.current.id); }
    catch (error) { closeArmed.current = false; notify(String(error), true); }
  };

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (isTyping(event.target)) return;
      const control = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (control && key === "z") { event.preventDefault(); event.shiftKey ? redo() : undo(); }
      else if (control && key === "y") { event.preventDefault(); redo(); }
      else if (control && key === "d") { event.preventDefault(); void duplicateSelected(); }
      else if (control && key === "c") { copiedIds.current = [...selectedIds]; }
      else if (control && key === "v") { event.preventDefault(); if (copiedIds.current.length) { setSelectedIds(new Set(copiedIds.current)); void api.duplicateReferenceItems(boardRef.current.id, copiedIds.current).then(items => addReport(items, 0, [])).catch(error => notify(String(error), true)); } else void pasteImage(); }
      else if (event.key === "Delete" || event.key === "Backspace") { event.preventDefault(); deleteSelected(); }
      else if (!control && key === "f") { event.preventDefault(); event.shiftKey ? canvas.current?.fitSelection() : canvas.current?.fitAll(); }
      else if (!control && key === "g") { event.preventDefault(); setGrayscaleMode(v => !v); }
      else if (!control && key === "h" && selectedIds.size) { event.preventDefault(); toggleSelectedProp("flipX"); }
      else if (!control && key === "v" && selectedIds.size) { event.preventDefault(); toggleSelectedProp("flipY"); }
      else if (!control && key === "l" && selectedIds.size) { event.preventDefault(); toggleSelectedProp("locked"); }
      else if (!control && key === "i") { event.preventDefault(); setEyedropperMode(v => !v); }
      else if (event.key === "0") { canvas.current?.resetView(); }
      else if (event.key === "Escape") { setSelectedIds(new Set()); setEyedropperMode(false); setContextMenu(null); }
      else if (event.key === "Tab" && floating) { event.preventDefault(); setToolbarVisible(value => !value); }
    };
    window.addEventListener("keydown", handler); return () => window.removeEventListener("keydown", handler);
  }, [selectedIds, floating]);

  const openSource=async()=>{
    if(sourceBusy.current||!onLearnSource||selectedIds.size!==1)return;
    const item=[...selectedIds][0];sourceBusy.current=true;setOpeningSource(true);
    try{await saveBeforeLeaving();await onLearnSource(boardRef.current.id,item);}catch(error){notify(`无法打开视频来源：${String(error)}`,true);}finally{sourceBusy.current=false;setOpeningSource(false);}
  };
  const selectedAllLocked = selectedIds.size > 0 && board.items.filter(i => selectedIds.has(i.id)).every(i => Boolean(i.locked));
  const toolbars = <div className={`reference-toolbar ${floating ? "floating" : ""}`} data-no-drag>
    {!floating && <button title="返回参考板列表" onClick={async () => { try{await saveBeforeLeaving();onBack?.();}catch(error){notify(`参考板保存失败：${String(error)}`,true);} }}><ArrowLeft size={16} /></button>}
    <strong title={board.name}>{board.name}</strong><span className="reference-save-state">{saving ? "保存中…" : dirty ? "等待保存" : "已保存"}</span>
    <i />
    <button title="添加本地图片" onClick={() => void chooseImages()}><ImagePlus size={16} /></button>
    <button title="粘贴剪贴板图片" onClick={() => void pasteImage()}><ClipboardPaste size={16} /></button>
    <button title="撤销 Ctrl+Z" disabled={!canUndo} onClick={undo}><Undo2 size={16} /></button>
    <button title="重做 Ctrl+Y" disabled={!canRedo} onClick={redo}><Redo2 size={16} /></button>
    <button title="自动排列" disabled={!board.items.length} onClick={arrange}><Grid3X3 size={16} /></button>
    <button title="全局灰度明度检查 (G)" className={grayscaleMode ? "active" : ""} onClick={() => setGrayscaleMode(v => !v)}><Contrast size={16} /></button>
    <button title="网格吸附 (24px)" className={snapGrid ? "active" : ""} onClick={() => setSnapGrid(v => !v)}><Magnet size={16} /></button>
    <button title="吸管取色复制 HEX (I)" className={eyedropperMode ? "active" : ""} onClick={() => setEyedropperMode(v => !v)}><Pipette size={16} /></button>
    <button title="水平翻转 (H)" disabled={!selectedIds.size} onClick={() => toggleSelectedProp("flipX")}><FlipHorizontal2 size={16} /></button>
    <button title="垂直翻转 (V)" disabled={!selectedIds.size} onClick={() => toggleSelectedProp("flipY")}><FlipVertical2 size={16} /></button>
    <button title={selectedAllLocked ? "解锁所选 (L)" : "锁定所选 (L)"} disabled={!selectedIds.size} className={selectedAllLocked ? "active" : ""} onClick={() => toggleSelectedProp("locked")}>{selectedAllLocked ? <Unlock size={16} /> : <Lock size={16} />}</button>
    {selectedIds.size === 1 && (() => {
      const sel = board.items.find(i => selectedIds.has(i.id));
      if (!sel) return null;
      return <>
        <label title="调整选中图片透明度" style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11, color: "var(--muted)" }}>
          透明度
          <input
            type="range"
            aria-label="单图透明度"
            min={15}
            max={100}
            step={5}
            value={Math.round((sel.opacity ?? 1) * 100)}
            style={{ width: 64, accentColor: "var(--accent)" }}
            onChange={event => {
              const nextOpacity = Number(event.target.value) / 100;
              commitItems(board.items, board.items.map(i => i.id === sel.id ? { ...i, opacity: nextOpacity } : i));
            }}
          />
        </label>
        <button
          title={sel.note ? `备注：${sel.note}` : "编辑图片备注"}
          onClick={() => {
            const nextNote = window.prompt("编辑图片备注（悬停参考图时显示）", sel.note || "");
            if (nextNote !== null) {
              commitItems(board.items, board.items.map(i => i.id === sel.id ? { ...i, note: nextNote.trim() } : i));
            }
          }}
        >
          备注
        </button>
      </>;
    })()}
    {selectedIds.size >= 2 && <>
      <button title="左对齐" onClick={() => align("left")}><AlignStartVertical size={16} /></button>
      <button title="水平居中对齐" onClick={() => align("centerX")}><AlignCenterHorizontal size={16} /></button>
      <button title="顶对齐" onClick={() => align("top")}><AlignStartHorizontal size={16} /></button>
      <select aria-label="更多对齐与统一尺寸" className="reference-toolbar-select" defaultValue="" onChange={event => { if (event.target.value) { align(event.target.value as AlignMode); event.target.value = ""; } }}>
        <option value="">对齐…</option>
        <option value="left">左对齐</option>
        <option value="centerX">水平居中</option>
        <option value="right">右对齐</option>
        <option value="top">顶对齐</option>
        <option value="centerY">垂直居中</option>
        <option value="bottom">底对齐</option>
        <option value="matchWidth">统一宽度</option>
        <option value="matchHeight">统一高度</option>
      </select>
    </>}
    {onLearnSource&&!floating&&<button title="查看图片的视频来源" aria-label="查看图片的视频来源" disabled={selectedIds.size!==1||openingSource} onClick={()=>void openSource()}><Play size={16}/></button>}
    <button title="复制选择 Ctrl+D" disabled={!selectedIds.size} onClick={() => void duplicateSelected()}><Copy size={16} /></button>
    <button title="向前一层" disabled={!selectedIds.size} onClick={() => reorder("forward")}><ArrowUpToLine size={16} /></button>
    <button title="向后一层" disabled={!selectedIds.size} onClick={() => reorder("backward")}><ArrowDownToLine size={16} /></button>
    <button title="置于顶层" disabled={!selectedIds.size} onClick={() => reorder("front")}><BringToFront size={16} /></button>
    <button title="置于底层" disabled={!selectedIds.size} onClick={() => reorder("back")}><SendToBack size={16} /></button>
    <button title="删除选择" className="danger" disabled={!selectedIds.size} onClick={deleteSelected}><Trash2 size={16} /></button>
    <button title="适应全部 F" onClick={() => canvas.current?.fitAll()}><Maximize2 size={16} /></button>
    <label className="reference-background" title="背景颜色"><input type="color" value={board.background} onChange={event => { setBoard(current => ({ ...current, background: event.target.value })); markDirty(); }} /></label>
    <select aria-label="导出倍率" className="reference-toolbar-select" value={exportScale} onChange={event => setExportScale(Number(event.target.value) as 1 | 2 | 4)}>
      <option value={1}>1x</option>
      <option value={2}>2x</option>
      <option value={4}>4x</option>
    </select>
    <button title={`导出 ${exportScale}x PNG`} onClick={() => void exportPng()}><Download size={16} /></button>
    {!floating && <button title="分离为悬浮窗口" onClick={() => void detach()}><Unplug size={16} /></button>}
    {floating && <><button title={pinned ? "取消置顶" : "始终置顶"} onClick={async () => { const next = !pinned; try { await api.setReferenceWindowAlwaysOnTop(next); setPinned(next); } catch (error) { notify(String(error), true); } }}>{pinned ? <Pin size={16} /> : <PinOff size={16} />}</button><button title="收回主窗口" onClick={() => void attach()}><RotateCcw size={16} /></button><button title="关闭并收回" className="danger" onClick={() => void attach()}><X size={16} /></button></>}
  </div>;

  const dragFloatingWindow = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!floating || !event.altKey || event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (!target.closest(".reference-canvas") || target.closest(".reference-board-item")) return;
    event.preventDefault(); event.stopPropagation();
    void getCurrentWebviewWindow().startDragging().catch(error => notify(`移动悬浮窗口失败：${String(error)}`, true));
  };

  return <div className={`reference-workspace ${floating ? "floating" : ""}`} onPointerDownCapture={dragFloatingWindow}>
    {floating && <div className="reference-window-drag-strip" data-tauri-drag-region>{toolbarVisible && toolbars}<span data-tauri-drag-region /></div>}
    {!floating && toolbars}
    <ReferenceCanvas
      ref={canvas}
      items={board.items}
      view={{ x: board.viewX, y: board.viewY, scale: board.viewScale }}
      background={board.background}
      selectedIds={selectedIds}
      grayscaleMode={grayscaleMode}
      snapGrid={snapGrid}
      eyedropperMode={eyedropperMode}
      onSampleColor={handleSampleColor}
      onItemContextMenu={(event, item) => setContextMenu({ x: event.clientX, y: event.clientY, item })}
      onSelectionChange={setSelectedIds}
      onItemsLive={items => setBoard(current => ({ ...current, items }))}
      onItemsCommit={commitItems}
      onViewChange={(view: BoardView, commit) => { setBoard(current => ({ ...current, viewX: view.x, viewY: view.y, viewScale: view.scale })); if (commit) markDirty(); }}
    />
    {contextMenu && <div className="reference-portal-menu" style={{ left: Math.min(contextMenu.x, window.innerWidth - 188), top: Math.min(contextMenu.y, window.innerHeight - 280) }} onPointerDown={e => e.stopPropagation()}>
      <button onClick={() => { toggleSelectedProp("flipX"); setContextMenu(null); }}>水平翻转 (H)</button>
      <button onClick={() => { toggleSelectedProp("flipY"); setContextMenu(null); }}>垂直翻转 (V)</button>
      <button onClick={() => { toggleSelectedProp("grayscale"); setContextMenu(null); }}>{contextMenu.item.grayscale ? "恢复彩色" : "单图灰度检查"}</button>
      <button onClick={() => { toggleSelectedProp("locked"); setContextMenu(null); }}>{contextMenu.item.locked ? "解锁图片 (L)" : "锁定图片 (L)"}</button>
      <button onClick={() => { reorder("front"); setContextMenu(null); }}>置于顶层</button>
      <button onClick={() => { reorder("back"); setContextMenu(null); }}>置于底层</button>
      <button onClick={() => { void duplicateSelected(); setContextMenu(null); }}>复制 (Ctrl+D)</button>
      <button onClick={() => { deleteSelected(); setContextMenu(null); }}>删除 (Delete)</button>
    </div>}
    {!board.items.length && <div className="reference-empty-overlay"><FolderOpen size={34} /><strong>把参考图片放到这里</strong><span>从素材库加入、拖入本地图片，或粘贴剪贴板截图</span><button className="primary-button" onClick={() => void chooseImages()}><ImagePlus size={16} />选择图片</button></div>}
  </div>;
}

function toTransform(item: ReferenceBoardItem): ReferenceBoardItemTransform {
  return {
    id: item.id, x: item.x, y: item.y, width: item.width, height: item.height, rotation: item.rotation, zIndex: item.zIndex,
    flipX: item.flipX, flipY: item.flipY, grayscale: item.grayscale, opacity: item.opacity, locked: item.locked, note: item.note,
  };
}
function sameTransforms(a: ReferenceBoardItem[], b: ReferenceBoardItem[]) {
  return a.length === b.length && a.every((item, index) => {
    const next = b[index];
    return next && item.id === next.id && item.x === next.x && item.y === next.y && item.width === next.width && item.height === next.height
      && item.rotation === next.rotation && item.zIndex === next.zIndex
      && Boolean(item.flipX) === Boolean(next.flipX) && Boolean(item.flipY) === Boolean(next.flipY)
      && Boolean(item.grayscale) === Boolean(next.grayscale) && (item.opacity ?? 1) === (next.opacity ?? 1)
      && Boolean(item.locked) === Boolean(next.locked) && (item.note ?? "") === (next.note ?? "");
  });
}
function safeFilename(value: string) { return value.replace(/[<>:"/\\|?*]/g, "_").trim() || "参考板"; }
function isTyping(target: EventTarget | null) { return Boolean((target as HTMLElement | null)?.closest("input,textarea,[contenteditable='true']")); }
