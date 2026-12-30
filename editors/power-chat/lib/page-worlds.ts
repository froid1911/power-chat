import { appIcon, type AppIcon } from "./app-icons.js";

/**
 * Other colours for a whole page than the chat's own, by the word for them
 * beside `pc-page`: `<main class="pc-page ocean">`. A page gets only the one
 * that it names. Everything on it asks for the same names of colours as ever.
 *
 * A page about one of our apps looks like that app: its colours on dark, its
 * corners, and its icon and name over the title. They are written down here and
 * have to follow the apps:
 * `powerhouse-calendar/editors/calendar/calendar.css`, `issueyard/ui/style.css`,
 * `bai-knowledge-note/style.css`, `invoice/style.css`,
 * `masthead/editors/masthead/ui/tokens.css`, and `design-system/tokens.css` in
 * `power-bd`, `grant-management`, `billing` and `atelier`, and
 * `ph-time-tracking/editors/time-tracking/styles.css`.
 */
type World = {
  isLight?: true;
  /** From the top left to the bottom right. */
  from: string;
  to: string;
  card: string;
  raised: string;
  line: string;
  text: string;
  quiet: string;
  accent: string;
  /** The second light of a title area. */
  glow: string;
  /** What an app says for late, soon, done and under way, if not as others. */
  means?: Partial<typeof ON_DARK>;
};
type App = World & {
  name: string;
  radius: number;
  /** Its title area from the left to the right, where it has one of its own. */
  title?: { from: string; to: string; line: string; text?: string };
  /** The font of its titles. */
  head?: string;
};
const GROUNDS = {
  night: {
    ...{ from: "#0f1836", to: "#1c1442", card: "#18234a", raised: "#24325f" },
    ...{ line: "#2f3e70", text: "#eef2ff", quiet: "#adb9de" },
    ...{ accent: "#7cc4ff", glow: "#8b6cff" },
  },
  ocean: {
    ...{ from: "#06303a", to: "#0a2142", card: "#0b3b47", raised: "#124c5a" },
    ...{ line: "#1f5c6a", text: "#e9fbff", quiet: "#a6cdd6" },
    ...{ accent: "#4fe0d0", glow: "#3b8cff" },
  },
  forest: {
    ...{ from: "#10291f", to: "#1f2b12", card: "#173729", raised: "#214836" },
    ...{ line: "#2f5b47", text: "#eefaf2", quiet: "#abcdba" },
    ...{ accent: "#b6e35a", glow: "#2fbf7f" },
  },
  sunset: {
    ...{ from: "#3a1631", to: "#42200f", card: "#47202f", raised: "#5a2b3a" },
    ...{ line: "#753c4b", text: "#fff1ea", quiet: "#e4beb7" },
    ...{ accent: "#ffb066", glow: "#ff5f7e" },
  },
  berry: {
    ...{ from: "#35103f", to: "#1f1248", card: "#40194d", raised: "#532663" },
    ...{ line: "#6c387b", text: "#fcefff", quiet: "#d8b6e1" },
    ...{ accent: "#ff8ad8", glow: "#a06bff" },
  },
  paper: {
    isLight: true,
    ...{ from: "#fbf5e9", to: "#f5ead5", card: "#fffdf8", raised: "#f0e3ca" },
    ...{ line: "#e2d3b6", text: "#2b2318", quiet: "#665740" },
    ...{ accent: "#a3440c", glow: "#e0a030" },
  },
  sky: {
    isLight: true,
    ...{ from: "#e6f2ff", to: "#ece7ff", card: "#ffffff", raised: "#d8e7fc" },
    ...{ line: "#c5d7f1", text: "#14233d", quiet: "#485b7c" },
    ...{ accent: "#1a5fd0", glow: "#8f7bff" },
  },
  mint: {
    isLight: true,
    ...{ from: "#e2f7ed", to: "#edf7d9", card: "#ffffff", raised: "#cfeee1" },
    ...{ line: "#badfce", text: "#12302a", quiet: "#416157" },
    ...{ accent: "#0a7456", glow: "#7ccf4a" },
  },
  rose: {
    isLight: true,
    ...{ from: "#ffedf1", to: "#fdebdd", card: "#ffffff", raised: "#fbdae2" },
    ...{ line: "#efcad2", text: "#3a1722", quiet: "#764c59" },
    ...{ accent: "#b92758", glow: "#ff9a62" },
  },
} satisfies Record<string, World>;

