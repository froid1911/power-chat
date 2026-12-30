import { beforeEach, describe, expect, it } from "vitest";
import {
  addMeeting,
  type Input,
  type MeetingText,
  type Vault,
} from "./lib/add.js";
import { ask } from "./lib/ask.js";
import { meetings } from "./index.js";

const TEXT: MeetingText = {
  header: "{}",
  title: "Meeting in Lounge, 2026-12-23",
  description: "They planned the launch.",
  content: "**Ann** (0:01): Monday?",
  author: "Ann, Bob",
  startedAt: "2026-12-23T10:00:00.000Z",
};

/** A knowledge vault that can fail at any step. */
class FakeVault implements Vault {
  meeting: MeetingText | null = TEXT;
  sources = new Map<
    string,
    { title: string | null; content: string | null; status: string }
  >();
  tasks: string[] = [];
  targets: unknown[] = [];
  done: string[] = [];
  failAt: string | null = null;
  hasQueue = true;
  private step(name: string) {
    if (this.failAt === name) {
      this.failAt = null;
      throw new Error(`broke off at ${name}`);
    }
    this.done.push(name);
  }
  text = () => Promise.resolve(this.meeting);
  source = () => Promise.resolve(this.sources.get("s") ?? null);
  create = () => {
    this.step("create");
    if (this.sources.has("s")) throw new Error("exists");
    this.sources.set("s", { title: null, content: null, status: "INBOX" });
    return Promise.resolve();
  };
  apply = (_: string, actions: Input[]) => {
    for (const { type, input } of actions) {
      this.step(type);
      const source = this.sources.get("s")!;
      if (type === "INGEST_SOURCE") {
        source.title = input.title as string;
        source.content = input.content as string;
      }
      if (type === "SET_SOURCE_STATUS") source.status = input.status as string;
      if (type === "ADD_TASK") {
        this.tasks.push(input.documentRef as string);
        this.targets.push(input.target);
      }
    }
    return Promise.resolve();
  };
  queue = () =>
    Promise.resolve(
      this.hasQueue ? { id: "q", documentRefs: [...this.tasks] } : null,
    );
}

let vault: FakeVault;
const add = () =>
  addMeeting(
    vault,
    "s",
    () => "now",
    () => "id",
  );
beforeEach(() => {
  vault = new FakeVault();
});

describe("adding a meeting to the vault", () => {
  it("adds a source and one task, and marks it last", async () => {
    expect(await add()).toBe("ADDED");
    expect(vault.done).toEqual([
      "create",
      "INGEST_SOURCE",
      "ADD_TASK",
      "SET_SOURCE_STATUS",
    ]);
    expect(vault.sources.get("s")).toEqual({
      title: TEXT.title,
      content: TEXT.content,
      status: "EXTRACTING",
    });
  });

  it("adds nothing when it is there", async () => {
    await add();
    vault.done = [];
    expect(await add()).toBe("ALREADY_THERE");
    expect(vault.done).toEqual([]);
  });

  it.each(["create", "INGEST_SOURCE", "ADD_TASK", "SET_SOURCE_STATUS"])(
    "goes on where it broke off: %s",
    async (step) => {
      vault.failAt = step;
      await expect(add()).rejects.toThrow("broke off");
      expect(await add()).toBe("ADDED");
      expect(vault.sources.size).toBe(1);
      expect(vault.tasks).toEqual(["s"]);
      expect(vault.targets).toEqual([TEXT.title]);
    },
  );

  it("adds nothing when the meeting was deleted meanwhile", async () => {
    vault.meeting = null;
    expect(await add()).toBe("WITHDRAWN");
    expect(vault.done).toEqual([]);
  });

  it("leaves it in the inbox of a vault without a pipeline", async () => {
    vault.hasQueue = false;
    expect(await add()).toBe("ADDED");
    expect(vault.sources.get("s")?.status).toBe("INBOX");
  });
});

describe("the piece", () => {
  it("lists every block", () => {
    expect(Object.keys(meetings.actions())).toEqual(["add-to-vault"]);
    expect(Object.keys(meetings.triggers())).toEqual(["new-meeting"]);
  });

  it("passes on what the API refuses", async () => {
    await expect(
      ask(
        { query: () => Promise.resolve({ errors: [{ message: "No." }] }) },
        "x",
        "{ x }",
      ),
    ).rejects.toThrow("No.");
  });
});
