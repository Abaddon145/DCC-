import { useEffect, useRef, useState } from "react";
import { BookPlus, Brain, Camera, Copy, Sparkles, Wand2, X } from "lucide-react";
import { api } from "../../lib/api";
import { knowledgeApi } from "../../lib/knowledge";
import type { LibraryTask } from "../../types";
import { learningApi } from "./api";
import { analysisTemplateLabels } from "./analysisTemplates";
import { AnalysisResult } from "./CourseAnalysisPanel";
import { learningTime } from "./LearningControls";
import {
  computeUniformFrameTimes,
  courseAnalysisToMarkdown,
  courseAnalysisToTipTapDoc,
} from "./learningStudioUtils";
import type {
  CourseAnalysisDetail,
  CourseAnalysisHistoryItem,
  CourseAnalysisTemplate,
  LearningSubtitle,
  WhisperComponentStatus,
} from "./types";
import "./LearningWorkspace.css";

const taskLabels: Record<string, string> = {
  queued: "排队中",
  running: "进行中",
  completed: "已完成",
  failed: "失败",
  partial: "部分完成",
  cancelled: "已取消",
  interrupted: "已中断",
  stopped: "已停止",
  paused: "已暂停",
};

export interface QuickCourseAnalysisProps {
  libraryId: string;
  courseId: string;
  courseTitle?: string;
  durationMs?: number | null;
  currentPositionMs?: number;
  canSeek?: boolean;
  onSeek: (ms: number) => void;
  onChaptersReady?: (chapters: { startMs: number; title: string }[]) => void;
  notify?: (message: string, error?: boolean) => void;
}

