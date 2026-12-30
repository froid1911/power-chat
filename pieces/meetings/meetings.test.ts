import type { Action } from "document-model";
import { beforeEach, describe, expect, it } from "vitest";
import {
  addMeeting,
  type Input,
  type MeetingText,
  type Vault,
} from "./lib/add.js";
import { addToVault } from "./lib/actions/add-to-vault.js";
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
  list = () => Promise.resolve();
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

/** A drive as it is stored, whose list of files can fail once. */
function fakeReactor(driveType = "powerhouse/document-drive") {
  type Doc = {
    header: { id: string; documentType: string; name: string };
    state: { global: Record<string, unknown> };
  };
  const nodes = [{ id: "f", kind: "folder", name: "sources" }] as Array<{
    id: string;
    kind: string;
    name: string;
    parentFolder?: string;
    documentType?: string;
  }>;
  const drive: Doc = {
    header: { id: "vault", documentType: driveType, name: "Vault" },
    state: { global: { nodes } },
  };
  const documents = new Map<string, Doc>([["vault", drive]]);
  const broken = { at: "" };
  const execute = (id: string, _: string, actions: Action[]) => {
    for (const { type, input } of actions as Array<{
      type: string;
      input: Record<string, never>;
    }>) {
      if (broken.at === type) {
        broken.at = "";
        throw new Error("broke off");
      }
      const { global } = documents.get(id)!.state;
      if (type === "ADD_FILE") nodes.push({ kind: "file", ...input } as never);
      if (type === "INGEST_SOURCE") Object.assign(global, input);
    }
    const outcomes = actions.map((a) => ({ actionId: a.id, kind: "applied" }));
    return Promise.resolve({
      readable: Promise.resolve({ job: { result: { actions: outcomes } } }),
    });
  };
  const reactor = {
    query: () =>
      Promise.resolve({
        data: {
          powerChatMeetingForVault: {
            ...TEXT,
            header: JSON.stringify({ id: "s" }),
          },
        },
      }),
    get: (id: string) => Promise.resolve(documents.get(id)),
    find: ({ ids }: { ids?: string[] }) =>
      Promise.resolve({
        results: (ids ?? []).flatMap((id) => documents.get(id) ?? []),
      }),
    newDocument: (documentType: string, { name }: { name: string }) =>
      Promise.resolve({
        header: { id: "new", documentType, name },
        state: { global: { title: null, content: null, status: "INBOX" } },
      }),
    drives: { listNodes: () => Promise.resolve({ results: nodes }) },
    write: {
      execute,
      drives: {
        // As the reactor does: the document first, then the drive's list.
        addFile: async (id: string, document: Doc, parentFolder?: string) => {
          const { id: own, name, documentType } = document.header;
          documents.set(own, document);
          const input = { id: own, name, documentType, parentFolder };
          return execute(id, "main", [{ type: "ADD_FILE", input } as Action]);
        },
      },
    },
  };
  const run = () =>
    addToVault.run({
      propsValue: { recordingId: "r", driveId: "vault", sourceId: "s" },
      reactor,
    } as unknown as Parameters<typeof addToVault.run>[0]);
  return { run, nodes, broken };
}

describe("a source in the vault's list of files", () => {
  const files = (nodes: Array<{ kind: string }>) =>
    nodes.filter(({ kind }) => kind === "file");
  const LISTED = {
    id: "s",
    kind: "file",
    name: TEXT.title,
    documentType: "bai/source",
    parentFolder: "f",
  };

  it.each(["ADD_FILE", "INGEST_SOURCE"])(
    "is there once, also when a run broke off at %s",
    async (step) => {
      const { run, nodes, broken } = fakeReactor();
      broken.at = step;
      await expect(run()).rejects.toThrow("broke off");
      expect(await run()).toEqual({ result: "ADDED", sourceId: "s" });
      expect(files(nodes)).toEqual([LISTED]);
    },
  );

  it("isn't written into a drive that lists its files another way", async () => {
    const { run, nodes, broken } = fakeReactor("powerhouse/reactor-drive");
    broken.at = "ADD_FILE";
    await expect(run()).rejects.toThrow("broke off");
    expect(await run()).toEqual({ result: "ADDED", sourceId: "s" });
    expect(files(nodes)).toEqual([]);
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