const APPS = {
  "power-chat": {
    ...{ name: "Power Chat", radius: 10 },
    ...{ from: "#28223a", to: "#241d38", card: "#211c2e", raised: "#3a3150" },
    ...{ line: "#3b3350", text: "#eeeaf6", quiet: "#aea6c1" },
    ...{ accent: "#ffb547", glow: "#8b6cff" },
  },
  calendar: {
    ...{ name: "Calendar", radius: 14 },
    ...{ from: "#11141b", to: "#151b29", card: "#181c25", raised: "#222734" },
    ...{ line: "#2c3241", text: "#e7eaf2", quiet: "#a9b0c0" },
    ...{ accent: "#a9c7ff", glow: "#4f7bd9" },
    title: { from: "#26407a", to: "#1b2a4d", line: "#33508f" },
  },
  issueyard: {
    ...{ name: "Issueyard", radius: 8 },
    ...{ from: "#131313", to: "#131313", card: "#1c1c1c", raised: "#2b2b2b" },
    ...{ line: "#303030", text: "#f3f3f3", quiet: "#c4c4c4" },
    ...{ accent: "#ededed", glow: "#c2632d" },
    title: { from: "#1c1c1c", to: "#4a2a19", line: "#4b3a30" },
  },
  vault: {
    ...{ name: "Knowledge Vault", radius: 10 },
    ...{ from: "#1e1e2e", to: "#2a2340", card: "#181825", raised: "#313244" },
    ...{ line: "#383850", text: "#e4e4e7", quiet: "#a9aebb" },
    ...{ accent: "#cba6f7", glow: "#89b4fa" },
    means: {
      ...{ destructive: "#f38ba8", warning: "#fab387" },
      ...{ success: "#a6e3a1", info: "#89b4fa" },
    },
  },
  "power-bd": {
    ...{ name: "Power BD", radius: 8 },
    ...{ from: "#0e0e0d", to: "#121314", card: "#1a1d22", raised: "#24272c" },
    ...{ line: "#2f343b", text: "#f3f5f7", quiet: "#a9adb0" },
    ...{ accent: "#329dff", glow: "#7a3aff" },
    title: { from: "#0c2c3d", to: "#2c1b52", line: "#2f3f63" },
  },
  grants: {
    ...{ name: "Grants", radius: 10 },
    ...{ from: "#0b1310", to: "#0d1813", card: "#141d19", raised: "#1f2c26" },
    ...{ line: "#2c3b34", text: "#eef5f1", quiet: "#b2c4bb" },
    ...{ accent: "#41cf94", glow: "#157f59" },
    title: { from: "#173b2d", to: "#11553c", line: "#23654a" },
    means: {
      ...{ destructive: "#ffa9a3", warning: "#fbd27c" },
      ...{ success: "#a8e58c", info: "#9acaff" },
    },
  },
  billing: {
    ...{ name: "Billing", radius: 10 },
    ...{ from: "#101214", to: "#12161b", card: "#1a1d22", raised: "#272d35" },
    ...{ line: "#343b46", text: "#f3f5f7", quiet: "#bac4d2" },
    ...{ accent: "#92c8ff", glow: "#a195ff" },
    title: { from: "#1b2f48", to: "#393163", line: "#3a456b" },
    means: {
      ...{ destructive: "#ffa9a3", warning: "#ffcc81" },
      ...{ success: "#8ee4b6", info: "#9acaff" },
    },
  },
  invoices: {
    ...{ name: "Invoices", radius: 6 },
    ...{ from: "#141a1c", to: "#141a1c", card: "#1b2225", raised: "#273034" },
    ...{ line: "#30393d", text: "#f3f5f7", quiet: "#aab3b8" },
    ...{ accent: "#5fb0ff", glow: "#ff7a68" },
    title: { from: "#1b2225", to: "#44272a", line: "#46383b" },
  },
  atelier: {
    ...{ name: "Atelier", radius: 14 },
    ...{ from: "#1f1f1f", to: "#1f1f1f", card: "#2b2b2b", raised: "#363636" },
    ...{ line: "#3d3d3d", text: "#f4f4f4", quiet: "#b8b8b8" },
    ...{ accent: "#f28b82", glow: "#b41412" },
    title: { from: "#363636", to: "#5a1a18", line: "#5a3634" },
    head: '"Open Sans","Segoe UI",system-ui,sans-serif',
  },
  masthead: {
    ...{ name: "Masthead", radius: 3 },
    ...{ from: "#0f1f29", to: "#0f1f29", card: "#172d3a", raised: "#1f3c4c" },
    ...{ line: "#2b4a5b", text: "#ffffff", quiet: "#abc0cb" },
    ...{ accent: "#8cd3f7", glow: "#4ba6d6" },
    title: { from: "#8cd3f7", to: "#6cc3ef", line: "#8cd3f7", text: "#000000" },
    head: '"Special Gothic Condensed One","Arial Narrow","Roboto Condensed","Helvetica Neue",sans-serif',
  },
  "time-tracking": {
    ...{ name: "Time Tracking", radius: 12 },
    ...{ from: "#1b1b1b", to: "#1b1b1b", card: "#212121", raised: "#303030" },
    ...{ line: "#363636", text: "#f7f5f8", quiet: "#b0adb1" },
    ...{ accent: "#e8a0de", glow: "#dd62ce" },
    title: { from: "#2c1338", to: "#6b2a63", line: "#5d3468" },
    means: {
      ...{ destructive: "#ff8b98", warning: "#e8b04b", success: "#55cd83" },
    },
  },
} satisfies Record<AppIcon, App>;

