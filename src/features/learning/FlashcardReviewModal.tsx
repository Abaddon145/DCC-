import { useCallback, useEffect, useState } from "react";
import { Brain, CheckCircle2, Play, Plus, RotateCcw, Sparkles, Trash2, X } from "lucide-react";
import { learningApi, type FlashcardItem, type FlashcardStats } from "./api";
import { learningTime } from "./LearningControls";

export interface FlashcardReviewModalProps {
  libraryId: string;
  courseId?: string;
  onClose: () => void;
  onOpenCourse?: (courseId: string, mediaId: string, positionMs?: number) => void;
  onStatsChanged?: () => void;
  notify?: (message: string, error?: boolean) => void;
}

const GRADE_OPTIONS: Array<{
  grade: "again" | "hard" | "good" | "easy";
  keyHint: string;
  label: string;
  sub: string;
  accent: string;
}> = [
  { grade: "again", keyHint: "1", label: "重来", sub: "10 分钟后", accent: "#E06C75" },
  { grade: "hard", keyHint: "2", label: "困难", sub: "较短间隔", accent: "#E5C07B" },
  { grade: "good", keyHint: "3", label: "良好", sub: "标准遗忘曲线", accent: "#61AFEF" },
  { grade: "easy", keyHint: "4", label: "轻松", sub: "大幅延后", accent: "#98C379" },
];

