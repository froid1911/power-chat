import { describe, expect, it } from "vitest";
import {
  canOpen,
  heightInside,
  kindOf,
  showsInside,
  typeToDraw,
  typeToShow,
} from "./file-kinds.js";

const file = (fileName: string, mimeType = "", sizeBytes = 1000) => ({
  fileName,
  mimeType,
  sizeBytes,
});
const kind = (fileName: string, mimeType?: string) =>
  kindOf(file(fileName, mimeType));

describe("what a file can be shown as", () => {
  it("goes by the name", () => {
    expect(kind("notes.md")).toBe("markdown");
    expect(kind("NOTES.MD")).toBe("markdown");
    expect(kind("server.log")).toBe("text");
    expect(kind("budget.csv")).toBe("table");
    expect(kind("offer.pdf")).toBe("pdf");
    expect(kind("offer.docx")).toBe("word");
    expect(kind("budget.xlsm")).toBe("sheets");
    expect(kind("talk.pptx")).toBe("slides");
    expect(kind("saved.html")).toBe("page");
    expect(kind("logo.svg")).toBe("picture");
    expect(kind("photo.HEIC")).toBe("picture");
    expect(kind("all.zip")).toBe("archive");
    expect(kind("budget.phd")).toBe("archive");
    expect(kind("letter.doc")).toBe("old");
  });

  it("believes the name rather than the browser's type", () => {
    expect(kind("index.ts", "video/mp2t")).toBe("text");
    expect(kind("notes.md", "application/octet-stream")).toBe("markdown");
    expect(kind("table.csv", "application/vnd.ms-excel")).toBe("table");
  });

  it("knows files that have no extension", () => {
    for (const name of [
      "Dockerfile",
      "Dockerfile.dev",
      "Makefile",
      "LICENSE",
      "README",
      "CHANGELOG",
      ".env",
      ".env.local",
      ".gitignore",
      ".oxlintrc",
    ])
      expect(kind(name), name).toBe("text");
    expect(kind(".DS_Store")).toBeNull();
    expect(kind("program")).toBeNull();
  });

  it("goes by the type where the name says nothing", () => {
    expect(kind("a", "text/plain; charset=utf-8")).toBe("text");
    expect(kind("a", "text/markdown")).toBe("markdown");
    expect(kind("a", "application/ld+json")).toBe("text");
    expect(kind("a.unknown", "application/pdf")).toBe("pdf");
    expect(kind("a", "text/html")).toBe("page");
    expect(kind("a", "image/svg+xml")).toBe("picture");
    expect(kind("a", "image/vnd.adobe.photoshop")).toBeNull();
    expect(kind("a", "application/octet-stream")).toBeNull();
  });

  it("has nothing to show for programs, fonts and other archives", () => {
    for (const name of [
      "setup.exe",
      "font.woff2",
      "all.7z",
      "all.rar",
      "a.rtf",
    ])
      expect(kind(name), name).toBeNull();
  });
});

describe("where a file shows", () => {
  it("shows the beginning of a text in the message, up to a size", () => {
    expect(showsInside(file("a.md", "", 14_000))).toBe(true);
    expect(showsInside(file("a.csv", "", 14_000))).toBe(true);
    expect(showsInside(file("a.html", "", 14_000))).toBe(true);
    expect(showsInside(file("a.md", "", 600_000))).toBe(false);
    expect(showsInside(file("a.md", "", 0))).toBe(false);
    expect(showsInside(file("a.pdf", "", 14_000))).toBe(false);
  });

  it("opens what can be shown, unless it is huge or an old format", () => {
    expect(canOpen(file("a.md", "", 600_000))).toBe(true);
    expect(canOpen(file("a.pdf", "", 8_000_000))).toBe(true);
    expect(canOpen(file("a.pdf", "", 80_000_000))).toBe(false);
    expect(canOpen(file("a.doc"))).toBe(false);
    expect(canOpen(file("a.exe"))).toBe(false);
  });

  it("knows the height from the size alone", () => {
    const heights = [10, 200, 800, 5_000, 500_000].map(heightInside);
    expect(heights).toEqual([68, 128, 208, 300, 300]);
  });
});

it("tells the browser which picture or sound it gets", () => {
  expect(typeToShow(file("a.svg", "application/octet-stream"))).toBe(
    "image/svg+xml",
  );
  expect(typeToShow(file("a.webp"))).toBe("image/webp");
  expect(typeToShow(file("a.jpg"))).toBe("image/jpeg");
  expect(typeToShow(file("a.opus"))).toBe("audio/ogg");
  expect(typeToShow(file("a.mkv"))).toBe("video/x-matroska");
  expect(typeToShow(file("a", "image/png"))).toBe("image/png");
});

it("gives an address in the page no type that could run", () => {
  // A picture by its first letters, sent as x.txt and with the type of a page.
  expect(typeToDraw(file("x.txt", "text/html"))).toBe(
    "application/octet-stream",
  );
  for (const type of [
    "audio/x+xml",
    "image/x+xml",
    "application/xhtml+xml",
    "",
  ])
    expect(typeToDraw(file("a", type)), type).toBe("application/octet-stream");
  // Only under this very name does FileMedia.tsx take the careful way.
  expect(typeToDraw(file("a", "IMAGE/SVG+XML; charset=utf-8"))).toBe(
    "image/svg+xml",
  );
  expect(typeToDraw(file("a.svg", "text/html"))).toBe("image/svg+xml");
  expect(typeToDraw(file("a", "image/png"))).toBe("image/png");
  expect(typeToDraw(file("a.mov", "text/html"))).toBe("video/quicktime");
});
