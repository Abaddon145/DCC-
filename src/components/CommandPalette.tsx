import { useEffect, useMemo, useRef, useState } from "react";
import { Clock, Command, Search } from "lucide-react";

const RECENT_STORAGE_KEY = "stack_recent_commands_v1";

function loadRecentIds(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string").slice(0, 4) : [];
  } catch {
    return [];
  }
}

function recordRecentId(id: string) {
  try {
    const prev = loadRecentIds().filter((item) => item !== id);
    window.localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify([id, ...prev].slice(0, 4)));
  } catch {
    // Ignore storage unavailability
  }
}

function renderHighlighted(text: string, words: string[]) {
  if (!words.length) return text;
  const escaped = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const regex = new RegExp(`(${escaped.join("|")})`, "gi");
  const parts = text.split(regex);
  return parts.map((part, idx) =>
    words.some((w) => part.toLowerCase() === w) ? <mark key={idx}>{part}</mark> : <span key={idx}>{part}</span>
  );
}

export interface PaletteCommand {
  id: string;
  label: string;
  detail?: string;
  shortcut?: string;
  group?: string;
  run: () => void;
}

export function CommandPalette({ commands, onClose }: { commands: PaletteCommand[]; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const recentIds = useMemo(() => loadRecentIds(), []);

  const words = useMemo(() => query.toLowerCase().split(/\s+/).filter(Boolean), [query]);

  const flatEntries = useMemo(() => {
    const matched = commands.filter((command) =>
      words.every((word) => `${command.label} ${command.detail || ""} ${command.group || ""}`.toLowerCase().includes(word))
    );
    if (words.length > 0) {
      return matched.map((cmd) => ({ cmd, group: cmd.group || "匹配结果", isRecent: false }));
    }
    const recentCommands = recentIds
      .map((id) => matched.find((c) => c.id === id))
      .filter((c): c is PaletteCommand => Boolean(c));
    const recentSet = new Set(recentCommands.map((c) => c.id));
    const grouped = new Map<string, PaletteCommand[]>();
    for (const cmd of matched) {
      if (recentSet.has(cmd.id)) continue;
      const g = cmd.group || "常用操作";
      const list = grouped.get(g) ?? [];
      list.push(cmd);
      grouped.set(g, list);
    }
    const out: Array<{ cmd: PaletteCommand; group: string; isRecent: boolean }> = [];
    for (const cmd of recentCommands) {
      out.push({ cmd, group: "最近使用", isRecent: true });
    }
    for (const [group, list] of grouped) {
      for (const cmd of list) {
        out.push({ cmd, group, isRecent: false });
      }
    }
    return out;
  }, [commands, words, recentIds]);

  useEffect(() => { setActive(0); }, [query]);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    input.current?.focus();
    return () => { if (previous?.isConnected) previous.focus(); };
  }, []);

  const execute = (command: PaletteCommand) => {
    recordRecentId(command.id);
    command.run();
    onClose();
  };

  return (
    <div className="command-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section
        className="command-palette"
        role="dialog"
        aria-modal="true"
        aria-label="命令面板"
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Escape") { event.preventDefault(); onClose(); }
          else if (event.key === "ArrowDown") { event.preventDefault(); setActive((value) => Math.max(0, Math.min(flatEntries.length - 1, value + 1))); }
          else if (event.key === "ArrowUp") { event.preventDefault(); setActive((value) => Math.max(0, value - 1)); }
          else if (event.key === "Enter" && event.target === input.current && flatEntries[active]) { event.preventDefault(); execute(flatEntries[active].cmd); }
          else if (event.key === "Tab") {
            const nodes = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("input,button:not(:disabled)"));
            const first = nodes[0], last = nodes.at(-1);
            if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
            else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
          }
        }}
      >
        <header>
          <Command size={18} />
          <input
            aria-label="搜索命令"
            ref={input}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="输入命令、视图或功能名称…"
          />
        </header>
        <div>
          {flatEntries.map((entry, index) => {
            const showHeader = index === 0 || flatEntries[index - 1].group !== entry.group;
            return (
              <div key={`${entry.group}:${entry.cmd.id}`}>
                {showHeader && <div className="command-group-label">{entry.group}</div>}
                <button
                  className={index === active ? "active" : ""}
                  onMouseEnter={() => setActive(index)}
                  onFocus={() => setActive(index)}
                  onClick={() => execute(entry.cmd)}
                >
                  {entry.isRecent ? <Clock size={14} /> : <Search size={14} />}
                  <span>
                    <strong>{renderHighlighted(entry.cmd.label, words)}</strong>
                    {entry.cmd.detail && <small>{renderHighlighted(entry.cmd.detail, words)}</small>}
                  </span>
                  {entry.cmd.shortcut && <kbd>{entry.cmd.shortcut}</kbd>}
                </button>
              </div>
            );
          })}
          {!flatEntries.length && <p role="status">没有匹配的命令</p>}
        </div>
      </section>
    </div>
  );
}
