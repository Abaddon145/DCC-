import { useRef, useState } from "react";
import { Bookmark, BookPlus, Brain, Camera, Check, Copy, Edit3, Layers, PauseCircle, Trash2, X } from "lucide-react";
import { api } from "../../lib/api";
import { knowledgeApi } from "../../lib/knowledge";
import { learningApi } from "./api";
import { learningTime } from "./LearningControls";
import {
  studyNotesToFlashcardsDoc,
  studyNotesToTipTapDoc,
  type StudyNoteItem,
} from "./learningStudioUtils";

export interface StudyNotesPanelProps {
  libraryId: string;
  courseId: string;
  courseTitle: string;
  currentPositionMs: number;
  items: StudyNoteItem[];
  onAdd: (
    text: string,
    kind: "note" | "bookmark",
    timeMs: number,
    extra?: { tag?: StudyNoteItem["tag"]; frameDataUrl?: string | null }
  ) => void;
  onUpdate?: (id: string, patch: Partial<Pick<StudyNoteItem, "text" | "tag">>) => void;
  onDelete: (id: string) => void;
  onSeek: (ms: number) => void;
  onAutoPause?: () => void;
  onAutoResume?: () => void;
  notify?: (message: string, error?: boolean) => void;
}

const TAG_META: Record<NonNullable<StudyNoteItem["tag"]>, string> = {
  point: "要点",
  step: "实操",
  question: "疑问",
  bookmark: "书签",
};

