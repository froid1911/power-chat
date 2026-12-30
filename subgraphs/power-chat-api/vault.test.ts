import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ChatServer } from "../../document-models/chat-server/index.js";
import { Tending } from "./meetings/tending.js";
import { Servers } from "./places/servers.js";
import {
  answer,
  deleteRecording,
  recordingById,
  startRecording,
  tryAgain,
} from "./recording.js";
import {
  RECORDING_NAMESPACE,
  type RecordingDB,
  type RecordingStore,
  setUpRecording,
} from "./recording-store.js";
import {
  type Arrival,
  LATE_MS,
  meetingsFor,
  sendOf,
  sendToVault,
  setVault,
  runs,
  shownState,
  shownVault,
  tellVault,
  tendVault,
  textForVault,
  transcriptOf,
  vaultOf,
  workflowOf,
  noteWorkflow,
  type VaultDeps,
} from "./vault.js";

const MINUTE = 60_000;
const T0 = Date.parse("2026-12-23T10:00:00.000Z");
const [ANN, BOB, EVE] = ["1", "2", "3"].map((c) => `0x${c.repeat(40)}`);

let db: RecordingStore;
let time: number;
let there: Map<string, Arrival>;
let nowPrivate: boolean;
let mayChoose: boolean;
let sources: number;
let renamed: Map<string, string>;
let summarize: ReturnType<typeof vi.fn<NonNullable<VaultDeps["summarize"]>>>;
let deps: VaultDeps;

beforeEach(async () => {
  db =
    await createTestRelationalDb().createNamespace<RecordingDB>(
      RECORDING_NAMESPACE,
    );
  await setUpRecording(db);
  time = T0;
  there = new Map();
  nowPrivate = false;
  mayChoose = true;
  sources = 0;
  renamed = new Map();
  summarize = vi.fn(() =>
    Promise.resolve("They planned the launch. **Next steps**\n- Ann: page"),
  );
  deps = {
    db,
    summarize,
    isPrivate: () => Promise.resolve(nowPrivate),
    arrival: (id) => Promise.resolve(there.get(id) ?? "NONE"),
    newSource: () =>
      Promise.resolve({ id: `source-${++sources}`, header: '{"nonce":"n"}' }),
    mayChoose: () => Promise.resolve(mayChoose),
    names: () => Promise.resolve((id, name) => renamed.get(id) ?? name),
    changed: () => undefined,
    now: () => time,
  };
});

const on = (driveId = "vault", by = ANN) =>
  setVault(db, "server", { driveId, name: "Our vault", by }, time);

/** A recorded meeting; its text is there unless `state` says otherwise. */
async function meeting(
  options: { private?: boolean; state?: "READY" | "INCOMPLETE" } = {},
) {
  const { id } = await startRecording(db, {
    serverId: "server",
    channelId: "lounge",
    channelName: "Lounge",
    title: "Lounge",
    documentId: "doc",
    startedBy: ANN,
    startedAt: new Date(time).toISOString(),
  });
  await tellVault(db, { id, server_id: "server" }, options.private ?? false);
  await answer(db, id, { id: ANN, name: "Ann" }, true);
  await answer(db, id, { id: BOB, name: "Bob" }, true);
  await answer(db, id, { id: EVE, name: "Eve" }, false);
  const say = async (user: string, piece: number, at: number, text: string) => {
    const file = `${id}-${user.at(-1)}`;
    await db
      .insertInto("recording_files")
      .values({
        id: file,
        recording_id: id,
        user_id: user,
        room: "r",
        track_id: `t-${user.at(-1)}`,
        egress_id: null,
        storage_key: file,
        state: "DONE",
        created_at: "",
        started_at: "",
        length_ms: 1,
        tries: 0,
        next_try: null,
      })
      .onConflict((oc) => oc.doNothing())
      .execute();
    await db
      .insertInto("recording_lines")
      .values({
        file_id: file,
        piece,
        recording_id: id,
        user_id: user,
        start_ms: at,
        end_ms: at + 1000,
        text,
        from_sample: 0,
        to_sample: 0,
        from_byte: 0,
        to_byte: 0,
      })
      .execute();
  };
  await say(ANN, 0, 1000, "Shall we launch on Monday?");
  await say(BOB, 0, 5000, "Yes, let's.");
  await say(ANN, 1, 65_000, "I'll write the page.");
  await db
    .updateTable("recordings")
    .set({
      state: options.state ?? "READY",
      ended_at: new Date(time + 30 * MINUTE).toISOString(),
    })
    .where("id", "=", id)
    .execute();
  return (await recordingById(db, id))!;
}
const tend = () => tendVault(deps);
const state = async (id: string) => (await sendOf(db, id))?.state;

