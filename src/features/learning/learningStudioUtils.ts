import type { JSONContent } from "@tiptap/react";
import { learningTime } from "./LearningControls";
import type { CourseAnalysisResult } from "./types";

export interface StudyNoteItem {
  id: string;
  timeMs: number;
  kind: "note" | "bookmark";
  text: string;
  createdAt: number;
  tag?: "point" | "question" | "step" | "bookmark";
  frameDataUrl?: string | null;
  frameUrl?: string | null;
}

export interface CustomChapterItem {
  id: string;
  startMs: number;
  title: string;
}

export function computeUniformFrameTimes(durationMs: number | null | undefined, count: number): number[] {
  if (typeof durationMs !== "number" || !Number.isSafeInteger(durationMs) || durationMs < 4 || count <= 0) {
    return [];
  }
  const safeCount = Math.max(1, Math.min(24, Math.floor(count)));
  const times = new Set<number>();
  for (let i = 1; i <= safeCount; i += 1) {
    times.add(Math.floor((durationMs * i) / (safeCount + 1)));
  }
  return [...times].sort((a, b) => a - b);
}

export function naturalSortStrings(a: string, b: string): number {
  return a.localeCompare(b, "zh-CN", { numeric: true, sensitivity: "base" });
}

export function courseAnalysisToMarkdown(courseTitle: string, result: CourseAnalysisResult): string {
  const lines: string[] = [];
  lines.push(`# ${courseTitle} — 视频智能分析`);
  lines.push("");
  if (result.oneSentenceSummary) {
    lines.push(`> ${result.oneSentenceSummary}`);
    lines.push("");
  }
  if (result.overview) {
    lines.push("## 课程概览");
    lines.push(result.overview);
    lines.push("");
  }
  if (result.chapters.length > 0) {
    lines.push("## 章节目录");
    for (const c of result.chapters) {
      lines.push(`- **[${learningTime(c.startMs)}] ${c.title}**：${c.summary}`);
    }
    lines.push("");
  }
  if (result.keyPoints.length > 0) {
    lines.push("## 核心重点");
    for (const p of result.keyPoints) {
      lines.push(`- **[${learningTime(p.timeMs)}] ${p.title}**：${p.content}`);
    }
    lines.push("");
  }
  if (result.tutorialSteps.length > 0) {
    lines.push("## 操作步骤");
    for (const s of result.tutorialSteps) {
      lines.push(`${s.order}. **[${learningTime(s.timeMs)}] ${s.title}**：${s.description}`);
      for (const note of s.notes) {
        lines.push(`   - ${note}`);
      }
    }
    lines.push("");
  }
  if (result.terms.length > 0) {
    lines.push("## 关键术语");
    for (const t of result.terms) {
      lines.push(`- **${t.name}** [${learningTime(t.timeMs)}]：${t.definition}`);
    }
    lines.push("");
  }
  if (result.actionItems.length > 0) {
    lines.push("## 建议练习");
    for (const item of result.actionItems) {
      lines.push(`- [ ] ${item}`);
    }
    lines.push("");
  }
  for (const section of result.sections) {
    lines.push(`## ${section.title}`);
    for (const item of section.items) {
      const prefix = item.timeMs !== null ? `[${learningTime(item.timeMs)}] ` : "";
      lines.push(`- **${prefix}${item.title}**：${item.content}`);
    }
    lines.push("");
  }
  if (result.tags.length > 0) {
    lines.push(`标签：${result.tags.map((t) => `#${t}`).join(" ")}`);
  }
  return lines.join("\n").trim();
}

function heading(level: number, text: string): JSONContent {
  return { type: "heading", attrs: { level }, content: [{ type: "text", text }] };
}

function paragraph(text: string): JSONContent {
  return { type: "paragraph", content: [{ type: "text", text }] };
}

function bulletList(items: string[]): JSONContent {
  return {
    type: "bulletList",
    content: items.map((text) => ({
      type: "listItem",
      content: [paragraph(text)],
    })),
  };
}

export function courseAnalysisToTipTapDoc(courseTitle: string, result: CourseAnalysisResult): JSONContent {
  const content: JSONContent[] = [heading(1, `${courseTitle} — 视频智能分析`)];
  if (result.oneSentenceSummary) content.push(paragraph(result.oneSentenceSummary));
  if (result.overview) {
    content.push(heading(2, "课程概览"));
    content.push(paragraph(result.overview));
  }
  if (result.chapters.length > 0) {
    content.push(heading(2, "章节目录"));
    content.push(bulletList(result.chapters.map((c) => `[${learningTime(c.startMs)}] ${c.title}：${c.summary}`)));
  }
  if (result.keyPoints.length > 0) {
    content.push(heading(2, "核心重点"));
    content.push(bulletList(result.keyPoints.map((p) => `[${learningTime(p.timeMs)}] ${p.title}：${p.content}`)));
  }
  if (result.tutorialSteps.length > 0) {
    content.push(heading(2, "操作步骤"));
    content.push(
      bulletList(
        result.tutorialSteps.map(
          (s) => `${s.order}. [${learningTime(s.timeMs)}] ${s.title}：${s.description}${s.notes.length ? `（${s.notes.join("；")}）` : ""}`
        )
      )
    );
  }
  if (result.terms.length > 0) {
    content.push(heading(2, "关键术语"));
    content.push(bulletList(result.terms.map((t) => `${t.name} [${learningTime(t.timeMs)}]：${t.definition}`)));
  }
  if (result.actionItems.length > 0) {
    content.push(heading(2, "建议练习"));
    content.push(bulletList(result.actionItems));
  }
  for (const section of result.sections) {
    content.push(heading(2, section.title));
    content.push(
      bulletList(
        section.items.map((item) => `${item.timeMs !== null ? `[${learningTime(item.timeMs)}] ` : ""}${item.title}：${item.content}`)
      )
    );
  }
  return { type: "doc", content };
}

export function studyNotesToTipTapDoc(courseTitle: string, notes: StudyNoteItem[]): JSONContent {
  const sorted = [...notes].sort((a, b) => a.timeMs - b.timeMs);
  const content: JSONContent[] = [heading(1, `${courseTitle} — 随堂笔记与书签`)];
  if (sorted.length === 0) {
    content.push(paragraph("暂无随堂笔记。"));
  } else {
    content.push(
      bulletList(
        sorted.map((item) => `[${learningTime(item.timeMs)}] ${item.kind === "bookmark" ? "🔖 书签：" : ""}${item.text}`)
      )
    );
  }
  return { type: "doc", content };
}

export function studyNotesStorageKey(libraryId: string, courseId: string): string {
  return `stack_study_notes_v1:${libraryId}:${courseId}`;
}

export function loadStudyNotes(libraryId: string, courseId: string): StudyNoteItem[] {
  try {
    const raw = window.localStorage.getItem(studyNotesStorageKey(libraryId, courseId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveStudyNotes(libraryId: string, courseId: string, items: StudyNoteItem[]) {
  try {
    window.localStorage.setItem(studyNotesStorageKey(libraryId, courseId), JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearLegacyStudyNotes(libraryId: string, courseId: string) {
  try {
    window.localStorage.removeItem(studyNotesStorageKey(libraryId, courseId));
  } catch {
    // Ignore storage errors
  }
}


export function studyNotesToFlashcardsDoc(courseTitle: string, notes: StudyNoteItem[]): JSONContent {
  const sorted = [...notes].sort((a, b) => a.timeMs - b.timeMs);
  const content: JSONContent[] = [
    heading(1, `${courseTitle} — 复习卡片（Q&A）`),
    paragraph("由学习库随堂笔记自动生成，可在知识库复习提醒中反复巩固。"),
  ];
  sorted.forEach((item, idx) => {
    const label = item.tag === "question" ? "疑问复盘" : item.tag === "step" ? "操作步骤" : "核心要点";
    content.push(heading(2, `Q${idx + 1} [${learningTime(item.timeMs)}] ${label}`));
    content.push(paragraph(`回忆要点：${item.text.slice(0, 28)}${item.text.length > 28 ? "…" : ""}`));
    content.push({
      type: "blockquote",
      content: [paragraph(`参考答案（${learningTime(item.timeMs)}）：${item.text}`)],
    });
  });
  return { type: "doc", content };
}

function customChaptersKey(libraryId: string, courseId: string): string {
  return `dcc-custom-chapters:v1:${libraryId}:${courseId}`;
}

export function loadCustomChapters(libraryId: string, courseId: string): CustomChapterItem[] {
  try {
    const raw = window.localStorage.getItem(customChaptersKey(libraryId, courseId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CustomChapterItem[]) : [];
  } catch {
    return [];
  }
}

export function saveCustomChapters(libraryId: string, courseId: string, items: CustomChapterItem[]) {
  try {
    window.localStorage.setItem(customChaptersKey(libraryId, courseId), JSON.stringify(items));
  } catch {
    // ignore storage quota errors
  }
}

export function clearLegacyCustomChapters(libraryId: string, courseId: string) {
  try {
    window.localStorage.removeItem(customChaptersKey(libraryId, courseId));
  } catch {
    // ignore storage errors
  }
}
