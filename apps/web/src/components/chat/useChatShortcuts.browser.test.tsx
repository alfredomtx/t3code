import type { KeybindingCommand, ResolvedKeybindingsConfig } from "@t3tools/contracts";
import { useEffect, useRef, useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { compileResolvedKeybindingsConfig } from "@t3tools/shared/keybindings";
import { dismissContextMenu, showContextMenuFallback } from "~/contextMenuFallback";
import { isPreviewFocused } from "~/lib/previewFocus";
import { surfaceShortcutKey } from "~/lib/surfaceShortcutKey";
import { act, render } from "../../../test/render";
import type { ChatComposerHandle } from "./ChatComposer";
import { COMPOSER_CONTEXT_CLIPBOARD_MIME } from "@t3tools/shared/composerContextClipboard";
import { MessageCopyButton } from "./MessageCopyButton";
import { anchoredToastManager } from "../ui/toast";
import { useChatShortcuts } from "./useChatShortcuts";

const shortcutContext = {
  terminalFocus: false,
  terminalOpen: false,
  previewFocus: false,
  previewOpen: false,
  isWeb: true,
  isDesktop: false,
  modelPickerOpen: false,
};

const focusOnMount = (element: HTMLElement | null) => element?.focus();

const ctrl = (key: string, command: KeybindingCommand, shiftKey = false) => ({
  command,
  shortcut: { key, metaKey: false, ctrlKey: true, shiftKey, altKey: false, modKey: false },
});

// Stands in for the right panel's launcher, which needs the whole app around it. Like the
// real one it takes focus, advertises its letters in `data-surface-launcher-keys`, and
// claims one from its own window capture listener unless the key was already handled.
function Launcher(props: { keys: string; received: string[] }) {
  useEffect(() => {
    const claim = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const key = surfaceShortcutKey(event);
      if (key === null || !props.keys.toLowerCase().includes(key)) return;
      event.preventDefault();
      props.received.push(event.key);
    };
    window.addEventListener("keydown", claim, true);
    return () => window.removeEventListener("keydown", claim, true);
  }, [props.keys, props.received]);
  return (
    <div
      ref={focusOnMount}
      tabIndex={0}
      aria-label="Open a surface"
      data-surface-launcher-keys={props.keys}
    />
  );
}

// The chat's shortcut listener registers when the chat mounts, so a launcher that opens
// later registers after it. Tests mount the chat first and add the launcher by rerendering.
function Chat(props: {
  composerKeys: string[];
  launcher?: { keys: string; received: string[] };
  finds?: string[];
  scriptKeybindings?: ResolvedKeybindingsConfig;
  scriptsRan?: string[];
}) {
  useChatShortcuts({
    enabled: true,
    getTimelineScrollableNode: () => null,
    keybindings: [ctrl("f", "chat.find")],
    scriptKeybindings: props.scriptKeybindings ?? [],
    getShortcutContext: () => shortcutContext,
    threadFindActive: false,
    // Type-to-focus only calls insertTextAtEnd, so the stand-in composer implements just that.
    composerRef: {
      current: {
        insertTextAtEnd: (key: string) => {
          props.composerKeys.push(key);
          return true;
        },
      } as Partial<ChatComposerHandle> as ChatComposerHandle,
    },
    branchToolbarRef: { current: null },
    closeThreadFind: () => {},
    commands: { "chat.find": () => void props.finds?.push("main") },
    fallback: (command) =>
      props.scriptsRan ? () => void props.scriptsRan?.push(command) : undefined,
  });
  return props.launcher ? <Launcher {...props.launcher} /> : null;
}

// router: false because the chat shortcuts and the launcher stand-in never navigate.
const options = { router: false } as const;

it("leaves the launcher's letters to the launcher, in either case", async () => {
  const composerKeys: string[] = [];
  const received: string[] = [];
  await using screen = await render(<Chat composerKeys={composerKeys} />, options);
  await screen.rerender(<Chat composerKeys={composerKeys} launcher={{ keys: "BT", received }} />);

  await userEvent.keyboard("tT");

  expect(received).toEqual(["t", "T"]);
  expect(composerKeys).toEqual([]);
});

