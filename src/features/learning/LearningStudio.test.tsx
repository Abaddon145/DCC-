import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import {
  computeUniformFrameTimes,
  courseAnalysisToMarkdown,
  courseAnalysisToTipTapDoc,
  naturalSortStrings,
  studyNotesToTipTapDoc,
} from "./learningStudioUtils";
import { StudyNotesPanel } from "./StudyNotesPanel";
import type { CourseAnalysisResult } from "./types";

const sampleResult: CourseAnalysisResult = {
  contentType: "tutorial",
  oneSentenceSummary: "讲解 UE5 Lumen 与 Nanite 场景光照工作流。",
  overview: "完整覆盖室外阳光与室内补光配置。",
  chapters: [{ startMs: 65000, endMs: 180000, title: "Lumen 基础配置", summary: "开启硬件光追", keywords: ["Lumen"], keyframeIds: [] }],
  keyPoints: [{ timeMs: 90000, title: "曝光锁定", content: "关闭自动曝光避免闪烁", importance: 5, sourceSegmentIds: [] }],
  tutorialSteps: [{ order: 1, timeMs: 70000, title: "打开项目设置", description: "启用 Lumen 全局光照", notes: ["重启生效"] }],
  terms: [{ name: "Nanite", definition: "虚拟微多边形几何体系统", timeMs: 12000 }],
  actionItems: ["在测试关卡搭建一个三点光照场景"],
  tags: ["UE5", "Lumen"],
  warnings: [],
  sections: [],
  sectionValidation: [],
};

describe("v0.28.0 Learning Studio utilities & StudyNotesPanel", () => {
  it("computes uniform frame timestamps and natural numeric sort", () => {
    expect(computeUniformFrameTimes(120000, 3)).toEqual([30000, 60000, 90000]);
    expect(computeUniformFrameTimes(120000, 6)).toHaveLength(6);
    expect(["10_final.mp4", "2_intro.mp4", "1_setup.mp4"].sort(naturalSortStrings)).toEqual([
      "1_setup.mp4",
      "2_intro.mp4",
      "10_final.mp4",
    ]);
  });

  it("exports CourseAnalysisResult to Markdown and TipTap JSON", () => {
    const md = courseAnalysisToMarkdown("UE5 光照课", sampleResult);
    expect(md).toContain("# UE5 光照课 — 视频智能分析");
    expect(md).toContain("[01:05] Lumen 基础配置");
    expect(md).toContain("Nanite");
    const doc = courseAnalysisToTipTapDoc("UE5 光照课", sampleResult);
    expect(doc.type).toBe("doc");
    expect(doc.content && doc.content.length).toBeGreaterThan(4);
  });

  it("StudyNotesPanel adds timestamped notes and seeks on timestamp click", () => {
    const onAdd = vi.fn();
    const onDelete = vi.fn();
    const onSeek = vi.fn();
    render(
      <StudyNotesPanel
        libraryId="lib-1"
        courseId="c-1"
        courseTitle="UE5 光照课"
        currentPositionMs={83000}
        items={[{ id: "n1", timeMs: 45000, kind: "bookmark", text: "关键节点 @ 00:45", createdAt: 1 }]}
        onAdd={onAdd}
        onDelete={onDelete}
        onSeek={onSeek}
      />
    );
    fireEvent.click(screen.getByTitle("跳转到 00:45"));
    expect(onSeek).toHaveBeenCalledWith(45000);
    const textarea = screen.getByPlaceholderText(/记录当前时间点/);
    fireEvent.change(textarea, { target: { value: "开启硬件光线追踪" } });
    fireEvent.click(screen.getByText(/添加时间戳笔记/));
    expect(onAdd).toHaveBeenCalledWith("开启硬件光线追踪", "note", 83000);
    const noteDoc = studyNotesToTipTapDoc("UE5 光照课", [{ id: "n1", timeMs: 45000, kind: "bookmark", text: "测试", createdAt: 1 }]);
    expect(noteDoc.type).toBe("doc");
  });
});
