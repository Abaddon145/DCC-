import { useEffect, useMemo, useRef, useState } from "react";
import { FilePlus2, FileText, Search } from "lucide-react";
import type { NoteSummary } from "../lib/knowledge";

export interface KnowledgeQuickSwitcherProps {
  notes: NoteSummary[];
  onOpenNote: (id: string) => void;
  onCreateNote: (title: string) => void;
  onClose: () => void;
}

export function KnowledgeQuickSwitcher({
  notes,
  onOpenNote,
  onCreateNote,
  onClose,
}: KnowledgeQuickSwitcherProps) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return notes.slice(0, 14);
    const terms = q.split(/\s+/).filter(Boolean);
    return notes
      .filter((note) => {
        const hay = `${note.title} ${note.tags.join(" ")} ${note.plainText.slice(0, 140)}`.toLowerCase();
        return terms.every((t) => hay.includes(t));
      })
      .slice(0, 14);
  }, [notes, query]);

  const canCreate =
    query.trim().length > 0 &&
    !notes.some((n) => n.title.toLowerCase() === query.trim().toLowerCase());
  const total = filtered.length + (canCreate ? 1 : 0);

  useEffect(() => {
    setActive(0);
  }, [query]);

  const commit = (idx: number) => {
    if (filtered[idx]) {
      onOpenNote(filtered[idx].id);
      onClose();
    } else if (canCreate) {
      onCreateNote(query.trim());
      onClose();
    }
  };

  return (
    <div
      className="command-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        className="command-palette"
        role="dialog"
        aria-modal="true"
        aria-label="快速切换笔记"
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          } else if (e.key === "ArrowDown" && total > 0) {
            e.preventDefault();
            setActive((v) => (v + 1) % total);
          } else if (e.key === "ArrowUp" && total > 0) {
            e.preventDefault();
            setActive((v) => (v - 1 + total) % total);
          } else if (e.key === "Enter" && total > 0) {
            e.preventDefault();
            commit(active);
          }
        }}
      >
        <header>
          <Search size={17} />
          <input
            ref={inputRef}
            aria-label="快速查找或新建笔记"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="输入笔记标题或 #标签快速跳转，不存在时回车新建… (Ctrl+O)"
          />
        </header>
        <div>
          {filtered.map((note, idx) => (
            <button
              key={note.id}
              type="button"
              className={idx === active ? "active" : ""}
              onMouseEnter={() => setActive(idx)}
              onClick={() => commit(idx)}
            >
              <FileText size={14} />
              <span>
                <strong>{note.title}</strong>
                {note.tags.length > 0 && <small>{note.tags.map((t) => `#${t}`).join(" ")}</small>}
              </span>
              <kbd>{new Date(note.updatedAt).toLocaleDateString("zh-CN")}</kbd>
            </button>
          ))}
          {canCreate && (
            <button
              type="button"
              className={active === filtered.length ? "active" : ""}
              onMouseEnter={() => setActive(filtered.length)}
              onClick={() => commit(filtered.length)}
            >
              <FilePlus2 size={14} style={{ color: "var(--accent-bright)" }} />
              <span>
                <strong>新建笔记「{query.trim()}」</strong>
                <small>在当前笔记本中立即创建</small>
              </span>
              <kbd>Enter</kbd>
            </button>
          )}
          {!total && <p role="status">暂无匹配笔记</p>}
        </div>
      </section>
    </div>
  );
}