const WORLDS = { ...GROUNDS, ...APPS };
export type PageWorld = keyof typeof WORLDS;
export type PageApp = keyof typeof APPS;
export const PAGE_GROUNDS = Object.keys(GROUNDS) as (keyof typeof GROUNDS)[];
export const PAGE_APPS = Object.keys(APPS) as PageApp[];
export const PAGE_WORLDS = Object.keys(WORLDS) as PageWorld[];
const isApp = (name: PageWorld): name is PageApp => name in APPS;

/** What the meanings look like, to be read on dark and on light. */
const ON_DARK = {
  destructive: "#ff97a1",
  warning: "#ffc46b",
  success: "#63e2d1",
  info: "#a9c9ff",
  lime: "#b6e35a",
  violet: "#cfaeff",
};
const ON_LIGHT: typeof ON_DARK = {
  destructive: "#ab2035",
  warning: "#754c00",
  success: "#0a6459",
  info: "#2253a0",
  lime: "#4a6a08",
  violet: "#6b3fb5",
};

/** All colours of a world by the names that pages ask for. */
export function coloursOf(name: PageWorld): Record<string, string> {
  const of: World = WORLDS[name];
  const means = { ...(of.isLight ? ON_LIGHT : ON_DARK), ...of.means };
  const onAccent = of.isLight ? "#ffffff" : of.from;
  return {
    background: of.from,
    "background-end": of.to,
    foreground: of.text,
    muted: of.raised,
    "muted-foreground": of.quiet,
    card: of.card,
    "card-foreground": of.text,
    popover: of.card,
    "popover-foreground": of.text,
    secondary: of.raised,
    "secondary-foreground": of.text,
    border: of.line,
    input: of.raised,
    ring: of.accent,
    primary: of.accent,
    "primary-foreground": onAccent,
    accent: of.accent,
    "accent-foreground": onAccent,
    "accent-surface": of.raised,
    "accent-surface-foreground": of.text,
    destructive: means.destructive,
    "destructive-foreground": means.destructive,
    "destructive-surface": of.raised,
    warning: means.warning,
    "warning-foreground": means.warning,
    "warning-surface": of.raised,
    success: means.success,
    "success-foreground": means.success,
    info: means.info,
    "info-foreground": means.info,
    "code-background": of.raised,
    "code-foreground": of.text,
    glow: of.glow,
    "chart-1": of.accent,
    "chart-2": means.success,
    "chart-3": means.info,
    "chart-4": means.violet,
    "chart-5": means.destructive,
    "chart-6": means.lime,
  };
}

