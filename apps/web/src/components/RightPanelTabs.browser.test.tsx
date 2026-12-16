import { stubGlobal } from "../../test/render";
import { DEFAULT_CLIENT_SETTINGS, EnvironmentId, ThreadId } from "@t3tools/contracts";
import {
  compileResolvedKeybindingsConfig,
  DEFAULT_RESOLVED_KEYBINDINGS,
} from "@t3tools/shared/keybindings";
import { useState } from "react";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { isTerminalFocused } from "~/lib/terminalFocus";
import { isEditableFocused } from "~/lib/editableFocus";
import "~/index.css";

import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { InputGroup, InputGroupAddon, InputGroupInput } from "~/components/ui/input-group";
import type { RightPanelSurface } from "~/rightPanelStore";
import { act, render } from "../../test/render";
import { RightPanelTabs, type RightPanelTabsProps } from "./RightPanelTabs";
import { subscribePreviewAction } from "./preview/previewActionBus";

const navigateHistory = vi.hoisted(() => vi.fn());
const showContextMenu = vi.hoisted(() => vi.fn());
vi.mock("../navigationHistory", () => ({ canNavigateHistory: () => true, navigateHistory }));
vi.mock(import("../localApi"), async (original) => ({
  ...(await original()),
  readLocalApi: () => ({ contextMenu: { show: showContextMenu } }) as never,
}));

const SIDE_CHAT_TITLE = "مراجعة صفحة الإعدادات قبل إطلاق النسخة الجديدة (v2)";
vi.mock(import("../state/threads"), async (original) => {
  const { Atom: EffectAtom } = await import("effect/reactivity");
  const sideChatShellAtom = EffectAtom.make(() => ({
    title: SIDE_CHAT_TITLE,
    lineage: { sideChat: true },
    runtime: null,
  }));
  const emptyShellAtom = EffectAtom.make(null);
  return {
    ...(await original()),
    environmentThreadShells: {
      quietThreadShellAtom: (ref: { readonly threadId: string }) =>
        ref.threadId === "side-chat-1" ? sideChatShellAtom : emptyShellAtom,
    } as never,
  };
});

const BROWSER_SURFACE: RightPanelSurface = {
  id: "browser:tab-1",
  kind: "preview",
  resourceId: "tab-1",
};
const DIFF_SURFACE: RightPanelSurface = { id: "diff", kind: "diff" };

function panel(
  activeSurface: RightPanelSurface,
  surfaces: RightPanelSurface[] = [BROWSER_SURFACE, DIFF_SURFACE],
) {
  const noop = () => {};
  const props: RightPanelTabsProps = {
    mode: "inline",
    keybindings: [],
    getShortcutContext: () => ({
      terminalFocus: false,
      terminalOpen: false,
      previewFocus: false,
      previewOpen: true,
      isWeb: true,
      isDesktop: false,
    }),
    surfaces,
    environmentId: EnvironmentId.make("environment-local"),
    activeSurfaceId: activeSurface.id,
    pendingSurfaceIds: new Set(),
    previewSessions: {},
    desktopByTabId: {},
    terminalLabelsById: new Map(),
    onActivate: noop,
    onCloseSurface: noop,
    onCloseSelectedSurfaces: noop,
    onCloseOtherSurfaces: noop,
    onCloseSurfacesToRight: noop,
    onCloseAllSurfaces: noop,
    onCopyFilePath: noop,
    onAddBrowser: noop,
    onAddBrowserInProfile: noop,
    onAddTerminal: noop,
    onAddDiff: noop,
    onAddFiles: noop,
    onAddPullRequest: noop,
    onAddPullRequests: noop,
    onAddDevice: noop,
    browserAvailable: true,
    terminalAvailable: true,
    diffAvailable: true,
    filesAvailable: true,
    pullRequestAvailable: true,
    pullRequestsAvailable: true,
    deviceAvailable: true,
    children: (
      <div data-testid="surface-content">
        {/* Stands in for ServerBrowserSurface, whose page canvas handles thumb buttons itself. */}
        <canvas data-testid="page-canvas" onMouseUp={(event) => event.preventDefault()} />
        <InputGroup>
          <InputGroupInput aria-label="Address" />
          <InputGroupAddon data-testid="address-addon" align="inline-end" />
        </InputGroup>
      </div>
    ),
  };
  return <RightPanelTabs {...props} />;
}