it("still types other letters into the composer while the launcher is open", async () => {
  const composerKeys: string[] = [];
  const received: string[] = [];
  await using screen = await render(<Chat composerKeys={composerKeys} />, options);
  await screen.rerender(<Chat composerKeys={composerKeys} launcher={{ keys: "BT", received }} />);

  await userEvent.keyboard("a");

  expect(composerKeys).toEqual(["a"]);
  expect(received).toEqual([]);
});

const altV = { key: "√", code: "KeyV", altKey: true, bubbles: true, cancelable: true };

function HoverChat({
  conflict = false,
  available = true,
  detached = false,
  context = false,
}: {
  conflict?: boolean;
  available?: boolean;
  detached?: boolean;
  context?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  useChatShortcuts({
    enabled: true,
    getTimelineScrollableNode: () => (available ? root.current : null),
    keybindings: conflict
      ? [
          {
            command: "chat.find",
            shortcut: {
              key: "v",
              altKey: true,
              ctrlKey: false,
              metaKey: false,
              shiftKey: false,
              modKey: false,
            },
          },
        ]
      : [],
    scriptKeybindings: [],
    getShortcutContext: () => shortcutContext,
    threadFindActive: false,
    composerRef: { current: null },
    branchToolbarRef: { current: null },
    closeThreadFind: () => {},
    commands: { "chat.find": () => false },
    fallback: () => undefined,
  });
  return (
    <div data-chat-column>
      <form>
        <div
          data-testid="composer-editor"
          aria-label="Composer"
          contentEditable
          suppressContentEditableWarning
        />
      </form>
      <input aria-label="Other input" />
      <div ref={root}>
        <div data-timeline-row-kind="message" data-message-id="a" style={{ padding: 20 }}>
          <span data-testid="body-a">Message A</span>
          {!detached && (
            <MessageCopyButton
              primaryMessage
              text="Message A payload"
              variant="ghost"
              {...(context
                ? { extraFlavors: { [COMPOSER_CONTEXT_CLIPBOARD_MIME]: "context-fragment" } }
                : {})}
            />
          )}
          <MessageCopyButton text="prompt-link" label="Copy prompt link" />
        </div>
        <div data-timeline-row-kind="message" data-message-id="b" style={{ padding: 20 }}>
          <span data-testid="body-b">Message B</span>
          <MessageCopyButton primaryMessage text="Message B payload" variant="ghost" />
        </div>
        {detached && (
          <div data-timeline-row-kind="assistant-meta" data-message-id="a">
            <MessageCopyButton primaryMessage text="Message A payload" variant="ghost" />
          </div>
        )}
      </div>
    </div>
  );
}

function pointAt(element: Element) {
  const rect = element.getBoundingClientRect();
  window.dispatchEvent(
    new PointerEvent("pointermove", {
      clientX: rect.x + rect.width / 2,
      clientY: rect.y + rect.height / 2,
      pointerType: "mouse",
    }),
  );
}

function pressCopy(target: Element, overrides: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { ...altV, ...overrides });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

it.each([false, true])(
  "copies the exact primary action with composer focus, detached=%s",
  async (detached) => {
    await using screen = await render(<HoverChat detached={detached} />, options);
    using write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    using _toast = vi.spyOn(anchoredToastManager, "add").mockReturnValue("copy-test");
    const editor = screen.getByLabelText("Composer").element();
    if (!(editor instanceof HTMLElement)) throw new Error("Composer is missing");
    editor.focus();
    pointAt(screen.getByTestId("body-a").element());
    await act(() => {
      expect(pressCopy(editor)).toBe(true);
    });
    await vi.waitFor(() => expect(write).toHaveBeenCalledExactlyOnceWith("Message A payload"));
    const primary = screen.container.querySelector("[data-message-primary-copy]");
    const copied = detached
      ? screen.container.querySelector('[data-timeline-row-kind="assistant-meta"] button')
      : primary;
    expect(copied).toBeInstanceOf(HTMLButtonElement);
    expect(copied?.hasAttribute("disabled")).toBe(true);
    expect(_toast).not.toHaveBeenCalled();
    expect(pressCopy(editor)).toBe(false);
    expect(write).toHaveBeenCalledTimes(1);
  },
);

it("yields to a configured command even when its handler declines", async () => {
  await using screen = await render(<HoverChat conflict />, options);
  using write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  const editor = screen.getByLabelText("Composer").element();
  pointAt(screen.getByTestId("body-a").element());
  expect(pressCopy(editor)).toBe(false);
  expect(write).not.toHaveBeenCalled();
});

it.each(["svg", "svg path"])(
  "copies once when the pointer hits the primary Copy %s",
  async (selector) => {
    await using screen = await render(<HoverChat />, options);
    using write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    using _toast = vi.spyOn(anchoredToastManager, "add").mockReturnValue("copy-test");
    const icon = screen.container.querySelector(`[data-message-primary-copy] ${selector}`);
    if (!icon) throw new Error("Copy icon is missing");
    expect(icon.closest("svg")?.getAttribute("aria-hidden")).toBe("true");
    using _hit = vi.spyOn(document, "elementFromPoint").mockReturnValue(icon);
    pointAt(icon);
    await act(() => {
      expect(pressCopy(screen.getByLabelText("Composer").element())).toBe(true);
    });
    await vi.waitFor(() => expect(write).toHaveBeenCalledExactlyOnceWith("Message A payload"));
    expect(pressCopy(screen.getByLabelText("Composer").element())).toBe(false);
    expect(write).toHaveBeenCalledTimes(1);
  },
);

it.each([
  { owner: "row", attribute: "aria-hidden" },
  { owner: "row", attribute: "inert" },
  { owner: "root", attribute: "aria-hidden" },
  { owner: "root", attribute: "inert" },
  { owner: "button", attribute: "aria-hidden" },
  { owner: "button", attribute: "inert" },
] as const)("rejects a protected Copy owner %j", async ({ owner, attribute }) => {
  await using screen = await render(<HoverChat detached />, options);
  using write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  const body = screen.getByTestId("body-a").element();
  const row = body.closest("[data-timeline-row-kind]");
  const protectedOwner = {
    row,
    root: row?.parentElement,
    button: screen.container.querySelector('[data-timeline-row-kind="assistant-meta"] button'),
  }[owner];
  if (!protectedOwner) throw new Error("Copy owner is missing");
  protectedOwner.setAttribute(attribute, "true");
  using _hit = vi.spyOn(document, "elementFromPoint").mockReturnValue(body);
  pointAt(body);
  expect(pressCopy(screen.getByLabelText("Composer").element())).toBe(false);
  expect(write).not.toHaveBeenCalled();
});

it("does not intercept unavailable, covered, or unrelated editable targets", async () => {
  await using screen = await render(<HoverChat available={false} />, options);
  using write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  const editor = screen.getByLabelText("Composer").element();
  pointAt(screen.getByTestId("body-a").element());
  expect(pressCopy(editor)).toBe(false);
  await screen.rerender(<HoverChat />);
  const input = screen.getByLabelText("Other input").element();
  if (!(input instanceof HTMLInputElement)) throw new Error("Input is missing");
  input.focus();
  expect(pressCopy(input)).toBe(false);
  input.blur();
  const body = screen.getByTestId("body-a").element();
  pointAt(body);
  const cover = document.createElement("div");
  cover.style.cssText = "position:fixed;inset:0;z-index:99999";
  document.body.append(cover);
  using _overlay = { [Symbol.dispose]: () => cover.remove() };
  expect(pressCopy(editor)).toBe(false);
  expect(write).not.toHaveBeenCalled();
});

it.each([
  { repeat: true },
  { isComposing: true },
  { keyCode: 229 },
  { shiftKey: true },
  { ctrlKey: true },
  { metaKey: true },
])("does not intercept unsafe key variants %j", async (overrides) => {
  await using screen = await render(<HoverChat />, options);
  using write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  pointAt(screen.getByTestId("body-a").element());
  expect(pressCopy(screen.getByLabelText("Composer").element(), overrides)).toBe(false);
  expect(write).not.toHaveBeenCalled();
});

it("re-hit-tests the latest coordinates after rows move under a stationary pointer", async () => {
  await using screen = await render(<HoverChat />, options);
  using write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  using _toast = vi.spyOn(anchoredToastManager, "add").mockReturnValue("copy-test");
  const first = screen.getByTestId("body-a").element().closest("[data-timeline-row-kind]");
  const second = screen.getByTestId("body-b").element().closest("[data-timeline-row-kind]");
  if (!first || !second) throw new Error("Rows are missing");
  pointAt(screen.getByTestId("body-a").element());
  first.before(second);
  await act(() => {
    expect(pressCopy(screen.getByLabelText("Composer").element())).toBe(true);
  });
  await vi.waitFor(() => expect(write).toHaveBeenCalledExactlyOnceWith("Message B payload"));
});

it("uses the primary button's context MIME and HTML clipboard payload", async () => {
  await using screen = await render(<HoverChat context />, options);
  using write = vi.spyOn(navigator.clipboard, "write").mockResolvedValue();
  using plain = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  using _toast = vi.spyOn(anchoredToastManager, "add").mockReturnValue("copy-test");
  pointAt(screen.getByTestId("body-a").element());
  await act(() => {
    expect(pressCopy(screen.getByLabelText("Composer").element())).toBe(true);
  });
  await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1));
  const item = write.mock.calls[0]?.[0][0];
  if (!item) throw new Error("Clipboard item is missing");
  expect(await (await item.getType("text/plain")).text()).toBe("Message A payload");
  expect(await (await item.getType(COMPOSER_CONTEXT_CLIPBOARD_MIME)).text()).toBe(
    "context-fragment",
  );
  expect(await (await item.getType("text/html")).text()).toContain("Message A payload");
  expect(plain).not.toHaveBeenCalled();
});

