import { matchesKeybindingShortcut } from "@t3tools/shared/keybindings";
import { isEditableFocused } from "../../lib/editableFocus";
import type { KeybindingCommand, ResolvedKeybindingsConfig } from "@t3tools/contracts";
import { useEffect, useEffectEvent, useRef } from "react";
import { isCommandPaletteOpen } from "../../commandPaletteBus";
import { resolveChatShortcutCommand, type ShortcutMatchContext } from "../../keybindings";
import { isTerminalCloseConfirmPending } from "../../lib/terminalCloseConfirm";
import {
  preventRepeatedTerminalCloseShortcut,
  preventTerminalCloseShortcut,
} from "../../lib/terminalCloseShortcut";
import { getTerminalFocusOwner, type TerminalFocusOwner } from "../../lib/terminalFocus";
import type { ComposerHandleRef } from "../../composerHandleContext";
import { isRightPanelShortcutBlockedByContextMenu } from "../../shortcuts/rightPanelShortcuts";
import type { BranchToolbarHandle } from "../BranchToolbar";
import { isInsideComposerFloatingLayer } from "./composerEventScope";
import {
  shouldTypeToFocusComposer,
  TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR,
} from "./composerFocusRedirect";
import { COMPOSER_SHORTCUT_COMMANDS, composerShortcutCommands } from "./composerShortcuts";

/** Returning false lets the key through, except for cycling while a terminal owns focus. */
export type ChatShortcutHandler = (context: {
  readonly event: KeyboardEvent;
  readonly terminalFocusOwner: TerminalFocusOwner | null;
}) => boolean | void;

export type ChatShortcutCommands = Partial<Record<KeybindingCommand, ChatShortcutHandler>>;

/** Window-level commands the main chat still runs while focus is in its side chat pane. */
const SIDE_CHAT_PANE_COMMANDS: ReadonlySet<KeybindingCommand> = new Set([
  "rightPanel.toggle",
  "rightPanel.close",
  "rightPanel.toggleMaximized",
]);
/** A side chat's own commands, run from anywhere in its pane: its find and its queue. */
const SIDE_CHAT_OWN_COMMANDS: ReadonlySet<KeybindingCommand> = new Set([
  "chat.find",
  "thread.steerQueuedMessage",
  "thread.editQueuedMessage",
]);
// The narrow right panel renders as a sheet-popup, so it must not block closing itself.
const OPEN_LAYER = `:is(${TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR}):not([data-slot="sheet-popup"])`;

// The mobile sidebar is a layer of the app, not a popup a chat opened.
const PORTALLED_POPUP = `${OPEN_LAYER}:not([data-slot="sidebar"])`;

// Popups portal out of the side chat pane, so DOM ancestry cannot name their chat;
// the embedded pane that last took focus or a pointer press owns them instead.
let popupOwner: Element | null = null;
const embeddedPanes = new Set<Element>();

function isInsidePortalledPopup(target: Element): boolean {
  return isInsideComposerFloatingLayer(target) || target.closest(PORTALLED_POPUP) !== null;
}

function trackPopupOwner(target: EventTarget | null) {
  if (!(target instanceof Element) || target.hasAttribute("data-base-ui-focus-guard")) return;
  const pane = target.closest("[data-side-chat-pane]");
  if (pane === null && isInsidePortalledPopup(target)) return;
  popupOwner = pane && embeddedPanes.has(pane) ? pane : null;
}

const onPopupOwnerEvent = (event: Event) => trackPopupOwner(event.target);

/** Whether a key event belongs to a side chat: pressed in its pane or in a popup it opened. */
export function isSideChatShortcutTarget(target: EventTarget | null): boolean {
  return sideChatOwnerFor(target) !== null;
}

/**
 * Whether a side chat's key was pressed in its pane or a composer popup. Its other popups,
 * such as a message menu, keep their keys: neither chat acts on them.
 */
export function isSideChatCommandTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    (target.closest("[data-side-chat-pane]") !== null || isInsideComposerFloatingLayer(target))
  );
}

