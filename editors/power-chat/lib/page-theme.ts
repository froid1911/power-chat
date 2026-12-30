import { iconsFor } from "./page-icons.js";
import { isSlowToRead } from "./heavy-page.js";
import { hasParts, PARTS, readyGroups, readyTables } from "./page-parts.js";
import { isLight, worldFor, worldOf } from "./page-worlds.js";

/**
 * The chat's colours for web pages that ask for them. The names are those that
 * assistants already use for pages in a conversation (T3 Code, shadcn/ui), so
 * such a page looks at home here too, and so does one that names no colour at
 * all. Others are as their author sees them in any browser.
 */
const COLOURS: Record<string, string> = {
  background: "#28223a",
  foreground: "#eeeaf6",
  muted: "#322b45",
  "muted-foreground": "#a79fbb",
  card: "#211c2e",
  "card-foreground": "#eeeaf6",
  popover: "#211c2e",
  "popover-foreground": "#eeeaf6",
  secondary: "#3a3150",
  "secondary-foreground": "#eeeaf6",
  border: "#3b3350",
  input: "#332c47",
  ring: "#ffb547",
  primary: "#ffb547",
  "primary-foreground": "#2a1a00",
  accent: "#ffb547",
  "accent-foreground": "#2a1a00",
  "accent-surface": "#3a3150",
  "accent-surface-foreground": "#ffd08a",
  destructive: "#ff6b7a",
  "destructive-foreground": "#ffb3bb",
  "destructive-surface": "#3f2437",
  warning: "#ffb547",
  "warning-foreground": "#ffd08a",
  "warning-surface": "#3d3034",
  success: "#3dd6c4",
  "success-foreground": "#8be8dc",
  info: "#8fb8ff",
  "info-foreground": "#b9d3ff",
  "code-background": "#1d1829",
  "code-foreground": "#eeeaf6",
  "chart-1": "#ffb547",
  "chart-2": "#3dd6c4",
  "chart-3": "#8fb8ff",
  "chart-4": "#c79bff",
  "chart-5": "#ff6b7a",
  "chart-6": "#a3e635",
};
const OTHERS: Record<string, string> = {
  radius: "10px",
  "font-sans": 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  "font-mono": 'Menlo, Consolas, "Liberation Mono", monospace',
};
const ALL = { ...COLOURS, ...OTHERS };

/** The same on white paper, for a page that was taken out of the chat. */
const ON_PAPER: Record<string, string> = {
  background: "#ffffff",
  foreground: "#1f1a2b",
  muted: "#f3f0f8",
  "muted-foreground": "#645a7a",
  card: "#faf8fd",
  "card-foreground": "#1f1a2b",
  secondary: "#ece6f5",
  "secondary-foreground": "#1f1a2b",
  border: "#dcd5e8",
  primary: "#7d5200",
  "primary-foreground": "#ffffff",
  destructive: "#b3263a",
  warning: "#7d5200",
  success: "#0b6b60",
  info: "#2558a8",
};
const rootOf = (colours: Record<string, string>) =>
  Object.entries(colours)
    .map(([name, value]) => `--${name}:${value}`)
    .join(";");

const NAMES = Object.keys(ALL).join("|");
const ASKS = new RegExp(String.raw`var\(\s*--(?:${NAMES})\s*[,)]`);
/** It names a colour, or shows something that has some. */
const COLOURED =
  /colou?r|background|fill|stroke|gradient|shadow|#[\da-f]{3,8}\b|\b(?:rgb|hsl)a?\(|<(?:svg|canvas|img|script|link)\b/i;
/** It brings colours of its own under these names. */
const BRINGS = /--(?:background|foreground)\s*:/;

const STYLE = `<style>:root{color-scheme:dark;${rootOf(ALL)}}html{box-sizing:border-box;padding:12px 14px;background:var(--background);color:var(--foreground);font:14px/1.5 var(--font-sans)}body{margin:0}code,kbd,pre,samp{font-family:var(--font-mono)}</style>`;

/** What goes in front of a page's own styles, which have the last word. */
export const themeFor = (html: string): string =>
  hasParts(html)
    ? STYLE + PARTS + worldFor(html) + iconsFor(html)
    : (ASKS.test(html) && !BRINGS.test(html)) || !COLOURED.test(html)
      ? STYLE
      : "";

/** The page with its cards and tables made ready, as the chat shows it. */
function readied(html: string): string {
  // The chat doesn't show such a page either.
  if (isSlowToRead(html))
    return html.replace(/^\uFEFF?\s*(?:<!doctype[^>]*>)?/i, "");
  // With its doctype, without which a browser puts tables into paragraphs.
  const page = new DOMParser().parseFromString(html, "text/html");
  readyGroups(page);
  readyTables(page);
  return page.documentElement.outerHTML;
}

/**
 * A page as a file of its own, which has to bring along what the chat gave it.
 * It follows the colours of the computer that it is opened on.
 */
export async function toTake(page: Blob, name: string): Promise<Blob> {
  if (!/\.x?html?$/i.test(name)) return page;
  const html = await page.text();
  if (!hasParts(html)) return page;
  return new Blob(
    [
      '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
      STYLE,
      `<style>@media not (prefers-color-scheme:dark){:root{color-scheme:light;${rootOf(ON_PAPER)}}}body{max-width:1100px;margin:auto}</style>`,
      PARTS,
      worldFor(html),
      iconsFor(html),
      readied(html),
    ],
    { type: page.type },
  );
}

/** A page for a dark window: it says so, or has the chat's colours. */
export const isDark = (html: string): boolean => {
  const world = worldOf(html);
  if (world) return !isLight(world);
  return (
    themeFor(html) !== "" ||
    /(?<!prefers-)color-scheme(?:\s*:|["']?\s+content=["']?)\s*(?:only\s+)?dark/i.test(
      html,
    )
  );
};
