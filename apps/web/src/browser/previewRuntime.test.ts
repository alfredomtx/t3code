import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { alternatePreviewRuntime } from "./previewRuntime";

const { desktopAvailable } = vi.hoisted(() => ({ desktopAvailable: vi.fn(() => true) }));

vi.mock(import("~/previewStateStore"), async (original) => ({
  ...(await original()),
  isPreviewSupportedInRuntime: desktopAvailable,
}));

const local = EnvironmentId.make("local");
const remote = EnvironmentId.make("remote");
const headless = { runtime: "server", headless: true } as const;

describe("alternatePreviewRuntime", () => {
  it("offers the desktop browser for a headless tab on the primary environment", () => {
    expect(alternatePreviewRuntime(local, local, true, true, headless)).toBe("desktop");
  });

  it("does not offer to move a tab already rendered by this desktop", () => {
    expect(
      alternatePreviewRuntime(local, local, true, true, { runtime: "server", headless: false }),
    ).toBeNull();
    expect(alternatePreviewRuntime(local, local, true, true, { runtime: "desktop" })).toBeNull();
  });

  it("requires desktop browser support and a route to the environment", () => {
    expect(alternatePreviewRuntime(remote, local, true, false, headless)).toBeNull();
    desktopAvailable.mockReturnValueOnce(false);
    expect(alternatePreviewRuntime(local, local, true, true, headless)).toBeNull();
  });

  it("preserves switching between runtimes on linked environments", () => {
    expect(alternatePreviewRuntime(remote, local, true, true, headless)).toBe("desktop");
    expect(alternatePreviewRuntime(remote, local, true, true, { runtime: "desktop" })).toBe(
      "server",
    );
  });
});
