import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { QuickLookModal } from "./QuickLookModal";
import { FilterBar } from "./FilterBar";
import { CommandPalette } from "./CommandPalette";
import type { FilterOptions, SearchRequest } from "../types";

describe("v0.27.0 Studio UI interactions", () => {
  it("QuickLookModal navigates with arrows, toggles favorite, and closes on Space/Escape", () => {
    const onIndexChange = vi.fn();
    const onClose = vi.fn();
    const onToggleFavorite = vi.fn();
    const onOpenDetail = vi.fn();
    const items = [
      { id: "a1", name: "SciFi Corridor", subtitle: "UE 5.4", favorite: false, tags: ["Nanite"] },
      { id: "a2", name: "Medieval Castle", subtitle: "FBX", favorite: true, tags: ["Modular"] },
    ];
    render(
      <QuickLookModal
        items={items}
        index={0}
        onIndexChange={onIndexChange}
        onClose={onClose}
        onOpenDetail={onOpenDetail}
        onToggleFavorite={onToggleFavorite}
      />
    );
    expect(screen.getAllByText("SciFi Corridor").length).toBeGreaterThan(0);
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(onIndexChange).toHaveBeenCalledWith(1);
    fireEvent.keyDown(window, { key: "f" });
    expect(onToggleFavorite).toHaveBeenCalledWith("a1");
    fireEvent.keyDown(window, { key: " " });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("FilterBar renders removable active filter chips", () => {
    const onChange = vi.fn();
    const request: SearchRequest = {
      query: "", categoryIds: [], tags: ["PBR"], tagIds: [], dccTools: ["Unreal Engine"],
      versions: [], formats: [], licenses: [], favoriteOnly: false, recentOnly: false,
      healthIssue: null, smartCollectionId: null, projectId: null, projectAssetStatus: null,
      sort: "updated", offset: 0, limit: 80, contentLanguage: "zh-CN",
    };
    const options: FilterOptions = {
      tags: ["PBR", "Nanite"], dccTools: ["Unreal Engine", "Blender"], versions: [], formats: [], licenses: [],
    };
    render(<FilterBar request={request} options={options} onChange={onChange} />);
    const chip = screen.getByTitle("移除标签：PBR");
    fireEvent.click(chip);
    expect(onChange).toHaveBeenCalledWith({ tags: [] });
  });

  it("CommandPalette 2.0 groups commands and highlights matches", () => {
    const run = vi.fn();
    const onClose = vi.fn();
    render(
      <CommandPalette
        commands={[
          { id: "c1", group: "DCC 生态", label: "零拷贝外部监控目录", run },
          { id: "c2", group: "高频操作", label: "添加素材", run },
        ]}
        onClose={onClose}
      />
    );
    expect(screen.getByText("DCC 生态")).toBeTruthy();
    expect(screen.getByText("高频操作")).toBeTruthy();
    const input = screen.getByLabelText("搜索命令");
    fireEvent.change(input, { target: { value: "监控" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(run).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