it("leaves AltGraph, prevented events, and missing pointer targets untouched", async () => {
  await using screen = await render(<HoverChat />, options);
  using write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  const editor = screen.getByLabelText("Composer").element();
  expect(pressCopy(editor)).toBe(false);
  pointAt(screen.getByTestId("body-a").element());
  const altGraph = new KeyboardEvent("keydown", altV);
  using _modifier = vi.spyOn(altGraph, "getModifierState").mockReturnValue(true);
  editor.dispatchEvent(altGraph);
  expect(altGraph.defaultPrevented).toBe(false);
  const prevented = new KeyboardEvent("keydown", altV);
  prevented.preventDefault();
  editor.dispatchEvent(prevented);
  expect(write).not.toHaveBeenCalled();
});

it("leaves a non-Latin launcher letter to the launcher by its physical key", async () => {
  const composerKeys: string[] = [];
  const received: string[] = [];
  await using screen = await render(<Chat composerKeys={composerKeys} />, options);
  await screen.rerender(<Chat composerKeys={composerKeys} launcher={{ keys: "BT", received }} />);

  // Playwright cannot press a key its US layout lacks, so send what a Ukrainian T key sends.
  const event = new KeyboardEvent("keydown", {
    key: "\u0435",
    code: "KeyT",
    bubbles: true,
    cancelable: true,
  });
  (document.activeElement ?? document.body).dispatchEvent(event);

  expect(composerKeys).toEqual([]);
  expect(received).toEqual(["\u0435"]);
});

