import { expect, it } from "vitest";
import { closedAtFirst, rowsOf } from "./archive-rows.js";
import type { Entry } from "./readers/archive.js";

const files = (...paths: string[]): Entry[] =>
  paths.map((path) => ({ path, size: 1, locked: false }));
const shown = (entries: Entry[], closed: string[] = [], search = "") =>
  rowsOf(entries, new Set(closed), search).map(
    (row) =>
      `${"  ".repeat(row.depth)}${row.name}${row.is === "folder" ? `/ ${row.files}` : ""}`,
  );

it("lists folders first, and files by name and number", () => {
  const entries = files(
    "b.txt",
    "src/lib/x.ts",
    "file 10",
    "src/a.ts",
    "file 9",
  );
  expect(shown(entries)).toEqual([
    "src/ 2",
    "  lib/ 1",
    "    x.ts",
    "  a.ts",
    "b.txt",
    "file 9",
    "file 10",
  ]);
  expect(shown(entries, ["src"])[1]).toBe("b.txt");
});

it("finds files by a part of their path", () => {
  const entries = files("a/readme.md", "b/README.md", "c.txt");
  expect(shown(entries, ["a"], " readme ")).toEqual([
    "a/readme.md",
    "b/README.md",
  ]);
});

it("keeps folders closed at first if there is much in them", () => {
  const many = files(
    ...Array.from({ length: 70 }, (_, i) => `app/part${i % 2}/${i}.ts`),
  );
  expect(closedAtFirst(many)).toEqual(["app/part0", "app/part1"]);
  expect(shown(many, closedAtFirst(many))).toHaveLength(3);
  expect(closedAtFirst([...many, ...files("top.txt")])).toContain("app");
  expect(closedAtFirst(files("a/b.txt"))).toEqual([]);
});

it("isn't fooled by names that every object has", () => {
  const entries = files("__proto__/constructor", "toString/x");
  expect(shown(entries)).toEqual([
    "__proto__/ 1",
    "  constructor",
    "toString/ 1",
    "  x",
  ]);
});
