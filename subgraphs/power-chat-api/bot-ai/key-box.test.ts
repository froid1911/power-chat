import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { KeyBox } from "./key-box.js";

const MASTER = "0123456789abcdef".repeat(4);
const KEY = "sk-or-v1-made-up-for-tests";

const boxOf = (env: Record<string, string>) => {
  const box = KeyBox.from(env);
  if (!box) throw new Error("no box");
  return box;
};

describe("a sealed key", () => {
  const box = boxOf({ PH_WORKFLOWS_SECRETS_MASTER_KEY: MASTER });

  it("opens for its bot alone", () => {
    const sealed = box.seal(KEY, "bot-a");
    expect(box.open(sealed, "bot-a")).toBe(KEY);
    expect(() => box.open(sealed, "bot-b")).toThrow(/can't be opened/);
  });

  it("shows nothing, and is never the same twice", () => {
    const sealed = box.seal(KEY, "bot-a");
    expect(sealed).not.toContain("made-up");
    expect(box.seal(KEY, "bot-a")).not.toBe(sealed);
    expect(inspect(box, { showHidden: true, depth: 5 })).not.toMatch(/<Buffer/);
  });

  it("doesn't open once changed, cut or with another master key", () => {
    const sealed = box.seal(KEY, "bot-a");
    const at = sealed.length - 6;
    const other = sealed[at] === "A" ? "B" : "A";
    const changed = sealed.slice(0, at) + other + sealed.slice(at + 1);
    const another = boxOf({
      PH_WORKFLOWS_SECRETS_MASTER_KEY: "f".repeat(64),
    });
    for (const wrong of [changed, sealed.slice(0, 12), "", KEY]) {
      expect(() => box.open(wrong, "bot-a")).toThrow(/can't be opened/);
    }
    expect(() => another.open(sealed, "bot-a")).toThrow(/can't be opened/);
  });
});

describe("without a master key", () => {
  let folder = "";
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "power-chat-bots-"));
  });
  afterEach(() => {
    rmSync(folder, { recursive: true });
  });

  it("one's own computer gets a file only its user can read", () => {
    const env = { PH_USER_DATA_DIR: folder };
    const sealed = boxOf(env).seal(KEY, "bot-a");
    expect(boxOf(env).open(sealed, "bot-a")).toBe(KEY);
    const file = join(folder, ".ph", "power-chat-bots.key");
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readFileSync(file, "utf8").trim()).toMatch(/^[0-9a-f]{64}$/);
    // One that is broken isn't replaced: keys may hang on it.
    writeFileSync(file, "half");
    expect(KeyBox.from(env)).toBeNull();
  });

  it("a real server keeps none", () => {
    const env = { PH_USER_DATA_DIR: folder };
    for (const more of [
      { DATABASE_URL: "postgres://db/x" },
      { PH_SWITCHBOARD_DATABASE_URL: "postgresql://db/x" },
      { NODE_ENV: "production" },
      { PH_WORKFLOWS_SECRETS_MASTER_KEY: "too short" },
    ]) {
      expect(KeyBox.from({ ...env, ...more })).toBeNull();
    }
    expect(() => statSync(join(folder, ".ph"))).toThrow();
  });
});