it.each([
  { key: "b", code: "KeyN", composer: [], launcher: ["b"] },
  { key: "x", code: "KeyB", composer: ["x"], launcher: [] },
  { key: "è", code: "KeyT", composer: ["è"], launcher: [] },
])("routes $key on $code by the typed letter", async ({ key, code, composer, launcher }) => {
  const composerKeys: string[] = [];
  const received: string[] = [];
  await using screen = await render(<Chat composerKeys={composerKeys} />, options);
  await screen.rerender(<Chat composerKeys={composerKeys} launcher={{ keys: "BT", received }} />);

  const event = new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true });
  (document.activeElement ?? document.body).dispatchEvent(event);

  expect(composerKeys).toEqual(composer);
  expect(received).toEqual(launcher);
});

function UnavailableTerminalCommand({
  command,
  owner,
}: {
  command: KeybindingCommand;
  owner: "drawer" | "right-panel" | null;
}) {
  useChatShortcuts({
    enabled: true,
    keybindings: compileResolvedKeybindingsConfig([
      { key: command === "terminal.previous" ? "cmd+shift+[" : "cmd+shift+]", command },
    ]),
    scriptKeybindings: [],
    getShortcutContext: () => ({ ...shortcutContext, terminalFocus: owner !== null }),
    threadFindActive: false,
    composerRef: { current: null },
    branchToolbarRef: { current: null },
    getTimelineScrollableNode: () => null,
    closeThreadFind: () => {},
    commands: { [command]: () => false },
    fallback: () => undefined,
  });
  return (
    <div data-terminal-owner={owner ?? undefined}>
      <input ref={focusOnMount} />
    </div>
  );
}

