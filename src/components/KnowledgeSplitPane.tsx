import { useEffect, useState } from "react";
import { ExternalLink, X } from "lucide-react";
import { knowledgeApi, type KnowledgeNote, type NoteSummary } from "../lib/knowledge";

export interface KnowledgeSplitPaneProps {
  libraryId: string;
  noteId: string;
  notes: NoteSummary[];
  onChangeNote: (id: string) => void;
  onOpenInMain: (id: string) => void;
  onClose: () => void;
}

export function KnowledgeSplitPane({
  libraryId,
  noteId,
  notes,
  onChangeNote,
  onOpenInMain,
  onClose,
}: KnowledgeSplitPaneProps) {
  const [loaded, setLoaded] = useState<KnowledgeNote | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void knowledgeApi(libraryId)
      .get(noteId)
      .then((note) => {
        if (active) setLoaded(note);
      })
      .catch(() => {
        if (active) setLoaded(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [libraryId, noteId]);

  return (
    <aside className="obsidian-split-pane" aria-label="分屏对照阅读">
      <header className="obsidian-split-header">
        <select
          aria-label="选择分屏对照笔记"
          value={noteId}
          onChange={(e) => onChangeNote(e.target.value)}
        >
          {notes.map((n) => (
            <option key={n.id} value={n.id}>
              {n.title}
            </option>
          ))}
        </select>
        <div style={{ display: "flex", gap: 4 }}>
          <button
            type="button"
            className="icon-button subtle"
            title="在主编辑器打开此笔记"
            onClick={() => onOpenInMain(noteId)}
          >
            <ExternalLink size={14} />
          </button>
          <button
            type="button"
            className="icon-button subtle"
            aria-label="关闭分屏"
            title="关闭分屏"
            onClick={onClose}
          >
            <X size={14} />
          </button>
        </div>
      </header>

      <div className="obsidian-split-body">
        {loading ? (
          <p className="muted" style={{ fontSize: 12 }}>正在读取对照笔记…</p>
        ) : !loaded ? (
          <p className="muted" style={{ fontSize: 12 }}>无法读取该笔记。</p>
        ) : (
          <>
            <h2>{loaded.title}</h2>
            {loaded.tags.length > 0 && (
              <div className="obsidian-tag-pills-wrap" style={{ marginBottom: 12 }}>
                {loaded.tags.map((tag) => (
                  <span key={tag} className="obsidian-tag-pill">
                    #{tag}
                  </span>
                ))}
              </div>
            )}
            <div className="obsidian-split-text">{loaded.plainText || "（此笔记暂无正文内容）"}</div>
          </>
        )}
      </div>
    </aside>
  );
}
