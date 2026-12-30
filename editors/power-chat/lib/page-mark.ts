/**
 * Tells Connect's page around the chat how the chat is shown, as an attribute
 * of the page itself, which style.css goes by. Asking the other way round,
 * with `:has()`, made the browser look through the chat for the answer after
 * every key and with every message.
 */
import { useLayoutEffect } from "react";

type Mark =
  | "data-power-chat"
  | "data-power-chat-full"
  | "data-power-chat-nav"
  | "data-power-chat-reload";

export function usePageMark(mark: Mark, on = true): void {
  useLayoutEffect(() => {
    if (!on) return;
    const root = document.documentElement;
    root.setAttribute(mark, "");
    return () => root.removeAttribute(mark);
  }, [mark, on]);
}