it.each([
  ["terminal.previous", "drawer", true],
  ["terminal.next", "drawer", true],
  ["terminal.new", "drawer", false],
  ["terminal.previous", "right-panel", true],
  ["terminal.next", "right-panel", true],
  ["terminal.previous", null, false],
  ["terminal.next", null, false],
] as const)("handles unavailable %s with focus owner %s", async (command, owner, prevented) => {
  await using screen = await render(
    <UnavailableTerminalCommand command={command} owner={owner} />,
    options,
  );
  const input = screen.container.querySelector("input")!;
  const received: string[] = [];
  input.addEventListener("keydown", (event) => received.push(event.key));
  const previous = command === "terminal.previous";
  const key = previous ? "{" : "}";
  const event = new KeyboardEvent("keydown", {
    key,
    code: previous ? "BracketLeft" : "BracketRight",
    shiftKey: true,
    metaKey: true,
    bubbles: true,
    cancelable: true,
  });
  input.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(prevented);
  expect(received).toEqual(prevented ? [] : [key]);
});

const sideChatKeybindings: ResolvedKeybindingsConfig = [
  ctrl("m", "modelPicker.toggle", true),
  ctrl("x", "thread.stop", true),
  // The default find rule, with ctrl for mod so it matches on every platform.
  ...compileResolvedKeybindingsConfig([
    { key: "ctrl+f", command: "chat.find", when: "!terminalFocus && !previewFocus" },
  ]),
];

// A side chat in the main chat's right panel: no window listeners, only its pane's find and its
// composer's own chords. Passing `findCloses` opens its find.
function SideChat(props: {
  toggles: string[];
  stops: string[];
  finds?: string[];
  findCloses?: string[];
}) {
  const [composerElement, setComposerElement] = useState<HTMLDivElement | null>(null);
  useChatShortcuts({
    enabled: false,
    embedded: true,
    getTimelineScrollableNode: () => null,
    composerElement,
    keybindings: sideChatKeybindings,
    scriptKeybindings: [],
    getShortcutContext: () => ({ ...shortcutContext, previewFocus: isPreviewFocused() }),
    threadFindActive: props.findCloses !== undefined,
    composerRef: {
      current: {
        toggleModelPicker: () => props.toggles.push("model"),
      } as Partial<ChatComposerHandle> as ChatComposerHandle,
    },
    branchToolbarRef: { current: null },
    closeThreadFind: () => void props.findCloses?.push("side"),
    commands: {
      "thread.stop": () => void props.stops.push("stop"),
      "chat.find": () => void props.finds?.push("side"),
    },
    fallback: () => undefined,
  });
  return (
    <>
      <div data-preview-panel-mode="inline">
        <div data-side-chat-pane>
          <input aria-label="Side chat find" />
          <div tabIndex={0} aria-label="Side chat timeline">
            Conversation
          </div>
          <div ref={setComposerElement}>
            <textarea aria-label="Side chat composer" />
          </div>
        </div>
      </div>
      <textarea aria-label="Main composer" />
    </>
  );
}