// Chromium focuses on an uncancelled mousedown and runs history back/forward on an
// uncancelled button 3/4 mouseup.
function releaseThumbButton(
  target: Element,
  button: 3 | 4,
): { focusMoved: boolean; routerMoved: boolean } {
  const focused = document.activeElement;
  const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true, button });
  const up = new MouseEvent("mouseup", { bubbles: true, cancelable: true, button });
  target.dispatchEvent(down);
  target.dispatchEvent(up);
  return {
    focusMoved: !down.defaultPrevented || document.activeElement !== focused,
    routerMoved: !up.defaultPrevented,
  };
}

const STAYS_PUT = { focusMoved: false, routerMoved: false };

describe("right panel thumb buttons", () => {
  it("go back and forward in the active browser tab instead of the app router", async () => {
    const actions: string[] = [];
    using _subscription = { [Symbol.dispose]: subscribePreviewAction((a) => actions.push(a)) };
    await using screen = await render(panel(BROWSER_SURFACE));
    const tabStrip = screen.container.querySelector("[data-right-panel-tabbar]")!;
    const content = screen.getByTestId("surface-content").element();

    expect(releaseThumbButton(tabStrip, 3)).toEqual(STAYS_PUT);
    expect(releaseThumbButton(content, 4)).toEqual(STAYS_PUT);
    // The address addon focuses its input on press; a thumb press must leave focus alone.
    expect(releaseThumbButton(screen.getByTestId("address-addon").element(), 3)).toEqual(STAYS_PUT);
    expect(actions).toEqual(["back", "forward", "back"]);

    // The page canvas already went back in the tab; the panel must not go back a second time.
    releaseThumbButton(screen.getByTestId("page-canvas").element(), 3);
    expect(actions).toEqual(["back", "forward", "back"]);
  });
});

