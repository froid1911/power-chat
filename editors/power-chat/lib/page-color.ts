/**
 * The colour around the page on a phone: behind the clock and the battery,
 * and wherever the page can be pulled away from. Connect keeps it in the
 * colour of its own theme, so in light mode there was a white strip above
 * the chat, which is always dark. The chat lends the page its own colour
 * while it is open.
 */
import { useEffect } from "react";

const META = 'meta[name="theme-color"]';

/** Paints it until the returned call, also when Connect's theme changes. */
export function paintPage(color: string): () => void {
  const root = document.documentElement;
  const found = document.head.querySelector<HTMLMetaElement>(META);
  const meta = found ?? document.createElement("meta");
  if (!found) {
    meta.name = "theme-color";
    document.head.append(meta);
  }
  /** Connect's, for afterwards. */
  let before = { page: "", bar: "" };
  const paint = () => {
    before = { page: root.style.backgroundColor, bar: meta.content };
    root.style.backgroundColor = color;
    meta.content = color;
  };
  paint();
  // Connect paints it anew with each change of its theme, just before this.
  const themes = new MutationObserver(paint);
  themes.observe(root, { attributes: true, attributeFilter: ["class"] });
  return () => {
    themes.disconnect();
    root.style.backgroundColor = before.page;
    if (found) meta.content = before.bar;
    else meta.remove();
  };
}

/** Paints it like the header of a chat, while `on`. */
export function usePageColor(on: boolean): void {
  useEffect(() => {
    const chat = document.querySelector(".pc-root");
    if (!on || !chat) return;
    const color = getComputedStyle(chat).getPropertyValue("--pc-chat").trim();
    return paintPage(color);
  }, [on]);
}
