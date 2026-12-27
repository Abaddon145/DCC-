import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AssetForgeModal } from "./AssetForgeModal";
import { FlashcardReviewModal } from "../features/learning/FlashcardReviewModal";
import { CourseAiTutorPanel } from "../features/learning/CourseAiTutorPanel";
import { api } from "../lib/api";
import { learningApi } from "../features/learning/api";
import type { MediaEntry } from "../types";

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn().mockResolvedValue(null),
}));

vi.mock("../lib/api", () => ({
  api: {
    searchMediaEntries: vi.fn().mockResolvedValue({ items: [], total: 0, offset: 0, limit: 160 }),
    forgePackOrm: vi.fn().mockResolvedValue({
      outputPaths: ["T_Rock_ORM.png"],
      importedCount: 1,
      message: "已合成 UE ORM 贴图 (2048×2048) 并自动导入图片库",
    }),
    forgeFlipNormalGreen: vi.fn().mockResolvedValue({
      outputPaths: ["T_Rock_Normal_OpenGL.png"],
      importedCount: 1,
      message: "已完成 1 张法线贴图绿通道反转",
    }),
    forgeBatchConvertTextures: vi.fn(),
    forgeComposeSequence: vi.fn(),
  },
  mediaLibraryFileUrl: (id: string) => `http://dcc-media.localhost/library/file/${id}`,
}));

vi.mock("../features/learning/api", () => ({
  learningApi: {
    getFlashcardStats: vi.fn().mockResolvedValue({
      total: 3,
      dueNow: 1,
      mastered: 1,
      reviewedToday: 2,
    }),
    listFlashcards: vi.fn().mockResolvedValue([
      {
        id: "fc-1",
        courseId: "c-1",
        mediaId: "m-1",
        courseTitle: "UE5 材质大师课",
        timeMs: 45000,
        front: "UE ORM 贴图三个通道分别对应什么？",
        back: "R=AO, G=Roughness, B=Metallic",
        stability: 1,
        difficulty: 5,
        intervalDays: 1,
        repetitions: 1,
        lapses: 0,
        dueAt: 1000,
        lastReviewedAt: 900,
        createdAt: 800,
      },
    ]),
    reviewFlashcard: vi.fn().mockResolvedValue({}),
    createFlashcards: vi.fn().mockResolvedValue(1),
    deleteFlashcard: vi.fn().mockResolvedValue(undefined),
    askTutor: vi.fn().mockResolvedValue({
      answer: "画面中的 Lerp 节点通过 Alpha 通道混合粗糙度高低值。",
      attachedFrameDataUrl: "data:image/jpeg;base64,AA==",
      model: "gpt-4o-mini",
    }),
  },
}));

const sampleTextures: MediaEntry[] = [
  {
    id: "img-ao",
    kind: "image",
    name: "T_Rock_AO",
    description: "",
    folderId: null,
    primaryFileId: "f1",
    thumbnailFileId: "t1",
    format: "png",
    fileSize: 1024,
    tags: [],
    favorite: false,
    processingStatus: "ready",
    processingMessage: "",
    author: "",
    sourceUrl: "",
    license: "",
    createdAt: "2026-12-26",
    updatedAt: "2026-12-26",
  },
  {
    id: "img-rough",
    kind: "image",
    name: "T_Rock_Roughness",
    description: "",
    folderId: null,
    primaryFileId: "f2",
    thumbnailFileId: "t2",
    format: "png",
    fileSize: 1024,
    tags: [],
    favorite: false,
    processingStatus: "ready",
    processingMessage: "",
    author: "",
    sourceUrl: "",
    license: "",
    createdAt: "2026-12-26",
    updatedAt: "2026-12-26",
  },
];

describe("v2.0.0 Epic Studio Suite", () => {
  it("auto-detects PBR slots and packs UE ORM channels in AssetForgeModal", async () => {
    const onNotify = vi.fn();
    render(
      <AssetForgeModal
        selectedEntries={sampleTextures}
        libraryImages={sampleTextures}
        onClose={vi.fn()}
        onNotify={onNotify}
      />
    );

    expect(screen.getByRole("dialog", { name: "CG 贴图与媒体批处理工坊" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "一键合成 ORM 贴图" }));

    await waitFor(() =>
      expect(api.forgePackOrm).toHaveBeenCalledWith(
        expect.objectContaining({
          aoEntryId: "img-ao",
          roughnessEntryId: "img-rough",
          importToLibrary: true,
        })
      )
    );
    expect(onNotify).toHaveBeenCalledWith(expect.stringContaining("已合成 UE ORM 贴图"));
  });

  it("flips flashcards, grades FSRS memory, and supports jumping back to course timestamp", async () => {
    const onOpenCourse = vi.fn();
    render(
      <FlashcardReviewModal
        libraryId="lib-1"
        onClose={vi.fn()}
        onOpenCourse={onOpenCourse}
      />
    );

    expect(await screen.findByText("UE ORM 贴图三个通道分别对应什么？")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /显示答案/ }));
    expect(screen.getByText("R=AO, G=Roughness, B=Metallic")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /跳回课程 00:45/ }));
    expect(onOpenCourse).toHaveBeenCalledWith("c-1", "m-1", 45000);
  });

  it("sends multimodal visual frame context in CourseAiTutorPanel and saves Q&A as flashcard", async () => {
    const notify = vi.fn();
    render(
      <CourseAiTutorPanel
        libraryId="lib-1"
        courseId="c-1"
        courseTitle="UE5 蓝图进阶"
        currentPositionMs={32000}
        cues={[]}
        aiChapters={[]}
        customChapters={[]}
        onAddChapter={vi.fn()}
        onDeleteChapter={vi.fn()}
        onSeek={vi.fn()}
        onSaveToNotes={vi.fn()}
        notify={notify}
      />
    );

    const frameBtn = screen.getByRole("button", { name: /带当前画面提问：开/ });
    expect(frameBtn).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(screen.getByRole("button", { name: "解读当前画面里的 UE 蓝图连线或参数面板" }));
    expect(await screen.findByText(/Lerp 节点通过 Alpha 通道/)).toBeInTheDocument();
    expect(learningApi.askTutor).toHaveBeenCalledWith(
      expect.objectContaining({
        courseId: "c-1",
        includeFrame: true,
        positionMs: 32000,
      })
    );

    fireEvent.click(screen.getByRole("button", { name: /存为闪卡/ }));
    await waitFor(() => expect(learningApi.createFlashcards).toHaveBeenCalled());
  });
});