it("runs a side chat's composer chords only from its composer, and never thread commands", async () => {
  const toggles: string[] = [];
  const stops: string[] = [];
  await using screen = await render(<SideChat toggles={toggles} stops={stops} />, options);

  await userEvent.click(screen.getByLabelText("Side chat composer"));
  await userEvent.keyboard("{Control>}{Shift>}MX{/Shift}{/Control}");
  await userEvent.click(screen.getByLabelText("Main composer"));
  await userEvent.keyboard("{Control>}{Shift>}M{/Shift}{/Control}");

  expect(toggles).toEqual(["model"]);
  expect(stops).toEqual([]);
});

it("opens the side chat's own find for mod+F anywhere in its pane, not the main chat's", async () => {
  const finds: string[] = [];
  await using screen = await render(
    <>
      <Chat composerKeys={[]} finds={finds} />
      <SideChat toggles={[]} stops={[]} finds={finds} />
    </>,
    options,
  );

  await userEvent.click(screen.getByLabelText("Side chat composer"));
  await userEvent.keyboard("{Control>}f{/Control}");
  await userEvent.click(screen.getByLabelText("Side chat timeline"));
  await userEvent.keyboard("{Control>}f{/Control}");

  expect(finds).toEqual(["side", "side"]);
});

it("closes the side chat's find for Escape in its find input and elsewhere in its pane", async () => {
  const findCloses: string[] = [];
  await using screen = await render(
    <SideChat toggles={[]} stops={[]} findCloses={findCloses} />,
    options,
  );
  // Stands in for the narrow right panel sheet, which also closes on an Escape that reaches it.
  const sheetEscapes: string[] = [];
  const onSheetKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") sheetEscapes.push("sheet");
  };
  document.addEventListener("keydown", onSheetKeyDown);
  using _sheet = {
    [Symbol.dispose]: () => document.removeEventListener("keydown", onSheetKeyDown),
  };

  await userEvent.click(screen.getByLabelText("Side chat find"));
  await userEvent.keyboard("{Escape}");
  await userEvent.click(screen.getByLabelText("Side chat timeline"));
  await userEvent.keyboard("{Escape}");

  expect(findCloses).toEqual(["side", "side"]);
  expect(sheetEscapes).toEqual([]);
});

const ctrlAlt = (key: string, command: KeybindingCommand) => ({
  command,
  shortcut: { key, metaKey: false, ctrlKey: true, shiftKey: false, altKey: true, modKey: false },
});

// The main chat's window listener while focus sits in a side chat pane in its right panel.
function ChatWithSideChatPane(props: { ran: string[] }) {
  useChatShortcuts({
    enabled: true,
    getTimelineScrollableNode: () => null,
    keybindings: [
      ctrlAlt("b", "rightPanel.toggle"),
      ctrlAlt("k", "rightPanel.close"),
      ctrl("x", "thread.stop", true),
    ],
    scriptKeybindings: [],
    getShortcutContext: () => shortcutContext,
    threadFindActive: false,
    composerRef: {
      current: {
        insertTextAtEnd: (key: string) => {
          props.ran.push(`typed ${key}`);
          return true;
        },
      } as Partial<ChatComposerHandle> as ChatComposerHandle,
    },
    branchToolbarRef: { current: null },
    closeThreadFind: () => {},
    commands: {
      "rightPanel.toggle": () => void props.ran.push("toggle"),
      "rightPanel.close": () => void props.ran.push("close"),
      "thread.stop": () => void props.ran.push("stop"),
    },
    fallback: () => undefined,
  });
  return (
    <div data-side-chat-pane>
      <div role="region" aria-label="Conversation" tabIndex={0}>
        A side chat message
      </div>
      <textarea aria-label="Message Side chat" />
    </div>
  );
}

