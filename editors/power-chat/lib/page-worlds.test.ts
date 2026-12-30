import { expect, it, vi } from "vitest";
import { isDark, themeFor, toTake } from "./page-theme.js";
import { appIcon } from "./app-icons.js";
import {
  appNamedIn,
  coloursOf,
  isLight,
  PAGE_APPS,
  PAGE_GROUNDS,
  PAGE_WORLDS,
  titleOn,
  worldFor,
  worldOf,
} from "./page-worlds.js";

const page = (words: string) => `<main class="${words}"><h2>Hi</h2></main>`;

it("gives a page the one world that it names", () => {
  expect(worldOf(page("pc-page ocean"))).toBe("ocean");
  expect(worldOf(page("sky pc-page"))).toBe("sky");
  for (const none of ["pc-page", "ocean", "pc-page oceans", "pc-page icon"])
    expect(worldOf(page(none)), none).toBeNull();
  expect(worldOf(`<p class="pc-page ocean">`)).toBeNull();
  expect(themeFor(page("pc-page ocean"))).toContain(
    coloursOf("ocean").background,
  );
  expect(themeFor(page("pc-page"))).not.toContain("@media screen");
});

it("knows which are light, for the window around them", () => {
  expect(isDark(page("pc-page paper"))).toBe(false);
  expect(isDark(page("pc-page night"))).toBe(true);
  expect(isDark(page("pc-page"))).toBe(true);
});

it("takes its world along in a file", async () => {
  vi.stubGlobal(
    "DOMParser",
    class {
      parseFromString = (outerHTML: string) => ({
        querySelector: () => null,
        querySelectorAll: () => [],
        documentElement: { outerHTML },
      });
    },
  );
  const file = new Blob([page("pc-page mint")], { type: "text/html" });
  const taken = await (await toTake(file, "a.html")).text();
  expect(taken).toContain(coloursOf("mint").background);
  vi.unstubAllGlobals();
});

it("shows which app a page is about, by its icon and name", () => {
  for (const name of PAGE_APPS) {
    const looks = worldFor(page(`pc-page ${name}`));
    expect(looks, name).toContain(appIcon(name));
    expect(looks, name).toMatch(/content:"[A-Z][A-Za-z ]+"/);
    // All from the page itself, and nothing that ends its place too early.
    expect(appIcon(name)).toMatch(
      /^url\("data:image\/[a-z+]+[;,][^"'()\s]+"\)$/,
    );
    expect(looks).not.toMatch(/https?:\/\/(?!www\.w3\.org)/);
    expect(looks.match(/<\/?style>/g)).toEqual(["<style>", "</style>"]);
  }
  for (const name of PAGE_GROUNDS)
    expect(worldFor(page(`pc-page ${name}`)), name).not.toContain("content:");
});

type Rgb = [number, number, number];
const rgb = (hex: string): Rgb =>
  [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as Rgb;
const light = (of: Rgb) => {
  const [r, g, b] = of.map((one) => {
    const s = one / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: Rgb, b: Rgb) => {
  const [low, high] = [light(a), light(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
};
const mix = (a: Rgb, b: Rgb, part: number) =>
  a.map((one, at) => one * part + b[at] * (1 - part)) as Rgb;

it("can be read everywhere on them", () => {
  const tooFaint: string[] = [];
  for (const name of PAGE_WORLDS) {
    const of = coloursOf(name);
    const c = (key: string) => rgb(of[key]);
    const check = (what: string, text: Rgb, ground: Rgb, least = 4.5) => {
      const has = contrast(text, ground);
      if (has < least) tooFaint.push(`${name}: ${what} ${has.toFixed(2)}`);
    };
    for (const ground of ["background", "background-end", "card", "secondary"])
      for (const text of ["foreground", "muted-foreground"])
        check(`${text} on ${ground}`, c(text), c(ground));
    const lead = mix(c("foreground"), c("muted-foreground"), 0.6);
    check("lead", lead, mix(c("glow"), c("card"), 0.24));
    check("lead", lead, mix(c("primary"), c("card"), 0.32));
    for (const means of ["destructive", "warning", "success", "info"]) {
      check(`${means} tag`, c(means), mix(c(means), c("card"), 0.16));
      check(means, c(means), c("background"));
      check(means, c(means), c("background-end"));
      for (const ground of ["background", "background-end"])
        check(`aside`, c("foreground"), mix(c(means), c(ground), 0.14));
    }
    check("icon", c("primary"), mix(c("primary"), c("card"), 0.17), 3);
    const title = titleOn(name);
    for (const end of title ? [title.from, title.to] : []) {
      check("title", rgb(title?.text ?? of.foreground), rgb(end));
      check("lead", title?.text ? rgb(title.text) : lead, rgb(end));
    }
    expect(isLight(name), name).toBe(light(c("background")) > 0.5);
  }
  expect(tooFaint).toEqual([]);
});

it("knows its own apps by their names, and no other product with such a word", () => {
  expect(appNamedIn("Open in Issueyard")).toBe("issueyard");
  expect(appNamedIn("Open Calendar")).toBe("calendar");
  expect(appNamedIn("Open the meeting in Calendar")).toBe("calendar");
  expect(appNamedIn("Open Time Tracking")).not.toBeNull();
  expect(appNamedIn("Open in Google Calendar")).toBeNull();
  expect(appNamedIn("Open Stripe Billing")).toBeNull();
});
