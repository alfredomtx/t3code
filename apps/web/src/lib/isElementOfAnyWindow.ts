/**
 * `instanceof Element` for an element of either window. Markup parsed from HTML in a thread
 * pop-out, such as a highlighted code block, is made by the pop-out's window.
 */
export function isElementOfAnyWindow(target: EventTarget | null): target is Element {
  return target !== null && "nodeType" in target && target.nodeType === Node.ELEMENT_NODE;
}