export function QuickCourseAnalysis({
  libraryId,
  courseId,
  courseTitle = "学习课程",
  durationMs,
  currentPositionMs,
  canSeek = false,
  onSeek,
  onChaptersReady,
  notify,
}: QuickCourseAnalysisProps) {
  const [templates, setTemplates] = useState<CourseAnalysisTemplate[]>([]);
  const [template, setTemplate] = useState("general");
  const [subtitles, setSubtitles] = useState<LearningSubtitle[]>([]);
  const [historyItems, setHistoryItems] = useState<CourseAnalysisHistoryItem[]>([]);
  const [frameCount, setFrameCount] = useState<number>(3);
  const [customFrames, setCustomFrames] = useState<number[]>([]);
  const [whisperStatus, setWhisperStatus] = useState<WhisperComponentStatus | null>(null);
  const [transcribeTask, setTranscribeTask] = useState<LibraryTask | null>(null);
  const [autoAnalyzeAfterTranscribe, setAutoAnalyzeAfterTranscribe] = useState(false);

  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [exportingNote, setExportingNote] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [task, setTask] = useState<LibraryTask | null>(null);
  const [detail, setDetail] = useState<CourseAnalysisDetail | null>(null);
  const [stage, setStage] = useState("");

  const live = useRef(true);
  const running = useRef(false);
  const onChaptersRef = useRef(onChaptersReady);
  onChaptersRef.current = onChaptersReady;

  useEffect(() => {
    let active = true;
    const update = (event: Event) => {
      if ((event as CustomEvent<{ libraryId: string }>).detail?.libraryId !== libraryId) return;
      void learningApi
        .listCourseAnalysisTemplates(libraryId)
        .then((rows) => {
          if (active) {
            setTemplates(rows);
            setTemplate((current) =>
              analysisTemplateLabels[current] || rows.some((row) => row.id === current) ? current : "general"
            );
          }
        })
        .catch((reason) => {
          if (active) setError(`读取分析模板失败：${String(reason)}`);
        });
    };
    window.addEventListener("learning-analysis-templates-changed", update);
    return () => {
      active = false;
      window.removeEventListener("learning-analysis-templates-changed", update);
    };
  }, [libraryId]);

  const readLatest = async (id: string) => {
    let first = await learningApi.getCourseAnalysis(libraryId, courseId, id, null, 0, 50);
    let fallback = false;
    for (
      let depth = 0;
      depth < 8 && !first.result && !first.stages.items.some((item) => item.status === "completed") && first.parentAnalysisId;
      depth++
    ) {
      first = await learningApi.getCourseAnalysis(libraryId, courseId, first.parentAnalysisId, null, 0, 50);
      fallback = true;
    }
    const completed = first.stages.items.find((item) => item.status === "completed");
    if (!first.result && completed) {
      const selected = await learningApi.getCourseAnalysis(libraryId, courseId, first.id, completed.key, 0, 50);
      if (live.current) {
        setStage(completed.key);
        setDetail(selected);
      }
    } else if (live.current) {
      setStage("");
      setDetail(first);
    }
    if (fallback && live.current) setNotice("整课汇总未完成，显示先前已保存的分析片段。");
  };

  useEffect(() => {
    const chapters = detail?.result?.chapters ?? [];
    onChaptersRef.current?.(chapters.map((c) => ({ startMs: c.startMs, title: c.title })));
  }, [detail?.result]);

  useEffect(() => {
    live.current = true;
    setReady(false);
    setCustomFrames([]);
    void Promise.all([
      learningApi.listCourseAnalysisTemplates(libraryId),
      learningApi.getCourseAnalysisDefault(libraryId),
      learningApi.listSubtitles(libraryId, courseId),
      api.listLibraryTasks(),
      learningApi.listCourseAnalyses(libraryId, courseId, 0, 20),
    ])
      .then(([rows, preferred, subs, tasks, history]) => {
        if (!live.current) return;
        setTemplates(rows);
        setTemplate(analysisTemplateLabels[preferred] || rows.some((row) => row.id === preferred) ? preferred : "general");
        setSubtitles(subs);
        setHistoryItems(history.items);
        setTask(
          tasks.find(
            (item) =>
              item.libraryId === libraryId &&
              item.payload.kind === "courseAnalysis" &&
              item.payload.request.courseId === courseId &&
              ["queued", "running"].includes(item.status)
          ) || null
        );
        if (history.items[0]) {
          void readLatest(history.items[0].id).catch((reason) => {
            if (live.current) setError(String(reason));
          });
        }
        if (!subs.some((s) => s.cueCount > 0)) {
          void learningApi
            .transcriptionComponents(libraryId)
            .then((st) => {
              if (live.current) setWhisperStatus(st);
            })
            .catch(() => undefined);
        }
        setReady(true);
      })
      .catch((reason) => {
        if (live.current) setError(`读取分析设置失败：${String(reason)}`);
      });
    return () => {
      live.current = false;
    };
  }, [libraryId, courseId]);

  useEffect(() => {
    if (!task || !["queued", "running"].includes(task.status)) return;
    let active = true;
    const timer = window.setTimeout(() => {
      void api
        .getLibraryTask(task.id)
        .then(async (next) => {
          if (!active || !live.current) return;
          if (
            next.libraryId !== libraryId ||
            next.payload.kind !== "courseAnalysis" ||
            next.payload.request.courseId !== courseId
          ) {
            throw new Error("分析任务不属于当前课程");
          }
          if (!["queued", "running"].includes(next.status)) {
            const report = next.result;
            const id =
              report &&
              typeof report === "object" &&
              "analysisId" in report &&
              typeof report.analysisId === "string" &&
              "courseId" in report &&
              report.courseId === courseId
                ? report.analysisId
                : null;
            const history = await learningApi.listCourseAnalyses(libraryId, courseId, 0, 20);
            if (active && live.current) setHistoryItems(history.items);
            if (id && active && live.current) await readLatest(id);
            else if (active && live.current && history.items[0]) await readLatest(history.items[0].id);
          }
          if (active && live.current) setTask(next);
        })
        .catch((reason) => {
          if (active && live.current) setError(`读取任务失败：${String(reason)}`);
        });
    }, 1500);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [task, libraryId, courseId]);

  const start = async (overrideSubtitles?: LearningSubtitle[]) => {
    if (running.current || !ready) return;
    running.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const subPool = overrideSubtitles ?? subtitles;
      const subtitle = [...subPool].reverse().find((row) => row.cueCount > 0);
      const uniform = computeUniformFrameTimes(durationMs, frameCount);
      const frames = [...new Set([...uniform, ...customFrames])].sort((a, b) => a - b);
      if (!subtitle && !frames.length) {
        throw new Error("没有可用字幕，也无法确定视频时长。请先在课程字幕中导入字幕或完成本地转写。");
      }
      const custom = templates.find((item) => item.id === template);
      const preview = await learningApi.prepareCourseAnalysis(libraryId, courseId, {
        subtitleId: subtitle?.id || null,
        frameTimesMs: frames,
        ...(template === "general" ? {} : { templateId: template }),
        ...(custom ? { templateVersion: custom.version } : {}),
      });
      if (!live.current) return;
      if (preview.courseId !== courseId || preview.expiresAt * 1000 <= Date.now()) {
        throw new Error("分析准备结果无效或已过期，请重试。");
      }
      const next = await api.startLibraryTask(
        {
          kind: "courseAnalysis",
          request: { courseId, previewId: preview.previewId, stage: "segments", autoSummary: true },
        },
        libraryId
      );
      if (!live.current) return;
      if (
        next.libraryId !== libraryId ||
        next.payload.kind !== "courseAnalysis" ||
        next.payload.request.courseId !== courseId
      ) {
        throw new Error("分析任务不属于当前课程");
      }
      setTask(next);
      setNotice("分析已加入任务中心。");
    } catch (reason) {
      if (live.current) setError(String(reason));
    } finally {
      running.current = false;
      if (live.current) setBusy(false);
    }
  };

  // Poll local transcription task when using one-click "转写并分析"
  useEffect(() => {
    if (!transcribeTask || !["queued", "running"].includes(transcribeTask.status)) return;
    let active = true;
    const timer = window.setTimeout(() => {
      void api
        .getLibraryTask(transcribeTask.id)
        .then(async (next) => {
          if (!active || !live.current) return;
          setTranscribeTask(next);
          if (next.status === "completed") {
            const freshSubs = await learningApi.listSubtitles(libraryId, courseId);
            if (!active || !live.current) return;
            setSubtitles(freshSubs);
            if (autoAnalyzeAfterTranscribe) {
              setAutoAnalyzeAfterTranscribe(false);
              setNotice("本地转写完成，正在自动发起智能分析…");
              void start(freshSubs);
            }
          } else if (next.status === "failed" || next.status === "cancelled") {
            setAutoAnalyzeAfterTranscribe(false);
            setError(next.message || "本地转写未完成，已取消自动分析。");
          }
        })
        .catch((reason) => {
          if (active && live.current) setError(`读取转写进度失败：${String(reason)}`);
        });
    }, 1800);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [transcribeTask, autoAnalyzeAfterTranscribe, libraryId, courseId]);

  const startTranscribeAndAnalyze = async () => {
    const installedModel = whisperStatus?.models.find((m) => m.installed);
    if (!whisperStatus?.toolReady || !installedModel || busy || active) return;
    setError("");
    setNotice("正在启动本机 Whisper 语音转写，完成后将自动发起 AI 分析…");
    try {
      const next = await api.startLibraryTask(
        { kind: "courseTranscription", request: { courseId, modelId: installedModel.id } },
        libraryId
      );
      if (!live.current) return;
      setTranscribeTask(next);
      setAutoAnalyzeAfterTranscribe(true);
    } catch (reason) {
      if (live.current) setError(String(reason));
    }
  };

  const addCurrentFrame = () => {
    if (typeof currentPositionMs !== "number" || !Number.isFinite(currentPositionMs)) return;
    const ms = Math.max(0, Math.floor(currentPositionMs));
    setCustomFrames((prev) => (prev.includes(ms) ? prev : [...prev, ms].sort((a, b) => a - b)));
  };

  const handleSaveToKnowledge = async () => {
    if (!detail?.result || exportingNote) return;
    setExportingNote(true);
    try {
      await knowledgeApi(libraryId).save({
        id: null,
        expectedRevision: null,
        notebookId: null,
        title: `${courseTitle} — 视频智能分析`,
        document: courseAnalysisToTipTapDoc(courseTitle, detail.result),
        tags: ["视频分析", ...detail.result.tags.slice(0, 6)],
        favorite: false,
        journalDate: null,
      });
      setNotice("已将分析结果保存为知识库笔记。");
      notify?.("已保存分析结果至知识库笔记");
    } catch (reason) {
      const msg = `保存笔记失败：${String(reason)}`;
      setError(msg);
      notify?.(msg, true);
    } finally {
      setExportingNote(false);
    }
  };

  const handleCreateFsrsCards = async () => {
    if (!detail?.result || exportingNote || typeof learningApi.createFlashcards !== "function") return;
    setExportingNote(true);
    try {
      const cards = [
        ...detail.result.keyPoints.map((p) => ({
          courseId,
          timeMs: p.timeMs,
          front: `【${courseTitle} · 核心重点】${p.title}`,
          back: p.content,
        })),
        ...detail.result.terms.map((t) => ({
          courseId,
          timeMs: t.timeMs,
          front: `【${courseTitle} · 关键术语】什么是「${t.name}」？`,
          back: t.definition,
        })),
        ...detail.result.tutorialSteps.map((s) => ({
          courseId,
          timeMs: s.timeMs,
          front: `【${courseTitle} · 步骤 ${s.order}】${s.title} 如何操作？`,
          back: `${s.description}${s.notes.length ? `\n注意事项：${s.notes.join("；")}` : ""}`,
        })),
      ];
      if (!cards.length) {
        setNotice("当前分析结果暂无可提取的要点或术语。");
        return;
      }
      const added = await learningApi.createFlashcards(libraryId, cards);
      const msg =
        added > 0
          ? `已提取 ${added} 张知识点闪卡加入 FSRS 复习队列`
          : "这些分析要点均已在闪卡复习队列中";
      setNotice(msg);
      notify?.(msg);
    } catch (reason) {
      setError(`生成闪卡失败：${String(reason)}`);
    } finally {
      setExportingNote(false);
    }
  };

  const handleCopyMarkdown = async () => {
    if (!detail?.result) return;
    try {
      await navigator.clipboard.writeText(courseAnalysisToMarkdown(courseTitle, detail.result));
      setNotice("已复制 Markdown 分析报告到剪贴板。");
      notify?.("已复制分析 Markdown");
    } catch {
      setError("复制失败，请检查剪贴板权限。");
    }
  };

  const selectStage = async (key: string) => {
    if (!detail) return;
    setStage(key);
    setError("");
    try {
      const value = await learningApi.getCourseAnalysis(libraryId, courseId, detail.id, key || null, detail.stages.offset, 50);
      if (live.current) setDetail(value);
    } catch (reason) {
      if (live.current) setError(String(reason));
    }
  };

  const changePage = async (offset: number) => {
    if (!detail) return;
    setError("");
    try {
      const value = await learningApi.getCourseAnalysis(libraryId, courseId, detail.id, null, offset, 50);
      if (live.current) {
        setStage("");
        setDetail(value);
      }
    } catch (reason) {
      if (live.current) setError(String(reason));
    }
  };

  const active =
    (!!task && ["queued", "running"].includes(task.status)) ||
    (!!transcribeTask && ["queued", "running"].includes(transcribeTask.status));
  const hasUsableSubtitle = subtitles.some((s) => s.cueCount > 0);
  const canAutoTranscribe =
    !hasUsableSubtitle && !!whisperStatus?.toolReady && whisperStatus.models.some((m) => m.installed);

  return (
    <section className="learning-analysis learning-quick-analysis" aria-label="课程分析">
      <h2>课程分析</h2>
      <p>
        选择模板与采样密度即可一键分析并整课汇总；支持将分析结果一键保存为知识库笔记或同步为播放章节刻度。
      </p>

      <div className="learning-analysis-controls-grid">
        <label>
          分析模板
          <select
            aria-label="分析模板"
            disabled={!ready || busy || active}
            value={template}
            onChange={(event) => setTemplate(event.target.value)}
          >
            {Object.entries(analysisTemplateLabels).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
            {templates.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} · 自定义
              </option>
            ))}
          </select>
        </label>

        <label>
          关键帧采样
          <select
            aria-label="关键帧采样密度"
            disabled={!ready || busy || active}
            value={frameCount}
            onChange={(event) => setFrameCount(Number(event.target.value))}
          >
            <option value={3}>快速 · 自动 3 帧</option>
            <option value={6}>标准 · 自动 6 帧</option>
            <option value={12}>深度 · 自动 12 帧</option>
          </select>
        </label>
      </div>

      {typeof currentPositionMs === "number" && (
        <div className="learning-custom-frames">
          <button
            type="button"
            className="secondary-button"
            style={{ height: 28, fontSize: 11.5 }}
            disabled={busy || active}
            onClick={addCurrentFrame}
          >
            <Camera size={13} />
            ＋ 采样当前帧 ({learningTime(currentPositionMs)})
          </button>
          {customFrames.map((ms) => (
            <button
              key={ms}
              type="button"
              className="filter-chip"
              title="移除此采样帧"
              onClick={() => setCustomFrames((prev) => prev.filter((v) => v !== ms))}
            >
              {learningTime(ms)} <X size={11} />
            </button>
          ))}
        </div>
      )}

      <div className="learning-panel-actions">
        <button className="primary-button" disabled={!ready || busy || active} onClick={() => void start()}>
          <Sparkles size={14} />
          开始分析
        </button>
        {canAutoTranscribe && (
          <button
            type="button"
            className="secondary-button"
            disabled={!ready || busy || active}
            onClick={() => void startTranscribeAndAnalyze()}
          >
            <Wand2 size={14} />
            一键转写并分析
          </button>
        )}
      </div>

      {!hasUsableSubtitle && ready && (
        <p className="muted" style={{ fontSize: 11.5, margin: "4px 0" }}>
          {canAutoTranscribe
            ? "当前无字幕，已检测到本机 Whisper：可点击「一键转写并分析」自动串联。"
            : "当前无字幕，将按关键帧采样分析；如需更高精度可先在「课程字幕」导入 SRT/VTT 或配置本地 Whisper。"}
        </p>
      )}

      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {transcribeTask && ["queued", "running"].includes(transcribeTask.status) && (
        <p role="status">
          本地转写：{taskLabels[transcribeTask.phase] || transcribeTask.phase || taskLabels[transcribeTask.status]}
          {transcribeTask.total > 0 ? ` · ${transcribeTask.current} / ${transcribeTask.total}` : ""}
        </p>
      )}
      {task && (
        <p role="status">
          {taskLabels[task.phase] || task.phase || taskLabels[task.status] || task.status}
          {task.total > 0 ? ` · ${task.current} / ${task.total}` : ""}
          {task.message ? ` · ${task.message}` : ""}
        </p>
      )}

      {historyItems.length > 1 && (
        <label style={{ fontSize: 12 }}>
          历史分析记录 ({historyItems.length})
          <select
            aria-label="历史分析记录"
            value={detail?.id || ""}
            onChange={(e) => {
              if (e.target.value) void readLatest(e.target.value);
            }}
          >
            {historyItems.map((row) => (
              <option key={row.id} value={row.id}>
                {row.stage === "summary" ? "整课汇总" : "分段"} · {taskLabels[row.status] || row.status} ·{" "}
                {new Date(row.createdAt * 1000).toLocaleString("zh-CN")}
              </option>
            ))}
          </select>
        </label>
      )}

      {detail && (
        <section aria-label="最近分析结果">
          <div className="learning-analysis-result-bar">
            <h3>最近分析结果</h3>
            {detail.result && (
              <div className="learning-panel-actions">
                <button
                  type="button"
                  className="secondary-button"
                  style={{ height: 28, fontSize: 11.5 }}
                  disabled={exportingNote}
                  onClick={() => void handleSaveToKnowledge()}
                >
                  <BookPlus size={13} />
                  {exportingNote ? "保存中…" : "保存为知识库笔记"}
                </button>
                <button
                  type="button"
                  className="secondary-button"
                  style={{ height: 28, fontSize: 11.5 }}
                  disabled={exportingNote}
                  onClick={() => void handleCreateFsrsCards()}
                >
                  <Brain size={13} />
                  转为 FSRS 闪卡
                </button>
                <button
                  type="button"
                  className="secondary-button"
                  style={{ height: 28, fontSize: 11.5 }}
                  onClick={() => void handleCopyMarkdown()}
                >
                  <Copy size={13} />
                  复制 Markdown
                </button>
              </div>
            )}
          </div>
          {detail.error && <p role="alert">{detail.error}</p>}
          {detail.staleReasons.map((reason) => (
            <p key={reason} role="status">
              {reason}
            </p>
          ))}
          {detail.stages.items.some((item) => item.status === "completed") && (
            <label>
              查看分析片段
              <select aria-label="查看分析片段" value={stage} onChange={(event) => void selectStage(event.target.value)}>
                <option value="">选择片段</option>
                {detail.stages.items
                  .filter((item) => item.status === "completed")
                  .map((item, index) => (
                    <option key={item.key} value={item.key}>
                      片段 {index + 1}
                    </option>
                  ))}
              </select>
            </label>
          )}
          {detail.stages.total > 50 && (
            <nav aria-label="分析片段分页">
              <button
                className="secondary-button"
                disabled={detail.stages.offset === 0}
                onClick={() => void changePage(Math.max(0, detail.stages.offset - 50))}
              >
                上一页
              </button>
              <span>
                {detail.stages.offset + 1}—{Math.min(detail.stages.offset + detail.stages.items.length, detail.stages.total)} /{" "}
                {detail.stages.total}
              </span>
              <button
                className="secondary-button"
                disabled={detail.stages.offset + detail.stages.items.length >= detail.stages.total}
                onClick={() => void changePage(detail.stages.offset + 50)}
              >
                下一页
              </button>
            </nav>
          )}
          {detail.result && (
            <AnalysisResult
              result={detail.result}
              canSeek={canSeek && !detail.staleReasons.length}
              onSeek={onSeek}
            />
          )}
        </section>
      )}
    </section>
  );
}