/** How an app's title area looks, and what is over the title in it. */
function titleOf(name: PageApp): { rules: string; colours: string } {
  const app: App = APPS[name];
  const { title, head } = app;
  const vars = [
    `--radius:${app.radius}px`,
    ...(head ? [`--font-head:${head}`] : []),
    ...(title
      ? [
          `--title:linear-gradient(100deg,${title.from} 30%,${title.to})`,
          `--title-line:${title.line}`,
          ...(title.text ? [`--title-text:${title.text}`] : []),
        ]
      : []),
  ];
  const sign = `content:"${app.name}";display:block;box-sizing:border-box;height:24px;margin-bottom:8px;padding-left:32px;font-size:13px;font-weight:600;line-height:24px;background:${appIcon(name)} left/24px no-repeat`;
  return {
    colours: vars.join(";"),
    // The app's own icon is there, so no other one stands before the title.
    rules: `main>header::before,main:not(:has(>header))::before{${sign}}main>header>.icon:first-child{display:none}`,
  };
}

/** The world that a page names; null for the chat's own colours. */
export function worldOf(html: string): PageWorld | null {
  const main = /<main\b[^<>]*\sclass\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(html);
  const words = (main?.[1] ?? main?.[2] ?? "").toLowerCase().split(/\s+/);
  if (!words.includes("pc-page")) return null;
  return PAGE_WORLDS.find((name) => words.includes(name)) ?? null;
}

export const isLight = (name: PageWorld): boolean =>
  (WORLDS[name] as World).isLight === true;

/** The title area of an app that has one of its own, to read on. */
export function titleOn(name: PageWorld) {
  return isApp(name) ? ((APPS[name] as App).title ?? null) : null;
}

/** The app whose name is in these words, such as "Open in Issueyard". */
export function appNamedIn(words: string): PageApp | null {
  const said = words.toLowerCase();
  const isNamed = (app: PageApp) => {
    const at = said.indexOf(APPS[app].name.toLowerCase());
    // "Open in Google Calendar" leads to another one.
    return at >= 0 && !/\S\s+\p{Lu}\S*\s+$/u.test(words.slice(0, at));
  };
  return PAGE_APPS.find(isNamed) ?? null;
}

/** What is over the title of a page about an app, for a card about it. */
export function signOf(app: PageApp) {
  const { name, radius }: App = APPS[app];
  return { name, radius, icon: appIcon(app) };
}

/** Its looks. Printers leave a ground out, so on paper it is as any other. */
export function worldFor(html: string): string {
  const name = worldOf(html);
  if (!name) return "";
  const title = isApp(name) ? titleOf(name) : null;
  const colours = [
    ...Object.entries(coloursOf(name)).map(([of, value]) => `--${of}:${value}`),
    ...(title ? [title.colours] : []),
  ].join(";");
  return `<style>@media screen{:root{color-scheme:${isLight(name) ? "light" : "dark"};${colours}}html{min-height:100%;background:linear-gradient(150deg,var(--background),var(--background-end)) var(--background)}${title?.rules ?? ""}}</style>`;
}
