import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  APP_ICON_URL,
  ARCHIVE_ICON_URL,
  archiveIconToSet,
  driveIconToSet,
} from "./app-icon.js";

const brandFile = (name: string) =>
  readFileSync(
    new URL(`../../../assets/brand/${name}`, import.meta.url),
    "utf8",
  ).trim();

const decode = (uri: string) => {
  const prefix = "data:image/svg+xml,";
  expect(uri.startsWith(prefix)).toBe(true);
  return decodeURIComponent(uri.slice(prefix.length));
};

const svgUrl = (svg: string) => `data:image/svg+xml,${encodeURIComponent(svg)}`;

describe("the icons", () => {
  it("are the SVG files in assets/brand", () => {
    expect(decode(APP_ICON_URL)).toBe(brandFile("app-icon.svg"));
    expect(decode(ARCHIVE_ICON_URL)).toBe(brandFile("archive-icon.svg"));
  });

  it("use only the brand's colours", () => {
    const hexes = (text: string) =>
      new Set(
        [...text.matchAll(/#[0-9a-f]{6}\b/gi)].map((m) => m[0].toLowerCase()),
      );
    const brand = new Set([
      "#5a4796",
      "#231b3b",
      "#4a4560",
      "#1f1b2c",
      "#ffffff",
      "#cfc8e0",
      "#ffb547",
    ]);
    for (const file of ["app-icon.svg", "archive-icon.svg"]) {
      expect([...hexes(brandFile(file))].filter((c) => !brand.has(c))).toEqual(
        [],
      );
    }
  });
});

describe("driveIconToSet", () => {
  it("gives a drive without an icon the app icon", () => {
    for (const none of [null, undefined, "", "   "]) {
      expect(driveIconToSet(none)).toBe(APP_ICON_URL);
    }
  });

  it("leaves an icon someone chose", () => {
    expect(driveIconToSet("https://example.org/team-logo.png")).toBeNull();
    expect(driveIconToSet("data:image/png;base64,iVBORw0KGgo=")).toBeNull();
    expect(
      driveIconToSet(
        svgUrl(
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/></svg>',
        ),
      ),
    ).toBeNull();
  });

  it("replaces an earlier version of the app icon, and leaves the current one", () => {
    const earlier = svgUrl(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" id="power-chat-app-icon"><rect width="512" height="512"/></svg>',
    );
    expect(driveIconToSet(earlier)).toBe(APP_ICON_URL);
    expect(driveIconToSet(APP_ICON_URL)).toBeNull();
  });

  it("doesn't take the archive icon for its own", () => {
    expect(driveIconToSet(ARCHIVE_ICON_URL)).toBeNull();
  });
});

describe("archiveIconToSet", () => {
  it("gives the archive its icon once, and leaves a chosen one", () => {
    expect(archiveIconToSet(undefined)).toBe(ARCHIVE_ICON_URL);
    expect(archiveIconToSet(ARCHIVE_ICON_URL)).toBeNull();
    expect(archiveIconToSet("https://example.org/archive.png")).toBeNull();
  });
});