async function compressFrameDataUrl(dataUrl: string): Promise<string> {
  if (typeof document === "undefined" || typeof Image === "undefined") return dataUrl;
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const maxW = 520;
        const scale = img.width > maxW ? maxW / img.width : 1;
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const compressed = canvas.toDataURL("image/jpeg", 0.72);
        resolve(compressed.length < dataUrl.length ? compressed : dataUrl);
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

export function StudyNotesPanel({
  libraryId,
  courseId,
  courseTitle,
  currentPositionMs,
  items,
  onAdd,
  onUpdate,
  onDelete,
  onSeek,
  onAutoPause,
  onAutoResume,
  notify,
}: StudyNotesPanelProps) {
  const [draft, setDraft] = useState("");
  const [tag, setTag] = useState<NonNullable<StudyNoteItem["tag"]>>("point");
  const [filterTag, setFilterTag] = useState<"all" | NonNullable<StudyNoteItem["tag"]>>("all");
  const [autoPause, setAutoPause] = useState(true);
  const [capturingFrame, setCapturingFrame] = useState(false);
  const [pendingFrame, setPendingFrame] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");
  const [exporting, setExporting] = useState(false);
  const didPauseForDraft = useRef(false);

  const sorted = [...items]
    .filter((item) => filterTag === "all" || (item.tag || (item.kind === "bookmark" ? "bookmark" : "point")) === filterTag)
    .sort((a, b) => a.timeMs - b.timeMs);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed) return;
    const timeMs = Math.max(0, Math.floor(currentPositionMs));
    if (tag !== "point" || pendingFrame) {
      onAdd(trimmed, "note", timeMs, { tag, frameDataUrl: pendingFrame });
    } else {
      onAdd(trimmed, "note", timeMs);
    }
    setDraft("");
    setPendingFrame(null);
    if (autoPause && didPauseForDraft.current) {
      didPauseForDraft.current = false;
      onAutoResume?.();
    }
  };

  const handleCaptureFrame = async () => {
    if (capturingFrame) return;
    setCapturingFrame(true);
    try {
      const pos = Math.max(0, Math.floor(currentPositionMs));
      const task = await learningApi.startExcerptTask(libraryId, {
        action: "prepare",
        courseId,
        selection: {
          subtitleId: null,
          cueIds: [],
          ranges: [{ startMs: pos, endMs: pos + 1 }],
          comment: "",
          frameTimeMs: pos,
        },
      });
      let finalTask = task;
      for (let i = 0; i < 20 && ["queued", "running"].includes(finalTask.status); i += 1) {
        await new Promise((r) => window.setTimeout(r, 250));
        finalTask = await api.getLibraryTask(task.id);
      }
      const previewId =
        finalTask.result && typeof finalTask.result === "object" && "previewId" in finalTask.result
          ? String((finalTask.result as { previewId: unknown }).previewId)
          : null;
      if (!previewId) throw new Error("未获取到当前画面截帧");
      const excerpt = await learningApi.getExcerpt(libraryId, previewId);
      const dataUrl = excerpt.prepared.frame?.dataUrl || null;
      void learningApi.cancelExcerptPreview(libraryId, previewId).catch(() => undefined);
      if (!dataUrl) throw new Error("当前时间点无法提取视频画面");
      const compact = await compressFrameDataUrl(dataUrl);
      setPendingFrame(compact);
      notify?.(`已截取 ${learningTime(pos)} 画面，提交笔记即可附带截帧`);
    } catch (reason) {
      notify?.(`截帧失败：${String(reason)}`, true);
    } finally {
      setCapturingFrame(false);
    }
  };

  const handleExportToKnowledge = async (asFlashcards = false) => {
    const allSorted = [...items].sort((a, b) => a.timeMs - b.timeMs);
    if (!allSorted.length || exporting) return;
    setExporting(true);
    try {
      await knowledgeApi(libraryId).save({
        id: null,
        expectedRevision: null,
        notebookId: null,
        title: asFlashcards ? `${courseTitle} — 复习卡片` : `${courseTitle} — 随堂笔记`,
        document: asFlashcards
          ? studyNotesToFlashcardsDoc(courseTitle, allSorted)
          : studyNotesToTipTapDoc(courseTitle, allSorted),
        tags: asFlashcards ? ["复习卡片", "学习笔记"] : ["学习笔记", "随堂记录"],
        favorite: false,
        journalDate: null,
      });
      notify?.(asFlashcards ? "已生成 Q&A 复习卡片并存入知识库" : "已将随堂笔记与书签归档至知识库");
    } catch (reason) {
      notify?.(`归档失败：${String(reason)}`, true);
    } finally {
      setExporting(false);
    }
  };

  const handleCreateFsrsFlashcards = async () => {
    const allSorted = [...items].filter((i) => i.kind !== "bookmark" || i.text.trim().length > 0).sort((a, b) => a.timeMs - b.timeMs);
    if (!allSorted.length || exporting || typeof learningApi.createFlashcards !== "function") return;
    setExporting(true);
    try {
      const cards = allSorted.map((item) => {
        const badge = TAG_META[item.tag || (item.kind === "bookmark" ? "bookmark" : "point")];
        const preview = item.text.length > 26 ? `${item.text.slice(0, 26)}…` : item.text;
        return {
          courseId,
          timeMs: item.timeMs,
          front: `【${courseTitle} · ${learningTime(item.timeMs)} · ${badge}】请回忆此处的实操要点：${preview}`,
          back: item.text,
        };
      });
      const added = await learningApi.createFlashcards(libraryId, cards);
      notify?.(
        added > 0
          ? `已将 ${added} 条笔记加入 FSRS 闪卡复习队列（可在学习库首页「闪卡复习」刷卡）`
          : "这些随堂笔记已在闪卡复习队列中"
      );
    } catch (reason) {
      notify?.(`创建闪卡失败：${String(reason)}`, true);
    } finally {
      setExporting(false);
    }
  };

  const handleCopyMarkdown = async () => {
    if (!sorted.length) return;
    const md = sorted
      .map((item) => {
        const badge = TAG_META[item.tag || (item.kind === "bookmark" ? "bookmark" : "point")];
        return `- **[${learningTime(item.timeMs)}] [${badge}]** ${item.text}`;
      })
      .join("\n");
    try {
      await navigator.clipboard.writeText(md);
      notify?.("已复制随堂笔记 Markdown");
    } catch {
      notify?.("复制失败，请检查剪贴板权限", true);
    }
  };

  return (
    <section className="learning-study-notes" aria-label="随堂笔记">
      <header className="learning-panel-head">
        <div>
          <h2>随堂笔记与截帧</h2>
          <p className="muted" style={{ margin: "2px 0 0", fontSize: 11.5 }}>
            按 <kbd>M</kbd> 打点书签 · 输入自动暂停 · 支持一键截帧配图
          </p>
        </div>
      </header>

      <form className="learning-note-compose" onSubmit={handleSubmit}>
        <div className="learning-note-compose-meta">
          <span className="learning-time-pill">{learningTime(currentPositionMs)}</span>
          <button
            type="button"
            className={`secondary-button ${autoPause ? "active" : ""}`}
            style={{ height: 26, padding: "0 8px", fontSize: 11 }}
            aria-pressed={autoPause}
            title="在文本框输入笔记时自动暂停视频，提交后自动续播"
            onClick={() => setAutoPause((v) => !v)}
          >
            <PauseCircle size={12} />
            打字暂停
          </button>
          <button
            type="button"
            className="secondary-button"
            style={{ height: 26, padding: "0 8px", fontSize: 11 }}
            disabled={capturingFrame}
            title="截取当前视频画面并附在笔记上"
            onClick={() => void handleCaptureFrame()}
          >
            <Camera size={12} />
            {capturingFrame ? "截帧中…" : "截帧配图"}
          </button>
          <button
            type="button"
            className="secondary-button"
            style={{ height: 26, padding: "0 8px", fontSize: 11 }}
            onClick={() =>
              onAdd(`关键节点 @ ${learningTime(currentPositionMs)}`, "bookmark", Math.max(0, Math.floor(currentPositionMs)), {
                tag: "bookmark",
              })
            }
          >
            <Bookmark size={12} />
            书签
          </button>
        </div>

        <div className="learning-note-tag-row" role="group" aria-label="笔记标签类型">
          {(["point", "step", "question"] as const).map((t) => (
            <button
              key={t}
              type="button"
              className={`learning-note-tag-btn ${tag === t ? "active" : ""}`}
              onClick={() => setTag(t)}
            >
              {TAG_META[t]}
            </button>
          ))}
        </div>

        {pendingFrame && (
          <div className="learning-note-frame-preview">
            <img src={pendingFrame} alt="当前视频截帧预览" />
            <button
              type="button"
              className="icon-button"
              aria-label="移除待附截帧"
              onClick={() => setPendingFrame(null)}
            >
              <X size={12} />
            </button>
          </div>
        )}

        <textarea
          rows={3}
          value={draft}
          onChange={(e) => {
            if (autoPause && !didPauseForDraft.current && e.target.value.trim().length > 0) {
              didPauseForDraft.current = true;
              onAutoPause?.();
            }
            setDraft(e.target.value);
          }}
          placeholder="记录当前时间点的操作要点、UE 蓝图节点或参数…（输入自动暂停，Ctrl+Enter 提交续播）"
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
              e.preventDefault();
              handleSubmit(e);
            }
          }}
        />
        <div className="learning-panel-actions">
          <button type="submit" className="primary-button" style={{ height: 30, fontSize: 12 }} disabled={!draft.trim()}>
            添加时间戳笔记 (Ctrl+Enter)
          </button>
        </div>
      </form>

      {items.length > 0 && (
        <>
          <div className="learning-panel-actions" style={{ marginTop: 4 }}>
            <button
              type="button"
              className="secondary-button"
              style={{ height: 28, fontSize: 11.5 }}
              disabled={exporting}
              onClick={() => void handleExportToKnowledge(false)}
            >
              <BookPlus size={13} />
              {exporting ? "归档中…" : "归档到知识库"}
            </button>
            <button
              type="button"
              className="secondary-button"
              style={{ height: 28, fontSize: 11.5 }}
              disabled={exporting}
              onClick={() => void handleCreateFsrsFlashcards()}
              title="将随堂笔记加入内置 FSRS 间隔重复闪卡系统"
            >
              <Brain size={13} />
              加入闪卡
            </button>
            <button
              type="button"
              className="secondary-button"
              style={{ height: 28, fontSize: 11.5 }}
              disabled={exporting}
              onClick={() => void handleExportToKnowledge(true)}
            >
              <Layers size={13} />
              生成复习卡
            </button>
            <button
              type="button"
              className="secondary-button"
              style={{ height: 28, fontSize: 11.5 }}
              onClick={() => void handleCopyMarkdown()}
            >
              <Copy size={13} />
              Markdown
            </button>
          </div>

          <div className="learning-note-filter-row" role="group" aria-label="筛选随堂笔记">
            {(["all", "point", "step", "question", "bookmark"] as const).map((key) => (
              <button
                key={key}
                type="button"
                className={filterTag === key ? "active" : ""}
                onClick={() => setFilterTag(key)}
              >
                {key === "all" ? `全部 (${items.length})` : TAG_META[key]}
              </button>
            ))}
          </div>
        </>
      )}

      {sorted.length === 0 ? (
        <p className="muted" style={{ fontSize: 12, padding: "12px 0" }}>
          {items.length ? "当前筛选标签下暂无记录。" : "暂无随堂记录。播放教程时随时按 M 标记关键时间点，或在上方输入笔记。"}
        </p>
      ) : (
        <ul className="learning-study-notes-list">
          {sorted.map((item) => {
            const itemTag = item.tag || (item.kind === "bookmark" ? "bookmark" : "point");
            const isEditing = editingId === item.id;
            return (
              <li key={item.id} className={item.kind === "bookmark" ? "is-bookmark" : ""}>
                <div className="learning-study-note-top">
                  <button
                    type="button"
                    className="learning-time-jump"
                    onClick={() => onSeek(item.timeMs)}
                    title={`跳转到 ${learningTime(item.timeMs)}`}
                  >
                    {item.kind === "bookmark" && <Bookmark size={11} />}
                    {learningTime(item.timeMs)}
                  </button>
                  <span className="learning-note-badge">{TAG_META[itemTag]}</span>
                  <div style={{ display: "inline-flex", gap: 2, marginLeft: "auto" }}>
                    {onUpdate && !isEditing && (
                      <button
                        type="button"
                        className="icon-button subtle"
                        aria-label="编辑这条记录"
                        onClick={() => {
                          setEditingId(item.id);
                          setEditingText(item.text);
                        }}
                      >
                        <Edit3 size={12} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="icon-button subtle"
                      aria-label="删除这条记录"
                      onClick={() => onDelete(item.id)}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
                {(item.frameUrl || item.frameDataUrl) && (
                  <img
                    className="learning-note-thumb"
                    src={item.frameUrl || item.frameDataUrl || ""}
                    alt={`视频截帧 ${learningTime(item.timeMs)}`}
                    onClick={() => onSeek(item.timeMs)}
                  />
                )}
                {isEditing ? (
                  <div className="learning-note-edit-box">
                    <textarea rows={2} value={editingText} onChange={(e) => setEditingText(e.target.value)} />
                    <div className="learning-panel-actions">
                      <button
                        type="button"
                        className="primary-button"
                        style={{ height: 24, fontSize: 11 }}
                        onClick={() => {
                          if (editingText.trim()) onUpdate?.(item.id, { text: editingText.trim() });
                          setEditingId(null);
                        }}
                      >
                        <Check size={12} /> 保存
                      </button>
                      <button
                        type="button"
                        className="secondary-button"
                        style={{ height: 24, fontSize: 11 }}
                        onClick={() => setEditingId(null)}
                      >
                        取消
                      </button>
                    </div>
                  </div>
                ) : (
                  <p>{item.text}</p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
