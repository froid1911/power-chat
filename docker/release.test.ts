/** What the server image runs, with stand-ins for its commands. */
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), "utf8");

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "release-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A command that writes down what it is called with, then does `then`. */
function standIn(name: string, then = "") {
  const path = join(dir, name);
  // In one go: two commands in a pipe write at the same time.
  const log = `printf '%s\\n' ${name} "$@" "" >> "${dir}/calls"`;
  writeFileSync(path, `#!/bin/sh\n${log}\n${then}\n`);
  chmodSync(path, 0o755);
}

function calls(): string[][] {
  const path = join(dir, "calls");
  if (!existsSync(path)) return [];
  const all = readFileSync(path, "utf8").split("\n\n").slice(0, -1);
  return all.map((call) => call.split("\n"));
}

const run = (command: string, args: string[], env = {}) =>
  spawnSync(command, args, {
    env: { PATH: `${dir}:/usr/bin:/bin`, ...env },
    encoding: "utf8",
  });

it.each([
  { url: "", before: [] },
  { url: "postgres://db/chat", before: [["ph", "switchboard", "--migrate"]] },
])("starts the server in its image with DATABASE_URL=$url", (at) => {
  standIn("ph");
  const start = new URL("switchboard-entrypoint.sh", import.meta.url).pathname;
  const { status, stderr } = run("sh", [start], { DATABASE_URL: at.url });
  expect(stderr).toBe("");
  expect(status).toBe(0);
  expect(calls()).toEqual([
    ...at.before,
    ["ph", "switchboard", "--port", "3000"],
  ]);
});
