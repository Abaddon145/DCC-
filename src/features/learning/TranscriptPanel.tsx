import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { Copy, Languages, LocateFixed, NotebookPen, Search, X } from "lucide-react";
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
  onQuoteToNote?: (cue: TranscriptCue) => void;
  onCuesLoaded?: (cues: TranscriptCue[]) => void;
  notify?: (message: string, error?: boolean) => void;
}

type BilingualMode = "original" | "bilingual" | "translated";

function translationStorageKey(libraryId: string, subtitleId: string): string {
  return `dcc-sub-trans:v1:${libraryId}:${subtitleId}`;
}

function loadCachedTranslations(libraryId: string, subtitleId: string): Record<string, string> {
  if (!subtitleId) return {};
  try {
    const raw = window.localStorage.getItem(translationStorageKey(libraryId, subtitleId));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function saveCachedTranslations(libraryId: string, subtitleId: string, map: Record<string, string>) {
  if (!subtitleId) return;
  try {
    window.localStorage.setItem(translationStorageKey(libraryId, subtitleId), JSON.stringify(map));
  } catch {
    // ignore quota errors
  }
}

function clearCachedTranslations(libraryId: string, subtitleId: string) {
  if (!subtitleId) return;
  try {
    window.localStorage.removeItem(translationStorageKey(libraryId, subtitleId));
  } catch {
    // ignore errors
  }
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

function TranscriptContent({
  libraryId,
  courseId,
  sessionId,
  currentPositionMs,
  onSeek,
  onSelection,
  onQuoteToNote,
  onCuesLoaded,
  notify,
}: Props) {
  const [local, setLocal] = useState(false);
  const [subtitles, setSubtitles] = useState<LearningSubtitle[]>([]);
  const [id, setId] = useState("");
  const [items, setItems] = useState<TranscriptCue[]>([]);
  const [allCues, setAllCues] = useState<TranscriptCue[] | null>(null);
  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState(0);
  const [selected, setSelected] = useState<TranscriptCue[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [followPlayback, setFollowPlayback] = useState(true);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [bilingualMode, setBilingualMode] = useState<BilingualMode>("bilingual");
  const [translations, setTranslations] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);

  const gate = useRequestGate();
  const selectionCallback = useRef(onSelection);
  selectionCallback.current = onSelection;
  const cuesLoadedRef = useRef(onCuesLoaded);
  cuesLoadedRef.current = onCuesLoaded;
  const activeCueRef = useRef<HTMLLIElement | null>(null);
  const lastScrolledCueId = useRef<string>("");

  useEffect(() => {
    selectionCallback.current?.([]);
  }, []);

  useEffect(() => {
    let active = true;
    const legacy = loadCachedTranslations(libraryId, id);
    setTranslations(legacy);
    setAllCues(null);
    if (id && typeof learningApi.getSubtitleTranslations === "function") {
      void (async () => {
        try {
          if (Object.keys(legacy).length > 0 && typeof learningApi.saveSubtitleTranslations === "function") {
            await learningApi.saveSubtitleTranslations(libraryId, id, legacy);
            clearCachedTranslations(libraryId, id);
          }
          const stored = await learningApi.getSubtitleTranslations(libraryId, id);
          if (active && Object.keys(stored).length > 0) {
            setTranslations((prev) => ({ ...prev, ...stored }));
          }
        } catch {
          // keep local state
        }
      })();
    }
    return () => {
      active = false;
    };
  }, [libraryId, id]);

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
          if (page.total <= 50) {
            setAllCues(page.items);
            cuesLoadedRef.current?.(page.items);
          } else {
            cuesLoadedRef.current?.(page.items);
          }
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

  // Cross-page full index load when searching across a multi-page transcript
  useEffect(() => {
    if (!id || !searchQuery.trim() || total <= 50 || allCues) return;
    let active = true;
    void (async () => {
      const merged: TranscriptCue[] = [];
      for (let cursor = 0; cursor < total && cursor < 2000; cursor += 50) {
        const page = await learningApi.transcriptPage(libraryId, courseId, id, cursor, 50);
        if (!active) return;
        merged.push(...page.items);
        if (!page.items.length) break;
      }
      if (active) {
        setAllCues(merged);
        cuesLoadedRef.current?.(merged);
      }
    })().catch(() => undefined);
    return () => {
      active = false;
    };
  }, [libraryId, courseId, id, searchQuery, total, allCues]);

  // Cross-page auto-follow: if playback moves past current page bounds, step page automatically
  useEffect(() => {
    if (!followPlayback || searchQuery.trim() || typeof currentPositionMs !== "number" || !items.length || total <= 50) {
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    if (currentPositionMs >= last.endMs && offset + items.length < total) {
      setOffset((prev) => Math.min(Math.max(0, total - 1), prev + 50));
    } else if (currentPositionMs < first.startMs && offset > 0) {
      setOffset((prev) => Math.max(0, prev - 50));
    }
  }, [followPlayback, searchQuery, currentPositionMs, items, offset, total]);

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
    const pool = allCues ?? items;
    const baseOffset = allCues ? 0 : offset;
    return pool
      .map((cue, idx) => ({ cue, absoluteIndex: baseOffset + idx + 1 }))
      .filter(({ cue }) => {
        const trans = translations[cue.id] || "";
        return cue.text.toLowerCase().includes(q) || trans.toLowerCase().includes(q);
      });
  }, [items, allCues, offset, searchQuery, translations]);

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
      notify?.("已在播放器中加载当前字幕");
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  };

  const translateCurrentPage = async () => {
    if (translating || !items.length || !id) return;
    setTranslating(true);
    setError("");
    try {
      const targetCues = items.filter((c) => !translations[c.id]);
      if (!targetCues.length) {
        setBilingualMode("bilingual");
        notify?.("本页字幕已完成双语翻译");
        return;
      }
      if (typeof learningApi.translateSubtitleCues === "function") {
        const translatedMap = await learningApi.translateSubtitleCues(
          libraryId,
          id,
          targetCues.map((c) => ({ id: c.id, text: c.text }))
        );
        const matched = Object.keys(translatedMap).length;
        if (matched === 0) {
          throw new Error("AI 未能返回匹配的字幕译文，请检查在线模型配置后重试");
        }
        const nextMap = { ...translations, ...translatedMap };
        setTranslations(nextMap);
        setBilingualMode("bilingual");
        notify?.(`已完成本页 ${matched} 条字幕的中英双语翻译（已自动持久化到 SQLite）`);
        return;
      }
      const numbered = targetCues
        .map((cue, idx) => `[${idx + 1}] ${cue.text.replace(/\r?\n/g, " ").trim()}`)
        .join("\n");
      const answer = await invoke<{ text: string }>("generate_note_ai", {
        request: {
          requestId: crypto.randomUUID(),
          libraryId,
          action: "organize",
          prompt:
            "请将以下带编号的教程字幕逐条翻译为自然、准确的简体中文（保留 UE/CG 专业术语）。严格保持每行以 [编号] 开头的格式，一一对应，不要合并、不要省略、不要添加多余解释。",
          sources: [{ id: `sub-${id}`, revision: 1, title: "课程字幕翻译", text: numbered }],
        },
      });
      const nextMap = { ...translations };
      const lines = (answer.text || "").split(/\r?\n/);
      let matched = 0;
      for (const line of lines) {
        const m = line.match(/^\s*\[?(\d+)\]?[\s.:：-]+(.+)$/);
        if (!m) continue;
        const idx = Number(m[1]) - 1;
        if (idx >= 0 && idx < targetCues.length) {
          nextMap[targetCues[idx].id] = m[2].trim();
          matched += 1;
        }
      }
      if (matched === 0) {
        throw new Error("AI 返回格式未能匹配字幕编号，请重试或检查 AI 模型配置");
      }
      setTranslations(nextMap);
      if (typeof learningApi.saveSubtitleTranslations === "function") {
        void learningApi.saveSubtitleTranslations(libraryId, id, nextMap).catch(() => {
          saveCachedTranslations(libraryId, id, nextMap);
        });
      } else {
        saveCachedTranslations(libraryId, id, nextMap);
      }
      setBilingualMode("bilingual");
      notify?.(`已完成本页 ${matched} 条字幕的中英双语翻译`);
    } catch (reason) {
      setError(`双语翻译失败：${String(reason)}`);
    } finally {
      setTranslating(false);
    }
  };

  const copyTranscript = async () => {
    const pool = filteredItems.map(({ cue }) => {
      const trans = translations[cue.id];
      return `[${learningTime(cue.startMs)}] ${cue.text.replace(/\r?\n/g, " ")}${trans ? `\n${trans}` : ""}`;
    });
    if (!pool.length) return;
    try {
      await navigator.clipboard.writeText(pool.join("\n"));
      notify?.(`已复制 ${pool.length} 条字幕文本`);
    } catch {
      notify?.("复制失败，请检查剪贴板权限", true);
    }
  };

  const toggle = (cue: TranscriptCue) => {
    const next = selected.some((row) => row.id === cue.id)
      ? selected.filter((row) => row.id !== cue.id)
      : [...selected, cue];
    setSelected(next);
    selectionCallback.current?.(next);
  };

  const hasTranslations = Object.keys(translations).length > 0;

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
              placeholder="全片搜索字幕关键词秒跳转…"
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
            title="播放时自动高亮并跨页滚动到当前字幕"
            onClick={() => setFollowPlayback((v) => !v)}
          >
            <LocateFixed size={13} />
            跟随
          </button>
        </div>
      )}
      {!!subtitles.length && (
        <div className="learning-bilingual-bar">
          <button
            type="button"
            className="secondary-button"
            style={{ height: 28, fontSize: 11.5 }}
            disabled={translating || loading || !items.length}
            onClick={() => void translateCurrentPage()}
          >
            <Languages size={13} />
            {translating ? "AI 翻译中…" : "AI 双语翻译"}
          </button>
          {hasTranslations && (
            <div className="studio-segmented" role="group" aria-label="双语字幕显示模式">
              {(
                [
                  ["original", "原文"],
                  ["bilingual", "双语"],
                  ["translated", "中文"],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  className={bilingualMode === mode ? "active" : ""}
                  onClick={() => setBilingualMode(mode)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            className="secondary-button"
            style={{ height: 28, fontSize: 11.5, marginLeft: "auto" }}
            disabled={!filteredItems.length}
            title="复制当前显示的字幕文本"
            onClick={() => void copyTranscript()}
          >
            <Copy size={12} />
            复制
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
            {searchQuery.trim()
              ? ` · ${allCues ? "全片" : "本页"}命中 ${filteredItems.length} 段`
              : "；跨页选择保留完整原文。"}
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
              const trans = translations[cue.id];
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
                    <div className="learning-cue-top">
                      <button
                        className="secondary-button"
                        aria-label={`跳转到 ${learningTime(cue.startMs)} · 第 ${absoluteIndex} 段`}
                        onClick={() => onSeek(cue.startMs)}
                      >
                        {learningTime(cue.startMs)}—{learningTime(cue.endMs)}
                      </button>
                      {onQuoteToNote && (
                        <button
                          type="button"
                          className="icon-button subtle"
                          title="将这句字幕记入随堂笔记"
                          aria-label={`记入笔记 第 ${absoluteIndex} 段`}
                          onClick={() => onQuoteToNote(cue)}
                        >
                          <NotebookPen size={12} />
                        </button>
                      )}
                    </div>
                    {(!trans || bilingualMode !== "translated") && <p>{highlightCueText(cue.text, searchQuery)}</p>}
                    {trans && bilingualMode !== "original" && (
                      <p className="learning-cue-translation">{highlightCueText(trans, searchQuery)}</p>
                    )}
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
