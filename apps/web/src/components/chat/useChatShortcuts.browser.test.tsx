import { vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { dismissContextMenu, showContextMenuFallback } from "~/contextMenuFallback";
import { Popover, PopoverPopup } from "../ui/popover";
import {
  EnvironmentId,
  MessageId,
  ThreadId,
  type KeybindingCommand,
  type ResolvedKeybindingsConfig,
} from "@t3tools/contracts";
import { Schema } from "@tiptap/pm/model";
import { EditorState } from "@tiptap/pm/state";
import { EditorView } from "@tiptap/pm/view";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import {
  compileResolvedKeybindingsConfig,
  DEFAULT_RESOLVED_KEYBINDINGS,
} from "@t3tools/shared/keybindings";
import { isEditableFocused } from "~/lib/editableFocus";
import { isElementOfAnyWindow, OwnerWindowContext } from "~/lib/ownerWindow";
import { isPreviewFocused } from "~/lib/previewFocus";
import { surfaceShortcutKey } from "~/lib/surfaceShortcutKey";
import { act, render } from "../../../test/render";
import { RightPanelSheet } from "../RightPanelSheet";

import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import type { BranchToolbarHandle } from "../BranchToolbar";
import type { ChatComposerHandle } from "./ChatComposer";
import { COMPOSER_CONTEXT_CLIPBOARD_MIME } from "@t3tools/shared/composerContextClipboard";
import { MessageCopyButton } from "./MessageCopyButton";
import { anchoredToastManager } from "../ui/toast";
import { composerFloatingLayerProps } from "./composerEventScope";
import { ComposerStashMenu } from "./ComposerStashMenu";
import { ThreadFindBar } from "./ThreadFindBar";
import { useAssistantCitationTarget } from "./useAssistantCitationTarget";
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

const stopBindings = DEFAULT_RESOLVED_KEYBINDINGS.filter(
  (binding) => binding.command === "thread.stop",
);

// The chat's shortcut listener registers when the chat mounts, so a launcher that opens
// later registers after it. Tests mount the chat first and add the launcher by rerendering.
function Chat(props: {
  disabled?: boolean;
  composerKeys: string[];
  launcher?: { keys: string; received: string[] };
  finds?: string[];
  toggles?: string[];
  stops?: string[];
  findCloses?: string[];
  scriptKeybindings?: ResolvedKeybindingsConfig;
  scriptsRan?: string[];
  queued?: string[];
  contextReads?: string[];
  copied?: string[];
}) {
  useChatShortcuts({
    enabled: !props.disabled,
    getTimelineScrollableNode: () => null,
    keybindings: [
      ...stopBindings,
      ctrl("f", "chat.find"),
      ctrl("m", "modelPicker.toggle", true),
      ctrl("x", "thread.stop", true),
      ctrl("u", "usage.cost"),
      ctrl("c", "thread.copyReference", true),
      ...compileResolvedKeybindingsConfig([
        { key: "ctrl+shift+enter", command: "thread.steerQueuedMessage" },
        { key: "alt+arrowup", command: "thread.editQueuedMessage" },
      ]),
    ],
    scriptKeybindings: props.scriptKeybindings ?? [],
    getShortcutContext: (target) => {
      props.contextReads?.push("read");
      const composer =
        isElementOfAnyWindow(target) &&
        (target.tagName === "TEXTAREA" || target.classList.contains("ProseMirror"));
      return {
        ...shortcutContext,
        composerFocus: composer,
        composerEmpty: composer && ("value" in target ? !target.value : !target.textContent),
      };
    },
    threadFindActive: props.findCloses !== undefined,
    // The stand-in composer implements only the methods these shortcut tests invoke.
    composerRef: {
      current: {
        insertTextAtEnd: (key: string) => {
          props.composerKeys.push(key);
          return true;
        },
        isModelPickerOpen: () => false,
        toggleModelPicker: () => void props.toggles?.push("main"),
      } as Partial<ChatComposerHandle> as ChatComposerHandle,
    },
    branchToolbarRef: { current: null },
    closeThreadFind: () => void props.findCloses?.push("main"),
    commands: {
      "chat.find": () => void props.finds?.push("main"),
      "thread.copyReference": () => void props.copied?.push("main"),
      "thread.stop": () => void props.stops?.push("main"),
      "thread.steerQueuedMessage": () => void props.queued?.push("main steer"),
      "thread.editQueuedMessage": () => void props.queued?.push("main edit"),
    },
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
  embedded = false,
}: {
  conflict?: boolean;
  available?: boolean;
  detached?: boolean;
  context?: boolean;
  embedded?: boolean;
}) {
  const [composerElement, setComposerElement] = useState<HTMLDivElement | null>(null);
  const root = useRef<HTMLDivElement>(null);
  useChatShortcuts({
    enabled: true,
    getTimelineScrollableNode: () => (available ? root.current : null),
    embedded,
    composerElement,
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
    <div data-chat-column data-side-chat-pane={embedded ? "" : undefined}>
      <form>
        <div
          ref={setComposerElement}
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

it("copies in a thread pop-out but leaves its other inputs alone", async () => {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  try {
    const owner = frame.contentDocument!;
    const view = owner.defaultView!;
    const container = owner.createElement("div");
    owner.body.append(container);
    await using _screen = await render(
      <OwnerWindowContext value={view}>
        <HoverChat />
      </OwnerWindowContext>,
      { ...options, container },
    );
    using write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    using _toast = vi.spyOn(anchoredToastManager, "add").mockReturnValue("copy-test");
    const rect = container.querySelector('[data-testid="body-a"]')!.getBoundingClientRect();
    view.dispatchEvent(
      new view.PointerEvent("pointermove", {
        clientX: rect.x + rect.width / 2,
        clientY: rect.y + rect.height / 2,
        pointerType: "mouse",
      }),
    );

    const other = container.querySelector("input")!;
    other.focus();
    expect(pressCopy(other)).toBe(false);
    expect(write).not.toHaveBeenCalled();

    const editor = container.querySelector<HTMLElement>('[data-testid="composer-editor"]')!;
    editor.focus();
    expect(pressCopy(editor)).toBe(true);
    expect(write).toHaveBeenCalledWith("Message A payload");
  } finally {
    frame.remove();
  }
});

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

it("reads no context for a key bound only to commands it does not run", async () => {
  const contextReads: string[] = [];
  // Like the environment's real config, which is never empty and may bind project scripts.
  const scriptKeybindings = compileResolvedKeybindingsConfig([
    { key: "ctrl+u", command: "usage.cost" },
    { key: "ctrl+r", command: "script.dev.run" },
  ]);
  await using _screen = await render(
    <Chat composerKeys={[]} contextReads={contextReads} scriptKeybindings={scriptKeybindings} />,
    options,
  );

  await userEvent.keyboard("{Control>}u{/Control}");

  expect(contextReads).toEqual([]);
});

const sideChatKeybindings: ResolvedKeybindingsConfig = [
  ...stopBindings,
  ctrl("m", "modelPicker.toggle", true),
  ctrl("x", "thread.stop", true),
  ctrl("c", "thread.copyReference", true),
  // The default find and queue rules, with ctrl for mod so they match on every platform.
  ...compileResolvedKeybindingsConfig([
    { key: "ctrl+f", command: "chat.find", when: "!terminalFocus && !previewFocus" },
    { key: "ctrl+shift+enter", command: "thread.steerQueuedMessage", when: "!terminalFocus" },
    { key: "alt+arrowup", command: "thread.editQueuedMessage", when: "composerFocus" },
  ]),
];

// A side chat in the main chat's right panel: only its pane's find and queue, and its composer's
// own chords. Passing `findCloses` opens its find.
function SideChat(props: {
  toggles: string[];
  stops: string[];
  finds?: string[];
  findCloses?: string[];
  queued?: string[];
  copied?: string[];
}) {
  const [composerElement, setComposerElement] = useState<HTMLDivElement | null>(null);
  useChatShortcuts({
    enabled: false,
    embedded: true,
    getTimelineScrollableNode: () => null,
    composerElement,
    keybindings: sideChatKeybindings,
    scriptKeybindings: [],
    getShortcutContext: (target) => ({
      ...shortcutContext,
      previewFocus: isPreviewFocused(),
      editableFocus: isEditableFocused(target),
      composerEmpty: true,
      composerFocus:
        composerElement?.ownerDocument.activeElement?.getAttribute("aria-label") ===
        "Side chat composer",
    }),
    threadFindActive: props.findCloses !== undefined,
    composerRef: {
      current: {
        isModelPickerOpen: () => false,
        toggleModelPicker: () => props.toggles.push("model"),
      } as Partial<ChatComposerHandle> as ChatComposerHandle,
    },
    branchToolbarRef: { current: null },
    closeThreadFind: () => void props.findCloses?.push("side"),
    commands: {
      "thread.stop": () => void props.stops.push("stop"),
      "thread.copyReference": () => void props.copied?.push("side"),
      "chat.find": () => void props.finds?.push("side"),
      "thread.steerQueuedMessage": () => void props.queued?.push("side steer"),
      "thread.editQueuedMessage": () => void props.queued?.push("side edit"),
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
          <Menu>
            <MenuTrigger>Side chat actions</MenuTrigger>
            <MenuPopup>
              <MenuItem>Copy</MenuItem>
            </MenuPopup>
          </Menu>
          <div ref={setComposerElement}>
            <textarea aria-label="Side chat composer" />
          </div>
        </div>
      </div>
      <textarea aria-label="Main composer" />
    </>
  );
}

it("runs a side chat's composer chords only from its composer, and never thread.stop", async () => {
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

it("stops its own thread from a thread pop-out window", async () => {
  const popoutStops: string[] = [];
  const mainStops: string[] = [];
  function PopOut() {
    const [frame, setFrame] = useState<HTMLIFrameElement | null>(null);
    const view = frame?.contentWindow;
    const [open, setOpen] = useState(true);
    const composerFormRef = useRef<HTMLFormElement>(null);
    return (
      <>
        <Chat composerKeys={[]} stops={mainStops} />
        <iframe title="Pop-out" sandbox="allow-same-origin" ref={setFrame} />
        {view &&
          createPortal(
            <OwnerWindowContext value={view}>
              <form ref={composerFormRef}>
                <Chat composerKeys={[]} stops={popoutStops} />
                <textarea aria-label="Pop-out composer" />
                <input aria-label="Pop-out find" />
              </form>
              {open && (
                <ComposerStashMenu
                  composerFormRef={composerFormRef}
                  entries={[]}
                  stashShortcutLabel={null}
                  onClose={() => setOpen(false)}
                  onRestore={() => {}}
                  onDelete={() => {}}
                />
              )}
            </OwnerWindowContext>,
            view.document.body,
          )}
      </>
    );
  }
  await using screen = await render(<PopOut />, options);

  const frame = screen.getByTitle("Pop-out").element() as HTMLIFrameElement;
  const popout = frame.contentDocument!;
  const composer = popout.querySelector<HTMLElement>("[aria-label='Pop-out composer']")!;
  composer.focus();
  await userEvent.keyboard("{Control>}{Shift>}X{/Shift}{/Control}");

  expect(popoutStops).toEqual(["main"]);

  expect(popout.querySelector("[data-composer-stash-drawer]")).not.toBeNull();
  await userEvent.keyboard("{Escape}");
  expect(popout.querySelector("[data-composer-stash-drawer]")).toBeNull();
  expect(popoutStops).toEqual(["main"]);
  popout.querySelector<HTMLElement>("[aria-label='Pop-out find']")!.focus();
  await userEvent.keyboard("{Escape}");
  expect(popoutStops).toEqual(["main"]);
  composer.focus();
  await userEvent.keyboard("{Escape}");
  expect(popoutStops).toEqual(["main", "main"]);
  expect(mainStops).toEqual([]);
});

it("steers and edits the side chat's own queue from its pane, not the main chat's", async () => {
  const queued: string[] = [];
  await using screen = await render(
    <>
      <Chat composerKeys={[]} queued={queued} />
      <SideChat toggles={[]} stops={[]} queued={queued} />
    </>,
    options,
  );

  await userEvent.click(screen.getByLabelText("Side chat composer"));
  await userEvent.keyboard("{Control>}{Shift>}{Enter}{/Shift}{/Control}");
  await userEvent.keyboard("{Alt>}{ArrowUp}{/Alt}");
  await userEvent.click(screen.getByLabelText("Side chat timeline"));
  await userEvent.keyboard("{Control>}{Shift>}{Enter}{/Shift}{/Control}");

  expect(queued).toEqual(["side steer", "side edit", "side steer"]);
});

function PortalledPopup(props: { label: string; composerLayer?: boolean }) {
  return createPortal(
    <div {...(props.composerLayer ? composerFloatingLayerProps : undefined)}>
      <input aria-label={props.label} />
    </div>,
    document.body,
  );
}

it("routes shortcuts in portalled popups to the chat that opened them", async () => {
  const toggles: string[] = [];
  const finds: string[] = [];
  const stops: string[] = [];
  const findCloses: string[] = [];
  await using screen = await render(
    <>
      <Chat
        composerKeys={[]}
        toggles={toggles}
        finds={finds}
        stops={stops}
        findCloses={findCloses}
      />
      <SideChat toggles={toggles} stops={stops} finds={finds} />
      <PortalledPopup label="Composer popup" composerLayer />
      <PortalledPopup label="Non-composer popup" />
      {createPortal(<span tabIndex={0} data-base-ui-focus-guard="" />, document.body)}
    </>,
    options,
  );

  // Side chat owns portalled composer floating layers across Base UI focus-guard wraps.
  await userEvent.click(screen.getByLabelText("Side chat composer"));
  document.querySelector<HTMLElement>("[data-base-ui-focus-guard]")?.focus();
  await userEvent.click(screen.getByLabelText("Composer popup"));
  await userEvent.keyboard("{Control>}{Shift>}MX{/Shift}f{/Control}{Escape}");
  await vi.waitFor(() => {
    expect(toggles).toEqual(["model"]);
    expect(finds).toEqual(["side"]);
  });

  // Focusing the main chat hands composer popups back to the main chat.
  await userEvent.click(screen.getByLabelText("Main composer"));
  await userEvent.click(screen.getByLabelText("Composer popup"));
  await userEvent.keyboard("{Control>}{Shift>}M{/Shift}f{/Control}");
  await vi.waitFor(() => {
    expect(toggles).toEqual(["model", "main"]);
    expect(finds).toEqual(["side", "main"]);
  });

  // A menu the side chat opened portals out of its pane and keeps its keys from both chats.
  await userEvent.click(screen.getByRole("button", { name: "Side chat actions" }));
  await expect.element(screen.getByRole("menuitem", { name: "Copy" })).toBeVisible();
  await vi.waitFor(() => {
    expect(screen.getByRole("menu").element().contains(document.activeElement)).toBe(true);
  });
  await userEvent.keyboard("{Control>}{Shift>}MX{/Shift}f{/Control}");
  await vi.waitFor(() => {
    expect(toggles).toEqual(["model", "main"]);
    expect(finds).toEqual(["side", "main"]);
  });
  expect(screen.getByRole("menu").element().contains(document.activeElement)).toBe(true);
  await userEvent.keyboard("{Escape}");
  await expect.element(screen.getByRole("menuitem", { name: "Copy" })).not.toBeInTheDocument();

  // Portalled elements that are not popups still route to the main chat.
  await userEvent.click(screen.getByLabelText("Side chat composer"));
  await userEvent.click(screen.getByLabelText("Non-composer popup"));
  await userEvent.keyboard("{Control>}{Shift>}M{/Shift}f{/Control}");
  await vi.waitFor(() => {
    expect(toggles).toEqual(["model", "main", "main"]);
    expect(finds).toEqual(["side", "main", "main"]);
  });

  // Blurring out of the side chat to document.body lets a main shortcut reclaim popup ownership.
  await userEvent.click(screen.getByLabelText("Side chat composer"));
  (document.activeElement as HTMLElement).blur();
  expect(document.activeElement).toBe(document.body);
  await userEvent.keyboard("{Control>}{Shift>}M{/Shift}{/Control}");
  await vi.waitFor(() => {
    expect(toggles).toEqual(["model", "main", "main", "main"]);
  });
  (screen.getByLabelText("Composer popup").element() as HTMLElement).focus();
  await userEvent.keyboard("{Control>}{Shift>}M{/Shift}f{/Control}");
  await vi.waitFor(() => {
    expect(toggles).toEqual(["model", "main", "main", "main", "main"]);
    expect(finds).toEqual(["side", "main", "main", "main"]);
    expect(stops).toEqual([]);
    expect(findCloses).toEqual([]);
  });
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
      ctrlAlt("e", "rightPanel.toggleMaximized"),
      ctrl("j", "terminal.toggle"),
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
      "rightPanel.toggleMaximized": () => void props.ran.push("maximize"),
      "terminal.toggle": () => void props.ran.push("terminal"),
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

it("lets Escape close the narrow right panel instead of stopping the thread", async () => {
  const ran: string[] = [];
  function ChatWithEscapeStop() {
    const [open, setOpen] = useState(true);
    useChatShortcuts({
      enabled: true,
      keybindings: compileResolvedKeybindingsConfig([{ key: "escape", command: "thread.stop" }]),
      getTimelineScrollableNode: () => null,
      scriptKeybindings: [],
      getShortcutContext: () => shortcutContext,
      threadFindActive: false,
      composerRef: { current: null },
      branchToolbarRef: { current: null },
      closeThreadFind: () => {},
      commands: { "thread.stop": () => void ran.push("stop") },
      fallback: () => undefined,
    });
    return (
      <RightPanelSheet
        open={open}
        animationDurationMs={0}
        onClose={() => {
          ran.push("close");
          setOpen(false);
        }}
      >
        <button type="button">Close Files</button>
      </RightPanelSheet>
    );
  }
  await using _screen = await render(<ChatWithEscapeStop />, options);
  const panel = page.getByRole("dialog", { name: "Workspace panel" });
  const closeFiles = panel.getByRole("button", { name: "Close Files" });
  (closeFiles.element() as HTMLElement).focus();
  await expect.element(closeFiles).toHaveFocus();

  await userEvent.keyboard("{Escape}");

  await vi.waitFor(() => expect(ran).toEqual(["close"]));
  await expect.element(panel).not.toBeInTheDocument();

  await userEvent.keyboard("{Escape}");

  await vi.waitFor(() => expect(ran).toEqual(["close", "stop"]));
});

it("closes an open menu when modelPicker.toggle opens and toggles the picker off on a second press", async () => {
  function MenuAndPicker() {
    const [open, setOpen] = useState(false);
    const searchInputRef = useRef<HTMLInputElement | null>(null);
    useChatShortcuts({
      enabled: true,
      keybindings: [ctrl("m", "modelPicker.toggle", true)],
      scriptKeybindings: [],
      getTimelineScrollableNode: () => null,
      getShortcutContext: () => shortcutContext,
      threadFindActive: false,
      composerRef: {
        current: {
          isModelPickerOpen: () => open,
          toggleModelPicker: () => setOpen((wasOpen) => !wasOpen),
        } as Partial<ChatComposerHandle> as ChatComposerHandle,
      },
      branchToolbarRef: { current: null },
      closeThreadFind: () => {},
      commands: {},
      fallback: () => undefined,
    });
    return (
      <>
        <Menu>
          <MenuTrigger>Actions</MenuTrigger>
          <MenuPopup>
            <MenuItem>Rename</MenuItem>
          </MenuPopup>
        </Menu>
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverPopup initialFocus={searchInputRef}>
            <input ref={searchInputRef} placeholder="Search models..." />
          </PopoverPopup>
        </Popover>
      </>
    );
  }

  await using screen = await render(<MenuAndPicker />, options);
  await userEvent.click(screen.getByRole("button", { name: "Actions" }));
  const item = page.getByRole("menuitem", { name: "Rename" });
  await expect.element(item).toBeVisible();

  await userEvent.keyboard("{Control>}{Shift>}M{/Shift}{/Control}");
  const searchInput = page.getByPlaceholder("Search models...");
  await expect.element(item).not.toBeInTheDocument();
  await expect.element(searchInput).toHaveFocus();

  await userEvent.keyboard("{Control>}{Shift>}M{/Shift}{/Control}");
  await expect.element(searchInput).not.toBeInTheDocument();
});

it("runs thread.copyReference for the side chat when focus is inside the side chat pane", async () => {
  const copied: string[] = [];
  await using screen = await render(
    <>
      <Chat composerKeys={[]} copied={copied} />
      <SideChat toggles={[]} stops={[]} copied={copied} />
    </>,
    options,
  );

  await userEvent.click(screen.getByLabelText("Side chat timeline"));
  await userEvent.keyboard("{Control>}{Shift>}C{/Shift}{/Control}");
  await userEvent.click(screen.getByLabelText("Main composer"));
  await userEvent.keyboard("{Control>}{Shift>}C{/Shift}{/Control}");

  expect(copied).toEqual(["side", "main"]);
});

it("runs bare Escape stop only after inner Escape dismissals decline it", async () => {
  const stops: string[] = [];
  const findCloses: string[] = [];
  const props = { composerKeys: [], stops };
  await using screen = await render(
    <>
      <Chat {...props} />
      <button type="button" onKeyDown={(event) => event.preventDefault()}>
        Action
      </button>
    </>,
    options,
  );
  await userEvent.click(screen.getByRole("button", { name: "Action" }));
  await userEvent.keyboard("{Escape}");
  expect(stops).toEqual([]);

  await screen.rerender(<Chat {...props} />);
  window.addEventListener(
    "keydown",
    (event) => {
      event.preventDefault();
      event.stopPropagation();
    },
    { capture: true, once: true },
  );
  await userEvent.keyboard("{Escape}");
  expect(stops).toEqual([]);

  await screen.rerender(
    <>
      <Chat {...props} />
      <div data-composer-stash-drawer="true" />
    </>,
  );
  await userEvent.keyboard("{Escape}");
  expect(stops).toEqual([]);

  await screen.rerender(<Chat {...props} findCloses={findCloses} />);
  await userEvent.keyboard("{Escape}");
  expect(findCloses).toEqual(["main"]);
  expect(stops).toEqual([]);

  await screen.rerender(
    <>
      <Chat {...props} />
      <textarea aria-label="Composer" />
    </>,
  );
  await userEvent.keyboard("{Escape}");
  expect(stops).toEqual(["main"]);
  const composer = screen.getByLabelText("Composer");
  await userEvent.click(composer);
  await userEvent.keyboard("{Escape}");
  expect(stops).toEqual(["main", "main"]);
  await composer.fill("draft");
  await userEvent.keyboard("{Escape}");
  expect(stops).toEqual(["main", "main"]);
});

it("ignores threadFindActive on a disabled shortcut host when checking bare Escape stop", async () => {
  const stops: string[] = [];
  await using _screen = await render(
    <>
      <Chat composerKeys={[]} disabled findCloses={[]} />
      <Chat composerKeys={[]} stops={stops} />
    </>,
    options,
  );
  await userEvent.keyboard("{Escape}");
  expect(stops).toEqual(["main"]);
});

it("consumes bare Escape when dismissing a live citation before stopping the run", async () => {
  const stops: string[] = [];
  const request = {
    key: "k1",
    citation: {
      version: 1,
      environmentId: EnvironmentId.make("env-1"),
      threadId: ThreadId.make("thread-1"),
      messageId: MessageId.make("msg-1"),
      text: "quoted answer",
      start: 0,
      end: 13,
      prefix: "",
      suffix: "",
    },
  } as const;
  function Citation({ active }: { active: boolean }) {
    const { target, positioning, onListLoad } = useAssistantCitationTarget({
      request: active ? request : null,
      phase: active ? { _tag: "ready", rowId: "row-1" } : null,
      viewport: null,
      onManualNavigation: () => {},
    });
    return (
      <>
        <Chat composerKeys={[]} stops={stops} />
        <button type="button" onClick={onListLoad}>
          Load list
        </button>
        <button type="button" onClick={target?.onComplete}>
          {target && !positioning ? "Highlighted" : "Complete citation"}
        </button>
      </>
    );
  }
  await using screen = await render(<Citation active={false} />, options);
  await userEvent.click(screen.getByRole("button", { name: "Load list" }));
  await userEvent.click(screen.getByRole("button", { name: "Complete citation" }));
  await screen.rerender(<Citation active />);
  await userEvent.keyboard("{Enter}");
  const highlight = screen.getByRole("button", { name: "Highlighted" });
  await expect.element(highlight).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(highlight).not.toBeInTheDocument();
  expect(stops).toEqual([]);
  await userEvent.keyboard("{Escape}");
  expect(stops).toEqual(["main"]);
});

it("steps find matches with Mod+G and Mod+Shift+G from the find input", async () => {
  using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
  const steps: number[] = [];
  await using screen = await render(
    <ThreadFindBar
      open
      query="clamp"
      matchCount={4}
      status={null}
      onRetry={() => {}}
      activeIndex={0}
      navigationId={1}
      settled
      focusRequestId={0}
      onQueryChange={() => {}}
      onNext={() => steps.push(1)}
      onPrevious={() => steps.push(-1)}
      onClose={() => {}}
    />,
    options,
  );
  await userEvent.click(screen.getByRole("searchbox", { name: "Find in thread" }));

  await userEvent.keyboard("{Control>}g{/Control}");
  await userEvent.keyboard("{Control>}{Shift>}G{/Shift}{/Control}");

  expect(steps).toEqual([1, -1]);
});

function ChatWithFindBar(props: { branchOpens: string[]; steps: number[] }) {
  useChatShortcuts({
    enabled: true,
    keybindings: [ctrl("g", "composer.branch", true)],
    scriptKeybindings: [],
    getShortcutContext: () => shortcutContext,
    threadFindActive: true,
    getTimelineScrollableNode: () => null,
    composerRef: { current: null },
    branchToolbarRef: {
      // The stand-in branch toolbar implements only the method this test invokes.
      current: {
        openBranchPicker: () => void props.branchOpens.push("open"),
      } as Partial<BranchToolbarHandle> as BranchToolbarHandle,
    },
    closeThreadFind: () => {},
    commands: {},
    fallback: () => undefined,
  });
  return (
    <>
      <textarea aria-label="Composer" />
      <ThreadFindBar
        open
        query="clamp"
        matchCount={4}
        status={null}
        onRetry={() => {}}
        activeIndex={0}
        navigationId={1}
        settled
        focusRequestId={0}
        onQueryChange={() => {}}
        onNext={() => props.steps.push(1)}
        onPrevious={() => props.steps.push(-1)}
        onClose={() => {}}
      />
    </>
  );
}

it("lets the find input take Mod+Shift+G before the branch picker binding", async () => {
  using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
  const branchOpens: string[] = [];
  const steps: number[] = [];
  await using screen = await render(
    <ChatWithFindBar branchOpens={branchOpens} steps={steps} />,
    options,
  );
  await userEvent.click(screen.getByRole("searchbox", { name: "Find in thread" }));
  await userEvent.keyboard("{Control>}{Shift>}G{/Shift}{/Control}");
  expect(steps).toEqual([-1]);
  expect(branchOpens).toEqual([]);

  await userEvent.click(screen.getByRole("button", { name: "Previous match" }));
  steps.length = 0;
  await userEvent.keyboard("{Control>}{Shift>}G{/Shift}{/Control}");
  expect(branchOpens).toEqual(["open"]);

  await userEvent.click(screen.getByRole("textbox", { name: "Composer" }));
  await userEvent.keyboard("{Control>}{Shift>}G{/Shift}{/Control}");
  expect(steps).toEqual([]);
  expect(branchOpens).toEqual(["open", "open"]);
});

// The real composer is a ProseMirror editor that leaves an Escape it does not handle unclaimed.
function ProseMirrorComposer() {
  const mount = (element: HTMLDivElement | null) => {
    if (!element) return;
    const schema = new Schema({
      nodes: {
        doc: { content: "paragraph+" },
        paragraph: { content: "text*", toDOM: () => ["p", 0] },
        text: {},
      },
    });
    const view = new EditorView(element, {
      state: EditorState.create({ schema }),
      attributes: { "aria-label": "Composer" },
      handleDOMEvents: { keydown: (_view, event) => event.key === "Escape" },
    });
    return () => view.destroy();
  };
  return <div ref={mount} />;
}

it("stops the run on bare Escape from an empty ProseMirror composer", async () => {
  const stops: string[] = [];
  // Like clearing a sidebar thread selection, which listens on window before the chat mounts.
  const claim = (event: KeyboardEvent) => event.preventDefault();
  window.addEventListener("keydown", claim, { once: true });
  using _claim = { [Symbol.dispose]: () => window.removeEventListener("keydown", claim) };
  await using screen = await render(
    <>
      <Chat composerKeys={[]} stops={stops} />
      <ProseMirrorComposer />
    </>,
    options,
  );
  await userEvent.click(screen.getByLabelText("Composer"));
  await userEvent.keyboard("{Escape}");
  expect(stops).toEqual([]);
  await userEvent.keyboard("{Escape}");
  expect(stops).toEqual(["main"]);
});