describe("Personal panel keyboard shortcuts", () => {
  const surfaces: readonly RightPanelSurface[] = [
    { id: "files", kind: "files" },
    { id: "browser:one", kind: "preview", resourceId: "one" },
    {
      id: "terminal:one",
      kind: "terminal",
      resourceId: "one",
      terminalIds: ["one"],
      activeTerminalId: "one",
    },
    { id: "diff", kind: "diff" },
  ];

  function Tabs({
    keybindings = DEFAULT_RESOLVED_KEYBINDINGS,
    open = true,
    panelSurfaces = surfaces,
  }: Pick<Partial<RightPanelTabsProps>, "keybindings" | "open"> & {
    panelSurfaces?: readonly RightPanelSurface[];
  }) {
    const [active, setActive] = useState("files");
    const noop = () => {};
    return (
      <RightPanelTabs
        mode="inline"
        open={open}
        keybindings={keybindings}
        getShortcutContext={() => ({
          rightPanelOpen: open,
          editableFocus: isEditableFocused(document.activeElement),
          terminalFocus: isTerminalFocused(),
          terminalOpen: true,
          previewFocus: false,
          previewOpen: false,
          isWeb: true,
          isDesktop: false,
        })}
        surfaces={panelSurfaces}
        environmentId={null}
        activeSurfaceId={active}
        pendingSurfaceIds={new Set()}
        previewSessions={{}}
        desktopByTabId={{}}
        terminalLabelsById={new Map()}
        onActivate={(surface) => {
          setActive(surface.id);
          if (surface.kind === "terminal")
            document.querySelector<HTMLElement>("[data-terminal-owner] textarea")?.focus();
        }}
        onCloseSurface={noop}
        onCloseSelectedSurfaces={noop}
        onCloseOtherSurfaces={noop}
        onCloseSurfacesToRight={noop}
        onCloseAllSurfaces={noop}
        onCopyFilePath={noop}
        onAddBrowser={noop}
        onAddBrowserInProfile={noop}
        onAddTerminal={noop}
        onAddDiff={noop}
        onAddFiles={noop}
        onAddPullRequest={noop}
        onAddPullRequests={noop}
        onAddDevice={noop}
        browserAvailable
        diffAvailable
        filesAvailable
        terminalAvailable={false}
        pullRequestAvailable={false}
        pullRequestsAvailable={false}
        deviceAvailable={false}
      >
        <output aria-label="Selected tab">{active}</output>
        <input aria-label="Typing field" />
        <div data-terminal-owner="right-panel">
          <textarea aria-label="Panel terminal" />
        </div>
      </RightPanelTabs>
    );
  }

  function press(key: string, code: string, overrides: KeyboardEventInit = {}) {
    const event = new KeyboardEvent("keydown", {
      key,
      code,
      altKey: true,
      bubbles: true,
      cancelable: true,
      ...overrides,
    });
    (document.activeElement ?? document.body).dispatchEvent(event);
    return event;
  }

  it("cycles every rendered tab in order and wraps with Option glyphs", async () => {
    __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    await using screen = await render(<Tabs />);
    for (const expected of ["browser:one", "terminal:one", "diff", "files"]) {
      await act(() => {
        press("ƒ", "KeyF");
      });
      await expect
        .element(screen.getByRole("status", { name: "Selected tab" }))
        .toHaveTextContent(expected);
    }
    await act(() => {
      press("∂", "KeyD");
    });
    await expect
      .element(screen.getByRole("status", { name: "Selected tab" }))
      .toHaveTextContent("diff");
  });

  it("does not consume tab navigation when there is no other tab", async () => {
    __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    await using _screen = await render(<Tabs panelSurfaces={[{ id: "files", kind: "files" }]} />);
    expect(press("∂", "KeyD").defaultPrevented).toBe(false);
    expect(press("ƒ", "KeyF").defaultPrevented).toBe(false);
  });

  it("supports custom chords and forwarded native guest actions", async () => {
    __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
    const listeners = new Set<(action: string) => void>();
    using _bridge = stubGlobal("desktopBridge", {
      onMenuAction: (listener: (action: string) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    });
    await using screen = await render(
      <Tabs
        keybindings={compileResolvedKeybindingsConfig([
          { command: "rightPanel.nextTab", key: "ctrl+shift+k" },
        ])}
      />,
    );
    await act(() => {
      press("K", "KeyK", { altKey: false, ctrlKey: true, shiftKey: true });
    });
    await expect
      .element(screen.getByRole("status", { name: "Selected tab" }))
      .toHaveTextContent("browser:one");
    await act(() => {
      for (const listener of listeners) listener("rightPanel.nextTab");
    });
    await expect
      .element(screen.getByRole("status", { name: "Selected tab" }))
      .toHaveTextContent("terminal:one");
  });

  it("leaves typing, IME, shortcut capture, overlays, and closed panels alone", async () => {
    __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
    await using screen = await render(<Tabs />);
    const field = screen.getByRole("textbox", { name: "Typing field" }).element();
    await act(() => {
      field.focus();
      expect(press("f", "KeyF").defaultPrevented).toBe(false);
      field.blur();
      expect(press("f", "KeyF", { isComposing: true }).defaultPrevented).toBe(false);
      expect(press("f", "KeyF", { repeat: true }).defaultPrevented).toBe(true);
      field.setAttribute("data-keybinding-capture", "");
      field.focus();
      expect(press("f", "KeyF").defaultPrevented).toBe(false);
      field.blur();
      const dialog = document.createElement("div");
      dialog.dataset.slot = "dialog-popup";
      dialog.dataset.open = "";
      screen.container.append(dialog);
      expect(press("f", "KeyF").defaultPrevented).toBe(false);
      dialog.remove();
    });
    await expect
      .element(screen.getByRole("status", { name: "Selected tab" }))
      .toHaveTextContent("files");
    await screen.rerender(<Tabs open={false} />);
    await act(() => {
      expect(press("f", "KeyF").defaultPrevented).toBe(false);
    });
  });
});

async function pressModT() {
  const event = new KeyboardEvent("keydown", {
    key: "t",
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
  });
  await act(() => {
    document.body.dispatchEvent(event);
  });
  return event.defaultPrevented;
}

describe("add surface launcher", () => {
  it("hides the button, closes the open menu and stops taking Mod+T and the desktop menu action once no surface can be added", async () => {
    const menuListeners = new Set<(action: string) => void>();
    using _bridge = stubGlobal("desktopBridge", {
      onMenuAction: (listener: (action: string) => void) => {
        menuListeners.add(listener);
        return () => menuListeners.delete(listener);
      },
    });
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    const tabs = (sideChatAvailable: boolean) => (
      <RightPanelTabs
        {...(panel(DIFF_SURFACE).props as RightPanelTabsProps)}
        open
        keybindings={DEFAULT_RESOLVED_KEYBINDINGS}
        browserAvailable={false}
        terminalAvailable={false}
        diffAvailable={false}
        filesAvailable={false}
        pullRequestAvailable={false}
        pullRequestsAvailable={false}
        deviceAvailable={false}
        onAddSideChat={() => {}}
        sideChatAvailable={sideChatAvailable}
      >
        {null}
      </RightPanelTabs>
    );
    await using screen = await render(tabs(true));
    const addButton = screen.getByRole("button", { name: "Add panel surface" });

    await expect.element(addButton).toBeInTheDocument();
    expect(menuListeners.size).toBe(1);
    expect(await pressModT()).toBe(true);
    await expect.element(page.getByRole("menu")).toBeVisible();

    await screen.rerender(tabs(false));
    expect(addButton.query()).toBeNull();
    expect(page.getByRole("menu").query()).toBeNull();
    await act(() => {
      for (const listener of menuListeners) listener("rightPanel.new");
    });
    expect(await pressModT()).toBe(false);
    expect(page.getByRole("menu").query()).toBeNull();
  });

  it("keeps menu focus and surface shortcuts working when Mod+T is pressed again while the Add menu is open", async () => {
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    const onAddFiles = vi.fn();
    await using _screen = await render(
      <RightPanelTabs
        {...(panel(DIFF_SURFACE).props as RightPanelTabsProps)}
        open
        surfaces={[]}
        activeSurfaceId={null}
        keybindings={DEFAULT_RESOLVED_KEYBINDINGS}
        onAddFiles={onAddFiles}
      >
        {null}
      </RightPanelTabs>,
    );

    expect(await pressModT()).toBe(true);
    const menu = page.getByRole("menu");
    await expect.element(menu).toBeVisible();
    await vi.waitFor(() => {
      expect(menu.element().contains(document.activeElement)).toBe(true);
    });

    expect(await pressModT()).toBe(true);
    await expect.element(menu).toBeVisible();
    await vi.waitFor(() => {
      expect(menu.element().contains(document.activeElement)).toBe(true);
    });

    await userEvent.keyboard("f");
    await vi.waitFor(() => {
      expect(onAddFiles).toHaveBeenCalledTimes(1);
    });
    await expect.element(menu).not.toBeInTheDocument();
  });
});

describe("preview file tab context menu", () => {
  it("offers Keep open on preview file tabs and omits it on kept file tabs", async () => {
    showContextMenu.mockReset();
    const previewFile: RightPanelSurface = {
      id: "file:src/preview.ts",
      kind: "file",
      relativePath: "src/preview.ts",
      revealLine: null,
      revealRequestId: 1,
      tabMode: "preview",
    };
    const keptFile: RightPanelSurface = {
      id: "file:src/kept.ts",
      kind: "file",
      relativePath: "src/kept.ts",
      revealLine: null,
      revealRequestId: 2,
    };
    const onKeepFile = vi.fn();
    await using screen = await render(
      <RightPanelTabs
        {...(panel(previewFile).props as RightPanelTabsProps)}
        surfaces={[previewFile, keptFile]}
        activeSurfaceId={previewFile.id}
        onKeepFile={onKeepFile}
      >
        {null}
      </RightPanelTabs>,
    );

    showContextMenu.mockResolvedValueOnce("keep-open");
    await act(async () => {
      screen
        .getByRole("button", { name: "preview.ts" })
        .element()
        .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    });
    await vi.waitFor(() => {
      expect(onKeepFile).toHaveBeenCalledWith("src/preview.ts");
    });
    const previewItems = showContextMenu.mock.calls[0]?.[0] as Array<{ id: string; label: string }>;
    expect(previewItems).toContainEqual({ id: "keep-open", label: "Keep open" });

    showContextMenu.mockResolvedValueOnce(null);
    await act(async () => {
      screen
        .getByRole("button", { name: "kept.ts" })
        .element()
        .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    });
    await vi.waitFor(() => {
      expect(showContextMenu).toHaveBeenCalledTimes(2);
    });
    const keptItems = showContextMenu.mock.calls[1]?.[0] as Array<{ id: string; label: string }>;
    expect(keptItems.some((item) => item.id === "keep-open")).toBe(false);
  });
});

describe("side chat tab", () => {
  it("lays a right-to-left title out right to left in its tooltip", async () => {
    const sideChat: RightPanelSurface = {
      id: "thread:side-chat-1",
      kind: "thread",
      threadId: ThreadId.make("side-chat-1"),
    };
    await using screen = await render(panel(sideChat, [sideChat, DIFF_SURFACE]));
    await screen.getByText(SIDE_CHAT_TITLE, { exact: true }).hover();
    await vi.waitFor(() => {
      expect(page.getByText(SIDE_CHAT_TITLE, { exact: true }).all()).toHaveLength(2);
    });
    const tooltipTitle = page.getByText(SIDE_CHAT_TITLE, { exact: true }).last();
    await expect.element(tooltipTitle).toBeVisible();
    expect(tooltipTitle.element().closest("button")).toBeNull();
    expect(tooltipTitle.element().getAttribute("dir")).toBe("rtl");
  });
});