describe("a meeting on its way to the vault", () => {
  it("goes there by itself once its text is complete", async () => {
    await on();
    const { id } = await meeting();
    await tend();
    expect(await state(id)).toBe("READY");
    const [due] = await meetingsFor(deps, ANN);
    expect(due).toMatchObject({ recordingId: id, driveId: "vault" });
    there.set(due.sourceId, "ALL");
    await tend();
    expect(await state(id)).toBe("SENT");
    expect(await meetingsFor(deps, ANN)).toEqual([]);
  });

  it("stays here without a vault, and when people weren't told of one", async () => {
    const before = await meeting();
    await on();
    await tend();
    expect(await sendOf(db, before.id)).toBeUndefined();
    expect(await sendToVault(db, before, ANN)).toBe("NOT_TOLD");
  });

  it("doesn't go to another vault than people were told about", async () => {
    await on("first");
    const one = await meeting();
    await on("second");
    await tend();
    expect(await state(one.id)).toBe("TOLD");
    expect(await sendToVault(db, one, ANN)).toBe("VAULT_OFF");
    await setVault(db, "server", null, time);
    expect(await sendToVault(db, one, ANN)).toBe("VAULT_OFF");
  });

  it.each([
    ["a private room", { private: true }],
    ["an incomplete text", { state: "INCOMPLETE" as const }],
  ])("waits for someone to send it: %s", async (_, options) => {
    await on();
    const one = await meeting(options);
    await tend();
    expect(await state(one.id)).toBe("TOLD");
    expect(shownState((await sendOf(db, one.id))!, one, true, time)).toBe(
      "HAND",
    );
    expect(await sendToVault(db, one, BOB)).toBeNull();
    await tend();
    expect(await state(one.id)).toBe("READY");
    expect((await sendOf(db, one.id))?.asked_by).toBe(BOB);
  });

  it("waits too when the room became private since", async () => {
    await on();
    const { id } = await meeting();
    nowPrivate = true;
    await tend();
    nowPrivate = false;
    await tend();
    expect(await state(id)).toBe("TOLD");
  });

  it("is handed only to the workflow of who chose the vault", async () => {
    await on();
    const { id } = await meeting();
    await tend();
    expect(await meetingsFor(deps, BOB)).toEqual([]);
    expect(await textForVault(deps, id, BOB)).toBeNull();
    expect(await textForVault(deps, id, ANN)).not.toBeNull();
  });

  it("is handed to nobody once who chose the vault may no longer do so", async () => {
    await on();
    const { id } = await meeting();
    await tend();
    mayChoose = false;
    expect(await meetingsFor(deps, ANN)).toEqual([]);
    expect(await textForVault(deps, id, ANN)).toBeNull();
    expect(await state(id)).toBe("READY");
  });

  it("still goes there when another chat of the same person was deleted", async () => {
    await on();
    const gone = await meeting();
    const here = await meeting();
    await tend();
    const vault = { driveId: "vault", name: "Our vault", by: ANN };
    await setVault(db, "gone", vault, time);
    for (const table of ["recordings", "meeting_sends"] as const) {
      const id = table === "recordings" ? "id" : "recording_id";
      await db
        .updateTable(table)
        .set({ server_id: "gone" })
        .where(id as never, "=", gone.id as never)
        .execute();
    }
    const { actions, reducer, utils } = ChatServer;
    const chat = [
      actions.addRole({
        id: "admin",
        name: "Admin",
        color: "#ffffff",
        permissions: ["ADMINISTRATOR"],
        hoist: true,
      }),
      actions.addMember({
        id: ANN,
        name: "Ann",
        joinedAt: new Date(T0).toISOString(),
      }),
      actions.assignRole({ memberId: ANN, roleId: "admin" }),
    ].reduce((doc, action) => reducer(doc, action), utils.createDocument());
    const get = (id: string) =>
      id === "server"
        ? Promise.resolve(chat)
        : Promise.reject(new Error(`Document not found: ${id}`));
    const clientsOf = () => ({ read: { get } });
    const { mayChoose } = await new Tending({
      clientsOf,
      authorizationService: { canManage: () => Promise.resolve(true) },
      tables: { recordings: () => Promise.resolve(db) },
      servers: new Servers({ clientsOf } as never),
    } as never).vaultDeps();
    expect(await meetingsFor({ ...deps, mayChoose }, ANN)).toMatchObject([
      { recordingId: here.id, serverId: "server" },
    ]);
    expect(await textForVault({ ...deps, mayChoose }, gone.id, ANN)).toBeNull();
  });

  it("knows from its asking whether the workflow runs", async () => {
    expect(runs(await workflowOf(db, ANN), time)).toBe(false);
    await noteWorkflow(db, ANN, { workflow_id: "flow" });
    expect(runs(await workflowOf(db, ANN), time)).toBe(false);
    await meetingsFor(deps, ANN);
    expect(await workflowOf(db, ANN)).toMatchObject({ workflow_id: "flow" });
    expect(runs(await workflowOf(db, ANN), time)).toBe(true);
    time += 6 * MINUTE;
    expect(runs(await workflowOf(db, ANN), time)).toBe(false);
  });

  it("says that a meeting from before stays here", async () => {
    const one = await meeting();
    const shown = async () =>
      shownVault(
        await sendOf(db, one.id),
        one,
        await vaultOf(db, "server"),
        time,
      );
    expect(await shown()).toBeNull();
    await on();
    expect(await shown()).toMatchObject({ state: "NOT_TOLD", sourceId: null });
    expect(await sendToVault(db, one, ANN)).toBe("NOT_TOLD");
  });

  it("is handed out again under the same id, less and less often", async () => {
    await on();
    await meeting();
    await tend();
    const [first] = await meetingsFor(deps, ANN);
    expect(await meetingsFor(deps, ANN)).toEqual([]);
    time += 2 * MINUTE;
    expect(await meetingsFor(deps, ANN)).toEqual([first]);
    time += 2 * MINUTE;
    expect(await meetingsFor(deps, ANN)).toEqual([]);
    time += 2 * MINUTE;
    expect(await meetingsFor(deps, ANN)).toEqual([first]);
  });

  it("is looked after closely just after the workflow took it", async () => {
    await on();
    const { id } = await meeting();
    await tend();
    expect(await tend()).toBe(false);
    const [due] = await meetingsFor(deps, ANN);
    expect(await tend()).toBe(true);
    there.set(due.sourceId, "ALL");
    expect(await tend()).toBe(false);
    expect(await state(id)).toBe("SENT");
  });

  it("counts as there when only its task is missing for long", async () => {
    await on();
    const { id } = await meeting();
    await tend();
    const [due] = await meetingsFor(deps, ANN);
    there.set(due.sourceId, { textSince: new Date(time).toISOString() });
    await tend();
    expect(await state(id)).toBe("READY");
    time += 11 * MINUTE;
    await tend();
    expect(await state(id)).toBe("SENT");
  });

  it("gets the time for its task from when it came, however late that is", async () => {
    await on();
    const { id } = await meeting();
    await tend();
    time += 60 * MINUTE;
    const [due] = await meetingsFor(deps, ANN);
    const source = {
      header: { lastModifiedAtUtcIso: new Date(time).toISOString() },
      state: { global: { content: "What was said", status: "INBOX" } },
    };
    const { arrival } = await new Tending({
      clientsOf: () => ({
        read: { find: () => Promise.resolve({ results: [{}] }) },
      }),
      tables: { recordings: () => Promise.resolve(db) },
      servers: { documentOrNull: () => Promise.resolve(source) },
    } as never).vaultDeps();
    deps.arrival = arrival;
    await tend();
    expect(await state(id)).toBe("READY");
    time += 2 * MINUTE;
    expect(await meetingsFor(deps, ANN)).toEqual([due]);
    time += 9 * MINUTE;
    await tend();
    expect(await state(id)).toBe("SENT");
  });

  it("says so when the workflow doesn't take it", async () => {
    await on();
    const one = await meeting();
    await tend();
    const shown = async () =>
      shownState((await sendOf(db, one.id))!, one, true, time);
    expect(await shown()).toBe("COMING");
    time += LATE_MS + 1;
    expect(await shown()).toBe("LATE");
  });
});

