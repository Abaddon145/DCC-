import { useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, Globe, ListChecks, Loader2, Play, Sparkles, X } from "lucide-react";
import { api } from "../../lib/api";
import type { DownloadInfo, DownloadTool, LibraryTask } from "../../types";
import { learningApi } from "./api";
import { computeUniformFrameTimes } from "./learningStudioUtils";
import type { Course, Series } from "./types";

export interface LearningUrlImportProps {
  libraryId: string;
  series: Series[];
  onClose: () => void;
  onCoursesReady: () => void;
  onOpenCourse?: (courseId: string, mediaId: string) => void;
}

interface TrackedUrlJob {
  taskId: string;
  url: string;
  title: string;
  status: "downloading" | "creating_course" | "done" | "failed";
  message?: string;
  course?: Course;
}

function detectPlatformLabel(url: string): string {
  const lower = url.toLowerCase();
  if (lower.includes("bilibili.com") || lower.includes("b23.tv")) return "B 站";
  if (lower.includes("youtube.com") || lower.includes("youtu.be")) return "YouTube";
  return "在线视频";
}

function extractDownloadedEntries(result: unknown): Array<{ entryId: string; name?: string }> {
  if (!result || typeof result !== "object") return [];
  const obj = result as Record<string, unknown>;
  const out: Array<{ entryId: string; name?: string }> = [];
  if (Array.isArray(obj.rows)) {
    for (const row of obj.rows) {
      if (row && typeof row === "object") {
        const rec = row as Record<string, unknown>;
        const id =
          typeof rec.entryId === "string"
            ? rec.entryId
            : typeof rec.mediaId === "string"
              ? rec.mediaId
              : null;
        if (id) {
          out.push({ entryId: id, name: typeof rec.name === "string" ? rec.name : undefined });
        }
      }
    }
  }
  if (!out.length) {
    const id =
      typeof obj.entryId === "string"
        ? obj.entryId
        : typeof obj.mediaId === "string"
          ? obj.mediaId
          : null;
    if (id) {
      out.push({ entryId: id, name: typeof obj.name === "string" ? obj.name : undefined });
    }
  }
  return out;
}

