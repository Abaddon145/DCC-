import { useState } from "react";
import { ChevronDown, ChevronRight, Folder, Tag, X } from "lucide-react";
import type { KnowledgeNotebook } from "../lib/knowledge";

export interface KnowledgePropertiesBarProps {
  notebookId: string | null;
  notebooks: KnowledgeNotebook[];
  tagsText: string;
  allKnownTags: string[];
  createdAt: string;
  updatedAt: string;
  disabled: boolean;
  onNotebookChange: (nextNotebookId: string | null) => void;
  onTagsTextChange: (nextText: string, parsedTags: string[]) => void;
}

export function KnowledgePropertiesBar({
  notebookId,
  notebooks,
  tagsText,
  allKnownTags,
  createdAt,
  updatedAt,
  disabled,
  onNotebookChange,
  onTagsTextChange,
}: KnowledgePropertiesBarProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [pillInput, setPillInput] = useState("");
  const parsedTags = tagsText
    .split(/[;；,，]/)
    .map((t) => t.trim())
    .filter(Boolean);

  const commitTags = (nextList: string[]) => {
    const unique = [...new Set(nextList.map((t) => t.trim()).filter(Boolean))];
    onTagsTextChange(unique.join("; "), unique);
  };

  const addTag = (raw: string) => {
    const clean = raw.trim().replace(/^#/, "");
    if (!clean) return;
    commitTags([...parsedTags, clean]);
    setPillInput("");
  };

  return (
    <section className="obsidian-properties" aria-label="笔记属性">
      <button
        type="button"
        className="obsidian-properties-toggle"
        onClick={() => setCollapsed((v) => !v)}
        aria-expanded={!collapsed}
      >
        {collapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
        <span>属性 Properties</span>
        <small>
          {parsedTags.length > 0 ? `${parsedTags.length} 个标签 · ` : ""}
          更新于 {new Date(updatedAt).toLocaleDateString("zh-CN")}
        </small>
      </button>

      {!collapsed && (
        <div className="obsidian-properties-grid">
          <div className="obsidian-prop-row">
            <span className="obsidian-prop-key">
              <Folder size={13} /> 笔记本
            </span>
            <select
              aria-label="所属笔记本"
              value={notebookId || ""}
              disabled={disabled}
              onChange={(e) => onNotebookChange(e.target.value || null)}
            >
              <option value="">未分笔记本</option>
              {notebooks.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.name}
                </option>
              ))}
            </select>
          </div>

          <div className="obsidian-prop-row">
            <span className="obsidian-prop-key">
              <Tag size={13} /> 标签
            </span>
            <div className="obsidian-tag-pills-wrap">
              {parsedTags.map((tag) => (
                <span key={tag} className="obsidian-tag-pill">
                  #{tag}
                  {!disabled && (
                    <button
                      type="button"
                      aria-label={`移除标签 ${tag}`}
                      onClick={() => commitTags(parsedTags.filter((t) => t !== tag))}
                    >
                      <X size={11} />
                    </button>
                  )}
                </span>
              ))}
              {!disabled && (
                <input
                  list="obsidian-known-tags"
                  className="obsidian-tag-add-input"
                  value={pillInput}
                  placeholder="+ 添加标签…"
                  onChange={(e) => setPillInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === "," || e.key === ";") {
                      e.preventDefault();
                      addTag(pillInput);
                    }
                  }}
                />
              )}
              <datalist id="obsidian-known-tags">
                {allKnownTags
                  .filter((t) => !parsedTags.includes(t))
                  .map((t) => (
                    <option key={t} value={t} />
                  ))}
              </datalist>
            </div>
          </div>

          <div className="obsidian-prop-row obsidian-prop-raw-row">
            <span className="obsidian-prop-key">快速编辑</span>
            <input
              aria-label="笔记标签"
              placeholder="标签，用分号分隔"
              value={tagsText}
              disabled={disabled}
              onChange={(e) => {
                const raw = e.target.value;
                onTagsTextChange(
                  raw,
                  raw
                    .split(/[;；]/)
                    .map((v) => v.trim())
                    .filter(Boolean)
                );
              }}
            />
            <span className="obsidian-prop-dates">
              创建 {new Date(createdAt).toLocaleDateString("zh-CN")}
            </span>
          </div>
        </div>
      )}
    </section>
  );
}
