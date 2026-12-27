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

const NAMES = Object.keys(ALL).join("|");
const ASKS = new RegExp(String.raw`var\(\s*--(?:${NAMES})\s*[,)]`);
/** It names a colour, or shows something that has some. */
const COLOURED =
  /colou?r|background|fill|stroke|gradient|shadow|#[\da-f]{3,8}\b|\b(?:rgb|hsl)a?\(|<(?:svg|canvas|img|script|link)\b/i;
/** It brings colours of its own under these names. */
const BRINGS = /--(?:background|foreground)\s*:/;

const STYLE = `<style>:root{color-scheme:dark;${Object.entries(ALL)
  .map(([name, value]) => `--${name}:${value}`)
  .join(
    ";",
  )}}html{box-sizing:border-box;padding:12px 14px;background:var(--background);color:var(--foreground);font:14px/1.5 var(--font-sans)}body{margin:0}code,kbd,pre,samp{font-family:var(--font-mono)}</style>`;

/** What goes in front of a page's own styles, which have the last word. */
export const themeFor = (html: string): string =>
  (ASKS.test(html) && !BRINGS.test(html)) || !COLOURED.test(html) ? STYLE : "";

/** A page for a dark window: it says so, or has the chat's colours. */
export const isDark = (html: string): boolean =>
  themeFor(html) !== "" ||
  /(?<!prefers-)color-scheme(?:\s*:|["']?\s+content=["']?)\s*(?:only\s+)?dark/i.test(
    html,
  );