export function LearningUrlImport({
  libraryId,
  series,
  onClose,
  onCoursesReady,
  onOpenCourse,
}: LearningUrlImportProps) {
  const [urlInput, setUrlInput] = useState("");
  const [batchMode, setBatchMode] = useState(false);
  const [batchText, setBatchText] = useState("");
  const [info, setInfo] = useState<DownloadInfo | null>(null);
  const [selectedUrls, setSelectedUrls] = useState<Set<string>>(new Set());
  const [entryFilter, setEntryFilter] = useState("");
  const [quality, setQuality] = useState<"best" | "1080p" | "720p">("1080p");
  const [subtitles, setSubtitles] = useState(true);
  const [autoAnalyze, setAutoAnalyze] = useState(false);
  const [seriesChoice, setSeriesChoice] = useState<string>("__auto__");
  const [tools, setTools] = useState<DownloadTool[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [jobs, setJobs] = useState<TrackedUrlJob[]>([]);

  const targetSeriesRef = useRef<Series | null>(null);
  const processedTasksRef = useRef<Set<string>>(new Set());
  const seriesQueueRef = useRef<Promise<void>>(Promise.resolve());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    void api
      .getDownloadTools()
      .then((rows) => {
        if (mountedRef.current) setTools(rows);
      })
      .catch(() => undefined);
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const toolsReady = tools.length === 0 || tools.every((t) => t.ready);

  const visibleEntries = useMemo(() => {
    if (!info?.entries.length) return [];
    const q = entryFilter.trim().toLowerCase();
    return info.entries.filter((item) => !q || item.title.toLowerCase().includes(q));
  }, [info, entryFilter]);

  const handleResolve = async () => {
    const trimmed = urlInput.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError("");
    setInfo(null);
    try {
      const resolved = await api.resolveDownload(trimmed);
      if (!mountedRef.current) return;
      setInfo(resolved);
      setEntryFilter("");
      if (resolved.entries.length > 0) {
        setSelectedUrls(new Set(resolved.entries.map((item) => item.url)));
      } else {
        setSelectedUrls(new Set([resolved.url]));
      }
    } catch (reason) {
      if (mountedRef.current) setError(`链接解析失败：${String(reason)}`);
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const resolveTargetSeries = async (fallbackTitle: string): Promise<Series | null> => {
    if (!seriesChoice) return null;
    if (seriesChoice === "__auto__") {
      if (targetSeriesRef.current) return targetSeriesRef.current;
      const cleanName = fallbackTitle.trim().slice(0, 120) || "在线导入教程";
      const created = await learningApi.upsertSeries(libraryId, {
        name: cleanName,
        description: "从 B 站 / YouTube 链接自动导入",
      });
      targetSeriesRef.current = created;
      return created;
    }
    const existing = series.find((s) => s.id === seriesChoice) || null;
    targetSeriesRef.current = existing;
    return existing;
  };

  const enqueueUrls = async (items: Array<{ url: string; title: string }>, seriesTitle: string) => {
    if (!items.length || busy) return;
    setBusy(true);
    setError("");
    targetSeriesRef.current = null;
    try {
      await resolveTargetSeries(seriesTitle);
      const createdJobs: TrackedUrlJob[] = [];
      for (const item of items) {
        const task = await api.startLibraryTask(
          {
            kind: "download",
            request: {
              url: item.url,
              format: "best",
              quality,
              audioOnly: false,
              subtitles,
              outputMode: "library",
            },
          },
          libraryId
        );
        createdJobs.push({
          taskId: task.id,
          url: item.url,
          title: item.title,
          status: "downloading",
        });
      }
      window.dispatchEvent(new Event("library-task-started"));
      if (mountedRef.current) {
        setJobs((prev) => [...createdJobs, ...prev]);
      }
    } catch (reason) {
      if (mountedRef.current) setError(`提交导入任务失败：${String(reason)}`);
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const handleStartResolved = () => {
    if (!info) return;
    const targets = info.entries.length
      ? info.entries.filter((e) => selectedUrls.has(e.url)).map((e) => ({ url: e.url, title: e.title }))
      : [{ url: info.url, title: info.title || info.url }];
    if (!targets.length) {
      setError("请至少勾选 1 个分集视频");
      return;
    }
    void enqueueUrls(targets, info.title || "在线导入教程");
  };

  const handleStartBatch = () => {
    const urls = [
      ...new Set(
        batchText
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter((line) => /^https?:\/\//i.test(line))
      ),
    ];
    if (!urls.length) {
      setError("请每行粘贴一个完整的 B 站或 YouTube 链接");
      return;
    }
    void enqueueUrls(
      urls.map((u, idx) => ({ url: u, title: `${detectPlatformLabel(u)} 教程 #${idx + 1}` })),
      `在线导入合集 (${new Date().toLocaleDateString("zh-CN")})`
    );
  };

  const hasDownloadingJobs = jobs.some((j) => j.status === "downloading");

  useEffect(() => {
    if (!hasDownloadingJobs) return;
    let active = true;
    const poll = async () => {
      const pending = jobs.filter((j) => j.status === "downloading");
      for (const job of pending) {
        if (!active || processedTasksRef.current.has(job.taskId)) continue;
        try {
          const task: LibraryTask = await api.getLibraryTask(job.taskId);
          if (!active || !mountedRef.current) return;
          if (task.status === "completed") {
            processedTasksRef.current.add(job.taskId);
            const entries = extractDownloadedEntries(task.result);
            if (!entries.length) {
              setJobs((prev) =>
                prev.map((row) =>
                  row.taskId === job.taskId
                    ? { ...row, status: "failed", message: "下载完成但未返回媒体条目 ID" }
                    : row
                )
              );
              continue;
            }
            setJobs((prev) =>
              prev.map((row) =>
                row.taskId === job.taskId
                  ? { ...row, status: "creating_course", title: entries[0].name || row.title }
                  : row
              )
            );
            let primaryCourse: Course | undefined;
            for (const downloaded of entries) {
              const course = await learningApi.ensureCourse(libraryId, downloaded.entryId);
              if (!primaryCourse) primaryCourse = course;
              if (targetSeriesRef.current) {
                const targetId = targetSeriesRef.current.id;
                seriesQueueRef.current = seriesQueueRef.current
                  .catch(() => undefined)
                  .then(async () => {
                    const latestSeriesList = await learningApi.listSeries(libraryId);
                    const latest = latestSeriesList.find((s) => s.id === targetId);
                    if (latest && !latest.orderedCourseIds.includes(course.id)) {
                      const updated = await learningApi.setSeriesMembers(
                        libraryId,
                        latest.id,
                        latest.revision,
                        [...latest.orderedCourseIds, course.id]
                      );
                      targetSeriesRef.current = updated;
                    }
                  });
                await seriesQueueRef.current;
              }
              if (autoAnalyze) {
                try {
                  const subs = await learningApi.listSubtitles(libraryId, course.id);
                  const sub = [...subs].reverse().find((row) => row.cueCount > 0);
                  const frames = computeUniformFrameTimes(course.durationMs, 3);
                  if (sub || frames.length) {
                    const preview = await learningApi.prepareCourseAnalysis(libraryId, course.id, {
                      subtitleId: sub?.id || null,
                      frameTimesMs: frames,
                    });
                    await api.startLibraryTask(
                      {
                        kind: "courseAnalysis",
                        request: { courseId: course.id, previewId: preview.previewId, stage: "segments", autoSummary: true },
                      },
                      libraryId
                    );
                  }
                } catch {
                  // Non-fatal: course is already created
                }
              }
            }
            window.dispatchEvent(new CustomEvent("learning-memberships-changed", { detail: { libraryId } }));
            onCoursesReady();
            if (mountedRef.current) {
              setJobs((prev) =>
                prev.map((row) =>
                  row.taskId === job.taskId
                    ? { ...row, status: "done", course: primaryCourse, title: primaryCourse?.title || row.title, message: "已下载并自动建课" }
                    : row
                )
              );
            }
          } else if (["failed", "cancelled", "interrupted", "stopped"].includes(task.status)) {
            processedTasksRef.current.add(job.taskId);
            setJobs((prev) =>
              prev.map((row) =>
                row.taskId === job.taskId
                  ? { ...row, status: "failed", message: task.message || `任务状态：${task.status}` }
                  : row
              )
            );
          }
        } catch {
          // Keep polling on transient read error
        }
      }
    };
    const timer = window.setInterval(() => void poll(), 2000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [hasDownloadingJobs, jobs, libraryId, autoAnalyze, onCoursesReady]);

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="从 B 站 / YouTube 链接导入学习库"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card learning-url-import-modal">
        <header className="learning-url-import-header">
          <div>
            <span className="eyebrow">ONLINE COURSE IMPORT</span>
            <h2>
              <Globe size={18} /> 从 B 站 / YouTube 链接拉入学习库
            </h2>
            <p>粘贴单视频、B 站合集/分 P 或 YouTube Playlist，自动下载视频与外挂字幕并一键建课归系列。</p>
          </div>
          <button type="button" className="icon-button" aria-label="关闭链接导入" onClick={onClose}>
            <X size={16} />
          </button>
        </header>

        <div className="learning-url-import-body">
          <div className="learning-url-mode-row">
            <div className="studio-segmented" role="group" aria-label="导入模式">
              <button type="button" className={!batchMode ? "active" : ""} onClick={() => setBatchMode(false)}>
                单链接 / 合集解析
              </button>
              <button type="button" className={batchMode ? "active" : ""} onClick={() => setBatchMode(true)}>
                批量粘贴多链接
              </button>
            </div>
            {!toolsReady && (
              <span className="learning-url-warn" role="alert">
                下载组件未就绪（请在设置 → 下载设置中检查 yt-dlp / ffmpeg）
              </span>
            )}
          </div>

          {!batchMode ? (
            <form
              className="learning-url-input-row"
              onSubmit={(e) => {
                e.preventDefault();
                void handleResolve();
              }}
            >
              <input
                type="url"
                aria-label="教程视频链接"
                placeholder="粘贴 B 站 (bilibili.com/video/...) 或 YouTube 链接…"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                disabled={busy}
              />
              <button type="submit" className="primary-button" disabled={busy || !urlInput.trim()}>
                {busy ? "解析中…" : "解析链接"}
              </button>
            </form>
          ) : (
            <div className="learning-url-batch">
              <textarea
                rows={4}
                aria-label="批量教程链接"
                value={batchText}
                onChange={(e) => setBatchText(e.target.value)}
                placeholder={"每行粘贴一个完整链接：\nhttps://www.bilibili.com/video/BV...\nhttps://www.youtube.com/watch?v=..."}
              />
            </div>
          )}

          <div className="learning-url-options">
            <label>
              清晰度
              <select aria-label="下载清晰度" value={quality} onChange={(e) => setQuality(e.target.value as "best" | "1080p" | "720p")}>
                <option value="1080p">1080P 高清（推荐）</option>
                <option value="720p">720P 省空间</option>
                <option value="best">原画 / 最高画质</option>
              </select>
            </label>
            <label>
              归属系列
              <select aria-label="导入归属系列" value={seriesChoice} onChange={(e) => setSeriesChoice(e.target.value)}>
                <option value="__auto__">自动以合集/标题新建系列</option>
                <option value="">暂不加入系列</option>
                {series.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="learning-url-check">
              <input type="checkbox" checked={subtitles} onChange={(e) => setSubtitles(e.target.checked)} />
              <span>自动下载 CC / 外挂字幕</span>
            </label>
            <label className="learning-url-check">
              <input type="checkbox" checked={autoAnalyze} onChange={(e) => setAutoAnalyze(e.target.checked)} />
              <span>
                <Sparkles size={12} /> 建课后自动排队 AI 分析
              </span>
            </label>
          </div>

          {error && (
            <p className="learning-error" role="alert">
              {error}
            </p>
          )}

          {!batchMode && info && (
            <div className="learning-url-preview">
              <div className="learning-url-preview-head">
                <div>
                  <span className="learning-url-badge">{detectPlatformLabel(info.url)}</span>
                  <strong>{info.title}</strong>
                  <small>
                    {info.author || "未知作者"}
                    {info.entries.length > 0 ? ` · 共 ${info.entries.length} 集` : ""}
                  </small>
                </div>
                <button
                  type="button"
                  className="primary-button"
                  disabled={busy || !toolsReady || (info.entries.length > 0 && selectedUrls.size === 0)}
                  onClick={handleStartResolved}
                >
                  拉入学习库 ({info.entries.length ? selectedUrls.size : 1})
                </button>
              </div>

              {info.entries.length > 0 && (
                <div className="learning-url-playlist">
                  <div className="learning-url-playlist-bar">
                    <input
                      type="search"
                      aria-label="筛选分集"
                      placeholder="按分集标题筛选…"
                      value={entryFilter}
                      onChange={(e) => setEntryFilter(e.target.value)}
                    />
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => setSelectedUrls(new Set(visibleEntries.map((e) => e.url)))}
                    >
                      <ListChecks size={13} /> 全选当前
                    </button>
                    <button type="button" className="secondary-button" onClick={() => setSelectedUrls(new Set())}>
                      清空
                    </button>
                  </div>
                  <div className="learning-url-playlist-list">
                    {visibleEntries.map((entry, idx) => (
                      <label key={`${entry.url}-${idx}`} className="learning-url-entry">
                        <input
                          type="checkbox"
                          checked={selectedUrls.has(entry.url)}
                          onChange={(e) =>
                            setSelectedUrls((prev) => {
                              const next = new Set(prev);
                              if (e.target.checked) next.add(entry.url);
                              else next.delete(entry.url);
                              return next;
                            })
                          }
                        />
                        <span>
                          {idx + 1}. {entry.title}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {batchMode && (
            <div className="learning-panel-actions">
              <button
                type="button"
                className="primary-button"
                disabled={busy || !toolsReady || !batchText.trim()}
                onClick={handleStartBatch}
              >
                批量拉入学习库
              </button>
            </div>
          )}

          {jobs.length > 0 && (
            <section className="learning-url-jobs" aria-label="链接导入队列">
              <h3>导入进度 ({jobs.filter((j) => j.status === "done").length}/{jobs.length})</h3>
              <ul>
                {jobs.map((job) => (
                  <li key={job.taskId} className={`is-${job.status}`}>
                    <span className="learning-url-job-title">{job.title}</span>
                    <span className="learning-url-job-status">
                      {job.status === "downloading" && (
                        <>
                          <Loader2 size={13} className="spin" /> 后台下载中…
                        </>
                      )}
                      {job.status === "creating_course" && (
                        <>
                          <Loader2 size={13} className="spin" /> 自动建课归系列…
                        </>
                      )}
                      {job.status === "done" && (
                        <>
                          <CheckCircle2 size={13} /> {job.message}
                        </>
                      )}
                      {job.status === "failed" && <span className="danger">{job.message}</span>}
                    </span>
                    {job.status === "done" && job.course && onOpenCourse && (
                      <button
                        type="button"
                        className="secondary-button"
                        onClick={() => {
                          onClose();
                          onOpenCourse(job.course!.id, job.course!.mediaId);
                        }}
                      >
                        <Play size={12} /> 立即学习
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
