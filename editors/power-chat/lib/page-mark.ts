/**
 * Tells Connect's page around the chat how the chat is shown, as an attribute
 * of the page itself, which style.css goes by. Asking the other way round,
 * with `:has()`, made the browser look through the chat for the answer after
 * every key and with every message.
 */
import { useLayoutEffect } from "react";
import type { RefObject } from "react";

type Mark =
  | "data-power-chat"
  | "data-power-chat-full"
  | "data-power-chat-nav"
  | "data-power-chat-nav-leaving"
  | "data-power-chat-nav-alone"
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
 * Keeps something empty behind <body>. After each step in the history Connect
 * puts something there for a moment, to read a colour. <body> would stop being
 * the last child then, and as Connect has a style for whatever stands in
 * something that isn't (its notices), the browser would go over the styles of
 * the whole page, twice.
 */
export function useBehindBody(): void {
  useLayoutEffect(() => {
    const last = document.createElement("template");
    document.documentElement.append(last);
    return () => last.remove();
  }, []);
}

/** What the bar covered last. It mostly does again, so the list starts with it. */
let lastBar = "0px";

/**
 * How much of the chat Connect's bar of apps covers, for the channel list to
 * end above it. It lies over a chat that has the whole screen, and under it
 * where there is no channel (style.css). Call it after the marks it goes by.
 */
export function useBarHeight(
  on: boolean,
  list: RefObject<HTMLElement | null>,
): void {
  useLayoutEffect(() => {
    // Said to the list alone, and only where it changes: at the top of the page
    // all of it would listen.
    const style = list.current?.style;
    if (!on || !style) return;
    const write = () => {
      if (style.getPropertyValue("--pc-bar") !== lastBar)
        style.setProperty("--pc-bar", lastBar);
    };
    const bar = document.querySelector<HTMLElement>(
      "[data-connect-sidebar][data-phone]",
    );
    if (!bar) lastBar = "0px";
    write();
    if (!bar) return;
    const measure = () => {
      const covers = getComputedStyle(bar).position === "fixed";
      lastBar = `${covers ? bar.offsetHeight : 0}px`;
      write();
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    return () => observer.disconnect();
  }, [on, list]);
}
