/**
 * An older Chromium never asks again for a file that failed. A part that
 * others import, too, would take them along: they couldn't load any more.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { expect, it } from "vitest";

const APP = join(import.meta.dirname, "..");
const LATER = /(?<!typeof )\bimport\(\s*"(\.[^"]+)"/g;
const AT_ONCE =
  /^(?:import|export)\s+(?!type\b)([^;"]*?)from\s+"(\.[^"]+)"|^import\s+"(\.[^"]+)"/gm;
const onlyTypes = (names: string) =>
  /^\{[^}]*\}\s*$/.test(names) &&
  names
    .replace(/[{}]/g, "")
    .split(",")
    .every((name) => !name.trim() || name.trim().startsWith("type "));

it("imports nowhere at once what loads later", () => {
  const later = new Set<string>();
  const atOnce: Array<{ by: string; file: string }> = [];
  for (const by of readdirSync(APP, { recursive: true, encoding: "utf8" })) {
    if (!/\.tsx?$/.test(by) || /\.test\./.test(by)) continue;
    const source = readFileSync(join(APP, by), "utf8");
    const of = (path: string) =>
      relative(APP, join(APP, dirname(by), path)).replace(/\.js$/, "");
    for (const [, path] of source.matchAll(LATER)) later.add(of(path));
    for (const [, names = "", a, b] of source.matchAll(AT_ONCE))
      if (!onlyTypes(names)) atOnce.push({ by, file: of(a || b) });
  }
  expect(later).toContain("components/Dialogs");
  // For the picture behind someone in a call, which goes on without one.
  later.delete("lib/background-pictures");
  expect(atOnce.filter(({ file }) => later.has(file))).toEqual([]);
});
