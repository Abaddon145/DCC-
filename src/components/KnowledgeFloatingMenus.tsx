import { useEffect, useMemo, useRef, useState } from "react";
import type { Editor } from "@tiptap/react";
import {
  Bold,
  CheckSquare,
  Code,
  FilePlus2,
  Heading1,
  Heading2,
  Heading3,
  Info,
  Italic,
  Link2,
  List,
  Minus,
  Network,
  Sparkles,
  Strikethrough,
  Table,
  AlertTriangle,
  Clock,
} from "lucide-react";
import type { NoteSummary } from "../lib/knowledge";

interface SlashAction {
  id: string;
  label: string;
  keywords: string;
  hint: string;
  icon: React.ReactNode;
  run: (editor: Editor) => void;
}

export interface KnowledgeFloatingMenusProps {
  editor: Editor | null;
  disabled: boolean;
  notes: NoteSummary[];
  onOpenReferencePicker: () => void;
  onInsertMindMap: () => void;
  onOpenAi: () => void;
  onCreateAndLinkNote: (title: string) => Promise<{ id: string; title: string } | null>;
}

type TriggerState =
  | { kind: "slash"; from: number; to: number; query: string; x: number; y: number }
  | { kind: "wiki"; from: number; to: number; query: string; x: number; y: number }
  | null;

