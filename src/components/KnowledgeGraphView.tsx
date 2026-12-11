import { useMemo, useState } from "react";
import { Search, X, ZoomIn, ZoomOut } from "lucide-react";
import type { KnowledgeReference, NoteSummary } from "../lib/knowledge";

export interface KnowledgeLocalGraphProps {
  currentTitle: string;
  references: KnowledgeReference[];
  backlinks: NoteSummary[];
  onNavigateNote: (id: string) => void;
  onOpenSource?: (kind: string, id: string) => void;
}

export function KnowledgeLocalGraph({
  currentTitle,
  references,
  backlinks,
  onNavigateNote,
  onOpenSource,
}: KnowledgeLocalGraphProps) {
  const nodes = useMemo(() => {
    const out: Array<{
      id: string;
      label: string;
      kind: "ref-note" | "ref-asset" | "backlink";
      targetId: string;
      rawKind: string;
    }> = [];
    const seen = new Set<string>();
    for (const ref of references) {
      if (!ref.available) continue;
      const key = `${ref.kind}:${ref.targetId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        id: key,
        label: ref.label,
        kind: ref.kind === "note" ? "ref-note" : "ref-asset",
        targetId: ref.targetId,
        rawKind: ref.kind,
      });
    }
    for (const bl of backlinks) {
      const key = `backlink:${bl.id}`;
      if (seen.has(`note:${bl.id}`) || seen.has(key)) continue;
      seen.add(key);
      out.push({
        id: key,
        label: bl.title,
        kind: "backlink",
        targetId: bl.id,
        rawKind: "note",
      });
    }
    return out.slice(0, 18);
  }, [references, backlinks]);

  const cx = 140;
  const cy = 130;
  const radius = 92;

  return (
    <div className="obsidian-local-graph">
      <div className="obsidian-graph-legend">
        <span><i style={{ background: "var(--accent-bright)" }} /> 当前笔记</span>
        <span><i style={{ background: "#4cc38a" }} /> 反向链接</span>
        <span><i style={{ background: "#5ca4ff" }} /> 出链/素材</span>
      </div>
      {nodes.length === 0 ? (
        <p className="muted" style={{ fontSize: 12, padding: "12px 4px" }}>
          当前笔记尚无双链或反链。在正文输入 <code>[[</code> 即可快速建立知识网络。
        </p>
      ) : (
        <svg viewBox="0 0 280 260" className="obsidian-graph-svg" role="img" aria-label="局部知识图谱">
          {nodes.map((node, i) => {
            const angle = (i / nodes.length) * Math.PI * 2 - Math.PI / 2;
            const nx = cx + Math.cos(angle) * radius;
            const ny = cy + Math.sin(angle) * radius;
            const color = node.kind === "backlink" ? "#4cc38a" : node.kind === "ref-note" ? "#5ca4ff" : "#c084fc";
            return (
              <g
                key={node.id}
                style={{ cursor: "pointer" }}
                onClick={() => {
                  if (node.rawKind === "note") onNavigateNote(node.targetId);
                  else onOpenSource?.(node.rawKind, node.targetId);
                }}
              >
                <line x1={cx} y1={cy} x2={nx} y2={ny} stroke="rgba(255,255,255,0.16)" strokeWidth={1.3} />
                <circle cx={nx} cy={ny} r={7} fill={color} />
                <text
                  x={nx}
                  y={ny + 18}
                  textAnchor="middle"
                  fill="var(--text-secondary)"
                  fontSize="10"
                >
                  {node.label.length > 10 ? `${node.label.slice(0, 9)}…` : node.label}
                </text>
              </g>
            );
          })}
          <circle cx={cx} cy={cy} r={11} fill="var(--accent)" stroke="var(--accent-bright)" strokeWidth={2} />
          <text x={cx} y={cy + 24} textAnchor="middle" fill="var(--text-primary)" fontSize="10.5" fontWeight="600">
            {currentTitle.length > 12 ? `${currentTitle.slice(0, 11)}…` : currentTitle}
          </text>
        </svg>
      )}
    </div>
  );
}

export interface KnowledgeGlobalGraphModalProps {
  notes: NoteSummary[];
  currentNoteId: string | null;
  onOpenNote: (id: string) => void;
  onClose: () => void;
}

export function KnowledgeGlobalGraphModal({
  notes,
  currentNoteId,
  onOpenNote,
  onClose,
}: KnowledgeGlobalGraphModalProps) {
  const [query, setQuery] = useState("");
  const [zoom, setZoom] = useState(1);

  const visibleNotes = useMemo(() => notes.slice(0, 80), [notes]);

  const { positioned, edges } = useMemo(() => {
    const w = 860;
    const h = 520;
    const cx = w / 2;
    const cy = h / 2;
    const pts = visibleNotes.map((note, idx) => {
      const ring = idx < 12 ? 1 : idx < 36 ? 2 : 3;
      const ringCount = ring === 1 ? Math.min(12, visibleNotes.length) : ring === 2 ? Math.min(24, visibleNotes.length - 12) : Math.max(1, visibleNotes.length - 36);
      const ringIdx = ring === 1 ? idx : ring === 2 ? idx - 12 : idx - 36;
      const r = ring * 82;
      const angle = (ringIdx / Math.max(1, ringCount)) * Math.PI * 2 + ring * 0.4;
      return {
        note,
        x: cx + Math.cos(angle) * r * 1.35,
        y: cy + Math.sin(angle) * r,
      };
    });

    // Connect notes that share at least one tag
    const linkList: Array<{ from: number; to: number; tag: string }> = [];
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        const shared = pts[i].note.tags.find((t) => pts[j].note.tags.includes(t));
        if (shared) {
          linkList.push({ from: i, to: j, tag: shared });
        }
      }
    }
    return { positioned: pts, edges: linkList.slice(0, 220) };
  }, [visibleNotes]);

  const q = query.trim().toLowerCase();

  return (
    <div
      className="studio-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="全局知识关系图谱"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="studio-modal-card" style={{ width: "min(980px, 94vw)", height: "min(680px, 88vh)" }}>
        <div className="studio-modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: 10, flex: 1 }}>
            <strong>全局知识图谱 ({visibleNotes.length} 篇笔记 · {edges.length} 条关联)</strong>
            <label className="obsidian-graph-search">
              <Search size={13} />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索高亮节点或 #标签…"
              />
            </label>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <button type="button" className="icon-button" aria-label="缩小图谱" onClick={() => setZoom((z) => Math.max(0.6, z - 0.15))}>
              <ZoomOut size={15} />
            </button>
            <span className="muted" style={{ fontSize: 11.5, minWidth: 40, textAlign: "center" }}>
              {Math.round(zoom * 100)}%
            </span>
            <button type="button" className="icon-button" aria-label="放大图谱" onClick={() => setZoom((z) => Math.min(2.2, z + 0.15))}>
              <ZoomIn size={15} />
            </button>
            <button type="button" className="secondary-button" onClick={onClose}>
              <X size={14} /> 关闭
            </button>
          </div>
        </div>

        <div className="obsidian-global-graph-stage">
          <svg
            viewBox="0 0 860 520"
            style={{ width: "100%", height: "100%", transform: `scale(${zoom})`, transformOrigin: "center", transition: "transform 160ms ease" }}
          >
            {edges.map((edge, idx) => {
              const a = positioned[edge.from];
              const b = positioned[edge.to];
              return (
                <line
                  key={idx}
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  stroke="rgba(224, 161, 69, 0.22)"
                  strokeWidth={1.1}
                />
              );
            })}
            {positioned.map(({ note, x, y }) => {
              const isCurrent = note.id === currentNoteId;
              const isMatch =
                !q ||
                note.title.toLowerCase().includes(q) ||
                note.tags.some((t) => t.toLowerCase().includes(q));
              return (
                <g
                  key={note.id}
                  style={{ cursor: "pointer", opacity: isMatch ? 1 : 0.2 }}
                  onClick={() => {
                    onOpenNote(note.id);
                    onClose();
                  }}
                >
                  <circle
                    cx={x}
                    cy={y}
                    r={isCurrent ? 9 : 6}
                    fill={isCurrent ? "var(--accent-bright)" : note.favorite ? "#4cc38a" : "#7fa9ff"}
                    stroke={isCurrent ? "#fff" : "rgba(0,0,0,0.4)"}
                    strokeWidth={isCurrent ? 2 : 1}
                  />
                  <text
                    x={x}
                    y={y + 18}
                    textAnchor="middle"
                    fill={isCurrent ? "var(--accent-bright)" : "var(--text-secondary)"}
                    fontSize={isCurrent ? "11.5" : "10"}
                    fontWeight={isCurrent ? "600" : "400"}
                  >
                    {note.title.length > 14 ? `${note.title.slice(0, 13)}…` : note.title}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      </div>
    </div>
  );
}
