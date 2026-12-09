import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import "./styles.css";
import { api } from "./lib/api";
import { applyGlobalPreferences, defaultGlobalPreferences } from "./lib/personalization";
import { listen } from "@tauri-apps/api/event";
import type { GlobalPreferences } from "./types";
import { LoadFeedback, WorkspaceBoundary } from "./components/LoadFeedback";
import { recordDiagnostic } from "./lib/diagnostics";

const App = lazy(() => import("./App"));
const ReferenceWindowApp = lazy(() =>
  import("./components/ReferenceWindowApp").then(module => ({ default: module.ReferenceWindowApp }))
);

window.addEventListener("error",()=>recordDiagnostic("unhandled-error"));
window.addEventListener("unhandledrejection",()=>recordDiagnostic("unhandled-error"));

applyGlobalPreferences(defaultGlobalPreferences);
if ("__TAURI_INTERNALS__" in window) {
  void api.getPersonalization().then(value => applyGlobalPreferences(value.global)).catch(() => undefined);
  void listen<GlobalPreferences>("personalization-changed", event => applyGlobalPreferences(event.payload));
}

const referenceWindow = "__TAURI_INTERNALS__" in window && getCurrentWebviewWindow().label === "reference-board";
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <WorkspaceBoundary>
      <Suspense fallback={<LoadFeedback label={referenceWindow ? "正在加载参考板…" : "正在启动栈藏…"} skeleton />}>
        {referenceWindow ? <ReferenceWindowApp /> : <App />}
      </Suspense>
    </WorkspaceBoundary>
  </StrictMode>
);