export function KnowledgeFloatingMenus({
  editor,
  disabled,
  notes,
  onOpenReferencePicker,
  onInsertMindMap,
  onOpenAi,
  onCreateAndLinkNote,
}: KnowledgeFloatingMenusProps) {
  const [trigger, setTrigger] = useState<TriggerState>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [bubble, setBubble] = useState<{ x: number; y: number } | null>(null);
  const triggerRef = useRef<TriggerState>(null);
  triggerRef.current = trigger;

  const slashActions = useMemo<SlashAction[]>(
    () => [
      {
        id: "h1",
        label: "一级标题",
        keywords: "h1 heading title 标题",
        hint: "#",
        icon: <Heading1 size={14} />,
        run: (ed) => ed.chain().focus().setHeading({ level: 1 }).run(),
      },
      {
        id: "h2",
        label: "二级标题",
        keywords: "h2 heading title 标题",
        hint: "##",
        icon: <Heading2 size={14} />,
        run: (ed) => ed.chain().focus().setHeading({ level: 2 }).run(),
      },
      {
        id: "h3",
        label: "三级标题",
        keywords: "h3 heading title 标题",
        hint: "###",
        icon: <Heading3 size={14} />,
        run: (ed) => ed.chain().focus().setHeading({ level: 3 }).run(),
      },
      {
        id: "todo",
        label: "待办清单",
        keywords: "todo task check 待办 清单",
        hint: "[]",
        icon: <CheckSquare size={14} />,
        run: (ed) => ed.chain().focus().toggleTaskList().run(),
      },
      {
        id: "bullet",
        label: "无序列表",
        keywords: "ul list bullet 列表",
        hint: "-",
        icon: <List size={14} />,
        run: (ed) => ed.chain().focus().toggleBulletList().run(),
      },
      {
        id: "callout-tip",
        label: "Callout 提示块 (TIP)",
        keywords: "callout tip note info 提示 引用",
        hint: "> [!TIP]",
        icon: <Info size={14} />,
        run: (ed) =>
          ed
            .chain()
            .focus()
            .insertContent({
              type: "blockquote",
              content: [{ type: "paragraph", content: [{ type: "text", text: "[!TIP] 在这里写核心技巧或要点…" }] }],
            })
            .run(),
      },
      {
        id: "callout-warn",
        label: "Callout 警告块 (WARNING)",
        keywords: "callout warn warning caution 警告 注意",
        hint: "> [!WARNING]",
        icon: <AlertTriangle size={14} />,
        run: (ed) =>
          ed
            .chain()
            .focus()
            .insertContent({
              type: "blockquote",
              content: [{ type: "paragraph", content: [{ type: "text", text: "[!WARNING] 在这里记录坑点或注意事项…" }] }],
            })
            .run(),
      },
      {
        id: "code",
        label: "代码块",
        keywords: "code pre snippet 代码",
        hint: "```",
        icon: <Code size={14} />,
        run: (ed) => ed.chain().focus().toggleCodeBlock().run(),
      },
      {
        id: "table",
        label: "3×3 表格",
        keywords: "table grid 表格",
        hint: "Table",
        icon: <Table size={14} />,
        run: (ed) => ed.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
      },
      {
        id: "hr",
        label: "分割线",
        keywords: "hr divider line 分割线",
        hint: "---",
        icon: <Minus size={14} />,
        run: (ed) => ed.chain().focus().setHorizontalRule().run(),
      },
      {
        id: "mindmap",
        label: "插入独立思维导图",
        keywords: "mindmap graph 导图 脑图",
        hint: "Map",
        icon: <Network size={14} />,
        run: () => onInsertMindMap(),
      },
      {
        id: "reference",
        label: "引用素材 / 项目 / 笔记",
        keywords: "ref link asset 引用 双链 素材",
        hint: "[[",
        icon: <Link2 size={14} />,
        run: () => onOpenReferencePicker(),
      },
      {
        id: "timestamp",
        label: "插入当前日期时间",
        keywords: "date time now 时间 日期",
        hint: "Now",
        icon: <Clock size={14} />,
        run: (ed) => ed.chain().focus().insertContent(new Date().toLocaleString("zh-CN")).run(),
      },
    ],
    [onInsertMindMap, onOpenReferencePicker]
  );

  const filteredSlash = useMemo(() => {
    if (trigger?.kind !== "slash") return [];
    const q = trigger.query.trim().toLowerCase();
    if (!q) return slashActions;
    return slashActions.filter(
      (a) => a.label.toLowerCase().includes(q) || a.keywords.toLowerCase().includes(q)
    );
  }, [trigger, slashActions]);

  const filteredWiki = useMemo(() => {
    if (trigger?.kind !== "wiki") return [];
    const q = trigger.query.trim().toLowerCase();
    if (!q) return notes.slice(0, 8);
    return notes
      .filter((n) => n.title.toLowerCase().includes(q) || n.tags.some((t) => t.toLowerCase().includes(q)))
      .slice(0, 8);
  }, [trigger, notes]);

  const canCreateWiki =
    trigger?.kind === "wiki" &&
    trigger.query.trim().length > 0 &&
    !notes.some((n) => n.title.toLowerCase() === trigger.query.trim().toLowerCase());

  const totalOptions =
    trigger?.kind === "slash"
      ? filteredSlash.length
      : trigger?.kind === "wiki"
        ? filteredWiki.length + (canCreateWiki ? 1 : 0)
        : 0;

  useEffect(() => {
    setActiveIndex(0);
  }, [trigger?.kind, trigger?.query]);

  // Detect `/` slash and `[[` wiki triggers + selection bubble
  useEffect(() => {
    if (!editor || disabled) {
      setTrigger(null);
      setBubble(null);
      return;
    }

    const inspect = () => {
      if (editor.isDestroyed || !editor.isEditable) {
        setTrigger(null);
        setBubble(null);
        return;
      }
      const { from, to, empty } = editor.state.selection;
      if (!empty && to - from > 0) {
        setTrigger(null);
        try {
          const start = editor.view.coordsAtPos(from);
          const end = editor.view.coordsAtPos(to);
          const midX = (start.left + end.right) / 2;
          const topY = Math.min(start.top, end.top) - 46;
          setBubble({
            x: Math.max(140, Math.min(window.innerWidth - 180, midX)),
            y: Math.max(12, topY),
          });
        } catch {
          setBubble(null);
        }
        return;
      }
      setBubble(null);

      // Look back up to 48 chars in current textblock for `[[` or `/`
      const $pos = editor.state.selection.$from;
      const textBefore = $pos.parent.textBetween(0, $pos.parentOffset, "\n", "\0");
      const wikiMatch = textBefore.match(/\[\[([^\[\]\n]{0,40})$/);
      if (wikiMatch) {
        const matchLen = wikiMatch[0].length;
        try {
          const coords = editor.view.coordsAtPos(from);
          setTrigger({
            kind: "wiki",
            from: from - matchLen,
            to: from,
            query: wikiMatch[1],
            x: Math.max(12, Math.min(window.innerWidth - 290, coords.left)),
            y: Math.max(12, Math.min(window.innerHeight - 280, coords.bottom + 6)),
          });
        } catch {
          setTrigger(null);
        }
        return;
      }

      const slashMatch = textBefore.match(/(?:^|\s)\/([^\s/\n]{0,24})$/);
      if (slashMatch) {
        const slashOffset = slashMatch[0].startsWith("/") ? slashMatch[0].length : slashMatch[0].length - 1;
        try {
          const coords = editor.view.coordsAtPos(from);
          setTrigger({
            kind: "slash",
            from: from - slashOffset,
            to: from,
            query: slashMatch[1],
            x: Math.max(12, Math.min(window.innerWidth - 270, coords.left)),
            y: Math.max(12, Math.min(window.innerHeight - 320, coords.bottom + 6)),
          });
        } catch {
          setTrigger(null);
        }
        return;
      }
      setTrigger(null);
    };

    editor.on("selectionUpdate", inspect);
    editor.on("update", inspect);
    return () => {
      editor.off("selectionUpdate", inspect);
      editor.off("update", inspect);
    };
  }, [editor, disabled]);

  const applySlash = (action: SlashAction) => {
    if (!editor || !trigger || trigger.kind !== "slash") return;
    editor.chain().focus().deleteRange({ from: trigger.from, to: trigger.to }).run();
    action.run(editor);
    setTrigger(null);
  };

  const applyWikiExisting = (target: NoteSummary) => {
    if (!editor || !trigger || trigger.kind !== "wiki") return;
    editor
      .chain()
      .focus()
      .deleteRange({ from: trigger.from, to: trigger.to })
      .insertContent({
        type: "reference",
        attrs: { kind: "note", targetId: target.id, label: target.title },
      })
      .run();
    setTrigger(null);
  };

  const applyWikiCreate = async (title: string) => {
    if (!editor || !trigger || trigger.kind !== "wiki") return;
    const range = { from: trigger.from, to: trigger.to };
    setTrigger(null);
    const created = await onCreateAndLinkNote(title);
    if (created && !editor.isDestroyed) {
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .insertContent({
          type: "reference",
          attrs: { kind: "note", targetId: created.id, label: created.title },
        })
        .run();
    }
  };

  // Keyboard navigation while slash / wiki popup is open
  useEffect(() => {
    if (!trigger || !editor) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!triggerRef.current) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setTrigger(null);
      } else if (event.key === "ArrowDown") {
        event.preventDefault();
        event.stopPropagation();
        setActiveIndex((i) => (totalOptions > 0 ? (i + 1) % totalOptions : 0));
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        event.stopPropagation();
        setActiveIndex((i) => (totalOptions > 0 ? (i - 1 + totalOptions) % totalOptions : 0));
      } else if (event.key === "Enter" && totalOptions > 0) {
        event.preventDefault();
        event.stopPropagation();
        if (trigger.kind === "slash" && filteredSlash[activeIndex]) {
          applySlash(filteredSlash[activeIndex]);
        } else if (trigger.kind === "wiki") {
          if (filteredWiki[activeIndex]) {
            applyWikiExisting(filteredWiki[activeIndex]);
          } else if (canCreateWiki) {
            void applyWikiCreate(trigger.query.trim());
          }
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [trigger, editor, activeIndex, totalOptions, filteredSlash, filteredWiki, canCreateWiki]);

  if (disabled || !editor) return null;

  return (
    <>
      {bubble && (
        <div
          className="obsidian-bubble-menu"
          role="toolbar"
          aria-label="划选快捷格式条"
          style={{ left: bubble.x, top: bubble.y }}
          onMouseDown={(e) => e.preventDefault()}
        >
          <button type="button" title="粗体 (Ctrl+B)" className={editor.isActive("bold") ? "active" : ""} onClick={() => editor.chain().focus().toggleBold().run()}>
            <Bold size={14} />
          </button>
          <button type="button" title="斜体 (Ctrl+I)" className={editor.isActive("italic") ? "active" : ""} onClick={() => editor.chain().focus().toggleItalic().run()}>
            <Italic size={14} />
          </button>
          <button type="button" title="删除线" className={editor.isActive("strike") ? "active" : ""} onClick={() => editor.chain().focus().toggleStrike().run()}>
            <Strikethrough size={14} />
          </button>
          <button type="button" title="行内代码" className={editor.isActive("code") ? "active" : ""} onClick={() => editor.chain().focus().toggleCode().run()}>
            <Code size={14} />
          </button>
          <button type="button" title="二级标题" className={editor.isActive("heading", { level: 2 }) ? "active" : ""} onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}>
            <Heading2 size={14} />
          </button>
          <span className="obsidian-bubble-sep" />
          <button type="button" title="AI 润色或总结选中文字" onClick={onOpenAi}>
            <Sparkles size={13} /> AI
          </button>
        </div>
      )}

      {trigger?.kind === "slash" && (
        <div
          className="obsidian-slash-menu"
          role="listbox"
          aria-label="斜杠命令菜单"
          style={{ left: trigger.x, top: trigger.y }}
          onMouseDown={(e) => e.preventDefault()}
        >
          <div className="obsidian-menu-heading">插入块 · / 命令</div>
          {filteredSlash.length === 0 ? (
            <div className="obsidian-menu-empty">无匹配命令</div>
          ) : (
            filteredSlash.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={idx === activeIndex}
                className={idx === activeIndex ? "active" : ""}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => applySlash(item)}
              >
                <span className="obsidian-menu-icon">{item.icon}</span>
                <span>{item.label}</span>
                <kbd>{item.hint}</kbd>
              </button>
            ))
          )}
        </div>
      )}

      {trigger?.kind === "wiki" && (
        <div
          className="obsidian-slash-menu"
          role="listbox"
          aria-label="双链笔记补全"
          style={{ left: trigger.x, top: trigger.y }}
          onMouseDown={(e) => e.preventDefault()}
        >
          <div className="obsidian-menu-heading">[[ 双向链接补全</div>
          {filteredWiki.map((note, idx) => (
            <button
              key={note.id}
              type="button"
              role="option"
              aria-selected={idx === activeIndex}
              className={idx === activeIndex ? "active" : ""}
              onMouseEnter={() => setActiveIndex(idx)}
              onClick={() => applyWikiExisting(note)}
            >
              <Link2 size={13} />
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{note.title}</span>
            </button>
          ))}
          {canCreateWiki && (
            <button
              type="button"
              role="option"
              aria-selected={activeIndex === filteredWiki.length}
              className={activeIndex === filteredWiki.length ? "active" : ""}
              onMouseEnter={() => setActiveIndex(filteredWiki.length)}
              onClick={() => void applyWikiCreate(trigger.query.trim())}
            >
              <FilePlus2 size={13} style={{ color: "var(--accent-bright)" }} />
              <span>新建并链接「{trigger.query.trim()}」</span>
            </button>
          )}
          {!filteredWiki.length && !canCreateWiki && (
            <div className="obsidian-menu-empty">输入笔记标题以搜索或新建双链…</div>
          )}
        </div>
      )}
    </>
  );
}