describe("a meeting whose missing text is tried again", () => {
  /** Takes some of the text away, until the function it gives puts it back. */
  const without = async (id: string, users: string[]) => {
    const mine = db
      .deleteFrom("recording_lines")
      .where("recording_id", "=", id)
      .where("user_id", "in", users);
    const lost = await mine.returningAll().execute();
    await db
      .updateTable("recording_files")
      .set({ state: "LOST" })
      .where("recording_id", "=", id)
      .where("user_id", "in", users)
      .execute();
    return async () => {
      await db.insertInto("recording_lines").values(lost).execute();
      await db
        .updateTable("recordings")
        .set({ state: "READY" })
        .where("id", "=", id)
        .execute();
    };
  };

  it("waits for that text, and goes there whole", async () => {
    await on();
    const one = await meeting({ state: "INCOMPLETE" });
    const found = await without(one.id, [BOB]);
    await sendToVault(db, one, ANN);
    await tend();
    expect((await textForVault(deps, one.id, ANN))?.content).toContain(
      "couldn't be written down",
    );
    expect(await tryAgain(db, one.id, time)).toBe(true);
    expect(await meetingsFor(deps, ANN)).toEqual([]);
    expect(await textForVault(deps, one.id, ANN)).toBeNull();
    await tend();
    expect(await state(one.id)).toBe("ASKED");
    expect(summarize).toHaveBeenCalledTimes(1);
    await found();
    await tend();
    expect(summarize).toHaveBeenCalledTimes(2);
    const text = await textForVault(deps, one.id, ANN);
    expect(text?.content).toContain("Yes, let's.");
    expect(text?.content).not.toContain("couldn't be written down");
    expect(await meetingsFor(deps, ANN)).toHaveLength(1);
  });

  it.each([
    ["by itself from a room open to all", false, "TOLD"],
    ["with the button from a private one", true, "HAND"],
  ] as const)(
    "goes there though it was empty before: %s",
    async (_, isPrivate, shown) => {
      await on();
      const one = await meeting({ state: "INCOMPLETE", private: isPrivate });
      const found = await without(one.id, [ANN, BOB]);
      await sendToVault(db, one, ANN);
      await tend();
      expect(await state(one.id)).toBe("EMPTY");
      await tryAgain(db, one.id, time);
      await found();
      const now = (await recordingById(db, one.id))!;
      expect(shownState((await sendOf(db, one.id))!, now, true, time)).toBe(
        shown,
      );
      if (isPrivate) expect(await sendToVault(db, now, ANN)).toBeNull();
      await tend();
      expect((await textForVault(deps, one.id, ANN))?.content).toContain(
        "Yes, let's.",
      );
    },
  );

  it.each([
    [false, "READY"],
    [true, "TOLD"],
  ] as const)(
    "isn't empty any more when its text came before an update (private: %s)",
    async (isPrivate, then) => {
      await on();
      const one = await meeting({ private: isPrivate });
      await db.updateTable("meeting_sends").set({ state: "EMPTY" }).execute();
      await tend();
      expect(await state(one.id)).toBe(then);
    },
  );

  it("stays empty without a word of anyone who agrees", async () => {
    await on();
    const one = await meeting();
    await db.updateTable("meeting_sends").set({ state: "EMPTY" }).execute();
    await db.updateTable("recording_answers").set({ agreed: 0 }).execute();
    const changed = vi.spyOn(deps, "changed");
    await tend();
    expect(await state(one.id)).toBe("EMPTY");
    expect(changed).not.toHaveBeenCalled();
  });
});