it("runs right panel commands from inside a side chat pane, but not thread commands", async () => {
  const ran: string[] = [];
  await using screen = await render(<ChatWithSideChatPane ran={ran} />, options);

  await userEvent.click(screen.getByLabelText("Message Side chat"));
  await userEvent.keyboard("{Control>}{Alt>}BK{/Alt}{/Control}");
  await userEvent.keyboard("{Control>}{Shift>}X{/Shift}{/Control}");
  await userEvent.click(screen.getByRole("region", { name: "Conversation" }));
  await userEvent.keyboard("{Control>}{Alt>}B{/Alt}{/Control}");
  await userEvent.keyboard("q");

  expect(ran).toEqual(["toggle", "close", "toggle"]);
});

it("leaves the right panel alone while a context menu has focus", async () => {
  const ran: string[] = [];
  await using _screen = await render(<ChatWithSideChatPane ran={ran} />, options);
  const menu = showContextMenuFallback([{ id: "close", label: "Close" }]);
  try {
    const menuElement = page.getByRole("menu", { name: "Context menu" });
    await expect.element(menuElement).toBeVisible();
    await vi.waitFor(() =>
      expect(menuElement.element().contains(document.activeElement)).toBe(true),
    );
    await userEvent.keyboard("{Control>}{Alt>}BK{/Alt}{/Control}");
    await userEvent.keyboard("{Control>}{Shift>}X{/Shift}{/Control}");
    expect(ran).toEqual(["stop"]);
  } finally {
    dismissContextMenu();
    await menu;
  }
});

it.each(["video", "audio"] as const)(
  "leaves keys to a focused %s player with controls",
  async (media) => {
    const composerKeys: string[] = [];
    await using _screen = await render(
      <>
        <Chat composerKeys={composerKeys} />
        {media === "video" ? (
          <video ref={focusOnMount} controls />
        ) : (
          <audio ref={focusOnMount} controls />
        )}
      </>,
      options,
    );

    await userEvent.keyboard(" m");
    expect(composerKeys).toEqual([]);

    (document.activeElement as HTMLElement).blur();
    await userEvent.keyboard("a");
    expect(composerKeys).toEqual(["a"]);
  },
);

it("leaves keys alone while a fallback context menu is open", async () => {
  const composerKeys: string[] = [];
  await using screen = await render(
    <>
      <Chat composerKeys={composerKeys} />
      <div ref={focusOnMount} role="menu" data-context-menu="true" tabIndex={-1} />
    </>,
    options,
  );

  await userEvent.keyboard("a");
  expect(composerKeys).toEqual([]);

  await screen.rerender(<Chat composerKeys={composerKeys} />);
  await userEvent.keyboard("a");
  expect(composerKeys).toEqual(["a"]);
});

it("leaves project-script shortcuts alone inside a keybinding capture field", async () => {
  const scriptsRan: string[] = [];
  const prevented: boolean[] = [];
  await using screen = await render(
    <>
      <Chat
        composerKeys={[]}
        scriptKeybindings={[ctrl("y", "script.build.run", true)]}
        scriptsRan={scriptsRan}
      />
      <input
        ref={focusOnMount}
        aria-label="Keybinding"
        data-keybinding-capture=""
        readOnly
        onKeyDown={(event) => {
          if (event.key.toLowerCase() === "y") prevented.push(event.defaultPrevented);
        }}
      />
      <button type="button">Outside</button>
    </>,
    options,
  );

  await userEvent.keyboard("{Control>}{Shift>}Y{/Shift}{/Control}");
  expect(scriptsRan).toEqual([]);
  expect(prevented).toEqual([false]);

  await userEvent.click(screen.getByRole("button", { name: "Outside" }));
  await userEvent.keyboard("{Control>}{Shift>}Y{/Shift}{/Control}");
  expect(scriptsRan).toEqual(["script.build.run"]);
});