export function FlashcardReviewModal({
  libraryId,
  courseId,
  onClose,
  onOpenCourse,
  onStatsChanged,
  notify,
}: FlashcardReviewModalProps) {
  const [mode, setMode] = useState<"due" | "all" | "create">("due");
  const [stats, setStats] = useState<FlashcardStats>({ total: 0, dueNow: 0, mastered: 0, reviewedToday: 0 });
  const [cards, setCards] = useState<FlashcardItem[]>([]);
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [frontDraft, setFrontDraft] = useState("");
  const [backDraft, setBackDraft] = useState("");
  const [error, setError] = useState("");

  const reload = useCallback(
    async (targetMode: "due" | "all" = mode === "all" ? "all" : "due") => {
      if (typeof learningApi.listFlashcards !== "function" || typeof learningApi.getFlashcardStats !== "function") {
        setLoading(false);
        return;
      }
      setLoading(true);
      setError("");
      try {
        const [nextStats, list] = await Promise.all([
          learningApi.getFlashcardStats(libraryId, courseId ?? null),
          learningApi.listFlashcards(libraryId, courseId ?? null, targetMode === "due", 200),
        ]);
        setStats(nextStats);
        setCards(list);
        setIndex(0);
        setFlipped(false);
      } catch (reason) {
        setError(String(reason));
      } finally {
        setLoading(false);
      }
    },
    [libraryId, courseId, mode]
  );

  useEffect(() => {
    if (mode !== "create") {
      void reload(mode);
    }
  }, [mode, reload]);

  const currentCard = cards[index] ?? null;

  const handleGrade = useCallback(
    async (grade: "again" | "hard" | "good" | "easy") => {
      if (!currentCard || submitting || typeof learningApi.reviewFlashcard !== "function") return;
      setSubmitting(true);
      try {
        await learningApi.reviewFlashcard(libraryId, currentCard.id, grade);
        const nextCards = cards.filter((_, idx) => idx !== index);
        setCards(nextCards);
        setIndex((prev) => (nextCards.length === 0 ? 0 : Math.min(prev, nextCards.length - 1)));
        setFlipped(false);
        if (typeof learningApi.getFlashcardStats === "function") {
          const nextStats = await learningApi.getFlashcardStats(libraryId, courseId ?? null);
          setStats(nextStats);
        }
        onStatsChanged?.();
      } catch (reason) {
        setError(String(reason));
      } finally {
        setSubmitting(false);
      }
    },
    [currentCard, submitting, libraryId, cards, index, courseId, onStatsChanged]
  );

  const handleDeleteCurrent = async () => {
    if (!currentCard || submitting || typeof learningApi.deleteFlashcard !== "function") return;
    setSubmitting(true);
    try {
      await learningApi.deleteFlashcard(libraryId, currentCard.id);
      const nextCards = cards.filter((c) => c.id !== currentCard.id);
      setCards(nextCards);
      setIndex((prev) => (nextCards.length === 0 ? 0 : Math.min(prev, nextCards.length - 1)));
      setFlipped(false);
      if (typeof learningApi.getFlashcardStats === "function") {
        setStats(await learningApi.getFlashcardStats(libraryId, courseId ?? null));
      }
      onStatsChanged?.();
      notify?.("已移除该张闪卡");
    } catch (reason) {
      setError(String(reason));
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateManual = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!frontDraft.trim() || !backDraft.trim() || submitting || typeof learningApi.createFlashcards !== "function") {
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const added = await learningApi.createFlashcards(libraryId, [
        {
          courseId: courseId ?? null,
          timeMs: null,
          front: frontDraft.trim(),
          back: backDraft.trim(),
        },
      ]);
      setFrontDraft("");
      setBackDraft("");
      onStatsChanged?.();
      notify?.(added > 0 ? "已创建新闪卡并加入今日复习队列" : "相同题面的闪卡已存在");
      setMode("due");
    } catch (reason) {
      setError(String(reason));
    } finally {
      setSubmitting(false);
    }
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (mode === "create" || (event.target as HTMLElement)?.closest("input,textarea,select")) return;
      if (event.key === " " && currentCard) {
        event.preventDefault();
        setFlipped((v) => !v);
        return;
      }
      if (flipped && currentCard) {
        if (event.key === "1") void handleGrade("again");
        else if (event.key === "2") void handleGrade("hard");
        else if (event.key === "3") void handleGrade("good");
        else if (event.key === "4") void handleGrade("easy");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, mode, currentCard, flipped, handleGrade]);

  return (
    <div
      className="modal-backdrop"
      data-native-overlay
      role="dialog"
      aria-modal="true"
      aria-label="FSRS 间隔重复闪卡复习"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="modal-card"
        style={{
          width: "min(720px, 94vw)",
          maxHeight: "88vh",
          display: "flex",
          flexDirection: "column",
          gap: 14,
          padding: 20,
        }}
      >
        <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span
              style={{
                width: 36,
                height: 36,
                borderRadius: 10,
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                background: "rgba(217, 154, 66, 0.14)",
                color: "#D99A42",
              }}
            >
              <Brain size={20} />
            </span>
            <div>
              <span className="eyebrow">FSRS SPACED REPETITION</span>
              <h2 style={{ margin: 0, fontSize: 18 }}>闪卡记忆复习室</h2>
            </div>
          </div>
          <button type="button" className="icon-button" aria-label="关闭闪卡复习" onClick={onClose}>
            <X size={16} />
          </button>
        </header>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
            gap: 10,
            padding: "10px 12px",
            borderRadius: 10,
            background: "rgba(255,255,255,0.03)",
            border: "1px solid rgba(255,255,255,0.06)",
          }}
        >
          <div>
            <small className="muted">今日待复习</small>
            <div style={{ fontSize: 18, fontWeight: 700, color: "#D99A42" }}>{stats.dueNow}</div>
          </div>
          <div>
            <small className="muted">今日已刷</small>
            <div style={{ fontSize: 18, fontWeight: 700 }}>{stats.reviewedToday}</div>
          </div>
          <div>
            <small className="muted">长期掌握 (≥21天)</small>
            <div style={{ fontSize: 18, fontWeight: 700, color: "#98C379" }}>{stats.mastered}</div>
          </div>
          <div>
            <small className="muted">总卡片库</small>
            <div style={{ fontSize: 18, fontWeight: 700 }}>{stats.total}</div>
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
          <div className="studio-segmented" role="group" aria-label="闪卡视图模式">
            <button type="button" className={mode === "due" ? "active" : ""} onClick={() => setMode("due")}>
              待复习 ({stats.dueNow})
            </button>
            <button type="button" className={mode === "all" ? "active" : ""} onClick={() => setMode("all")}>
              全部卡片 ({stats.total})
            </button>
            <button type="button" className={mode === "create" ? "active" : ""} onClick={() => setMode("create")}>
              <Plus size={12} /> 手动添卡
            </button>
          </div>
          {mode !== "create" && currentCard && (
            <small className="muted">
              快捷键：<kbd>Space</kbd> 翻面 · <kbd>1</kbd>~<kbd>4</kbd> 记忆评分
            </small>
          )}
        </div>

        {error && (
          <p role="alert" style={{ color: "#E06C75", margin: 0, fontSize: 12.5 }}>
            {error}
          </p>
        )}

        {mode === "create" ? (
          <form onSubmit={(e) => void handleCreateManual(e)} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12.5 }}>
              正面问题（Question / 节点概念）
              <textarea
                rows={3}
                aria-label="闪卡正面问题"
                placeholder="例如：UE5 中将 DirectX 法线贴图转为 OpenGL 需要处理哪个通道？"
                value={frontDraft}
                onChange={(e) => setFrontDraft(e.target.value)}
              />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12.5 }}>
              背面答案（Answer / 操作步骤）
              <textarea
                rows={4}
                aria-label="闪卡背面答案"
                placeholder="例如：翻转绿色（Green / Y）通道：G = 255 - G（或在 UE 纹理编辑器勾选 Flip Green Channel）。"
                value={backDraft}
                onChange={(e) => setBackDraft(e.target.value)}
              />
            </label>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button type="button" className="secondary-button" onClick={() => setMode("due")}>
                返回复习
              </button>
              <button
                type="submit"
                className="primary-button"
                disabled={submitting || !frontDraft.trim() || !backDraft.trim()}
              >
                <Sparkles size={14} /> 保存并加入复习队列
              </button>
            </div>
          </form>
        ) : loading ? (
          <p className="muted" style={{ padding: "36px 0", textAlign: "center" }}>
            正在加载闪卡队列…
          </p>
        ) : !currentCard ? (
          <div
            style={{
              padding: "36px 20px",
              textAlign: "center",
              borderRadius: 12,
              background: "rgba(255,255,255,0.02)",
              border: "1px dashed rgba(255,255,255,0.1)",
            }}
          >
            <CheckCircle2 size={34} style={{ color: "#98C379", marginBottom: 8 }} />
            <h3 style={{ margin: "0 0 6px", fontSize: 16 }}>
              {stats.total === 0 ? "还没有建立闪卡" : "太棒了！当前待复习闪卡已全部清空"}
            </h3>
            <p className="muted" style={{ margin: "0 auto 14px", maxWidth: 440, fontSize: 12.5 }}>
              {stats.total === 0
                ? "在学习播放器的「随堂笔记」或「课程分析」面板点击「加入闪卡复习」，即可自动按 FSRS 遗忘曲线安排每日巩固。"
                : "FSRS 已根据你的记忆强度安排好下次最佳复习时间，也可切换到「全部卡片」主动抽查。"}
            </p>
            <div style={{ display: "inline-flex", gap: 8 }}>
              {stats.total > 0 && mode === "due" && (
                <button type="button" className="secondary-button" onClick={() => setMode("all")}>
                  浏览全部卡片 ({stats.total})
                </button>
              )}
              <button type="button" className="primary-button" onClick={() => setMode("create")}>
                <Plus size={14} /> 手动新建闪卡
              </button>
            </div>
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <span style={{ fontSize: 12, color: "rgba(255,255,255,0.65)" }}>
                进度 {index + 1} / {cards.length} · 已复习 {currentCard.repetitions} 次 · 间隔{" "}
                {currentCard.interval_days ?? currentCard.intervalDays} 天
              </span>
              <div style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                {currentCard.courseId && currentCard.mediaId && onOpenCourse && (
                  <button
                    type="button"
                    className="secondary-button"
                    style={{ height: 26, fontSize: 11.5 }}
                    onClick={() => {
                      onClose();
                      onOpenCourse(
                        currentCard.courseId!,
                        currentCard.mediaId!,
                        currentCard.timeMs ?? undefined
                      );
                    }}
                  >
                    <Play size={11} />
                    跳回课程
                    {currentCard.timeMs != null ? ` ${learningTime(currentCard.timeMs)}` : ""}
                  </button>
                )}
                <button
                  type="button"
                  className="icon-button subtle"
                  title="删除这张闪卡"
                  aria-label="删除当前闪卡"
                  onClick={() => void handleDeleteCurrent()}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            </div>

            <div
              role="button"
              tabIndex={0}
              aria-label={flipped ? "闪卡背面答案（点击翻回正面）" : "闪卡正面问题（点击翻转查看答案）"}
              onClick={() => setFlipped((v) => !v)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setFlipped((v) => !v);
                }
              }}
              style={{
                minHeight: 210,
                padding: "22px 24px",
                borderRadius: 14,
                cursor: "pointer",
                background: flipped
                  ? "linear-gradient(145deg, rgba(217,154,66,0.10), rgba(255,255,255,0.03))"
                  : "rgba(255,255,255,0.035)",
                border: flipped
                  ? "1px solid rgba(217,154,66,0.45)"
                  : "1px solid rgba(255,255,255,0.09)",
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
                gap: 14,
              }}
            >
              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                  <span className="eyebrow" style={{ color: flipped ? "#D99A42" : undefined }}>
                    {flipped ? "ANSWER · 参考答案" : "QUESTION · 回忆提问"}
                  </span>
                  {currentCard.courseTitle && (
                    <small className="muted" style={{ maxWidth: 320, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      📚 {currentCard.courseTitle}
                    </small>
                  )}
                </div>
                <div style={{ fontSize: 15.5, lineHeight: 1.65, whiteSpace: "pre-wrap" }}>
                  {flipped ? currentCard.back : currentCard.front}
                </div>
              </div>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", opacity: 0.65, fontSize: 12 }}>
                <span>
                  <RotateCcw size={12} style={{ verticalAlign: "middle", marginRight: 5 }} />
                  {flipped ? "点击可切回题面" : "先在脑中回忆，再点击或按空格揭晓答案"}
                </span>
              </div>
            </div>

            {!flipped ? (
              <button
                type="button"
                className="primary-button"
                style={{ height: 38, justifyContent: "center" }}
                onClick={() => setFlipped(true)}
              >
                显示答案 (Space)
              </button>
            ) : (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 8 }}>
                {GRADE_OPTIONS.map((opt) => (
                  <button
                    key={opt.grade}
                    type="button"
                    className="secondary-button"
                    disabled={submitting}
                    onClick={() => void handleGrade(opt.grade)}
                    style={{
                      height: "auto",
                      padding: "8px 10px",
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      gap: 2,
                      borderColor: `${opt.accent}55`,
                    }}
                  >
                    <strong style={{ color: opt.accent, fontSize: 13 }}>
                      [{opt.keyHint}] {opt.label}
                    </strong>
                    <small className="muted" style={{ fontSize: 11 }}>
                      {opt.sub}
                    </small>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
