import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS, MAX_INTERFACE_FONT_SIZE } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, onTestFinished, vi } from "vite-plus/test";
import { commands, page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { AppRoot } from "~/AppRoot";
// The thread route loads ChatView lazily; its first transform would eat the test's timeout.
import "~/components/ChatView";
import { THREAD_SIDEBAR_WIDTH_STORAGE_KEY } from "~/components/threadSidebarWidth";
import { __setClientSettingsForTests, persistClientSettingsPatch } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  dispatchedCommands,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { act, render } from "../../test/render";

// The socket is the only fake layer.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

// Narrow sidebars at the largest interface font: Woke, Snooze and Settle outgrow the row,
// so the buttons sit wherever the Woke label pushes them.
it("snoozes with one click on crowded Woke card and folder rows", async () => {
  await page.viewport(1400, 900);
  localStorage.setItem(THREAD_SIDEBAR_WIDTH_STORAGE_KEY, "208");
  document.documentElement.style.fontSize = `${MAX_INTERFACE_FONT_SIZE}px`;
  onTestFinished(() => {
    localStorage.removeItem(THREAD_SIDEBAR_WIDTH_STORAGE_KEY);
    document.documentElement.style.fontSize = "";
  });
  const card = { ...threadWithHistory("woke-card", 1), woke: true as const };
  const folder = { ...threadWithHistory("woke-folder", 1), woke: true as const };
  using _environment = installFakeEnvironment([card, folder], { acceptCommands: true });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    boringSidebarEnabled: false,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(createMemoryHistory({ initialEntries: ["/"] }));
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  const snoozeCommands = () => dispatchedCommands().filter(({ type }) => type === "thread.snooze");
  const clickSnooze = async (rowTestId: string, title: string) => {
    const row = page.getByTestId(rowTestId).filter({ hasText: title });
    await expect.element(row.getByText("Woke")).toBeInTheDocument();

    // Hover shows the buttons, and hovering Snooze scrolls it into view before it is measured.
    await userEvent.hover(row);
    const snooze = row.getByRole("button", { name: "Snooze until tomorrow" });
    await userEvent.hover(snooze);
    const hoveredLeft = snooze.element().getBoundingClientRect().left;
    await commands.pointerDown();
    try {
      expect(snooze.element().getBoundingClientRect().left).toBe(hoveredLeft);
    } finally {
      // A step that fails here must not leave the button down for the tests that follow.
      await commands.pointerUp();
    }
  };
  await clickSnooze("sidebar-row-card", card.title);
  await vi.waitFor(() =>
    expect(snoozeCommands()).toEqual([expect.objectContaining({ threadId: card.id })]),
  );
  await act(() => persistClientSettingsPatch({ boringSidebarEnabled: true }, async () => {}));
  await clickSnooze("sidebar-row-folder", folder.title);
  await vi.waitFor(() =>
    expect(snoozeCommands()).toEqual([
      expect.objectContaining({ threadId: card.id }),
      expect.objectContaining({ threadId: folder.id }),
    ]),
  );
});
