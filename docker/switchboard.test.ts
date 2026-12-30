/** What the start script of Switchboard runs, with stand-ins for the programs. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it } from "vitest";

const script = fileURLToPath(
  new URL("switchboard-entrypoint.sh", import.meta.url),
);

let folder = "";
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "power-chat-start-"));
  const program = (name: string, text: string) =>
    writeFileSync(join(folder, name), `#!/bin/sh\n${text}\n`, { mode: 0o755 });
  program("ph", 'echo "ran: ph $*"');
  // As the real one: it ends with an error without its schema.
  program("prisma", 'for a; do [ -f "$a" ] && exit 0; done; exit 1');
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

const POSTGRES = "postgres://db.example/chat";

it.each([
  { env: {}, ran: ["ph switchboard --port 3000"] },
  {
    env: { DATABASE_URL: POSTGRES, PORT: "4001" },
    ran: ["ph switchboard --migrate", "ph switchboard --port 4001"],
  },
  {
    env: { DATABASE_URL: POSTGRES, SKIP_DB_MIGRATIONS: "true" },
    ran: ["ph switchboard --port 3000"],
  },
])("starts Switchboard with $env", ({ env, ran }) => {
  const said = execFileSync("sh", [script], {
    cwd: folder,
    env: { PATH: `${folder}:${process.env.PATH}`, ...env },
    encoding: "utf8",
  });
  const lines = said.split("\n").filter((line) => line.startsWith("ran: "));
  expect(lines).toEqual(ran.map((line) => `ran: ${line}`));
});
