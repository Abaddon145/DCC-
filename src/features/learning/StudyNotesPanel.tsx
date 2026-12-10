import { useState } from "react";
import { Bookmark, BookPlus, Copy, Trash2 } from "lucide-react";
import { knowledgeApi } from "../../lib/knowledge";
import { learningTime } from "./LearningControls";
import { studyNotesToTipTapDoc, type StudyNoteItem } from "./learningStudioUtils";

export interface StudyNotesPanelProps {
  libraryId: string;
  courseId: string;
  courseTitle: string;
  currentPositionMs: number;
  items: StudyNoteItem[];
  onAdd: (text: string, kind: "note" | "bookmark", timeMs: number) => void;
  onDelete: (id: string) => void;
  onSeek: (ms: number) => void;
  notify?: (message: string, error?: boolean) => void;
}

export function StudyNotesPanel({
  libraryId,
  courseTitle,
  currentPositionMs,
  items,
  onAdd,
  onDelete,
  onSeek,
  notify,
}: StudyNotesPanelProps) {
  const [draft, setDraft] = useState("");
  const [exporting, setExporting] = useState(false);

  const sorted = [...items].sort((a, b) => a.timeMs - b.timeMs);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed) return;
    onAdd(trimmed, "note", Math.max(0, Math.floor(currentPositionMs)));
    setDraft("");
  };

  const handleExportToKnowledge = async () => {
    if (!sorted.length || exporting) return;
    setExporting(true);
    try {
      await knowledgeApi(libraryId).save({
        id: null,
        expectedRevision: null,
        notebookId: null,
        title: `${courseTitle} — 随堂笔记`,
        document: studyNotesToTipTapDoc(courseTitle, sorted),
        tags: ["学习笔记", "随堂记录"],
        favorite: false,
        journalDate: null,
      });
      notify?.("已将随堂笔记与书签归档至知识库");
    } catch (reason) {
      notify?.(`归档失败：${String(reason)}`, true);
    } finally {
      setExporting(false);
    }
  };

  const handleCopyMarkdown = async () => {
    if (!sorted.length) return;
    const md = sorted
      .map((item) => `- **[${learningTime(item.timeMs)}]** ${item.kind === "bookmark" ? "🔖 " : ""}${item.text}`)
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
          <h2>随堂笔记与书签</h2>
          <p className="muted" style={{ margin: "2px 0 0", fontSize: 11.5 }}>
            按 <kbd>M</kbd> 一键打点书签，输入笔记自动绑定当前时间戳
          </p>
        </div>
      </header>

      <form className="learning-note-compose" onSubmit={handleSubmit}>
        <div className="learning-note-compose-meta">
          <span className="learning-time-pill">{learningTime(currentPositionMs)}</span>
          <button
            type="button"
            className="secondary-button"
            style={{ height: 26, padding: "0 9px", fontSize: 11 }}
            onClick={() => onAdd(`关键节点 @ ${learningTime(currentPositionMs)}`, "bookmark", Math.max(0, Math.floor(currentPositionMs)))}
          >
            <Bookmark size={12} />
            打点书签 (M)
          </button>
        </div>
        <textarea
          rows={3}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="记录当前时间点的操作要点、蓝图节点或参数…"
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

      {sorted.length > 0 && (
        <div className="learning-panel-actions" style={{ marginTop: 4 }}>
          <button type="button" className="secondary-button" style={{ height: 28, fontSize: 11.5 }} disabled={exporting} onClick={() => void handleExportToKnowledge()}>
            <BookPlus size={13} />
            {exporting ? "归档中…" : "一键归档到知识库"}
          </button>
          <button type="button" className="secondary-button" style={{ height: 28, fontSize: 11.5 }} onClick={() => void handleCopyMarkdown()}>
            <Copy size={13} />
            复制 Markdown
          </button>
        </div>
      )}

      {sorted.length === 0 ? (
        <p className="muted" style={{ fontSize: 12, padding: "12px 0" }}>
          暂无随堂记录。播放教程时随时按 <kbd>M</kbd> 标记关键时间点，或在上方输入笔记。
        </p>
      ) : (
        <ul className="learning-study-notes-list">
          {sorted.map((item) => (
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
                <button
                  type="button"
                  className="icon-button subtle"
                  aria-label="删除这条记录"
                  onClick={() => onDelete(item.id)}
                >
                  <Trash2 size={13} />
                </button>
              </div>
              <p>{item.text}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
