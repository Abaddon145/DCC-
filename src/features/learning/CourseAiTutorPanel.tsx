import { useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { BookmarkPlus, Bot, ListTree, Plus, Send, Trash2 } from "lucide-react";
import { learningTime } from "./LearningControls";
import type { CustomChapterItem } from "./learningStudioUtils";
import type { TranscriptCue } from "./types";

export interface CourseAiTutorPanelProps {
  libraryId: string;
  courseId: string;
  courseTitle: string;
  currentPositionMs: number;
  cues: TranscriptCue[];
  aiChapters: { startMs: number; title: string }[];
  customChapters: CustomChapterItem[];
  onAddChapter: (title: string, startMs: number) => void;
  onDeleteChapter: (id: string) => void;
  onSeek: (ms: number) => void;
  onSaveToNotes: (text: string, timeMs: number) => void;
  notify?: (message: string, error?: boolean) => void;
}

interface TutorMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  timeMs: number;
}

const QUICK_PROMPTS = [
  "解释当前这一段的原理与操作意图",
  "列出这里用到的 UE / DCC 节点与关键参数",
  "总结这一段最容易踩的坑和注意事项",
  "根据当前内容出 3 道自测问答题",
];

export function CourseAiTutorPanel({
  libraryId,
  courseId,
  courseTitle,
  currentPositionMs,
  cues,
  aiChapters,
  customChapters,
  onAddChapter,
  onDeleteChapter,
  onSeek,
  onSaveToNotes,
  notify,
}: CourseAiTutorPanelProps) {
  const [subTab, setSubTab] = useState<"tutor" | "chapters">("tutor");
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [messages, setMessages] = useState<TutorMessage[]>([]);
  const [chapterTitle, setChapterTitle] = useState("");

  const contextSnippet = useMemo(() => {
    if (!cues.length) return "";
    const windowStart = Math.max(0, currentPositionMs - 60000);
    const windowEnd = currentPositionMs + 60000;
    const nearby = cues.filter((c) => c.endMs >= windowStart && c.startMs <= windowEnd);
    const pool = nearby.length ? nearby : cues.slice(0, 40);
    return pool
      .slice(0, 60)
      .map((c) => `[${learningTime(c.startMs)}] ${c.text.replace(/\r?\n/g, " ")}`)
      .join("\n");
  }, [cues, currentPositionMs]);

  const askTutor = async (promptText: string) => {
    const clean = promptText.trim();
    if (!clean || busy) return;
    const askAtMs = Math.max(0, Math.floor(currentPositionMs));
    setMessages((prev) => [...prev, { id: `u-${Date.now()}`, role: "user", text: clean, timeMs: askAtMs }]);
    setQuestion("");
    setBusy(true);
    setError("");
    try {
      const chaptersText = [...aiChapters, ...customChapters]
        .sort((a, b) => a.startMs - b.startMs)
        .map((c) => `[${learningTime(c.startMs)}] ${c.title}`)
        .join("\n");
      const sourceText = [
        `课程标题：${courseTitle}`,
        `当前播放时间：${learningTime(askAtMs)}`,
        chaptersText ? `\n章节目录：\n${chaptersText}` : "",
        contextSnippet
          ? `\n当前时间前后字幕上下文：\n${contextSnippet}`
          : "\n（本课暂未加载字幕，请结合课程标题与 CG/UE 通用知识作答并注明推断。）",
      ]
        .filter(Boolean)
        .join("\n");

      const answer = await invoke<{ text: string }>("generate_note_ai", {
        request: {
          requestId: crypto.randomUUID(),
          libraryId,
          action: "question",
          prompt: clean,
          sources: [{ id: `course-${courseId}`, revision: 1, title: courseTitle, text: sourceText }],
        },
      });
      setMessages((prev) => [
        ...prev,
        { id: `a-${Date.now()}`, role: "assistant", text: answer.text || "AI 未返回内容。", timeMs: askAtMs },
      ]);
    } catch (reason) {
      setError(`AI 助教请求失败：${String(reason)}`);
    } finally {
      setBusy(false);
    }
  };

  const mergedChapters = useMemo(() => {
    return [
      ...aiChapters.map((c, idx) => ({ id: `ai-${idx}-${c.startMs}`, startMs: c.startMs, title: c.title, custom: false })),
      ...customChapters.map((c) => ({ ...c, custom: true })),
    ].sort((a, b) => a.startMs - b.startMs);
  }, [aiChapters, customChapters]);

  return (
    <section className="learning-tutor-panel" aria-label="本课 AI 助教与章节">
      <div className="studio-segmented" role="group" aria-label="助教与章节切换">
        <button type="button" className={subTab === "tutor" ? "active" : ""} onClick={() => setSubTab("tutor")}>
          <Bot size={13} /> AI 助教对话
        </button>
        <button type="button" className={subTab === "chapters" ? "active" : ""} onClick={() => setSubTab("chapters")}>
          <ListTree size={13} /> 章节目录 ({mergedChapters.length})
        </button>
      </div>

      {subTab === "tutor" ? (
        <div className="learning-tutor-chat">
          <p className="muted" style={{ fontSize: 11.5, margin: "6px 0" }}>
            自动注入当前播放点 ({learningTime(currentPositionMs)}) 前后 ±60 秒字幕与章节上下文，随时边看边问。
          </p>
          <div className="learning-tutor-chips">
            {QUICK_PROMPTS.map((chip) => (
              <button key={chip} type="button" disabled={busy} onClick={() => void askTutor(chip)}>
                {chip}
              </button>
            ))}
          </div>

          {error && (
            <p className="learning-error" role="alert">
              {error}
            </p>
          )}

          <div className="learning-tutor-messages">
            {messages.length === 0 ? (
              <p className="muted" style={{ fontSize: 12, textAlign: "center", padding: "18px 8px" }}>
                点击上方快捷问题，或在下方输入你想问老师的知识点。
              </p>
            ) : (
              messages.map((msg) => (
                <article key={msg.id} className={`learning-tutor-msg is-${msg.role}`}>
                  <header>
                    <strong>{msg.role === "user" ? "你" : "AI 助教"}</strong>
                    <button type="button" className="learning-time-jump" onClick={() => onSeek(msg.timeMs)}>
                      {learningTime(msg.timeMs)}
                    </button>
                  </header>
                  <pre>{msg.text}</pre>
                  {msg.role === "assistant" && (
                    <button
                      type="button"
                      className="secondary-button"
                      style={{ height: 24, fontSize: 11, marginTop: 6 }}
                      onClick={() => {
                        onSaveToNotes(msg.text, msg.timeMs);
                        notify?.("已将 AI 助教解答存入随堂笔记");
                      }}
                    >
                      <BookmarkPlus size={12} /> 存入随堂笔记
                    </button>
                  )}
                </article>
              ))
            )}
          </div>

          <form
            className="learning-tutor-form"
            onSubmit={(e) => {
              e.preventDefault();
              void askTutor(question);
            }}
          >
            <input
              type="text"
              aria-label="向本课 AI 助教提问"
              value={question}
              disabled={busy}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="针对当前画面或字幕提问…"
            />
            <button type="submit" className="primary-button" disabled={busy || !question.trim()}>
              <Send size={13} /> {busy ? "思考中…" : "提问"}
            </button>
          </form>
        </div>
      ) : (
        <div className="learning-chapters-manager">
          <form
            className="learning-chapter-add"
            onSubmit={(e) => {
              e.preventDefault();
              if (!chapterTitle.trim()) return;
              onAddChapter(chapterTitle.trim(), Math.max(0, Math.floor(currentPositionMs)));
              setChapterTitle("");
            }}
          >
            <span className="learning-time-pill">{learningTime(currentPositionMs)}</span>
            <input
              type="text"
              aria-label="新章节名称"
              placeholder="输入章节名称，在当前时间打点…"
              value={chapterTitle}
              onChange={(e) => setChapterTitle(e.target.value)}
            />
            <button type="submit" className="primary-button" disabled={!chapterTitle.trim()}>
              <Plus size={13} /> 添加
            </button>
          </form>

          {mergedChapters.length === 0 ? (
            <p className="muted" style={{ fontSize: 12, padding: "12px 4px" }}>
              暂无章节。可手动在上方添加章节节点，或运行「课程分析」自动生成章节。
            </p>
          ) : (
            <ol className="learning-chapter-list">
              {mergedChapters.map((ch) => (
                <li key={ch.id}>
                  <button type="button" className="learning-chapter-jump" onClick={() => onSeek(ch.startMs)}>
                    <span className="learning-time-pill">{learningTime(ch.startMs)}</span>
                    <strong>{ch.title}</strong>
                    <small>{ch.custom ? "手动" : "AI"}</small>
                  </button>
                  {ch.custom && (
                    <button
                      type="button"
                      className="icon-button subtle"
                      aria-label={`删除章节 ${ch.title}`}
                      onClick={() => onDeleteChapter(ch.id)}
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </section>
  );
}
