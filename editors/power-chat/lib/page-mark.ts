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
  | "data-power-chat-nav-leaving"
  | "data-power-chat-reload";

export function usePageMark(mark: Mark, on = true): void {
  useLayoutEffect(() => {
    if (!on) return;
    const root = document.documentElement;
    root.setAttribute(mark, "");
    return () => root.removeAttribute(mark);
  }, [mark, on]);
}

/**
 * How much of the chat Connect's bar of apps covers, for the channel list to
 * end above it. It lies over a chat that has the whole screen, and under it
 * where there is no channel (style.css). Call it after the marks it goes by.
 */
export function useBarHeight(on: boolean): void {
  useLayoutEffect(() => {
    const bar =
      on &&
      document.querySelector<HTMLElement>("[data-connect-sidebar][data-phone]");
    if (!bar) return;
    const { style } = document.documentElement;
    const measure = () => {
      const covers = getComputedStyle(bar).position === "fixed";
      style.setProperty("--pc-bar", `${covers ? bar.offsetHeight : 0}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    return () => {
      observer.disconnect();
      style.removeProperty("--pc-bar");
    };
  }, [on]);
}
