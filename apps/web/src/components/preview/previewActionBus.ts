import type { KeybindingCommand } from "@t3tools/contracts";

export const PREVIEW_COMMAND_ACTIONS = [
  ["preview.toggle", "toggle-panel"],
  ["preview.refresh", "refresh"],
  ["preview.focusUrl", "focus-url"],
  ["preview.find", "find"],
  ["preview.zoomIn", "zoom-in"],
  ["preview.zoomOut", "zoom-out"],
  ["preview.resetZoom", "reset-zoom"],
] as const satisfies ReadonlyArray<readonly [KeybindingCommand, string]>;

export const PREVIEW_COMMANDS = PREVIEW_COMMAND_ACTIONS.map(([command]) => command);
export type PreviewAction = (typeof PREVIEW_COMMAND_ACTIONS)[number][1] | "back" | "forward";

const EVENT_NAME = "t3code:preview-action";

/**
 * An action for the right panel of one window: `view`, which is this page's unless a thread
 * pop-out sends or hears it. Each window's panel belongs to a different thread.
 */
export function dispatchPreviewAction(action: PreviewAction, view?: Window): void {
  if (typeof window === "undefined") return;
  (view ?? window).dispatchEvent(new CustomEvent<PreviewAction>(EVENT_NAME, { detail: action }));
}

export function subscribePreviewAction(
  listener: (action: PreviewAction) => void,
  view?: Window,
): () => void {
  if (typeof window === "undefined") return () => {};
  const target = view ?? window;
  const handler = (event: Event) => {
    const detail = (event as CustomEvent<PreviewAction>).detail;
    if (typeof detail === "string") listener(detail);
  };
  target.addEventListener(EVENT_NAME, handler);
  return () => target.removeEventListener(EVENT_NAME, handler);
}
