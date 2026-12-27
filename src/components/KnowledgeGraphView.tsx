import { useEffect, useMemo, useRef, useState } from "react";
import { RotateCcw, Search, X, ZoomIn, ZoomOut } from "lucide-react";
import {
  knowledgeApi,
  type KnowledgeGraphEdge,
  type KnowledgeGraphNode,
  type KnowledgeReference,
  type NoteSummary,
} from "../lib/knowledge";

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
        <span>
          <i style={{ background: "var(--accent-bright)" }} /> 当前笔记
        </span>
        <span>
          <i style={{ background: "#4cc38a" }} /> 反向链接
        </span>
        <span>
          <i style={{ background: "#5ca4ff" }} /> 出链/素材
        </span>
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
                <text x={nx} y={ny + 18} textAnchor="middle" fill="var(--text-secondary)" fontSize="10">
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
  libraryId?: string;
  notes: NoteSummary[];
  currentNoteId: string | null;
  onOpenNote: (id: string) => void;
  onClose: () => void;
}

interface SimNode extends KnowledgeGraphNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
  degree: number;
  pinned?: boolean;
}

function fallbackGraphFromNotes(notes: NoteSummary[]): {
  nodes: KnowledgeGraphNode[];
  edges: KnowledgeGraphEdge[];
} {
  const capped = notes.slice(0, 1200);
  const nodes: KnowledgeGraphNode[] = capped.map((n) => ({
    id: `note:${n.id}`,
    targetId: n.id,
    kind: "note",
    title: n.title,
    tags: n.tags,
    favorite: n.favorite,
    color: n.color ?? null,
  }));
  const tagMap = new Map<string, string[]>();
  for (const n of nodes) {
    for (const t of n.tags) {
      const k = t.toLowerCase();
      const arr = tagMap.get(k) ?? [];
      arr.push(n.id);
      tagMap.set(k, arr);
    }
  }
  const edges: KnowledgeGraphEdge[] = [];
  const seen = new Set<string>();
  for (const [tag, members] of tagMap.entries()) {
    if (members.length < 2) continue;
    const hub = members[0];
    for (let i = 1; i < Math.min(members.length, 25); i++) {
      const m = members[i];
      const key = hub < m ? `${hub}->${m}` : `${m}->${hub}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({ source: hub, target: m, kind: "tag", label: tag });
    }
  }
  return { nodes, edges };
}

export function KnowledgeGlobalGraphModal({
  libraryId,
  notes,
  currentNoteId,
  onOpenNote,
  onClose,
}: KnowledgeGlobalGraphModalProps) {
  const [query, setQuery] = useState("");
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [showWikilinks, setShowWikilinks] = useState(true);
  const [showReferences, setShowReferences] = useState(true);
  const [showTagClusters, setShowTagClusters] = useState(true);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [remoteGraph, setRemoteGraph] = useState<{
    nodes: KnowledgeGraphNode[];
    edges: KnowledgeGraphEdge[];
  } | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const simNodesRef = useRef<SimNode[]>([]);
  const simAlphaRef = useRef<number>(1.0);
  const panRef = useRef(pan);
  panRef.current = pan;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const dragStateRef = useRef<
    | { mode: "node"; node: SimNode; moved: boolean; startX: number; startY: number }
    | { mode: "pan"; startX: number; startY: number; origX: number; origY: number }
    | null
  >(null);

  useEffect(() => {
    if (!libraryId) return;
    let active = true;
    const client = knowledgeApi(libraryId);
    if (typeof client.graph === "function") {
      void client
        .graph()
        .then((payload) => {
          if (active && payload && Array.isArray(payload.nodes)) {
            setRemoteGraph(payload);
          }
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, [libraryId]);

  const rawGraph = useMemo(() => remoteGraph ?? fallbackGraphFromNotes(notes), [remoteGraph, notes]);

  const filteredEdges = useMemo(() => {
    return rawGraph.edges.filter((e) => {
      if (e.kind === "wikilink" && !showWikilinks) return false;
      if (e.kind === "reference" && !showReferences) return false;
      if (e.kind === "tag" && !showTagClusters) return false;
      return true;
    });
  }, [rawGraph.edges, showWikilinks, showReferences, showTagClusters]);

  const visibleNodes = useMemo(() => {
    if (showReferences) return rawGraph.nodes;
    return rawGraph.nodes.filter((n) => n.kind === "note");
  }, [rawGraph.nodes, showReferences]);

  // Initialize simulation positions deterministically on golden-angle spiral
  useEffect(() => {
    const degreeMap = new Map<string, number>();
    for (const e of filteredEdges) {
      degreeMap.set(e.source, (degreeMap.get(e.source) ?? 0) + 1);
      degreeMap.set(e.target, (degreeMap.get(e.target) ?? 0) + 1);
    }
    const prevById = new Map(simNodesRef.current.map((n) => [n.id, n]));
    const golden = Math.PI * (3 - Math.sqrt(5));
    simNodesRef.current = visibleNodes.map((node, idx) => {
      const existing = prevById.get(node.id);
      const radius = 26 * Math.sqrt(idx + 1);
      const theta = idx * golden;
      return {
        ...node,
        x: existing ? existing.x : Math.cos(theta) * radius,
        y: existing ? existing.y : Math.sin(theta) * radius,
        vx: 0,
        vy: 0,
        degree: degreeMap.get(node.id) ?? 0,
        pinned: existing?.pinned ?? false,
      };
    });
    simAlphaRef.current = 1.0;
  }, [visibleNodes, filteredEdges]);

  // Physics loop + Canvas 2D renderer
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext("2d");
    } catch {
      ctx = null;
    }
    if (!ctx) return;

    let raf = 0;
    const q = query.trim().toLowerCase();
    const currentKey = currentNoteId ? `note:${currentNoteId}` : null;

    const neighborSet = new Set<string>();
    if (hoveredId) {
      neighborSet.add(hoveredId);
      for (const e of filteredEdges) {
        if (e.source === hoveredId) neighborSet.add(e.target);
        else if (e.target === hoveredId) neighborSet.add(e.source);
      }
    }

    const tick = () => {
      const nodesArr = simNodesRef.current;
      const nCount = nodesArr.length;
      const nodeMap = new Map<string, SimNode>();
      for (const n of nodesArr) nodeMap.set(n.id, n);

      // Force step while alpha > 0.015
      if (simAlphaRef.current > 0.015 && nCount > 1) {
        const alpha = simAlphaRef.current;
        // Centering gravity
        for (const n of nodesArr) {
          if (n.pinned) continue;
          n.vx += -n.x * 0.0045 * alpha;
          n.vy += -n.y * 0.0045 * alpha;
        }

        // Bounded repulsion (stride for huge graphs > 400 nodes so frame time stays < 4ms)
        const stride = nCount > 600 ? 4 : nCount > 280 ? 2 : 1;
        const charge = nCount > 400 ? 850 : 1200;
        for (let i = 0; i < nCount; i++) {
          const a = nodesArr[i];
          for (let j = i + 1; j < nCount; j += stride) {
            const b = nodesArr[j];
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const distSq = dx * dx + dy * dy + 36;
            if (distSq > 160000) continue;
            const force = (charge * alpha * stride) / distSq;
            const fx = dx * force * 0.02;
            const fy = dy * force * 0.02;
            if (!a.pinned) {
              a.vx -= fx;
              a.vy -= fy;
            }
            if (!b.pinned) {
              b.vx += fx;
              b.vy += fy;
            }
          }
        }

        // Spring attraction along edges
        for (const e of filteredEdges) {
          const a = nodeMap.get(e.source);
          const b = nodeMap.get(e.target);
          if (!a || !b) continue;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const dist = Math.sqrt(dx * dx + dy * dy) || 1;
          const targetLen = e.kind === "wikilink" ? 95 : e.kind === "reference" ? 80 : 135;
          const strength = e.kind === "wikilink" ? 0.065 : e.kind === "reference" ? 0.055 : 0.025;
          const delta = (dist - targetLen) * strength * alpha;
          const fx = (dx / dist) * delta;
          const fy = (dy / dist) * delta;
          if (!a.pinned) {
            a.vx += fx;
            a.vy += fy;
          }
          if (!b.pinned) {
            b.vx -= fx;
            b.vy -= fy;
          }
        }

        for (const n of nodesArr) {
          if (n.pinned) {
            n.vx = 0;
            n.vy = 0;
            continue;
          }
          n.vx *= 0.78;
          n.vy *= 0.78;
          n.x += Math.max(-24, Math.min(24, n.vx));
          n.y += Math.max(-24, Math.min(24, n.vy));
        }
        simAlphaRef.current *= 0.965;
      }

      // Render frame
      const dpr = window.devicePixelRatio || 1;
      const cw = canvas.clientWidth || 920;
      const ch = canvas.clientHeight || 540;
      if (canvas.width !== Math.floor(cw * dpr) || canvas.height !== Math.floor(ch * dpr)) {
        canvas.width = Math.floor(cw * dpr);
        canvas.height = Math.floor(ch * dpr);
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, cw, ch);

      const curZoom = zoomRef.current;
      const curPan = panRef.current;
      ctx.translate(cw / 2 + curPan.x, ch / 2 + curPan.y);
      ctx.scale(curZoom, curZoom);

      // Draw edges
      for (const e of filteredEdges) {
        const a = nodeMap.get(e.source);
        const b = nodeMap.get(e.target);
        if (!a || !b) continue;
        const dimmed = hoveredId !== null && !neighborSet.has(a.id) && !neighborSet.has(b.id);
        ctx.beginPath();
        if (e.kind === "tag") {
          ctx.setLineDash([4, 4]);
          ctx.strokeStyle = dimmed ? "rgba(255,255,255,0.03)" : "rgba(217, 154, 66, 0.18)";
          ctx.lineWidth = 1 / curZoom;
        } else if (e.kind === "reference") {
          ctx.setLineDash([]);
          ctx.strokeStyle = dimmed ? "rgba(192,132,252,0.05)" : "rgba(192, 132, 252, 0.42)";
          ctx.lineWidth = 1.25 / curZoom;
        } else {
          ctx.setLineDash([]);
          ctx.strokeStyle = dimmed ? "rgba(92,164,255,0.06)" : "rgba(92, 164, 255, 0.52)";
          ctx.lineWidth = 1.5 / curZoom;
        }
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();

        // Directional arrow for real [[wikilink]]
        if (e.kind === "wikilink" && !dimmed) {
          const angle = Math.atan2(b.y - a.y, b.x - a.x);
          const rTarget = 7 + Math.min(6, Math.sqrt(b.degree));
          const ax = b.x - Math.cos(angle) * (rTarget + 2);
          const ay = b.y - Math.sin(angle) * (rTarget + 2);
          const arrowLen = 5.5;
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.lineTo(ax - arrowLen * Math.cos(angle - 0.45), ay - arrowLen * Math.sin(angle - 0.45));
          ctx.lineTo(ax - arrowLen * Math.cos(angle + 0.45), ay - arrowLen * Math.sin(angle + 0.45));
          ctx.closePath();
          ctx.fillStyle = "rgba(92, 164, 255, 0.72)";
          ctx.fill();
        }
      }
      ctx.setLineDash([]);

      // Draw nodes
      for (const n of nodesArr) {
        const isCurrent = n.id === currentKey;
        const isHovered = n.id === hoveredId;
        const matchesQuery =
          !q ||
          n.title.toLowerCase().includes(q) ||
          n.tags.some((t) => t.toLowerCase().includes(q));
        const dimmed =
          (!matchesQuery && Boolean(q)) ||
          (hoveredId !== null && !neighborSet.has(n.id));

        const radius = (isCurrent ? 9.5 : 5.5 + Math.min(6, Math.sqrt(n.degree) * 1.4)) * (isHovered ? 1.18 : 1);
        ctx.globalAlpha = dimmed ? 0.18 : 1;

        ctx.beginPath();
        ctx.arc(n.x, n.y, radius, 0, Math.PI * 2);
        if (isCurrent) {
          ctx.fillStyle = "#F3B456";
        } else if (n.kind !== "note") {
          ctx.fillStyle = "#C084FC";
        } else if (n.color) {
          ctx.fillStyle = n.color;
        } else if (n.favorite) {
          ctx.fillStyle = "#4CC38A";
        } else {
          ctx.fillStyle = "#5CA4FF";
        }
        ctx.fill();

        if (isCurrent || isHovered || n.pinned) {
          ctx.lineWidth = 2 / curZoom;
          ctx.strokeStyle = "#FFFFFF";
          ctx.stroke();
        }

        if (curZoom >= 0.65 || isCurrent || isHovered || (q && matchesQuery)) {
          ctx.font = `${isCurrent || isHovered ? "600 11.5px" : "400 10.5px"} system-ui, -apple-system, sans-serif`;
          ctx.textAlign = "center";
          ctx.fillStyle = isCurrent ? "#F3B456" : "rgba(235, 238, 245, 0.88)";
          const label = n.title.length > 16 ? `${n.title.slice(0, 15)}…` : n.title;
          ctx.fillText(label, n.x, n.y + radius + 13);
        }
      }

      ctx.globalAlpha = 1;
      ctx.restore();

      if (simAlphaRef.current > 0.015) {
        raf = window.requestAnimationFrame(tick);
      }
    };

    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [filteredEdges, query, currentNoteId, hoveredId, zoom, pan]);

  const screenToWorld = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    return {
      x: (sx - rect.width / 2 - panRef.current.x) / zoomRef.current,
      y: (sy - rect.height / 2 - panRef.current.y) / zoomRef.current,
    };
  };

  const hitTestNode = (wx: number, wy: number): SimNode | null => {
    const arr = simNodesRef.current;
    for (let i = arr.length - 1; i >= 0; i--) {
      const n = arr[i];
      const r = 10 + Math.min(6, Math.sqrt(n.degree) * 1.4);
      const dx = wx - n.x;
      const dy = wy - n.y;
      if (dx * dx + dy * dy <= r * r) {
        return n;
      }
    }
    return null;
  };

  const wikilinkCount = rawGraph.edges.filter((e) => e.kind === "wikilink").length;
  const refCount = rawGraph.edges.filter((e) => e.kind === "reference").length;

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
      <div className="studio-modal-card" style={{ width: "min(1060px, 95vw)", height: "min(720px, 90vh)" }}>
        <div className="studio-modal-header" style={{ flexWrap: "wrap", gap: 10 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flex: 1, flexWrap: "wrap" }}>
            <strong>
              全局知识图谱 · 力导向引擎 ({visibleNodes.length} 节点 · {filteredEdges.length} 连线
              {wikilinkCount > 0 ? ` · ${wikilinkCount} 双链` : ""}
              {refCount > 0 ? ` · ${refCount} 资产引用` : ""})
            </strong>
            <label className="obsidian-graph-search">
              <Search size={13} />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索高亮节点或 #标签…"
              />
            </label>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <label style={{ fontSize: 11.5, display: "inline-flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
              <input type="checkbox" checked={showWikilinks} onChange={(e) => setShowWikilinks(e.target.checked)} />
              <span style={{ color: "#5CA4FF" }}>[[双链]]</span>
            </label>
            <label style={{ fontSize: 11.5, display: "inline-flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
              <input type="checkbox" checked={showReferences} onChange={(e) => setShowReferences(e.target.checked)} />
              <span style={{ color: "#C084FC" }}>素材/项目</span>
            </label>
            <label style={{ fontSize: 11.5, display: "inline-flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
              <input type="checkbox" checked={showTagClusters} onChange={(e) => setShowTagClusters(e.target.checked)} />
              <span style={{ color: "#D99A42" }}>#标签聚类</span>
            </label>
            <button
              type="button"
              className="icon-button"
              aria-label="重新排布物理模拟"
              title="重新激发物理力导向排布"
              onClick={() => {
                for (const n of simNodesRef.current) n.pinned = false;
                setPan({ x: 0, y: 0 });
                setZoom(1);
                simAlphaRef.current = 1.0;
              }}
            >
              <RotateCcw size={14} />
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label="缩小图谱"
              onClick={() => setZoom((z) => Math.max(0.35, Number((z - 0.15).toFixed(2))))}
            >
              <ZoomOut size={15} />
            </button>
            <span className="muted" style={{ fontSize: 11.5, minWidth: 42, textAlign: "center" }}>
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              className="icon-button"
              aria-label="放大图谱"
              onClick={() => setZoom((z) => Math.min(2.8, Number((z + 0.15).toFixed(2))))}
            >
              <ZoomIn size={15} />
            </button>
            <button type="button" className="secondary-button" onClick={onClose}>
              <X size={14} /> 关闭
            </button>
          </div>
        </div>

        <div className="obsidian-global-graph-stage" style={{ position: "relative", flex: 1, overflow: "hidden" }}>
          <canvas
            ref={canvasRef}
            aria-label="力导向知识图谱画布"
            style={{ width: "100%", height: "100%", display: "block", cursor: hoveredId ? "pointer" : "grab" }}
            onWheel={(e) => {
              e.preventDefault();
              const delta = e.deltaY < 0 ? 0.12 : -0.12;
              setZoom((z) => Math.max(0.3, Math.min(3.0, Number((z + delta).toFixed(2)))));
            }}
            onPointerDown={(e) => {
              const { x, y } = screenToWorld(e.clientX, e.clientY);
              const hit = hitTestNode(x, y);
              e.currentTarget.setPointerCapture(e.pointerId);
              if (hit) {
                hit.pinned = true;
                dragStateRef.current = {
                  mode: "node",
                  node: hit,
                  moved: false,
                  startX: e.clientX,
                  startY: e.clientY,
                };
                simAlphaRef.current = Math.max(simAlphaRef.current, 0.35);
              } else {
                dragStateRef.current = {
                  mode: "pan",
                  startX: e.clientX,
                  startY: e.clientY,
                  origX: panRef.current.x,
                  origY: panRef.current.y,
                };
              }
            }}
            onPointerMove={(e) => {
              const st = dragStateRef.current;
              if (!st) {
                const { x, y } = screenToWorld(e.clientX, e.clientY);
                const hit = hitTestNode(x, y);
                setHoveredId(hit?.id ?? null);
                return;
              }
              if (st.mode === "node") {
                if (Math.hypot(e.clientX - st.startX, e.clientY - st.startY) > 4) {
                  st.moved = true;
                }
                const { x, y } = screenToWorld(e.clientX, e.clientY);
                st.node.x = x;
                st.node.y = y;
                simAlphaRef.current = Math.max(simAlphaRef.current, 0.28);
              } else {
                setPan({
                  x: st.origX + (e.clientX - st.startX),
                  y: st.origY + (e.clientY - st.startY),
                });
              }
            }}
            onPointerUp={() => {
              const st = dragStateRef.current;
              dragStateRef.current = null;
              if (st && st.mode === "node" && !st.moved && st.node.kind === "note") {
                onOpenNote(st.node.targetId);
                onClose();
              }
            }}
          />
          {query.trim() && (
            <div
              aria-label="图谱搜索快速跳转结果"
              style={{
                position: "absolute",
                left: 12,
                bottom: 12,
                maxWidth: 320,
                maxHeight: 160,
                overflowY: "auto",
                padding: 8,
                borderRadius: 9,
                background: "rgba(16, 17, 19, 0.88)",
                border: "1px solid var(--border)",
                display: "flex",
                flexWrap: "wrap",
                gap: 6,
              }}
            >
              {visibleNodes
                .filter(
                  (n) =>
                    n.kind === "note" &&
                    (n.title.toLowerCase().includes(query.trim().toLowerCase()) ||
                      n.tags.some((t) => t.toLowerCase().includes(query.trim().toLowerCase())))
                )
                .slice(0, 12)
                .map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    className="secondary-button"
                    style={{ height: 24, fontSize: 11, padding: "0 8px" }}
                    onClick={() => {
                      onOpenNote(n.targetId);
                      onClose();
                    }}
                  >
                    {n.title}
                  </button>
                ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
