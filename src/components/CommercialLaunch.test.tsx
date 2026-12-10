import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { OnboardingWizard, ONBOARDING_STORAGE_KEY } from "./OnboardingWizard";

describe("v1.0.0 GA Commercial Onboarding", () => {
  it("steps through onboarding wizard and triggers quick actions", () => {
    window.localStorage.removeItem(ONBOARDING_STORAGE_KEY);
    const onComplete = vi.fn();
    const onOpenAccount = vi.fn();
    const onOpenStorage = vi.fn();
    const onOpenWatch = vi.fn();
    const onOpenFab = vi.fn();
    render(
      <OnboardingWizard
        onComplete={onComplete}
        onOpenAccount={onOpenAccount}
        onOpenStorageSettings={onOpenStorage}
        onOpenWatchFolders={onOpenWatch}
        onOpenFabSync={onOpenFab}
      />
    );
    expect(screen.getByText(/步骤 1 \/ 3/)).toBeTruthy();
    fireEvent.click(screen.getByText("下一步"));
    expect(screen.getByText(/步骤 2 \/ 3/)).toBeTruthy();
    fireEvent.click(screen.getByText("下一步"));
    expect(screen.getByText(/步骤 3 \/ 3/)).toBeTruthy();
    fireEvent.click(screen.getByText(/挂载零拷贝监控目录/));
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onOpenWatch).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem(ONBOARDING_STORAGE_KEY)).toBe("1");
  });
});
