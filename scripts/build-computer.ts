/**
 * Makes the program for the owner's computer into one file, and puts its
 * text where the subgraph can hand it out: `bun scripts/build-computer.ts`
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
export const MODULE = join(
  ROOT,
  "subgraphs/power-chat-api/computers/program.ts",
);

/** Runs before the rest, also on a Node that is far too old for it. */
const HEAD = `#!/usr/bin/env node
// Power Chat on your computer.
// A bot of yours in Power Chat can think with your ChatGPT plan, or with a
// model that runs on this computer. This program passes its questions on.
// It opens no files of yours and runs nothing it is told to.
//
// Licence: AGPL-3.0-only
// Source:  https://github.com/froid1911/power-chat, folder "computer"
// Needs:   Node 22 or newer, and nothing else

if (Number(process.versions.node.split(".")[0]) < 22) {
  console.error("Power Chat needs Node 22 or newer, and this is " + process.version + ". Get it at https://nodejs.org");
  process.exit(1);
}
`;

/** Changes when a source file does, or the text that was made from them. */
export function stampOf(program: string): string {
  const hash = createHash("sha256");
  const folder = join(ROOT, "computer");
  const files = readdirSync(folder)
    .filter(
      (name) => name.endsWith(".ts") && !/(\.test|stand-in)\.ts$/.test(name),
    )
    .sort()
    .map((name) => join(folder, name));
  for (const file of [...files, fileURLToPath(import.meta.url)]) {
    hash.update(readFileSync(file, "utf8").replaceAll("\r\n", "\n"));
    hash.update("\0");
  }
  return hash.update(program).digest("hex");
}

function build(): string {
  const folder = mkdtempSync(join(tmpdir(), "power-chat-computer-"));
  try {
    const file = join(folder, "program.mjs");
    execFileSync(
      "bun",
      [
        "build",
        join(ROOT, "computer/main.ts"),
        "--target=node",
        "--format=esm",
        `--outfile=${file}`,
      ],
      { cwd: ROOT, stdio: ["ignore", "ignore", "inherit"] },
    );
    return HEAD + readFileSync(file, "utf8").replace(/^#!.*\n/, "\n");
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/**
 * An old Node reads the whole file before it runs the first line, so what
 * it can't read must not be in it. Node 12 still comes with Ubuntu 22.04.
 */
function refuseNewSigns(program: string): void {
  const tooNew = /\?\.[^\d]|\?\?|\|\|=|&&=|^await |\bstatic \{/;
  const bad = program.split("\n").find((line) => tooNew.test(line));
  if (bad !== undefined) {
    throw new Error(`Too new for an old Node: ${bad.trim()}`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const program = build();
  refuseNewSigns(program);
  const quoted = program.replace(/[\\`]|\$\{/g, (sign) => `\\${sign}`);
  writeFileSync(
    MODULE,
    `// Made by \`bun scripts/build-computer.ts\` from the folder "computer".
// Change it there.
export const STAMP =
  "${stampOf(program)}";

/** The program for the owner's computer, as one file. */
export const PROGRAM: string = \`${quoted}\`;
`,
  );
  console.log(`${MODULE}: ${Buffer.byteLength(program)} bytes`);
}