describe("the text for the vault", () => {
  it("has names, times and the summary, and nobody who declined", async () => {
    await on();
    const { id } = await meeting();
    // Words of someone who declined must not get out even if they were there.
    await db
      .insertInto("recording_files")
      .values({
        id: "eve",
        recording_id: id,
        user_id: EVE,
        room: "r",
        track_id: "t",
        egress_id: null,
        storage_key: "e",
        state: "DONE",
        created_at: "",
        started_at: "",
        length_ms: 1,
        tries: 0,
        next_try: null,
      })
      .execute();
    await db
      .insertInto("recording_lines")
      .values({
        file_id: "eve",
        piece: 0,
        recording_id: id,
        user_id: EVE,
        start_ms: 2000,
        end_ms: 3000,
        text: "my secret",
        from_sample: 0,
        to_sample: 0,
        from_byte: 0,
        to_byte: 0,
      })
      .execute();
    await tend();
    const text = (await textForVault(deps, id, ANN))!;
    expect(text.title).toBe("Meeting in Lounge, 2026-12-23 10:00 UTC");
    expect(text.author).toBe("Ann, Bob");
    expect(text.description).toBe("They planned the launch.");
    expect(text.content).toContain(
      "**Ann** (0:01): Shall we launch on Monday?",
    );
    expect(text.content).toContain("**Ann** (1:05): I'll write the page.");
    expect(text.content).toContain("## Summary");
    expect(JSON.stringify(text)).not.toMatch(/Eve|secret|0x/);
    expect(JSON.stringify(summarize.mock.calls)).not.toMatch(/Eve|secret|0x/);
  });

  it("calls people what they are called now, in summary and text", async () => {
    await on();
    const { id } = await meeting();
    renamed.set(BOB, "Robert (2222)");
    await tend();
    const text = (await textForVault(deps, id, ANN))!;
    expect(text.author).toBe("Ann, Robert (2222)");
    expect(text.content).toContain("**Robert (2222)** (0:05): Yes, let's.");
    expect(JSON.stringify([text, summarize.mock.calls])).not.toMatch(/Bob/);
  });

  it("keeps two people of one name apart", async () => {
    await on();
    const { id } = await meeting();
    await answer(db, id, { id: BOB, name: "Ann" }, true);
    await tend();
    const { author, content } = (await textForVault(deps, id, ANN))!;
    expect(author).toBe("Ann, Ann (2)");
    expect(content).toContain("**Ann (2)** (0:05): Yes, let's.");
  });

  it("goes without a summary when the model fails", async () => {
    summarize.mockRejectedValue(new Error("no budget"));
    await on();
    const { id } = await meeting();
    for (let i = 0; i < 3; i++) {
      await tend();
      time += 5 * MINUTE;
    }
    expect(summarize).toHaveBeenCalledTimes(3);
    const text = (await textForVault(deps, id, ANN))!;
    expect(text.content).not.toContain("Summary");
    expect(text.content).toContain("Yes, let's.");
  });

  it("says when a part is missing", async () => {
    await on();
    const one = await meeting({ state: "INCOMPLETE" });
    await sendToVault(db, one, ANN);
    await tend();
    expect((await textForVault(deps, one.id, ANN))?.content).toContain(
      "couldn't be written down",
    );
  });

  it("asks no model while the vault's app is missing here", async () => {
    await on();
    const { id } = await meeting();
    const newSource = deps.newSource;
    deps.newSource = () => Promise.reject(new Error("no such document model"));
    await tend();
    expect(summarize).not.toHaveBeenCalled();
    expect(await state(id)).toBe("ASKED");
    deps.newSource = newSource;
    await tend();
    expect(await state(id)).toBe("READY");
  });

  it("keeps its id when it is made ready again", async () => {
    await on();
    const { id } = await meeting();
    await tend();
    const before = (await sendOf(db, id))!.source_id;
    await answer(db, id, { id: BOB, name: "Bob" }, false);
    await tend();
    expect((await sendOf(db, id))!.source_id).toBe(before);
    expect(sources).toBe(1);
  });

  it("goes without the words someone took back, and with a new summary", async () => {
    await on();
    const { id } = await meeting();
    await tend();
    await answer(db, id, { id: BOB, name: "Bob" }, false);
    expect(await textForVault(deps, id, ANN)).toBeNull();
    summarize.mockResolvedValue("Ann planned the launch by herself.");
    await tend();
    const text = (await textForVault(deps, id, ANN))!;
    expect(JSON.stringify(text)).not.toMatch(/Bob|let's/);
    expect(text.content).toContain("by herself");
  });

  it("is summed up again only while its vault is chosen", async () => {
    await on();
    const { id } = await meeting();
    await tend();
    await setVault(db, "server", null, time);
    await answer(db, id, { id: BOB, name: "Bob" }, false);
    summarize.mockClear();
    expect(await tend()).toBe(false);
    expect(summarize).not.toHaveBeenCalled();
    expect(await state(id)).toBe("ASKED");
    await on();
    await tend();
    expect(summarize).toHaveBeenCalledOnce();
    expect(await state(id)).toBe("READY");
  });

  it("drops a summary whose words were taken back while it was written", async () => {
    await on();
    const { id } = await meeting();
    summarize.mockImplementationOnce(async () => {
      await answer(db, id, { id: BOB, name: "Bob" }, false);
      return "Bob agreed to Monday, he said.";
    });
    expect(await tend()).toBe(true);
    await tend();
    expect((await sendOf(db, id))?.summary).not.toContain("Bob");
  });

  it("isn't sent when nobody's words are left, or it is deleted", async () => {
    await on();
    const { id } = await meeting();
    await answer(db, id, { id: ANN, name: "Ann" }, false);
    await answer(db, id, { id: BOB, name: "Bob" }, false);
    await tend();
    expect(await state(id)).toBe("EMPTY");
    const other = await meeting();
    await tend();
    await deleteRecording(db, other.id);
    expect(await sendOf(db, other.id)).toBeUndefined();
    expect(await meetingsFor(deps, ANN)).toEqual([]);
  });

  it("puts what one person says in a row under one name", () => {
    expect(
      transcriptOf([
        { speaker: "Ann", startMs: 0, text: "a" },
        { speaker: "Ann", startMs: 9, text: "b" },
        { speaker: "Bob", startMs: 3_725_000, text: "c" },
      ]),
    ).toBe("**Ann** (0:00): a b\n\n**Bob** (1:02:05): c");
  });
});
