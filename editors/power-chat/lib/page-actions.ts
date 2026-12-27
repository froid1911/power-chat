/**
 * What one can do with a web page in a message. The page's box offers it, and
 * the message's menu asks for it when it opens.
 */
import type { ReactNode } from "react";

export type PageActions = {
  /** As it is written. */
  html: string | Blob;
  /** Of a page that was written into the message, which can also show as code. */
  others: Array<{ label: string; icon: ReactNode; onSelect: () => void }>;
};

const offered = new WeakMap<Element, () => PageActions | null>();
export const offerPage = (box: Element, actions: () => PageActions | null) =>
  void offered.set(box, actions);

/** Of the page that a menu was opened on, or else of the message's first one. */
export function pageAt(
  target: EventTarget | null,
  message: Element | null,
): PageActions | null {
  const on = target instanceof Element ? target.closest("[data-page]") : null;
  const box = on ?? message?.querySelector("[data-page]");
  return (box && offered.get(box)?.()) ?? null;
}
