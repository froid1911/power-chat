/**
 * The colour around the page on a phone: behind the clock and the battery,
 * and wherever the page can be pulled away from. Connect keeps it in the
 * colour of its own theme, so in light mode there was a white strip above
 * the chat, which is always dark. The chat lends the page its own colour
 * while it is open.
 */
import { useEffect } from "react";

const META = 'meta[name="theme-color"]';

/** All that paint it now. The last one shows. */
let paints: Array<{ color: string }> = [];
let page: ReturnType<typeof lendPage> | null = null;

/**
 * iOS takes the colour behind the clock from what is fixed or sticky at the
 * upper edge, which the chat's heading is, and keeps it on a page that has
 * nothing there, as Connect's first page. So that page's colour lies there for a
 * moment. Only iPhones and iPads know -webkit-touch-callout.
 */
function clearEdge(color: string): void {
  if (!color || !globalThis.CSS?.supports?.("-webkit-touch-callout", "none"))
    return;
  const strip = document.createElement("div");
  strip.style.cssText =
    "position:fixed;top:0;left:0;right:0;height:12px;pointer-events:none";
  strip.style.backgroundColor = color;
  document.body.append(strip);
  requestAnimationFrame(() => setTimeout(() => strip.remove(), 100));
}

/** Takes the page from Connect, also when Connect's theme changes. */
function lendPage() {
  const root = document.documentElement;
  const found = document.head.querySelector<HTMLMetaElement>(META);
  const meta = found ?? document.createElement("meta");
  if (!found) {
    meta.name = "theme-color";
    document.head.append(meta);
  }
  /** Connect's, for afterwards. */
  let before = { page: "", bar: "" };
  const show = () => {
    const color = paints.at(-1)?.color ?? "";
    root.style.backgroundColor = color;
    meta.content = color;
  };
  const paint = () => {
    before = { page: root.style.backgroundColor, bar: meta.content };
    show();
  };
  paint();
  // Connect paints it anew with each change of its theme, just before this.
  const themes = new MutationObserver(paint);
  themes.observe(root, { attributes: true, attributeFilter: ["class"] });
  return {
    show,
    giveBack: () => {
      themes.disconnect();
      root.style.backgroundColor = before.page;
      if (found) meta.content = before.bar;
      else meta.remove();
      clearEdge(before.page);
    },
  };
}

/**
 * Paints it until the returned call. A phone that is turned ends and begins
 * these in any order, so the chat says that it is `below` a picture or a file.
 */
export function paintPage(color: string, below = false): () => void {
  const own = { color };
  paints = below ? [own, ...paints] : [...paints, own];
  if (page) page.show();
  else page = lendPage();
  return () => {
    paints = paints.filter((paint) => paint !== own);
    if (paints.length > 0) return page?.show();
    page?.giveBack();
    page = null;
  };
}

/** Paints it like the header of a chat, while `on`. */
export function usePageColor(on: boolean): void {
  useEffect(() => {
    const chat = document.querySelector(".pc-root");
    if (!on || !chat) return;
    const color = getComputedStyle(chat).getPropertyValue("--pc-chat").trim();
    return paintPage(color, true);
  }, [on]);
}
