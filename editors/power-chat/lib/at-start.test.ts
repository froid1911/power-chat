/**
 * What module.ts imports loads on every page of Connect, with the chat
 * closed. One import too many here once took half of the app along.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { expect, it } from "vitest";

const APP = join(import.meta.dirname, "..");
const IMPORT =
  /^(?:import|export)\s+(?!type\b)([^;]*?)from\s+"(\.[^"]+)"|^import\s+"(\.[^"]+)"/gm;

/** Only types are left out of a build: `import { type A, type B } from`. */
const onlyTypes = (names: string) =>
  /^\{[^}]*\}\s*$/.test(names) &&
  names
    .replace(/[{}]/g, "")
    .split(",")
    .every((name) => !name.trim() || name.trim().startsWith("type "));

function reached(from: string, seen = new Set<string>()): Set<string> {
  if (seen.has(from)) return seen;
  seen.add(from);
  for (const [, names = "", a, b] of readFileSync(from, "utf8").matchAll(
    IMPORT,
  )) {
    if (names && onlyTypes(names)) continue;
    const path = join(dirname(from), (a || b).replace(/\.js$/, ""));
    const file = [`${path}.ts`, `${path}.tsx`].find((f) => existsSync(f));
    if (file) reached(file, seen);
  }
  return seen;
}

it("loads nothing that draws the chat with the module", () => {
  const files = [...reached(join(APP, "module.ts"))].map((file) =>
    relative(APP, file),
  );
  expect(files).toContain("lib/unread.ts");
  expect(files.filter((file) => file.endsWith(".tsx"))).toEqual([]);
  expect(files).not.toContain("lib/message-text.ts");
  expect(files).not.toContain("lib/push-problem.ts");
  expect(files).not.toContain("lib/bots.ts");
  // Later, Connect has its router, and the home page shows first.
  expect(files).toContain("lib/last-page.ts");
  // The slower asking of Connect comes later, by itself.
  expect(files).toContain("lib/lazy-app.ts");
  expect(files).toContain("lib/sync-pace-later.ts");
  expect(files).not.toContain("lib/sync-pace-run.ts");
  expect(files).not.toContain("lib/sync-pace.ts");
  // Connect goes on syncing the chat's drive: its one small document.
  expect(files).not.toContain("lib/from-server.ts");
});
