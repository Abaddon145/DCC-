import { useState } from "react";
import { ArchiveRestore, Crown, FolderOpen, HardDrive, Library, Sparkles } from "lucide-react";

export const ONBOARDING_STORAGE_KEY = "stack_onboarding_done_v1";

export function shouldShowOnboarding(): boolean {
  if (typeof window === "undefined") return false;
  if (!("__TAURI_INTERNALS__" in window)) return false;
  try {
    return window.localStorage.getItem(ONBOARDING_STORAGE_KEY) !== "1";
  } catch {
    return false;
  }
}

export function markOnboardingDone() {
  try {
    window.localStorage.setItem(ONBOARDING_STORAGE_KEY, "1");
  } catch {
    // Ignore storage errors
  }
}

export interface OnboardingWizardProps {
  onComplete: () => void;
  onOpenAccount: () => void;
  onOpenStorageSettings: () => void;
  onOpenWatchFolders: () => void;
  onOpenFabSync: () => void;
}

export function OnboardingWizard({
  onComplete,
  onOpenAccount,
  onOpenStorageSettings,
  onOpenWatchFolders,
  onOpenFabSync,
}: OnboardingWizardProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);

  const finish = (after?: () => void) => {
    markOnboardingDone();
    onComplete();
    after?.();
  };

  return (
    <div className="studio-modal-backdrop" role="dialog" aria-modal="true" aria-label="欢迎使用栈藏 v1.0.0">
      <div className="studio-modal-card" style={{ width: "min(640px, 92vw)" }}>
        <div className="studio-modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div className="brand-mark" style={{ width: 28, height: 28 }}>
              <ArchiveRestore size={16} />
            </div>
            <strong>欢迎使用栈藏 · DCC 素材库 v1.0.0</strong>
          </div>
          <span className="muted" style={{ fontSize: 12 }}>步骤 {step} / 3</span>
        </div>

        <div style={{ padding: 22, display: "flex", flexDirection: "column", gap: 16 }}>
          {step === 1 && (
            <>
              <h2 style={{ margin: 0, fontSize: 18 }}>专为 Unreal Engine 与 DCC 创作者打造的本地工作台</h2>
              <p className="muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.65 }}>
                集 3D/PBR 资产预览、零拷贝监控目录、PureRef 参考板、教程智能分析与 AI 知识库于一体。您可以先以免费体验版开始，或登录云端订阅账号解锁全部专业能力。
              </p>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                <button type="button" className="primary-button" onClick={() => finish(onOpenAccount)}>
                  <Crown size={15} /> 登录云端订阅账号
                </button>
                <button type="button" className="secondary-button" onClick={() => setStep(2)}>
                  先体验，配置存储位置 →
                </button>
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <h2 style={{ margin: 0, fontSize: 18 }}>推荐将素材库放在大容量非系统盘</h2>
              <p className="muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.65 }}>
                默认素材库位于系统盘用户目录。为了避免海量 3D 模型、贴图与教程占用 C 盘空间，建议立即在存储设置中切换或迁移至 D/E 盘，或使用「零拷贝外部监控目录」直接索引已有硬盘资产。
              </p>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                <button type="button" className="secondary-button" onClick={() => finish(onOpenStorageSettings)}>
                  <HardDrive size={15} /> 前往选择素材库磁盘路径
                </button>
                <button type="button" className="primary-button" onClick={() => setStep(3)}>
                  下一步：快速导入起点 →
                </button>
              </div>
            </>
          )}

          {step === 3 && (
            <>
              <h2 style={{ margin: 0, fontSize: 18 }}>选择您的第一个工作流起点</h2>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <button type="button" className="secondary-button" style={{ height: 48, justifyContent: "flex-start" }} onClick={() => finish(onOpenWatchFolders)}>
                  <FolderOpen size={16} /> 挂载零拷贝监控目录
                </button>
                <button type="button" className="secondary-button" style={{ height: 48, justifyContent: "flex-start" }} onClick={() => finish(onOpenFabSync)}>
                  <Library size={16} /> 同步 Epic Fab 已购库
                </button>
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
                <button type="button" className="primary-button" onClick={() => finish()}>
                  <Sparkles size={15} /> 进入工作台
                </button>
              </div>
            </>
          )}
        </div>

        <div style={{ padding: "12px 18px", borderTop: "1px solid var(--border)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <button type="button" className="secondary-button" style={{ height: 28, fontSize: 12 }} onClick={() => finish()}>
            跳过引导
          </button>
          <div style={{ display: "flex", gap: 6 }}>
            {step > 1 && <button type="button" className="secondary-button" style={{ height: 28, fontSize: 12 }} onClick={() => setStep((s) => (s - 1) as 1 | 2)}>上一步</button>}
            {step < 3 && <button type="button" className="primary-button" style={{ height: 28, fontSize: 12 }} onClick={() => setStep((s) => (s + 1) as 2 | 3)}>下一步</button>}
          </div>
        </div>
      </div>
    </div>
  );
}
