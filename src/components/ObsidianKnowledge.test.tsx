import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { KnowledgeQuickSwitcher } from "./KnowledgeQuickSwitcher";
import { KnowledgePropertiesBar } from "./KnowledgePropertiesBar";
import { KnowledgeGlobalGraphModal, KnowledgeLocalGraph } from "./KnowledgeGraphView";
import type { NoteSummary } from "../lib/knowledge";

const sampleNotes: NoteSummary[] = [
  {
    id: "n1",
    title: "UE5 Lumen 光照排查",
    plainText: "解决暗部噪点与反光过曝问题，结合材质粗糙度曲线。",
    tags: ["UE", "光照"],
    favorite: true,
    updatedAt: "2026-12-10T10:00:00Z",
  },
  {
    id: "n2",
    title: "Substance 材质分层规范",
    plainText: "PBR 金属度与粗糙度通道拆分规范。",
    tags: ["材质", "UE"],
    favorite: false,
    updatedAt: "2026-12-11T10:00:00Z",
  },
];

describe("Obsidian Knowledge 2.0 components", () => {
  it("filters notes and allows creating a new note in KnowledgeQuickSwitcher", () => {
    const onOpenNote = vi.fn();
    const onCreateNote = vi.fn();
    const onClose = vi.fn();

    render(
      <KnowledgeQuickSwitcher
        notes={sampleNotes}
        onOpenNote={onOpenNote}
        onCreateNote={onCreateNote}
        onClose={onClose}
      />
    );

    const input = screen.getByRole("textbox", { name: "快速查找或新建笔记" });
    fireEvent.change(input, { target: { value: "Lumen" } });
    expect(screen.getByText("UE5 Lumen 光照排查")).toBeInTheDocument();
    expect(screen.queryByText("Substance 材质分层规范")).not.toBeInTheDocument();

    fireEvent.click(screen.getByText("UE5 Lumen 光照排查"));
    expect(onOpenNote).toHaveBeenCalledWith("n1");

    fireEvent.change(input, { target: { value: "全新未建笔记" } });
    fireEvent.click(screen.getByText(/新建笔记「全新未建笔记」/));
    expect(onCreateNote).toHaveBeenCalledWith("全新未建笔记");
  });

  it("renders tag pills and keeps 笔记标签 input synced in KnowledgePropertiesBar", () => {
    const onNotebookChange = vi.fn();
    const onTagsTextChange = vi.fn();

    render(
      <KnowledgePropertiesBar
        notebookId="nb1"
        notebooks={[{ id: "nb1", parentId: null, name: "UE 研究", sortOrder: 0 }]}
        tagsText="UE; 材质"
        allKnownTags={["UE", "材质", "光照"]}
        createdAt="2026-12-01T00:00:00Z"
        updatedAt="2026-12-11T00:00:00Z"
        disabled={false}
        onNotebookChange={onNotebookChange}
        onTagsTextChange={onTagsTextChange}
      />
    );

    expect(screen.getByRole("textbox", { name: "笔记标签" })).toHaveValue("UE; 材质");
    expect(screen.getByText("#UE")).toBeInTheDocument();
    expect(screen.getByText("#材质")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "移除标签 UE" }));
    expect(onTagsTextChange).toHaveBeenCalledWith("材质", ["材质"]);
  });

  it("renders interactive local and global knowledge graphs", () => {
    const onNavigate = vi.fn();
    const onOpenSource = vi.fn();

    render(
      <KnowledgeLocalGraph
        currentTitle="UE5 Lumen 光照排查"
        references={[{ kind: "note", targetId: "n2", label: "Substance 材质分层规范", available: true }]}
        backlinks={[sampleNotes[1]]}
        onNavigateNote={onNavigate}
        onOpenSource={onOpenSource}
      />
    );
    expect(screen.getByLabelText("局部知识图谱")).toBeInTheDocument();

    const onClose = vi.fn();
    render(
      <KnowledgeGlobalGraphModal
        notes={sampleNotes}
        currentNoteId="n1"
        onOpenNote={onNavigate}
        onClose={onClose}
      />
    );
    expect(screen.getByRole("dialog", { name: "全局知识关系图谱" })).toBeInTheDocument();
    expect(screen.getByText(/全局知识图谱/)).toBeInTheDocument();
  });
});