function sideChatOwnerFor(target: EventTarget | null): Element | null {
  if (!(target instanceof Element)) return null;
  const pane = target.closest("[data-side-chat-pane]");
  if (pane) return pane;
  return popupOwner?.isConnected &&
    isInsidePortalledPopup(target) &&
    popupOwner.closest("[inert]") === null
    ? popupOwner
    : null;
}

interface ChatShortcutsInput {
  readonly enabled: boolean;
  readonly getTimelineScrollableNode: () => HTMLElement | null;
  /**
   * A side chat inside another chat handles its pane's find and queue, composer chords, and
   * the popups it portals out via a capture listener on `window`, while keeping Escape find
   * dismissal on its pane and leaving non-composer window shortcuts to the outer chat.
   */
  readonly embedded?: boolean;
  readonly composerElement?: HTMLElement | null;
  readonly keybindings: ResolvedKeybindingsConfig;
  readonly scriptKeybindings: ResolvedKeybindingsConfig;
  readonly getShortcutContext: (target: EventTarget | null) => ShortcutMatchContext & {
    readonly modelPickerOpen: boolean;
  };
  readonly threadFindActive: boolean;
  /** Takes type-to-focus keys and the composer and branch toolbar chords. */
  readonly composerRef: ComposerHandleRef;
  readonly branchToolbarRef: { readonly current: BranchToolbarHandle | null };
  readonly closeThreadFind: () => void;
  readonly commands: ChatShortcutCommands;
  /** Handles commands not in `commands`, such as project scripts. */
  readonly fallback: (command: KeybindingCommand) => ChatShortcutHandler | undefined;
}

type PointerPoint = { clientX: number; clientY: number };

const MESSAGE_ROW_SELECTOR =
  '[data-timeline-row-kind="message"], [data-timeline-row-kind="assistant-meta"]';
const PROTECTED_COPY_OWNER_SELECTOR =
  '[role="dialog"], [role="application"], iframe, [inert], [aria-hidden="true"]';

function isRendered(element: HTMLElement): boolean {
  return (
    element.isConnected &&
    element.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true }) &&
    !element.closest('[inert], [aria-hidden="true"]')
  );
}

function allowsCopyInputOwner(element: Element | null, column: Element): boolean {
  while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
  if (!element) return true;
  if (element.closest(PROTECTED_COPY_OWNER_SELECTOR)) return false;
  const ownerColumn = element.closest("[data-chat-column]");
  if (ownerColumn && ownerColumn !== column) return false;
  if (!isEditableFocused(element)) return true;
  const editor = element.closest('[data-testid="composer-editor"]');
  return (
    editor !== null &&
    editor.closest("[data-chat-column]") === column &&
    editor.closest("form") !== null
  );
}

function resolveHoveredPrimaryCopy(
  root: HTMLElement,
  pointer: PointerPoint,
): HTMLButtonElement | null {
  if (!isRendered(root)) return null;
  const hit = document.elementFromPoint(pointer.clientX, pointer.clientY);
  if (
    !hit ||
    !root.contains(hit) ||
    hit.closest('[role="dialog"], [role="application"], iframe, [inert]')
  )
    return null;
  const row = hit.closest(MESSAGE_ROW_SELECTOR);
  const messageId = row?.getAttribute("data-message-id");
  if (!(row instanceof HTMLElement) || !root.contains(row) || !messageId || !isRendered(row))
    return null;
  const buttons = Array.from(root.querySelectorAll("[data-message-primary-copy]")).filter(
    (button) => {
      const owner = button.closest(MESSAGE_ROW_SELECTOR);
      return (
        owner?.getAttribute("data-message-id") === messageId &&
        (owner === row || owner?.getAttribute("data-timeline-row-kind") === "assistant-meta")
      );
    },
  );
  const button = buttons.length === 1 ? buttons[0] : null;
  if (
    !(button instanceof HTMLButtonElement) ||
    button.matches(":disabled") ||
    button.getAttribute("aria-disabled") === "true" ||
    !isRendered(button)
  )
    return null;
  return button;
}

/**
 * The chat's window keyboard shortcuts, plus Escape closing thread find.
 * Listeners attach once; the effect events read the latest input, so handlers
 * act on the current render without re-registering on every change.
 */
