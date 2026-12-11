import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import "./assets.css";

export function AssetScope({
  children,
  scope,
  onChange,
  browser,
  hidden = false,
}: {
  children: ReactNode;
  scope: "normal" | "all";
  onChange: (scope: "normal" | "all") => void;
  browser: ReactNode;
  hidden?: boolean;
}) {
  const seen = useRef(scope),
    [switching, setSwitching] = useState(false);
  const normalTitle = useId(),
    normalHint = useId(),
    allTitle = useId(),
    allHint = useId();
  useEffect(() => {
    if (hidden) {
      seen.current = scope;
      setSwitching(false);
      return;
    }
    if (seen.current === scope) return;
    seen.current = scope;
    setSwitching(true);
  }, [scope, hidden]);
  if (hidden) return <>{children}</>;
  return (
    <div className="core-scope-layout">
      <nav className="core-scope" aria-label="素材浏览范围">
        <button
          type="button"
          aria-pressed={scope === "normal"}
          aria-labelledby={normalTitle}
          aria-describedby={normalHint}
          onClick={() => onChange("normal")}
        >
          <span id={normalTitle}>
            普通素材<em aria-hidden="true">默认</em>
          </span>
          <small id={normalHint}>默认范围。Fab、分类与双语。</small>
        </button>
        <button
          type="button"
          aria-pressed={scope === "all"}
          aria-labelledby={allTitle}
          aria-describedby={allHint}
          onClick={() => onChange("all")}
        >
          <span id={allTitle}>全部资产</span>
          <small id={allHint}>文件、来源、版本与项目引用。</small>
        </button>
      </nav>
      <div className={switching ? "core-scope-stage is-switching" : "core-scope-stage"} key={scope}>
        {scope === "normal" ? children : browser}
      </div>
    </div>
  );
}
