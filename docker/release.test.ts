/** What the release workflow and the server image run, with stand-ins for their commands. */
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

const VALUES: Partial<Record<string, string>> = {
  "env.DOCKER_REGISTRY": "images.example",
  "secrets.DOCKER_USERNAME": "robot",
  "secrets.DOCKER_PASSWORD": "a word",
  "needs.prepare.outputs.project_name": "chat",
  "needs.prepare.outputs.channel": "staging",
  "needs.update-and-publish.outputs.new_version": "1.2.3",
};

/** The steps of the workflow in their order, each with what it runs. */
const steps = read("../.github/workflows/sync-and-publish.yml")
  .split(/^ {6}- name: /m)
  .slice(1)
  .map((text) => {
    const [, block, line]: (string | undefined)[] =
      /^ {8}run: (?:\|\n((?:(?: {10}.*)?\n)+)|(.*))/m.exec(text) ?? [];
    return {
      name: text.split("\n")[0],
      script: (block?.replace(/^ {10}/gm, "") ?? line ?? "").replace(
        /\$\{\{ (\S+) \}\}/g,
        (_, name: string) => VALUES[name] ?? "",
      ),
    };
  });

const step = (part: string) => {
  const at = steps.findIndex(({ script }) => script.includes(part));
  expect(at, part).toBeGreaterThan(-1);
  return at;
};

/** Runs a step as GitHub does: with bash, which stops at the first failure. */
const runStep = (at: number, env = {}) =>
  run("bash", ["-e", "-c", steps[at].script], env);

it("installs the command that updates Powerhouse before it is called", () => {
  standIn("bun");
  expect(runStep(step("ph update") - 1).status).toBe(0);
  expect(calls()).toEqual([["bun", "add", "-g", "ph-cmd@staging"]]);
});

it("sets the images up for the channel when no version was given", () => {
  const output = join(dir, "output");
  const env = { GITHUB_OUTPUT: output, GITHUB_REPOSITORY: "team/chat" };
  expect(runStep(step("CHANNEL:-staging"), env).status).toBe(0);
  const lines = readFileSync(output, "utf8").split("\n");
  expect(lines).toContain("channel=staging");
  expect(lines).toContain("version=staging");
});

it("raises the version before the build that carries it", () => {
  const raised = step("bun pm version");
  const built = step("bun run build");
  expect(raised).toBeLessThan(built);
  expect(built).toBeLessThan(step("npm publish"));
});

const PROJECTS = "https://images.example/api/v2.0/projects";

/** What the step about the project asks for, and whether it makes one. */
function projectStep(status: string, found: string) {
  standIn("curl", `case "$*" in *http_code*) printf ${status};; esac`);
  // Like the real one it reads to the end, so curl has noted its call by then.
  standIn("jq", `cat > /dev/null; echo "${found}"`);
  const { status: code } = runStep(step("api/v2.0/projects"));
  const made = calls().find((call) => call.includes("POST"));
  return { code, made };
}

it("goes on with a project for the images that is there", () => {
  expect(projectStep("200", "chat")).toEqual({ code: 0, made: undefined });
  const asked = calls().filter(([name]) => name === "curl");
  expect(asked.map((call) => call.at(-1))).toEqual([
    `${PROJECTS}?name=chat`,
    `${PROJECTS}?name=chat`,
  ]);
  expect(asked[0]).toContain("robot:a word");
  expect(calls()).toContainEqual([
    "jq",
    "-r",
    '.[] | select(.name=="chat") | .name',
  ]);
});

it.each(["200", "404"])("makes the project after a %s without it", (status) => {
  const { code, made } = projectStep(status, "");
  expect(code).toBe(0);
  expect(made?.at(-1)).toBe(PROJECTS);
  expect(JSON.parse(made?.at(-2) ?? "")).toEqual({
    project_name: "chat",
    public: false,
  });
});

it("names the images in the summary", () => {
  const summary = join(dir, "summary");
  runStep(step("### Docker Images"), { GITHUB_STEP_SUMMARY: summary });
  const lines = readFileSync(summary, "utf8").split("\n");
  expect(lines).toContain("- `images.example/chat/connect:v1.2.3`");
  expect(lines).toContain("- `images.example/chat/switchboard:v1.2.3`");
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
