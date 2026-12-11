import { useEffect, useRef, useState } from "react";
import { knowledgeApi, type KnowledgeNote } from "../lib/knowledge";

export interface KnowledgeHoverPreviewProps {
  libraryId: string;
  containerRef: React.RefObject<HTMLElement | null>;
}

export function KnowledgeHoverPreview({ libraryId, containerRef }: KnowledgeHoverPreviewProps) {
  const [preview, setPreview] = useState<{ note: KnowledgeNote; x: number; y: number } | null>(null);
  const timerRef = useRef<number | null>(null);
  const cacheRef = useRef<Map<string, KnowledgeNote>>(new Map());

  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;

    const clearTimer = () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    const onMouseOver = (event: MouseEvent) => {
      const target = (event.target as Element | null)?.closest<HTMLElement>(
        '[data-note-reference][data-reference-kind="note"]'
      );
      if (!target) return;
      const targetId = target.getAttribute("data-note-reference");
      if (!targetId) return;
      const rect = target.getBoundingClientRect();
      clearTimer();
      timerRef.current = window.setTimeout(() => {
        const x = Math.max(16, Math.min(window.innerWidth - 340, rect.left));
        const y = Math.max(16, Math.min(window.innerHeight - 220, rect.bottom + 8));
        const cached = cacheRef.current.get(targetId);
        if (cached) {
          setPreview({ note: cached, x, y });
          return;
        }
        void knowledgeApi(libraryId)
          .get(targetId)
          .then((note) => {
            cacheRef.current.set(targetId, note);
            setPreview({ note, x, y });
          })
          .catch(() => undefined);
      }, 320);
    };

    const onMouseOut = (event: MouseEvent) => {
      const target = (event.target as Element | null)?.closest(
        '[data-note-reference][data-reference-kind="note"]'
      );
      if (target) {
        clearTimer();
        setPreview(null);
      }
    };

    root.addEventListener("mouseover", onMouseOver);
    root.addEventListener("mouseout", onMouseOut);
    return () => {
      clearTimer();
      root.removeEventListener("mouseover", onMouseOver);
      root.removeEventListener("mouseout", onMouseOut);
    };
  }, [libraryId, containerRef]);

  if (!preview) return null;

  return (
    <div
      className="obsidian-hover-preview"
      role="tooltip"
      style={{ left: preview.x, top: preview.y }}
    >
      <strong>{preview.note.title}</strong>
      {preview.note.tags.length > 0 && (
        <div className="obsidian-hover-tags">
          {preview.note.tags.slice(0, 4).map((t) => (
            <span key={t}>#{t}</span>
          ))}
        </div>
      )}
      <p>{preview.note.plainText.slice(0, 220) || "（空白笔记）"}</p>
    </div>
  );
}
