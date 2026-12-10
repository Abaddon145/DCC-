import { useEffect, useMemo, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { LocateFixed, Search, X } from "lucide-react";
import { LoadFeedback } from "../../components/LoadFeedback";
import { useRequestGate } from "../../lib/workspace";
import { learningApi } from "./api";
import { learningTime } from "./LearningControls";
import { LocalTranscriptionPanel } from "./LocalTranscriptionPanel";
import type { LearningSubtitle, TranscriptCue } from "./types";

interface Props {
  libraryId: string;
  courseId: string;
  sessionId?: string;
  currentPositionMs?: number;
  onSeek: (ms: number) => void;
  onSelection?: (cues: TranscriptCue[]) => void;
}

function highlightCueText(text: string, query: string) {
  const q = query.trim();
  if (!q) return text;
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parts = text.split(new RegExp(`(${escaped})`, "gi"));
  return parts.map((part, idx) =>
    part.toLowerCase() === q.toLowerCase() ? <mark key={idx}>{part}</mark> : <span key={idx}>{part}</span>
  );
}

export function TranscriptPanel(props: Props) {
  return <TranscriptContent key={`${props.libraryId}:${props.courseId}`} {...props} />;
}

function TranscriptContent({ libraryId, courseId, sessionId, currentPositionMs, onSeek, onSelection }: Props) {
  const [local, setLocal] = useState(false);
  const [subtitles, setSubtitles] = useState<LearningSubtitle[]>([]);
  const [id, setId] = useState("");
  const [items, setItems] = useState<TranscriptCue[]>([]);
  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState(0);
  const [selected, setSelected] = useState<TranscriptCue[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [followPlayback, setFollowPlayback] = useState(true);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);

  const gate = useRequestGate();
  const selectionCallback = useRef(onSelection);
  selectionCallback.current = onSelection;
  const activeCueRef = useRef<HTMLLIElement | null>(null);
  const lastScrolledCueId = useRef<string>("");

  useEffect(() => {
    selectionCallback.current?.([]);
  }, []);

  useEffect(() => {
    const ticket = gate.begin();
    setLoading(true);
    setError("");
    void learningApi
      .listSubtitles(libraryId, courseId)
      .then((rows) => {
        if (gate.isCurrent(ticket)) {
          setSubtitles(rows);
          setId((value) => (rows.some((row) => row.id === value) ? value : rows[0]?.id || ""));
          setLoading(false);
        }
      })
      .catch((reason) => {
        if (gate.isCurrent(ticket)) {
          setError(String(reason));
          setLoading(false);
        }
      });
  }, [libraryId, courseId, retry, gate]);

  useEffect(() => {
    let active = true;
    setItems([]);
    setTotal(0);
    if (!id) return;
    setLoading(true);
    setError("");
    void learningApi
      .transcriptPage(libraryId, courseId, id, offset, 50)
      .then((page) => {
        if (active) {
          setItems(page.items);
          setTotal(page.total);
          setLoading(false);
        }
      })
      .catch((reason) => {
        if (active) {
          setError(String(reason));
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [libraryId, courseId, id, offset, retry]);

  const activeCueId = useMemo(() => {
    if (typeof currentPositionMs !== "number") return "";
    const match = items.find((cue) => currentPositionMs >= cue.startMs && currentPositionMs < cue.endMs);
    return match?.id ?? "";
  }, [items, currentPositionMs]);

  useEffect(() => {
    if (!followPlayback || !activeCueId || searchQuery.trim()) return;
    if (lastScrolledCueId.current === activeCueId) return;
    lastScrolledCueId.current = activeCueId;
    activeCueRef.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, [followPlayback, activeCueId, searchQuery]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return items.map((cue, idx) => ({ cue, absoluteIndex: offset + idx + 1 }));
    return items
      .map((cue, idx) => ({ cue, absoluteIndex: offset + idx + 1 }))
      .filter(({ cue }) => cue.text.toLowerCase().includes(q));
  }, [items, offset, searchQuery]);

  const importFile = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    const ticket = gate.begin();
    try {
      const path = await open({ multiple: false, filters: [{ name: "字幕", extensions: ["srt", "vtt"] }] });
      if (typeof path !== "string" || !gate.isCurrent(ticket)) return;
      const subtitle = await learningApi.importSubtitle(libraryId, courseId, path);
      if (gate.isCurrent(ticket)) {
        setSubtitles((rows) => (rows.some((row) => row.id === subtitle.id) ? rows : [...rows, subtitle]));
        setId(subtitle.id);
        setOffset(0);
        setSelected([]);
        selectionCallback.current?.([]);
        setRetry((value) => value + 1);
      }
    } catch (reason) {
      if (gate.isCurrent(ticket)) setError(String(reason));
    } finally {
      if (gate.isCurrent(ticket)) setBusy(false);
    }
  };

  const load = async () => {
    if (!sessionId || !id || busy) return;
    setBusy(true);
    setError("");
    try {
      await learningApi.loadSubtitle(libraryId, sessionId, id);
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  };

  const toggle = (cue: TranscriptCue) => {
    const next = selected.some((row) => row.id === cue.id)
      ? selected.filter((row) => row.id !== cue.id)
      : [...selected, cue];
    setSelected(next);
    selectionCallback.current?.(next);
  };

  return (
    <section className="learning-transcript" aria-label="课程字幕">
      <header>
        <h2>课程字幕</h2>
        <div className="learning-panel-actions">
          <button className="secondary-button" aria-expanded={local} onClick={() => setLocal((value) => !value)}>
            {local ? "收起本地转写" : "本地转写"}
          </button>
          <button className="secondary-button" disabled={busy || loading} onClick={() => void importFile()}>
            {busy ? "正在处理…" : "导入 SRT / VTT"}
          </button>
        </div>
      </header>
      {local && (
        <LocalTranscriptionPanel
          libraryId={libraryId}
          courseId={courseId}
          onComplete={(next) => {
            setId(next);
            setOffset(0);
            setSelected([]);
            selectionCallback.current?.([]);
            setRetry((value) => value + 1);
          }}
        />
      )}
      {!!subtitles.length && (
        <div className="learning-panel-actions">
          <label>
            字幕文件
            <select
              value={id}
              disabled={busy}
              onChange={(event) => {
                setId(event.target.value);
                setOffset(0);
                setSelected([]);
                selectionCallback.current?.([]);
              }}
            >
              {subtitles.map((subtitle) => (
                <option key={subtitle.id} value={subtitle.id}>
                  {subtitle.name} · {subtitle.cueCount} 段
                </option>
              ))}
            </select>
          </label>
          <button
            className="secondary-button"
            disabled={!sessionId || !id || busy || loading || !!error}
            onClick={() => void load()}
          >
            在播放器加载
          </button>
        </div>
      )}
      {!!subtitles.length && (
        <div className="learning-transcript-tools">
          <label className="learning-transcript-search">
            <Search size={13} />
            <input
              type="search"
              aria-label="搜索字幕关键词"
              placeholder="搜索字幕关键词秒跳转…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {searchQuery && (
              <button type="button" aria-label="清除字幕搜索" onClick={() => setSearchQuery("")}>
                <X size={12} />
              </button>
            )}
          </label>
          <button
            type="button"
            className={`secondary-button ${followPlayback ? "active" : ""}`}
            style={{ height: 30, padding: "0 9px", fontSize: 11.5 }}
            aria-pressed={followPlayback}
            title="播放时自动高亮并滚动到当前字幕"
            onClick={() => setFollowPlayback((v) => !v)}
          >
            <LocateFixed size={13} />
            跟随
          </button>
        </div>
      )}
      {error && (
        <div role="alert">
          {error}
          <button className="secondary-button" onClick={() => setRetry((value) => value + 1)}>
            重新读取字幕
          </button>
        </div>
      )}
      {loading ? (
        <LoadFeedback label="正在读取字幕…" />
      ) : !subtitles.length ? (
        <p>尚未导入字幕</p>
      ) : (
        <>
          <p role="status">
            共 {total} 段 · 已选 {selected.length} 段
            {searchQuery.trim() ? ` · 本页命中 ${filteredItems.length} 段` : "；跨页选择保留完整原文。"}
          </p>
          <nav aria-label="字幕分页">
            <button
              className="secondary-button"
              aria-label="上一页字幕"
              disabled={!offset || loading}
              onClick={() => setOffset((value) => Math.max(0, value - 50))}
            >
              上一页
            </button>
            <span>
              {Math.floor(offset / 50) + 1} / {Math.max(1, Math.ceil(total / 50))}
            </span>
            <button
              className="secondary-button"
              aria-label="下一页字幕"
              disabled={offset + items.length >= total || loading}
              onClick={() => setOffset((value) => value + 50)}
            >
              下一页
            </button>
          </nav>
          <ol className="learning-cues" start={offset + 1}>
            {filteredItems.map(({ cue, absoluteIndex }) => {
              const isCurrent = cue.id === activeCueId;
              return (
                <li
                  key={cue.id}
                  ref={isCurrent ? activeCueRef : undefined}
                  className={isCurrent ? "is-current-cue" : undefined}
                >
                  <input
                    type="checkbox"
                    aria-label={`选择第 ${absoluteIndex} 段字幕`}
                    checked={selected.some((row) => row.id === cue.id)}
                    onChange={() => toggle(cue)}
                  />
                  <div>
                    <button
                      className="secondary-button"
                      aria-label={`跳转到 ${learningTime(cue.startMs)} · 第 ${absoluteIndex} 段`}
                      onClick={() => onSeek(cue.startMs)}
                    >
                      {learningTime(cue.startMs)}—{learningTime(cue.endMs)}
                    </button>
                    <p>{highlightCueText(cue.text, searchQuery)}</p>
                  </div>
                </li>
              );
            })}
          </ol>
        </>
      )}
    </section>
  );
}
