import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LearningUrlImport } from "./LearningUrlImport";
import { CourseAiTutorPanel } from "./CourseAiTutorPanel";
import { studyNotesToFlashcardsDoc } from "./learningStudioUtils";
import { api } from "../../lib/api";

vi.mock("../../lib/api", () => ({
  api: {
    getDownloadTools: vi.fn().mockResolvedValue([
      { name: "yt-dlp", ready: true, version: "2025", message: "ok" },
      { name: "ffmpeg", ready: true, version: "7.0", message: "ok" },
    ]),
    resolveDownload: vi.fn().mockResolvedValue({
      url: "https://www.bilibili.com/video/BV1xx411c7mD",
      title: "UE5 Lumen 实战全流程",
      author: "DCC Studio",
      platform: "bilibili",
      duration: 600,
      formats: [],
      subtitles: ["zh-CN"],
      entries: [
        { url: "https://www.bilibili.com/video/BV1xx411c7mD?p=1", title: "P1 光照基础" },
        { url: "https://www.bilibili.com/video/BV1xx411c7mD?p=2", title: "P2 材质反射" },
      ],
    }),
    startLibraryTask: vi.fn().mockResolvedValue({
      id: "task-1",
      libraryId: "lib1",
      status: "queued",
      payload: { kind: "download", request: {} },
    }),
    getLibraryTask: vi.fn(),
  },
}));

vi.mock("./api", () => ({
  learningApi: {
    upsertSeries: vi.fn().mockResolvedValue({
      id: "s-auto",
      name: "UE5 Lumen 实战全流程",
      description: "",
      revision: 1,
      orderedCourseIds: [],
    }),
    ensureCourse: vi.fn(),
    listSeries: vi.fn().mockResolvedValue([]),
    setSeriesMembers: vi.fn(),
  },
}));

describe("v1.2.0 Learning Studio Pro", () => {
  it("resolves a Bilibili/YouTube playlist and queues learning downloads", async () => {
    const onClose = vi.fn();
    const onCoursesReady = vi.fn();
    render(
      <LearningUrlImport
        libraryId="lib1"
        series={[]}
        onClose={onClose}
        onCoursesReady={onCoursesReady}
      />
    );

    const input = screen.getByRole("textbox", { name: "教程视频链接" });
    fireEvent.change(input, { target: { value: "https://www.bilibili.com/video/BV1xx411c7mD" } });
    fireEvent.click(screen.getByRole("button", { name: "解析链接" }));

    expect(await screen.findByText("UE5 Lumen 实战全流程")).toBeInTheDocument();
    expect(screen.getByText(/1\. P1 光照基础/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /拉入学习库 \(2\)/ }));
    await waitFor(() => expect(api.startLibraryTask).toHaveBeenCalledTimes(2));
  });

  it("renders CourseAiTutorPanel and allows adding custom chapters", () => {
    const onAddChapter = vi.fn();
    const onSeek = vi.fn();
    render(
      <CourseAiTutorPanel
        libraryId="lib1"
        courseId="c1"
        courseTitle="UE5 材质入门"
        currentPositionMs={95000}
        cues={[{ id: "q1", subtitleId: "s1", startMs: 90000, endMs: 96000, text: "Connect Roughness to Lerp." }]}
        aiChapters={[{ startMs: 0, title: "开篇简介" }]}
        customChapters={[]}
        onAddChapter={onAddChapter}
        onDeleteChapter={vi.fn()}
        onSeek={onSeek}
        onSaveToNotes={vi.fn()}
      />
    );

    expect(screen.getByText("解释当前这一段的原理与操作意图")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /章节目录/ }));
    const chapterInput = screen.getByRole("textbox", { name: "新章节名称" });
    fireEvent.change(chapterInput, { target: { value: "节点连线实操" } });
    fireEvent.click(screen.getByRole("button", { name: "添加" }));
    expect(onAddChapter).toHaveBeenCalledWith("节点连线实操", 95000);
  });

  it("converts study notes into Q&A flashcard TipTap documents", () => {
    const doc = studyNotesToFlashcardsDoc("UE5 材质", [
      { id: "n1", timeMs: 30000, kind: "note", tag: "step", text: "使用 Lerp 混合粗糙度贴图", createdAt: 1 },
    ]);
    expect(doc.type).toBe("doc");
    expect(JSON.stringify(doc)).toContain("复习卡片");
    expect(JSON.stringify(doc)).toContain("00:30");
  });
});