export function useChatShortcuts(input: ChatShortcutsInput) {
  const pointer = useRef<PointerPoint | null>(null);
  const copyHoveredMessage = useEffectEvent(
    (event: KeyboardEvent, readContext: () => ShortcutMatchContext) => {
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.isComposing ||
        event.keyCode === 229 ||
        event.getModifierState("AltGraph") ||
        !matchesKeybindingShortcut(
          event,
          {
            key: "v",
            altKey: true,
            ctrlKey: false,
            metaKey: false,
            shiftKey: false,
            modKey: false,
          },
          navigator.platform,
        ) ||
        document.querySelector(TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR)
      )
        return;
      const context = readContext();
      if (context.terminalFocus || context.previewFocus || context.modelPickerOpen) return;
      const root = input.getTimelineScrollableNode();
      const column = root?.closest("[data-chat-column]");
      if (
        !root ||
        !column ||
        !pointer.current ||
        !allowsCopyInputOwner(document.activeElement, column) ||
        event
          .composedPath()
          .some((owner) => owner instanceof Element && !allowsCopyInputOwner(owner, column))
      )
        return;
      const button = resolveHoveredPrimaryCopy(root, pointer.current);
      if (!button) return;
      event.preventDefault();
      event.stopPropagation();
      button.click();
    },
  );
  const embedded = input.embedded === true;
  const composerElement = embedded ? (input.composerElement ?? null) : null;
  const handleShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (event.target instanceof Element && event.target.closest("[data-keybinding-capture]")) {
      return;
    }
    const { keybindings } = input;
    if (preventRepeatedTerminalCloseShortcut(event, keybindings)) {
      event.stopPropagation();
      return;
    }
    if (input.threadFindActive && event.key === "Escape") return;
    if (isTerminalCloseConfirmPending() && preventTerminalCloseShortcut(event, keybindings)) {
      event.stopPropagation();
      return;
    }
    if (!input.enabled || isCommandPaletteOpen()) return;
    const inSideChatPane = sideChatOwnerFor(event.target) !== null;
    const terminalFocusOwner = getTerminalFocusOwner();
    if (event.defaultPrevented && terminalFocusOwner === null) return;
    let cachedShortcutContext: ReturnType<ChatShortcutsInput["getShortcutContext"]> | undefined;
    const getShortcutContext = () => {
      if (cachedShortcutContext === undefined) {
        cachedShortcutContext = input.getShortcutContext(event.target);
      }
      return cachedShortcutContext;
    };

    if (!inSideChatPane && shouldTypeToFocusComposer(event)) {
      const shortcutContext = getShortcutContext();
      if (
        !shortcutContext.terminalFocus &&
        !shortcutContext.modelPickerOpen &&
        input.composerRef.current?.insertTextAtEnd(event.key) === true
      ) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
    }

    const command = resolveChatShortcutCommand(event, keybindings, input.scriptKeybindings, {
      ...(input.scriptKeybindings.length === 0
        ? {
            matchCommand: (candidate) =>
              inSideChatPane
                ? SIDE_CHAT_PANE_COMMANDS.has(candidate)
                : input.commands[candidate] !== undefined ||
                  COMPOSER_SHORTCUT_COMMANDS.has(candidate) ||
                  input.fallback(candidate) !== undefined,
          }
        : {}),
      readContext: getShortcutContext,
    });
    if (!command) {
      copyHoveredMessage(event, getShortcutContext);
      return;
    }
    if (inSideChatPane && !SIDE_CHAT_PANE_COMMANDS.has(command)) return;
    if (isRightPanelShortcutBlockedByContextMenu(command)) return;
    const isBlockedByOpenLayer =
      command === "rightPanel.close" ||
      command === "rightPanel.toggle" ||
      command === "rightPanel.toggleMaximized" ||
      command === "terminal.toggle";
    if (isBlockedByOpenLayer && document.querySelector(OPEN_LAYER) !== null) return;
    // Escape dismisses any open layer, the narrow right panel sheet included, before it stops.
    if (
      command === "thread.stop" &&
      event.key === "Escape" &&
      document.querySelector(TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR) !== null
    )
      return;
    const run =
      input.commands[command] ??
      composerShortcutCommands(input.composerRef, input.branchToolbarRef)[command] ??
      input.fallback(command);
    if (!run) return;
    if (!inSideChatPane) popupOwner = null;
    const handled = run({ event, terminalFocusOwner });
    if (
      handled === false &&
      (terminalFocusOwner === null ||
        (command !== "terminal.previous" && command !== "terminal.next"))
    )
      return;
    event.preventDefault();
    event.stopPropagation();
  });
  const dismissFind = useEffectEvent((event: KeyboardEvent) => {
    if (
      event.key !== "Escape" ||
      !input.threadFindActive ||
      event.defaultPrevented ||
      event.isComposing ||
      event.keyCode === 229 ||
      isCommandPaletteOpen() ||
      (sideChatOwnerFor(event.target) !== null) !== embedded
    )
      return;
    const context = input.getShortcutContext(event.target);
    if (context.terminalFocus || context.previewFocus || context.modelPickerOpen) return;
    // The narrow right panel sheet closes on Escape and ignores defaultPrevented.
    event.preventDefault();
    event.stopPropagation();
    input.closeThreadFind();
  });
  const handleSideChatShortcut = useEffectEvent((event: KeyboardEvent, pane: HTMLElement) => {
    if (event.defaultPrevented || isCommandPaletteOpen()) return;
    if (sideChatOwnerFor(event.target) !== pane || !isSideChatCommandTarget(event.target)) return;
    const command = resolveChatShortcutCommand(event, input.keybindings, input.scriptKeybindings, {
      ...(input.scriptKeybindings.length === 0
        ? {
            matchCommand: (candidate) =>
              SIDE_CHAT_OWN_COMMANDS.has(candidate) || COMPOSER_SHORTCUT_COMMANDS.has(candidate),
          }
        : {}),
      readContext: () => input.getShortcutContext(event.target),
    });
    let run: ChatShortcutHandler | undefined;
    if (command && SIDE_CHAT_OWN_COMMANDS.has(command)) run = input.commands[command];
    else if (
      command &&
      (isInsideComposerFloatingLayer(event.target) ||
        (event.target instanceof Node && composerElement?.contains(event.target)))
    ) {
      run = composerShortcutCommands(input.composerRef, input.branchToolbarRef)[command];
    }
    if (!run || run({ event, terminalFocusOwner: null }) === false) return;
    event.preventDefault();
    event.stopPropagation();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- attaches window capture shortcut/popup-owner listeners and pane/window bubble find-dismissal listeners
  useEffect(() => {
    const pane = embedded
      ? (composerElement?.closest<HTMLElement>("[data-side-chat-pane]") ?? null)
      : null;
    const target: Pick<HTMLElement, "addEventListener" | "removeEventListener"> | null = embedded
      ? pane
      : window;
    if (!target) return;
    if (pane) {
      if (embeddedPanes.size === 0) {
        window.addEventListener("focusin", onPopupOwnerEvent, true);
        window.addEventListener("pointerdown", onPopupOwnerEvent, true);
      }
      embeddedPanes.add(pane);
      trackPopupOwner(document.activeElement);
    }
    const onKeyDownCapture = (event: KeyboardEvent) =>
      pane ? handleSideChatShortcut(event, pane) : handleShortcut(event);
    const onKeyDown = (event: KeyboardEvent) => dismissFind(event);
    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType !== "touch")
        pointer.current = { clientX: event.clientX, clientY: event.clientY };
    };
    const clearPointer = () => {
      pointer.current = null;
    };
    const onPointerOut = (event: PointerEvent) => {
      if (event.relatedTarget === null) clearPointer();
    };
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("blur", clearPointer);
    document.addEventListener("pointerout", onPointerOut);
    window.addEventListener("keydown", onKeyDownCapture, true);
    target.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("blur", clearPointer);
      document.removeEventListener("pointerout", onPointerOut);
      window.removeEventListener("keydown", onKeyDownCapture, true);
      target.removeEventListener("keydown", onKeyDown);
      if (pane) {
        embeddedPanes.delete(pane);
        if (popupOwner === pane) popupOwner = null;
        if (embeddedPanes.size === 0) {
          window.removeEventListener("focusin", onPopupOwnerEvent, true);
          window.removeEventListener("pointerdown", onPopupOwnerEvent, true);
        }
      }
    };
  }, [composerElement, embedded]);
}
