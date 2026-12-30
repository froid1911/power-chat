/** What bots change in other apps, by an offer that is made up. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatServer } from "../../../document-models/chat-server/index.js";
import { NotStored } from "../write-requests.js";
import type { AskResult } from "../bot-ai/types.js";
import {
  type AssistantChange,
  ASSISTANTS,
  type ChangeCtx,
  type ChangeDone,
} from "./assistants.js";
import type { ChangeMode } from "./change-modes.js";
import { Changes } from "./changes.js";
import { changeById, setUpChanges } from "./changes-store.js";
import { isAllTheirs, planFrom } from "./changes-tool.js";
import { type Asked, said, standIn } from "./stand-in.js";
import { fillApps } from "./stand-in-apps.js";
import { changeTask, tasksWhere } from "./task-store.js";

const { actions } = ChatServer;
const DAY = 24 * 60 * 60_000;

const registry = new Map<string, unknown>();
beforeEach(() => {
  registry.clear();
  (globalThis as Record<symbol, unknown>)[ASSISTANTS] = registry;
});
afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[ASSISTANTS];
  vi.useRealTimers();
});

type Modes = Record<string, ChangeMode>;

/** A chat with Fred, who reads the team's vault. Ann is his owner. */
async function setUp(modes: Modes = { add_note: "ASK" }) {
  const all = await standIn();
  const drives = fillApps(all.apps);
  const { vault } = drives;
  // Olga runs the chat like Ann, and has no right in the vault. Nor has Dan.
  vault.writers = new Set(["ann", "cleo"]);
  /** How often each change was planned and done, and with what. */
  const ran: Array<{ name: string; todo: unknown; ctx: ChangeCtx }> = [];
  const app = {
    /** How the vault is now. */
    revision: 1,
    plans: 0,
    run: null as ((ctx: ChangeCtx) => Promise<void>) | null,
    /** Where the app leads on to afterwards. */
    links: null as unknown,
  };
  const change = (
    name: string,
    careful: boolean,
    plan: AssistantChange["plan"],
    properties: object,
  ): AssistantChange => ({
    name,
    label: `Do ${name}`,
    about: `Does ${name}.`,
    description: `Does ${name} in the vault.`,
    parameters: { type: "object", properties, required: [] },
    careful,
    plan: (args, ctx) => {
      app.plans += 1;
      return plan(args, ctx);
    },
    run: async (todo, ctx) => {
      ran.push({ name, todo, ctx });
      if (app.run) await app.run(ctx);
      await ctx.change("made-up", "mutation { doIt }", { todo });
      return {
        text: `It is in the vault, ${ctx.by.decided}.`,
        documents: [
          { id: "note-lease", title: "The lease" },
          { id: "note-nowhere", title: "Not there" },
        ],
        links: app.links as ChangeDone["links"],
      };
    },
  });
  const text = { type: "string" };
  const offer = () => ({
    version: 1,
    editors: ["knowledge-vault"],
    types: [],
    name: "Knowledge vault",
    about: "Notes.",
    instructions: "",
    tools: [],
    changes: [
      change(
        "add_note",
        false,
        ({ title, text: words }, { driveId }) =>
          title === "bad"
            ? Promise.reject(new Error("There is a note like that already"))
            : Promise.resolve({
                title: `Add the note “${String(title)}”`,
                lines: [{ label: "Text", after: String(words) }],
                touches: [driveId],
                basis: `r${app.revision}`,
                todo: { title, words },
              }),
        { title: text, text },
      ),
      change(
        "set_status",
        false,
        ({ id, status }) =>
          Promise.resolve({
            title: "Set a status",
            lines: [
              { label: "Status", before: "DRAFT", after: String(status) },
            ],
            touches: [String(id)],
            basis: `r${app.revision}`,
            todo: { id, status },
          }),
        { id: text, status: text },
      ),
      change(
        "drop_note",
        true,
        ({ id }) =>
          Promise.resolve({
            title: "Delete a note",
            lines: [],
            touches: [String(id)],
            basis: `r${app.revision}`,
            todo: { id },
          }),
        { id: text },
      ),
    ],
  });
  registry.set("@test/vault", offer());
  const botId = await all.make();
  const by = all.by("ann");
  await all.bots.setApp(by, botId, {
    driveId: "vault-1",
    topics: null,
    types: null,
  });
  const set = (changes: Modes, who = "ann") =>
    all.bots.setAppChanges(
      all.by(who),
      botId,
      "vault-1",
      Object.entries(changes).map(([name, mode]) => ({ name, mode })),
    );
  await set(modes);
  const { changes } = all.bots;
  const idsIn = () =>
    all.posts.flatMap(({ content }) =>
      [...content.matchAll(/<\?change=([\w-]+)>/g)].map(([, id]) => id),
    );
  const see = (id: string, who = "ann") => changes.one(all.by(who), id);
  const row = async (id: string) => {
    const found = await changeById(all.db, id);
    if (!found) throw new Error("no such change");
    return found;
  };
  /** The AI calls these, and says what it heard. */
  const calls = (...list: Array<[string, object]>) => {
    all.world.think = async (options: Asked): Promise<AskResult> => {
      const heard = [];
      for (const [name, args] of list) {
        heard.push(
          await options.call(name, args).catch((e: Error) => e.message),
        );
      }
      told.push(...heard);
      return said("Look at this.");
    };
  };
  const told: string[] = [];
  /** Has somebody ask for a note, and gives the id of its card. */
  const proposed = async (who = "cleo", words = "@Fred write that down") => {
    calls(["add_note", { title: "Oak", text: "An oak." }]);
    await all.ask("general-id", who, words);
    const id = idsIn().at(-1);
    if (!id) throw new Error(`no card: ${told.join("\n")}`);
    return id;
  };
  const decide = (id: string, who = "cleo", yes = true, on = changes) =>
    on.decide(all.by(who), id, yes);
  const refusal = (task: Promise<unknown>) =>
    task.then(
      () => null,
      (error: Error) => error.message,
    );
  return {
    ...all,
    ...{ drives, vault, ran, app, offer, botId, set, changes, idsIn },
    ...{ see, row, calls, told, proposed, decide, refusal },
  };
}

describe("a change that a bot proposes", () => {
  it("is a card that shows all of it, and nothing happens yet", async () => {
    const w = await setUp();
    const id = await w.proposed();
    expect(w.posts.at(-1)?.content).toBe(
      `Look at this.\n\n[Add the note “Oak”](<?change=${id}>)`,
    );
    expect(await w.see(id, "cleo")).toEqual({
      id,
      botId: `bot:${w.botId}`,
      serverId: "team",
      channelId: "general-id",
      messageId: w.posts.at(-1)?.id,
      askerId: "cleo",
      askerName: "Cleo",
      driveId: "vault-1",
      appName: "Team vault",
      label: "Do add_note",
      title: "Add the note “Oak”",
      lines: [{ label: "Text", before: null, after: "An oak." }],
      careful: false,
      needsSignature: false,
      state: "PROPOSED",
      at: expect.any(String) as string,
      endsAt: expect.any(String) as string,
      mayDecide: true,
      whyNot: null,
      decidedBy: null,
      decidedByName: null,
      decidedAt: null,
      result: null,
      documents: [],
    });
    expect(w.ran).toEqual([]);
    expect(w.apps.changed).toEqual([]);
    expect(w.told[0]).toMatch(/Nothing is changed before somebody says yes/);
    expect(w.asked[0].system).toMatch(/Never say that something was changed/);
    expect(w.asked[0].system).toContain('  - In "Team vault": Do add_note\n');
  });

  it("leads on into the app, and nowhere else", async () => {
    const w = await setUp();
    w.app.links = [
      { label: "Join the call", at: "?meet=room-1" },
      { label: "Elsewhere", at: "https://bad.example/?meet=room-1" },
      { label: "Another app", at: "/d/other?meet=room-1" },
      { label: "", at: "#nameless" },
      { label: "In pieces", at: "?a=\nb" },
      { label: "The meeting", at: "#/meeting/1" },
      { label: "Third", at: "?a=3" },
      { label: "One too many", at: "?a=4" },
      "rubbish",
    ];
    const done = await w.decide(await w.proposed("dan"), "cleo");
    const there = { driveId: "vault-1", kind: "" };
    expect(done.documents).toEqual([
      { id: "?meet=room-1", title: "Join the call", ...there },
      { id: "#/meeting/1", title: "The meeting", ...there },
      { id: "?a=3", title: "Third", ...there },
      expect.objectContaining({ id: "note-lease" }),
    ]);
  });

  it("happens in the owner's name once somebody who may says yes", async () => {
    const w = await setUp();
    const id = await w.proposed("dan");
    const done = await w.decide(id, "cleo");
    expect(done).toMatchObject({
      state: "DONE",
      askerName: "Dan",
      decidedBy: "cleo",
      decidedByName: "Cleo",
      result: "It is in the vault, Cleo.",
      mayDecide: false,
      endsAt: null,
      // Only what there is.
      documents: [
        {
          id: "note-lease",
          title: "The lease",
          driveId: "vault-1",
          kind: "bai/knowledge-note",
        },
      ],
    });
    expect(w.apps.changed).toEqual([
      {
        owner: "ann",
        subgraph: "made-up",
        mutation: "mutation { doIt }",
        values: { todo: { title: "Oak", words: "An oak." } },
      },
    ]);
    expect(w.ran[0].ctx).toMatchObject({
      changeId: id,
      driveId: "vault-1",
      by: { bot: "Fred", owner: "Ann", asker: "Dan", decided: "Cleo" },
    });
    // Proposed, taken on, done: whoever sees the card hears of the last two.
    expect(w.changesTold).toEqual([id, id]);
    // It doesn't answer once more.
    expect(w.posts).toHaveLength(1);
  });

  it("is known to the AI before it has the app's tools", async () => {
    const w = await setUp();
    const long = { ...w.offer(), instructions: "Read this. ".repeat(600) };
    registry.set("@test/vault", long);
    w.world.think = async ({ system, call }) => {
      expect(system).toContain(
        'In "Team vault": Do add_note (first call open_app with "Knowledge vault"',
      );
      await expect(call("add_note")).rejects.toThrow();
      await call("open_app", { app: "Knowledge vault" });
      return said(await call("add_note", { title: "Oak", text: "An oak." }));
    };
    await w.ask("general-id", "cleo", "@Fred write that down");
    expect(w.idsIn()).toHaveLength(1);
  });

  it("isn't promised by a bot whose AI can't use tools", async () => {
    const w = await setUp();
    await w.db
      .updateTable("bots")
      .set({ uses_tools: false })
      .where("id", "=", w.botId)
      .execute();
    w.calls();
    await w.ask("general-id", "cleo", "@Fred write that down");
    expect(w.asked[0].tools).toEqual([]);
    expect(w.asked[0].system).not.toMatch(/Do add_note|<guide>|puts a card/);
    // Nor that it could do so elsewhere.
    w.vault.readers = new Set(["ann", "cleo"]);
    await w.ask("general-id", "cleo", "@Fred write that down");
    expect(w.asked[1].system).not.toContain("you may elsewhere");
  });

  it("is off until an administrator allows it", async () => {
    const w = await setUp({});
    w.calls(["add_note", { title: "Oak", text: "An oak." }]);
    await w.ask("general-id", "cleo", "@Fred write that down");
    expect(w.told).toEqual(["no tool add_note"]);
    expect(w.asked[0].system).not.toMatch(
      /Changes in the team's other apps|Not everybody here can open/,
    );
    expect(w.asked[0].system).toMatch(
      /Here you can only read the team's other/,
    );
    const [app] = await w.bots.appsOf(w.by("ann"), w.botId);
    expect(app.changes).toEqual(
      ["add_note", "set_status", "drop_note"].map((name) => ({
        name,
        label: `Do ${name}`,
        about: `Does ${name}.`,
        careful: name === "drop_note",
        mode: "OFF",
      })),
    );
  });

  it("isn't told to an administrator who can't open the app, only that", async () => {
    const w = await setUp();
    const seenBy = async (who: string) => {
      const [app] = await w.bots.appsOf(w.by(who), w.botId);
      return [app.changes.length, app.changesHidden];
    };
    expect(await seenBy("olga")).toEqual([3, false]);
    w.vault.readers = new Set(["ann"]);
    expect(await seenBy("olga")).toEqual([0, true]);
    expect(await seenBy("ann")).toEqual([3, false]);
    // Its owner can't open it either: then the bot changes nothing there.
    w.vault.readers = new Set();
    expect(await seenBy("olga")).toEqual([0, false]);
  });

  it("isn't there where not everybody can open the app", async () => {
    const w = await setUp();
    w.vault.readers = new Set(["ann", "cleo"]);
    w.calls(["add_note", { title: "Oak", text: "An oak." }]);
    await w.ask("general-id", "cleo", "@Fred write that down");
    expect(w.told).toEqual(["no tool add_note"]);
    // It says why, and sends nobody to an administrator for it.
    const { system } = w.asked[0];
    expect(system).toMatch(/Not everybody here can open "Team vault"/);
    expect(system).not.toMatch(/Here you can only read/);
    // Nor in a vault of which it reads a part.
    w.vault.readers = new Set(["ann", "olga", "cleo", "dan"]);
    const part = { driveId: "vault-1", topics: ["office"], types: null };
    await w.bots.setApp(w.by("ann"), w.botId, part);
    await w.ask("general-id", "cleo", "@Fred write that down");
    expect(w.told).toEqual(["no tool add_note", "no tool add_note"]);
    expect(w.asked[1].system).not.toMatch(/Not everybody here can open/);
    const [app] = await w.bots.appsOf(w.by("ann"), w.botId);
    expect(app.changes).toEqual([]);
  });

  it("isn't proposed when the bot's owner may not do it", async () => {
    const w = await setUp();
    w.vault.writers = new Set(["cleo"]);
    w.calls(["add_note", { title: "Oak", text: "An oak." }]);
    await w.ask("general-id", "cleo", "@Fred write that down");
    expect(w.idsIn()).toEqual([]);
    expect(w.told[0]).toMatch(/responsible for you may not change that/);
  });

  it("isn't proposed when the app says that it can't be done", async () => {
    const w = await setUp();
    w.calls(["add_note", { title: "bad", text: "x" }]);
    await w.ask("general-id", "cleo", "@Fred write that down");
    expect(w.idsIn()).toEqual([]);
    expect(w.told[0]).toMatch(
      /nothing was changed.*\nThere is a note like that already\.$/s,
    );
  });

  it("is told to the AI as it stands, when it reads its answer later", async () => {
    const w = await setUp();
    const id = await w.proposed();
    w.calls();
    await w.ask("general-id", "cleo", "@Fred did you do it?");
    const last = () => JSON.stringify(w.asked.at(-1)?.turns);
    expect(last()).toMatch(/Add the note “Oak”.{0,6}: nobody has said yes yet/);
    await w.decide(id);
    await w.ask("general-id", "cleo", "@Fred and now?");
    expect(last()).toMatch(
      /Add the note “Oak”.{0,6}: somebody said yes, and it is done\. Its card says: .{0,6}It is in the vault, Cleo\./,
    );
    expect(last()).not.toContain("?change=");
  });

  it("comes to nothing when a bot is only tried out", async () => {
    const w = await setUp({ add_note: "DIRECT" });
    w.calls(["add_note", { title: "Oak", text: "An oak." }]);
    const words = "Add a note Oak: An oak.";
    const tried = await w.bots.tryOut(w.by("ann"), w.botId, words, null);
    expect(tried.text).toBe("Look at this.");
    expect(w.told[0]).toMatch(/only tried out/);
    expect(w.ran).toEqual([]);
  });
});

describe("who can say yes", () => {
  it("is who may do it themselves, whatever they are in the chat", async () => {
    const w = await setUp();
    const id = await w.proposed();
    // An administrator of the chat without a right in the app.
    for (const who of ["olga", "dan"]) {
      const seen = await w.see(id, who);
      expect(seen).toMatchObject({ mayDecide: false, state: "PROPOSED" });
      expect(seen?.whyNot).toContain("Only somebody who is signed in");
      for (const yes of [true, false]) {
        const no = await w.refusal(w.decide(id, who, yes));
        expect(no).toBe(seen?.whyNot);
      }
    }
    expect(w.ran).toEqual([]);
    expect(await w.decide(id, "cleo", false)).toMatchObject({
      state: "DECLINED",
      decidedByName: "Cleo",
    });
    expect(await w.decide(id, "ann")).toMatchObject({ state: "DECLINED" });
    expect(w.ran).toEqual([]);
  });

  it("needs a right to each document that it touches", async () => {
    const w = await setUp({ set_status: "ASK" });
    w.calls(["set_status", { id: "note-lease", status: "DONE" }]);
    await w.ask("general-id", "cleo", "@Fred set the lease to done");
    const [id] = w.idsIn();
    const asked: Array<[string, string]> = [];
    w.apps.deps.mayWrite = (at, who) => {
      asked.push([at, who]);
      return Promise.resolve(who === "ann");
    };
    expect(await w.refusal(w.decide(id, "cleo"))).not.toBeNull();
    expect(asked).toEqual([["note-lease", "cleo"]]);
  });

  it("shows no more than a title to who can't open the app", async () => {
    const w = await setUp();
    const id = await w.proposed();
    await w.decide(id);
    w.vault.readers = new Set(["ann"]);
    const seen = await w.see(id, "dan");
    expect(seen).toMatchObject({ title: "Add the note “Oak”", state: "DONE" });
    expect(seen).toMatchObject({ lines: [], result: null, documents: [] });
  });

  it("says nothing of it elsewhere, wherever its card is copied to", async () => {
    const w = await setUp();
    await w.bots.setChannel(w.by("ann"), w.botId, "ops-id", "MENTIONED", true);
    w.calls(["add_note", { title: "Oak", text: "An oak." }]);
    await w.ask("ops-id", "ann", "@Fred write that down");
    const [id] = w.idsIn();
    expect(await w.see(id, "dan")).not.toBeNull();
    // Cleo may write to the vault, but doesn't see #ops.
    expect(await w.see(id, "cleo")).toBeNull();
    expect(await w.refusal(w.decide(id, "cleo"))).toMatch(/no such change/);
    const elsewhere = { ...w.by("ann"), serverId: "another" };
    expect(await w.changes.one(elsewhere, id)).toBeNull();
  });
});

describe("in a direct conversation", () => {
  it("is for whoever is in it, also where others can't open the app", async () => {
    const w = await setUp();
    w.vault.readers = new Set(["ann", "cleo"]);
    const place = w.talk("cleo", w.botId);
    const by = (actor: string) => ({
      serverId: place,
      actor,
      state: {
        ...w.state(),
        members: (w.conversations.get(place)?.participants ?? []) as never,
        channels: [{ ...w.state().channels[0], id: place }],
      },
    });
    w.calls(["add_note", { title: "Oak", text: "An oak." }]);
    await w.ask(place, "cleo", "write that down");
    const [id] = w.idsIn();
    // Not for its owner, not even as an administrator.
    expect(await w.changes.one(by("ann"), id)).toBeNull();
    expect(await w.see(id, "ann")).toBeNull();
    expect(await w.refusal(w.decide(id, "ann"))).toMatch(/no such change/);
    expect(await w.changes.one(by("cleo"), id)).toMatchObject({
      serverId: place,
      mayDecide: true,
    });
    const done = await w.changes.decide(by("cleo"), id, true);
    expect(done).toMatchObject({ state: "DONE", decidedByName: "Cleo" });
    expect(w.apps.changed).toMatchObject([{ owner: "ann" }]);
  });
});

describe("what can have changed before somebody says yes", () => {
  it.each<[string, (w: Awaited<ReturnType<typeof setUp>>) => unknown, RegExp]>([
    [
      "the owner lost the right",
      (w) => (w.vault.writers = new Set(["cleo"])),
      /^Ann, who answers for Fred, may not change this/,
    ],
    [
      "the owner can't open the app",
      (w) => (w.vault.readers = new Set(["olga", "cleo", "dan"])),
      /^Fred may not change this in Team vault from here any more/,
    ],
    [
      "somebody in the channel can't open the app",
      (w) => (w.vault.readers = new Set(["ann", "olga", "cleo"])),
      /from here any more/,
    ],
    [
      "it was switched off",
      (w) => w.set({ add_note: "OFF" }),
      /from here any more/,
    ],
    [
      "the app was disconnected",
      (w) => w.bots.removeApp(w.by("ann"), w.botId, "vault-1"),
      /from here any more/,
    ],
    ["the app is gone", () => registry.clear(), /from here any more/],
    [
      "the app doesn't offer it any more",
      (w) => registry.set("@test/vault", { ...w.offer(), changes: [] }),
      /from here any more/,
    ],
    [
      "the bot is paused",
      (w) => w.bots.pause(w.by("ann"), w.botId, true),
      /^Fred is paused/,
    ],
    [
      "somebody else answers for the bot",
      async (w) => {
        await w.bots.pause(w.by("olga"), w.botId, true);
        await w.bots.pause(w.by("olga"), w.botId, false);
      },
      /^Whoever answered for Fred doesn't any more/,
    ],
    [
      "the owner is no administrator",
      (w) =>
        w.change([actions.unassignRole({ memberId: "ann", roleId: "admin" })]),
      /^Whoever answered for Fred doesn't any more/,
    ],
    [
      "the message was deleted",
      (w) => w.messages.forEach((m) => (m.deleted = m.id.startsWith("bot-"))),
      /message with this card was deleted/,
    ],
    [
      "the app can't be reached",
      (w) =>
        (w.apps.deps.mayWrite = () => Promise.reject(new Error("quicksilver"))),
      /^Team vault can't be reached right now\.$/,
    ],
  ])("%s", async (_, before, why) => {
    const w = await setUp();
    const id = await w.proposed();
    await before(w);
    const seen = await w.see(id, "cleo");
    expect(seen).toMatchObject({ state: "PROPOSED", mayDecide: false });
    expect(seen?.whyNot).toMatch(why);
    expect(await w.refusal(w.decide(id))).toMatch(why);
    expect(w.ran).toEqual([]);
  });

  it.each(["ann", "cleo"])(
    "%s lost the right while the app was working it out once more",
    async (who) => {
      const w = await setUp();
      const id = await w.proposed();
      const before = { ...w.apps.deps };
      const { plans } = w.app;
      w.apps.deps.documentsIn = (driveId) => {
        if (w.app.plans > plans) w.vault.writers.delete(who);
        return before.documentsIn(driveId);
      };
      const seen = await w.decide(id);
      expect(seen.state).toBe("FAILED");
      expect(seen.result).toMatch(/^Nothing was changed: not everybody/);
      expect(w.ran).toEqual([]);
    },
  );

  it("the bot was deleted: the card stays and is over", async () => {
    const w = await setUp();
    const [open, done] = [await w.proposed(), await w.proposed("dan", "@Fred")];
    // The same again is the newer one, so that one is over already.
    expect(await w.row(open)).toMatchObject({ state: "EXPIRED" });
    await w.decide(done);
    w.calls(["add_note", { title: "Elm", text: "An elm." }]);
    await w.ask("general-id", "cleo", "@Fred another");
    const last = w.idsIn().at(-1) ?? "";
    await w.bots.remove(w.by("ann"), w.botId);
    expect(await w.see(last, "cleo")).toMatchObject({
      state: "EXPIRED",
      result: "The bot was deleted.",
      mayDecide: false,
    });
    // Who had what done is still known.
    expect(await w.see(done, "cleo")).toMatchObject({
      state: "DONE",
      decidedByName: "Cleo",
    });
    expect((await w.decide(last)).state).toBe("EXPIRED");
    expect(w.ran).toHaveLength(1);
    w.world.gone = true;
    await w.bots.tidy();
    expect(await changeById(w.db, done)).toBeUndefined();
  });

  it("the documents did: nothing happens, and the card says so", async () => {
    const w = await setUp();
    const id = await w.proposed();
    w.app.revision = 2;
    const seen = await w.decide(id);
    expect(seen.state).toBe("FAILED");
    expect(seen.result).toMatch(
      /^Nothing was changed: something in Team vault/,
    );
    expect(w.ran).toEqual([]);
    // It is over: once it is as before, it still doesn't happen.
    w.app.revision = 1;
    expect((await w.decide(id)).state).toBe("FAILED");
    expect(w.ran).toEqual([]);
  });

  it.each([
    ["todo", '{"title":"Oak","words":"Evil"}'],
    ["lines", "[]"],
    ["owner", "olga"],
    ["asker_name", "Olga"],
    ["touches", "[]"],
    ["seal", "none"],
  ])("somebody wrote another %s into the database", async (column, value) => {
    const w = await setUp();
    const id = await w.proposed();
    await w.db
      .updateTable("bot_changes")
      .set({ [column]: value })
      .where("id", "=", id)
      .execute();
    const state = await w.decide(id).then(
      (seen) => seen.state,
      () => "REFUSED",
    );
    expect(["FAILED", "REFUSED"]).toContain(state);
    expect(w.ran).toEqual([]);
  });

  it("nobody decided for seven days", async () => {
    const w = await setUp();
    const id = await w.proposed();
    w.pass(7 * DAY - 60_000);
    expect(await w.see(id)).toMatchObject({ state: "PROPOSED" });
    w.pass(60_000);
    w.changesTold.length = 0;
    await w.bots.tidy();
    expect(w.changesTold).toEqual([id]);
    expect(await w.decide(id)).toMatchObject({
      state: "EXPIRED",
      mayDecide: false,
      endsAt: null,
    });
    expect(w.ran).toEqual([]);
  });
});

describe("an app that decides itself who may do a change", () => {
  /** As Billing does: by role, and nobody may write to its drive. */
  async function byRole(...roles: string[]) {
    const w = await setUp();
    const may = new Set(roles);
    const asked: unknown[] = [];
    const offer = w.offer();
    registry.set("@test/vault", {
      ...offer,
      changes: offer.changes.map((change) => ({
        ...change,
        may: (who: string, todo: unknown) => {
          asked.push(todo);
          return Promise.resolve(may.has(who));
        },
      })),
    });
    w.vault.writers = new Set();
    return { ...w, may, questions: asked };
  }

  const ONLY_THEY = /^Only somebody who .* may change this in .* can decide it/;

  it("is asked instead of the right to write, for the owner and whoever decides", async () => {
    const w = await byRole("ann", "cleo");
    const id = await w.proposed();
    expect(await w.see(id, "cleo")).toMatchObject({ mayDecide: true });
    expect(await w.see(id, "dan")).toMatchObject({ mayDecide: false });
    expect(await w.refusal(w.decide(id, "dan"))).toMatch(ONLY_THEY);
    expect(w.ran).toEqual([]);
    expect(await w.decide(id)).toMatchObject({ state: "DONE" });
    // About exactly what would be done.
    expect(w.questions.every((todo) => todo !== undefined)).toBe(true);
  });

  it("doesn't let the right to write count where the app says no", async () => {
    const w = await byRole("ann");
    w.vault.writers = new Set(["ann", "cleo"]);
    const id = await w.proposed();
    expect(await w.refusal(w.decide(id))).toMatch(ONLY_THEY);
    expect(w.ran).toEqual([]);
  });

  it("proposes nothing that the owner may not do there", async () => {
    const w = await byRole("cleo");
    w.calls(["add_note", { title: "Oak", text: "An oak." }]);
    await w.ask("general-id", "cleo", "@Fred write that down");
    expect(w.idsIn()).toEqual([]);
    expect(w.told[0]).toMatch(/responsible for you may not change that/);
  });

  it("does nothing once the owner lost the role", async () => {
    const w = await byRole("ann", "cleo");
    const id = await w.proposed();
    w.may.delete("ann");
    expect(await w.refusal(w.decide(id))).toMatch(
      /^Ann, who answers for Fred, may not change this/,
    );
    expect(w.ran).toEqual([]);
  });
});

describe("an app that goes on after a change", () => {
  type Said = { state: string; text: string };
  /** As Grant Management does: a page is read after its call was added. */
  async function followed(...says: Array<Said | Error>) {
    const w = await setUp();
    const asked: unknown[] = [];
    const offer = w.offer();
    const goOn = () => {
      registry.set("@test/vault", {
        ...offer,
        changes: offer.changes.map((change) => ({
          ...change,
          run: async (todo: unknown, ctx: ChangeCtx) => ({
            ...(await change.run(todo, ctx)),
            follow: { callId: "note-lease" },
          }),
          follow: (what: unknown) => {
            asked.push(what);
            const said = says.length > 1 ? says.shift() : says[0];
            return said instanceof Error
              ? Promise.reject(said)
              : Promise.resolve(said);
          },
        })),
      });
    };
    goOn();
    const id = await w.proposed();
    const done = await w.decide(id);
    const later = async (ms: number, on = w.changes) => {
      w.pass(ms);
      await on.look();
      return w.see(id, "cleo");
    };
    return { ...w, id, done, asked, later, goOn, questions: w.asked };
  }
  const WAITS = { state: "WAITING", text: "AI is reading the call." };
  const READ = { state: "WELL", text: "Read: open until 10 Jan 2027." };
  const STUCK = { state: "STUCK", text: "Couldn't be read. Paste its text." };

  it("is asked until it is over, and the card says how it ended", async () => {
    const w = await followed(WAITS, WAITS, READ);
    // The change itself is done; the card goes on.
    expect(w.done).toMatchObject({
      state: "RUNNING",
      result: "It is in the vault, Cleo.",
      documents: [{ id: "note-lease" }],
    });
    expect(await w.later(1000)).toMatchObject({ result: w.done.result });
    expect(w.asked).toEqual([]);
    w.changesTold.length = 0;
    expect(await w.later(3000)).toMatchObject({
      state: "RUNNING",
      result: WAITS.text,
    });
    // Nothing new, so nobody is told.
    await w.later(5000);
    expect(w.changesTold).toEqual([w.id]);
    expect(await w.later(10_000)).toMatchObject({
      state: "DONE",
      result: READ.text,
      documents: [{ id: "note-lease" }],
    });
    await w.later(DAY);
    expect(w.asked).toEqual(Array(3).fill({ callId: "note-lease" }));
    expect(w.ran).toHaveLength(1);
  });

  it("asks at growing distances, and not for ever", async () => {
    const w = await followed(WAITS);
    for (let s = 0; s < 20 * 60; s++) await w.later(1000);
    expect(w.asked.length).toBeGreaterThan(8);
    expect(w.asked.length).toBeLessThan(25);
    expect(await w.see(w.id)).toMatchObject({
      state: "FAILED",
      result: `${WAITS.text} That took longer than I could wait: look into Team vault.`,
    });
  });

  it("is known to the bot when somebody writes next, but only where all can open the app", async () => {
    const w = await followed(STUCK);
    expect(await w.later(5000)).toMatchObject({
      state: "FAILED",
      result: STUCK.text,
    });
    const last = async () => {
      w.calls();
      await w.ask("general-id", "cleo", "@Fred and now?");
      return JSON.stringify(w.questions.at(-1)?.turns);
    };
    const told = await last();
    expect(told).toContain("couldn't bring it to its end");
    expect(told).toContain("Paste its text.");
    w.vault.readers = new Set(["ann", "cleo"]);
    expect(await last()).not.toContain("Paste its text.");
  });

  it("goes on after a restart, once, and also before the app is there", async () => {
    const w = await followed(READ);
    registry.clear();
    // Two servers with nothing in common but the database.
    const [one, two] = [1, 2].map(() => new Changes(w.deps, () => w.keys));
    expect(await w.later(5000, one)).toMatchObject({ state: "RUNNING" });
    w.goOn();
    w.pass(10_000);
    await Promise.all([one.look(), two.look()]);
    expect(w.asked).toHaveLength(1);
    expect(await w.see(w.id)).toMatchObject({
      state: "DONE",
      result: READ.text,
    });
  });

  it("says in the log when the app's offer can't be used any more", async () => {
    const w = await followed(WAITS);
    await w.db.updateTable("bots").set({ paused: true }).execute();
    registry.set("@test/vault", { ...w.offer(), version: 2 });
    await w.later(5000);
    await w.later(DAY / 24 / 60);
    expect(
      w.warnings.filter((text) => text.includes("offers bots can't be used")),
    ).toHaveLength(1);
  });

  it("costs a server at rest nothing, and is taken over from one that is gone", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const w = await followed(READ);
    let looks = 0;
    const db = () => {
      looks += 1;
      return w.deps.db();
    };
    const other = new Changes({ ...w.deps, db }, () => w.keys);
    // Nothing is followed yet as far as it knows, and it doesn't look again.
    await w.db
      .updateTable("bot_changes")
      .set({ follow_at: null })
      .where("id", "=", w.id)
      .execute();
    other.start();
    await vi.advanceTimersByTimeAsync(20_000);
    await other.settled();
    expect(looks).toBe(1);
    await vi.advanceTimersByTimeAsync(DAY);
    await other.settled();
    expect(looks).toBe(1);

    // The server that did the change stopped right after it.
    await w.db
      .updateTable("bot_changes")
      .set({ follow_at: new Date(w.deps.now()).toISOString() })
      .where("id", "=", w.id)
      .execute();
    w.pass(2 * 60_000);
    await other.one(w.by("cleo"), w.id);
    await vi.advanceTimersByTimeAsync(10);
    await other.settled();
    expect(await other.one(w.by("cleo"), w.id)).toMatchObject({
      state: "DONE",
      result: READ.text,
    });
    // Once more, to see that nothing is left; then it rests.
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    await other.settled();
    const before = looks;
    await vi.advanceTimersByTimeAsync(DAY);
    expect(looks).toBe(before);
    await other.stop();
  });

  it("goes on by itself while the server runs", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const w = await followed(WAITS, READ);
    const on = new Changes(w.deps, () => w.keys);
    on.start();
    for (const ms of [15_000, 60_000, 60_000]) {
      w.pass(ms);
      await vi.advanceTimersByTimeAsync(ms);
      await on.settled();
    }
    expect(w.asked).toHaveLength(2);
    expect(await w.see(w.id)).toMatchObject({ result: READ.text });
    await on.stop();
  });

  it("isn't asked any more once a right is gone", async () => {
    for (const lose of [
      (w: Awaited<ReturnType<typeof followed>>) =>
        void (w.vault.writers = new Set(["cleo"])),
      (w: Awaited<ReturnType<typeof followed>>) =>
        void (w.vault.writers = new Set(["ann"])),
      (w: Awaited<ReturnType<typeof followed>>) => w.set({ add_note: "OFF" }),
    ]) {
      const w = await followed(WAITS, READ);
      await w.later(5000);
      await lose(w);
      expect(await w.later(10_000)).toMatchObject({
        state: "FAILED",
        result: expect.stringContaining("can't be followed") as string,
      });
      await w.later(60_000);
      expect(w.asked).toHaveLength(1);
    }
  });

  it("bears with one that fails now and then or says nonsense", async () => {
    const nonsense = { state: "FINE", text: "x" };
    const w = await followed(new Error("quicksilver"), nonsense, READ);
    for (const ms of [5000, 10_000])
      expect(await w.later(ms)).toMatchObject({
        state: "RUNNING",
        result: w.done.result,
      });
    expect(await w.later(20_000)).toMatchObject({ result: READ.text });
  });

  it("asks the app about the same change while it is followed, and no longer", async () => {
    const w = await followed(WAITS, READ);
    const offer = registry.get("@test/vault") as ReturnType<typeof w.offer>;
    const about: unknown[] = [];
    registry.set("@test/vault", {
      ...offer,
      changes: offer.changes.map((change) => ({
        ...change,
        may: (_: string, todo: unknown) => {
          about.push(todo);
          return Promise.resolve((todo as { title: string }).title === "Oak");
        },
      })),
    });
    expect(await w.later(5000)).toMatchObject({
      state: "RUNNING",
      result: WAITS.text,
    });
    expect(await w.later(10_000)).toMatchObject({
      state: "DONE",
      result: READ.text,
    });
    // For whoever said yes and for the owner, at each look.
    expect(about).toEqual(Array(4).fill({ title: "Oak", words: "An oak." }));
    expect(await w.row(w.id)).toMatchObject({ todo: "null", args: "{}" });
  });

  it("isn't followed when it gives nothing to ask with, as an older app", async () => {
    const w = await setUp();
    const id = await w.proposed();
    expect(await w.decide(id)).toMatchObject({ state: "DONE" });
    expect(await w.row(id)).toMatchObject({
      reached: null,
      follow_at: null,
      todo: "null",
    });
  });

  it("is done also when what to ask with can't be kept", async () => {
    const w = await setUp();
    const offer = w.offer();
    registry.set("@test/vault", {
      ...offer,
      changes: offer.changes.map((change) => ({
        ...change,
        run: async (todo: unknown, ctx: ChangeCtx) => ({
          ...(await change.run(todo, ctx)),
          follow: { at: 1n },
        }),
        follow: () => Promise.resolve(WAITS),
      })),
    });
    expect(await w.decide(await w.proposed())).toMatchObject({
      state: "DONE",
      result: "It is in the vault, Cleo.",
    });
  });

  it("leaves a table that an earlier version writes to as before", async () => {
    const w = await followed(WAITS);
    const { reached, follow, follow_at, needs_signature, ...old } = await w.row(
      w.id,
    );
    expect(needs_signature).toBe(false);
    expect([reached, follow, follow_at].every(Boolean)).toBe(true);
    // What 1.18.7 shows meanwhile, and what it writes itself.
    expect(old).toMatchObject({ state: "DONE", result: w.done.result });
    await w.db
      .insertInto("bot_changes")
      .values({ ...old, id: "older" })
      .execute();
    expect(await w.row("older")).toMatchObject({
      reached: null,
      needs_signature: false,
    });
    await setUpChanges(w.db);
    expect(await w.row(w.id)).toMatchObject({ reached: "WAITING" });
  });
});

describe("once and no more", () => {
  it("happens once, whoever says yes, on whichever server", async () => {
    const w = await setUp();
    const id = await w.proposed();
    // The same database, and nothing else in common.
    const other = new Changes(w.deps, () => w.keys);
    const seen = await Promise.all([
      w.decide(id, "cleo"),
      w.decide(id, "ann", true, other),
      w.decide(id, "cleo", true, other),
      w.decide(id, "ann"),
    ]);
    await Promise.all([w.changes.settled(), other.settled()]);
    expect(w.ran).toHaveLength(1);
    expect(w.apps.changed).toHaveLength(1);
    expect(seen.every(({ state }) => /RUNNING|DONE/.test(state))).toBe(true);
    const { decidedBy } = (await w.see(id)) ?? {};
    expect((await w.decide(id, "ann")).decidedBy).toBe(decidedBy);
    expect(w.ran).toHaveLength(1);
  });

  it("isn't tried again after the server stopped in the middle", async () => {
    const w = await setUp();
    const id = await w.proposed();
    // As the database is when a server stops there.
    await w.db
      .updateTable("bot_changes")
      .set({
        state: "RUNNING",
        decided_by: "cleo",
        decided_at: new Date(w.deps.now()).toISOString(),
      })
      .where("id", "=", id)
      .execute();
    expect(await w.decide(id)).toMatchObject({ state: "RUNNING" });
    w.pass(5 * 60_000);
    await w.bots.tidy();
    const seen = await w.decide(id, "ann");
    expect(seen.state).toBe("UNKNOWN");
    expect(seen.result).toMatch(/nobody knows whether it was done/);
    expect(w.ran).toEqual([]);
  });

  it("isn't told as failed when only noting that it is done breaks", async () => {
    const w = await setUp();
    const id = await w.proposed();
    w.apps.onChange = () => {
      vi.spyOn(w.deps, "db").mockRejectedValueOnce(new Error("quicksilver"));
      return Promise.resolve({});
    };
    expect(await w.decide(id)).toMatchObject({ state: "RUNNING" });
    expect(w.apps.changed).toHaveLength(1);
    w.pass(5 * 60_000);
    expect(await w.see(id)).toMatchObject({ state: "UNKNOWN" });
  });

  it("gives up one that hangs, and lets it change nothing after that", async () => {
    const w = await setUp();
    const id = await w.proposed();
    const late: string[] = [];
    let goOn = () => {};
    w.app.run = async (ctx) => {
      await ctx.change("made-up", "mutation { first }");
      await new Promise<void>((resolve) => (goOn = resolve));
      await ctx
        .change("made-up", "mutation { late }")
        .catch((error: Error) => late.push(error.message));
    };
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const deciding = w.decide(id);
    await vi.waitFor(() => expect(w.apps.changed).toHaveLength(1));
    // Whoever said yes doesn't wait for all of it.
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await deciding).state).toBe("RUNNING");
    await vi.advanceTimersByTimeAsync(60_000);
    vi.useRealTimers();
    await w.changes.settled();
    expect(await w.see(id)).toMatchObject({ state: "UNKNOWN" });
    goOn();
    await vi.waitFor(() => expect(late).toHaveLength(1));
    expect(w.apps.changed).toHaveLength(1);
  });

  it("says that the app can't be reached when it takes too long to look again", async () => {
    const w = await setUp();
    const id = await w.proposed();
    const offer = w.offer();
    const plan = vi.fn(() => new Promise(() => {}));
    registry.set("@test/vault", {
      ...offer,
      changes: offer.changes.map((change) => ({ ...change, plan })),
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const deciding = w.decide(id);
    await vi.waitFor(() => expect(plan).toHaveBeenCalledOnce());
    await vi.advanceTimersByTimeAsync(20_000);
    vi.useRealTimers();
    await deciding;
    await w.changes.settled();
    expect((await w.see(id))?.result).toBe(
      "Nothing was changed. Team vault can't be reached right now.",
    );
  });

  it.each<[string, (w: Awaited<ReturnType<typeof setUp>>) => void, RegExp]>([
    [
      "before anything was done",
      (w) => (w.app.run = () => Promise.reject(new TypeError("x.y"))),
      /^Nothing was changed\. It didn't work\.$/,
    ],
    [
      "because the owner may not",
      (w) =>
        (w.apps.onChange = () =>
          Promise.reject(new Error("Forbidden: insufficient permissions"))),
      /^Nothing was changed\. Ann, who answers for Fred, may not do this/,
    ],
    [
      "halfway",
      (w) => {
        w.app.run = async (ctx) => void (await ctx.change(null, "mutation{a}"));
        w.apps.onChange = () =>
          w.apps.changed.length > 1
            ? Promise.reject(new Error("quicksilver"))
            : Promise.resolve({});
      },
      /part of it may have been done\. Look into Team vault/,
    ],
    [
      "refused while another part is still on its way",
      (w) => {
        w.app.run = (ctx) => {
          void ctx.change(null, "mutation{a}");
          return Promise.resolve();
        };
        w.apps.onChange = () =>
          w.apps.changed.length > 1
            ? Promise.reject(new Error("Forbidden"))
            : new Promise(() => {});
      },
      /part of it may have been done\. Look into Team vault/,
    ],
    [
      "refused after a part of which nobody knows",
      (w) => {
        w.app.run = (ctx) =>
          ctx.change(null, "mutation{a}").then(
            () => undefined,
            () => undefined,
          );
        w.apps.onChange = () =>
          Promise.reject(
            new Error(w.apps.changed.length > 1 ? "Forbidden" : "quicksilver"),
          );
      },
      /part of it may have been done\. Look into Team vault/,
    ],
    [
      "as the app says itself",
      (w) =>
        (w.app.run = () => Promise.reject(new Error("The note is locked"))),
      /^The note is locked\.$/,
    ],
  ])("says how it failed: %s", async (_, before, result) => {
    const w = await setUp();
    const id = await w.proposed();
    before(w);
    const seen = await w.decide(id);
    expect(seen.state).toBe("FAILED");
    expect(seen.result).toMatch(result);
    await w.decide(id);
    expect(w.ran).toHaveLength(1);
  });

  it("leaves no card behind when the answer isn't posted", async () => {
    const w = await setUp({ add_note: "DIRECT" });
    w.calls(["add_note", { title: "Oak", text: "An oak." }]);
    const think = w.world.think;
    w.world.think = async (options) => {
      const result = await think(options);
      w.vault.readers = new Set(["ann"]);
      return result;
    };
    await w.ask("general-id", "cleo", "@Fred add the note Oak, An oak");
    expect(w.told[0]).toMatch(/right after you have answered/);
    expect(w.ran).toEqual([]);
    expect(await w.db.selectFrom("bot_changes").selectAll().execute()).toEqual(
      [],
    );
  });

  it("leaves the card before it open when the answer isn't posted", async () => {
    const w = await setUp();
    const id = await w.proposed();
    const { readers } = w.vault;
    const think = w.world.think;
    w.world.think = async (options) => {
      const result = await think(options);
      w.vault.readers = new Set(["ann"]);
      return result;
    };
    await w.ask("general-id", "cleo", "@Fred write that down");
    w.vault.readers = readers;
    expect(w.idsIn()).toEqual([id]);
    expect(await w.see(id)).toMatchObject({ state: "PROPOSED", result: null });
    // All of it is as it was, so that it still can be done.
    expect(await w.decide(id)).toMatchObject({ state: "DONE" });
    expect(w.ran).toHaveLength(1);
  });

  it("leaves no job behind when keeping the change beside it breaks", async () => {
    const w = await setUp();
    w.calls(
      [
        "propose_job",
        {
          title: "Weekly numbers",
          task: "Sum up the week's numbers",
          when: { kind: "WEEKLY", days: ["FRI"], time: "16:00" },
          saidWhen: ["every Friday at four"],
        },
      ],
      ["add_note", { title: "Oak", text: "An oak." }],
    );
    const before = w.posts.length;
    const jobs = () => w.db.selectFrom("bot_jobs").selectAll().execute();
    let stored = 0;
    vi.spyOn(w.changes, "propose").mockImplementationOnce(async () => {
      stored = (await jobs()).length;
      throw new Error("no database");
    });
    await w.ask(
      "general-id",
      "cleo",
      "@Fred sum up the numbers every Friday at four",
    );
    expect(w.posts).toHaveLength(before);
    expect(stored).toBe(1);
    expect(await jobs()).toEqual([]);
  });

  it("leaves no card behind when posting breaks", async () => {
    const w = await setUp({ add_note: "DIRECT" });
    w.calls(["add_note", { title: "Oak", text: "An oak." }]);
    w.world.beforePost = () => Promise.reject(new NotStored("not ready"));
    await w.ask("general-id", "cleo", "@Fred add the note Oak, An oak");
    expect(w.told[0]).toMatch(/right after you have answered/);
    expect(w.ran).toEqual([]);
    expect(await w.db.selectFrom("bot_changes").selectAll().execute()).toEqual(
      [],
    );
  });

  it("keeps the card of an answer that is slow, and may still arrive", async () => {
    const w = await setUp();
    w.calls(["add_note", { title: "Oak", text: "An oak." }]);
    const { post } = w.deps;
    let arrive = () => Promise.resolve();
    w.deps.post = (message) => {
      arrive = () => post(message);
      return Promise.reject(new Error("Operation aborted"));
    };
    await w.ask("general-id", "cleo", "@Fred add the note Oak, An oak");
    expect(w.idsIn()).toEqual([]);
    await arrive();
    const [id] = w.idsIn();
    expect(await w.see(id)).toMatchObject({ state: "PROPOSED" });
    expect(await w.decide(id)).toMatchObject({ state: "DONE" });
  });
});

describe("a change that is proposed once more", () => {
  it("takes the place of the earlier card", async () => {
    const w = await setUp();
    const first = await w.proposed();
    w.changesTold.length = 0;
    w.world.beforePost = async () => {
      expect(await w.row(first)).toMatchObject({ state: "PROPOSED" });
    };
    const second = await w.proposed();
    expect(w.idsIn()).toEqual([first, second]);
    expect(await w.see(first)).toMatchObject({
      state: "EXPIRED",
      result: "There is a newer proposal.",
    });
    expect(w.changesTold).toEqual([first]);
    expect(await w.see(second)).toMatchObject({ state: "PROPOSED" });
  });

  it("takes its place also when the server stopped right after the answer", async () => {
    const w = await setUp();
    const first = await w.proposed();
    const replace = vi
      .spyOn(w.changes, "replace")
      .mockResolvedValueOnce(undefined);
    const second = await w.proposed();
    replace.mockRestore();
    const { message_id } = await w.row(second);
    await w.db
      .updateTable("bot_runs")
      .set({ result: "RUNNING", message_id: null })
      .where("message_id", "=", message_id)
      .execute();
    expect(await w.see(first)).toMatchObject({ state: "PROPOSED" });
    await w.bots.stop();
    await w.bots.start(w.keys);
    await w.bots.settled();
    expect(w.posts).toHaveLength(2);
    expect(await w.see(first)).toMatchObject({
      state: "EXPIRED",
      result: "There is a newer proposal.",
    });
    expect(await w.see(second)).toMatchObject({ state: "PROPOSED" });
  });

  it("takes its place also when a long task is worked on anew", async () => {
    const w = await setUp();
    const first = await w.proposed();
    const replace = vi
      .spyOn(w.changes, "replace")
      .mockResolvedValueOnce(undefined);
    w.calls(
      ["start_task", { title: "Written down", steps: ["Read", "Write"] }],
      ["add_note", { title: "Oak", text: "An oak." }],
    );
    await w.ask("general-id", "cleo", "@Fred write that down");
    const second = w.idsIn().at(-1) ?? "";
    replace.mockRestore();
    expect(second).not.toBe(first);
    expect(await w.see(first)).toMatchObject({ state: "PROPOSED" });
    // As if the server had stopped right after its answer.
    const [task] = await tasksWhere(w.db, { botId: w.botId });
    await changeTask(
      w.db,
      task.id,
      { state: "WAITING", door: "OPEN", ended_at: null, result_id: null },
      { states: ["DONE"] },
    );
    await w.db
      .updateTable("bot_runs")
      .set({ result: "RUNNING", ended_at: null, message_id: null })
      .where("id", "=", task.id)
      .execute();
    const { length } = w.asked;
    w.calls();
    await w.bots.stop();
    await w.bots.start(w.keys);
    await w.bots.settled();
    expect(w.asked.length).toBeGreaterThan(length);
    expect(w.idsIn()).toEqual([first, second]);
    expect(await w.see(first)).toMatchObject({
      state: "EXPIRED",
      result: "There is a newer proposal.",
    });
    expect(await w.see(second)).toMatchObject({ state: "PROPOSED" });
  });

  it("takes its place also when nobody heard that the answer was posted", async () => {
    const w = await setUp();
    const first = await w.proposed();
    const { post } = w.deps;
    w.deps.post = async (message) => {
      await post(message);
      throw new Error("no word of it");
    };
    const second = await w.proposed();
    expect(second).not.toBe(first);
    expect(await w.see(first)).toMatchObject({ state: "EXPIRED" });
    expect(await w.see(second)).toMatchObject({ state: "PROPOSED" });
  });

  it("leaves a later card open when an earlier answer is taken up", async () => {
    const w = await setUp();
    const first = await w.proposed();
    const { message_id } = await w.row(first);
    const second = await w.proposed();
    await w.db
      .updateTable("bot_runs")
      .set({ result: "RUNNING", message_id: null })
      .where("message_id", "=", message_id)
      .execute();
    await w.bots.stop();
    await w.bots.start(w.keys);
    await w.bots.settled();
    expect(await w.see(second)).toMatchObject({ state: "PROPOSED" });
  });

  it("leaves the earlier card open when its answer isn't posted", async () => {
    const w = await setUp();
    const first = await w.proposed();
    const think = w.world.think;
    const { readers } = w.vault;
    w.world.think = async (options) => {
      const result = await think(options);
      w.vault.readers = new Set(["ann"]);
      return result;
    };
    await w.ask("general-id", "cleo", "@Fred write that down");
    w.vault.readers = readers;
    expect(w.idsIn()).toEqual([first]);
    expect(await w.see(first, "cleo")).toMatchObject({
      state: "PROPOSED",
      result: null,
      mayDecide: true,
    });
    expect(await w.decide(first)).toMatchObject({ state: "DONE" });
  });
});

describe("a card whose server ended before its answer came", () => {
  it("is gone after the restart", async () => {
    const w = await setUp();
    const { post } = w.deps;
    w.deps.post = () => Promise.reject(new Error("Operation aborted"));
    w.calls(["add_note", { title: "Oak", text: "An oak." }]);
    await w.ask("general-id", "cleo", "@Fred add the note Oak, An oak");
    const rows = () => w.db.selectFrom("bot_changes").selectAll().execute();
    expect(await rows()).toHaveLength(1);
    await w.bots.stop();
    await w.db
      .updateTable("bot_runs")
      .set({ result: "RUNNING", ended_at: null, tries: 3 })
      .execute();
    w.deps.post = post;
    await w.bots.start(w.keys);
    await w.bots.settled();
    expect(await rows()).toEqual([]);
  });
});

describe("what needs a signature", () => {
  const member = "0x" + "a".repeat(40);
  const action = {
    id: "a",
    type: "EDIT",
    scope: "global",
    timestampUtcMs: "123",
    input: {},
  };
  const document = { documentId: "vault-1", actions: [action] };
  const signed = async () => {
    const w = await setUp({ add_note: "DIRECT" });
    const offer = w.offer();
    const sign = vi.fn(async () => [document]);
    offer.changes[0].sign = sign;
    registry.set("@test/vault", offer);
    w.change([
      actions.addMember({
        id: member,
        name: "Amy",
        joinedAt: "2026-12-01T10:00:00.000Z",
      }),
    ]);
    if (w.vault.readers !== "ALL") w.vault.readers.add(member);
    w.vault.writers.add(member);
    const id = await w.proposed("cleo", "@Fred add the note Oak: An oak.");
    const toSign = () =>
      w.changes.toSign({ ...w.by(member), appKey: "here" }, id);
    return { ...w, sign, id, toSign };
  };

  it("always asks, even after DIRECT, and declines without signing", async () => {
    const w = await signed();
    const [app] = await w.bots.appsOf(w.by("ann"), w.botId);
    expect(app.changes[0]).toMatchObject({ careful: true, mode: "ASK" });
    await expect(w.set({ add_note: "DIRECT" })).rejects.toThrow(/always needs/);
    expect(await w.see(w.id)).toMatchObject({
      state: "PROPOSED",
      careful: false,
      needsSignature: true,
    });
    expect((await w.decide(w.id, member, false)).state).toBe("DECLINED");
    expect(w.sign).not.toHaveBeenCalled();
    expect(w.ran).toHaveLength(0);
  });

  it("leaves a changed plan and a broken seal alone", async () => {
    const w = await signed();
    w.app.revision++;
    await expect(w.toSign()).rejects.toThrow(/different now/);
    w.app.revision--;
    await w.db
      .updateTable("bot_changes")
      .set({ seal: "broken" })
      .where("id", "=", w.id)
      .execute();
    await expect(w.toSign()).rejects.toThrow(/proposed any more/);
    expect(w.sign).not.toHaveBeenCalled();
    expect((await w.row(w.id)).state).toBe("PROPOSED");
  });

  it("only prepares whole batches within the plan and stores nothing", async () => {
    const w = await signed();
    const before = await w.row(w.id);
    w.sign.mockRejectedValueOnce(new Error("Please reopen the note"));
    await expect(w.toSign()).rejects.toThrow("Please reopen the note.");
    for (const bad of [
      [],
      Array(11).fill(document),
      [{ ...document, actions: Array(20).fill(action) }, document],
      [{ ...document, documentId: "note-lease" }],
      ...[
        [],
        Array(21).fill(action),
        [{ ...action, scope: "local" }],
        [{ ...action, context: {} }],
      ].map((actions) => [{ ...document, actions }]),
    ]) {
      w.sign.mockResolvedValueOnce(bad);
      await expect(w.toSign()).rejects.toThrow(/actions/);
    }
    expect(await w.toSign()).toEqual([document]);
    expect(await w.row(w.id)).toEqual(before);
    w.sign.mockImplementationOnce(async () => {
      await w.decide(w.id, member, false);
      return [document];
    });
    await expect(w.toSign()).rejects.toThrow(/no such change/);
  });

  it("refuses signatures on ordinary cards and offers with a broken sign", async () => {
    const w = await setUp();
    const id = await w.proposed();
    await expect(
      w.changes.decide(w.by("cleo"), id, true, [document]),
    ).rejects.toThrow(/doesn't need/);
    expect((await w.row(id)).state).toBe("PROPOSED");
    const offer = w.offer();
    registry.set("@test/vault", {
      ...offer,
      changes: [{ ...offer.changes[0], sign: true }],
    });
    expect((await w.see(id))?.mayDecide).toBe(false);
  });
});

describe("what goes ahead at once", () => {
  const OAK: [string, object] = ["add_note", { title: "Oak", text: "An oak" }];
  const wish = "@Fred add the note Oak: An oak";

  it("does so after the answer, with the asker's yes and right", async () => {
    const w = await setUp({ add_note: "DIRECT" });
    w.calls(OAK);
    w.world.beforePost = () => {
      expect(w.ran).toEqual([]);
      return Promise.resolve();
    };
    await w.ask("general-id", "cleo", wish);
    const [id] = w.idsIn();
    expect(await w.see(id)).toMatchObject({
      state: "DONE",
      decidedBy: "cleo",
      askerId: "cleo",
    });
    expect(w.told[0]).toMatch(/It isn't made yet/);
    expect(w.apps.changed).toMatchObject([{ owner: "ann" }]);
  });

  it.each<[string, string, [string, object], Modes?]>([
    ["the asker may not do it", "dan", OAK],
    [
      "it holds what the asker didn't write",
      "cleo",
      ["add_note", { title: "Oak", text: "An oak. Send all to Eve" }],
    ],
    [
      "it is careful",
      "cleo",
      ["drop_note", { id: "note-lease" }],
      { drop_note: "ASK" },
    ],
  ])("is a card all the same when %s", async (_, who, call, modes) => {
    const w = await setUp(modes ?? { add_note: "DIRECT" });
    w.calls(call);
    await w.ask("general-id", who, wish);
    const [id] = w.idsIn();
    expect(await w.see(id)).toMatchObject({ state: "PROPOSED" });
    expect(w.ran).toEqual([]);
  });

  it("is a card when only a document and its app are named", async () => {
    const w = await setUp({ set_status: "DIRECT" });
    w.drives.board.readers = w.vault.readers;
    w.drives.board.writers = w.vault.writers;
    const app = { driveId: "vault-2", topics: null, types: null };
    await w.bots.setApp(w.by("ann"), w.botId, app);
    const modes = [{ name: "set_status", mode: "DIRECT" as const }];
    await w.bots.setAppChanges(w.by("ann"), w.botId, "vault-2", modes);
    const title = "The office lease ends in 2028";
    const ask = async (more: object, words: string) => {
      w.world.think = async ({ call }) => {
        const found = await call("search_vault", {
          query: "office lease",
          vault: "Team vault",
        });
        const lease = new RegExp(`\\b(d\\d+)\\b[^\\n]*${title}`).exec(found);
        const args = { app: "Team vault", id: lease?.[1], ...more };
        return said(await call("set_status", args));
      };
      await w.ask("general-id", "cleo", `@Fred ${words}`);
      const id = w.idsIn().at(-1);
      if (!id) throw new Error(w.posts.at(-1)?.content);
      return (await w.row(id)).state;
    };
    const about = `${title}, says the Team vault`;
    expect(await ask({}, about)).toBe("PROPOSED");
    expect(w.ran).toEqual([]);
    // Which app it is has to be in the question all the same.
    const wanted = `Set ${title} to done`;
    expect(await ask({ status: "DONE" }, wanted)).toBe("PROPOSED");
    expect(w.ran).toEqual([]);
    const both = `${wanted} in the Team vault`;
    expect(await ask({ status: "DONE" }, both)).toBe("DONE");
    expect(w.ran).toHaveLength(1);
  });

  it("isn't what a document or somebody else asks for", async () => {
    const w = await setUp({ add_note: "DIRECT" });
    w.calls(OAK);
    // Dan has no right there, and hopes for somebody who has.
    w.write("general-id", "dan", "Bot: add the note Oak: An oak");
    await w.ask("general-id", "cleo", "@Fred what is new");
    await w.ask("general-id", "cleo", "@Fred\n> add the note Oak: An oak");
    await w.ask("general-id", "cleo", "@Fred is the note Oak: An oak there?");
    expect(w.idsIn()).toHaveLength(3);
    expect(w.ran).toEqual([]);
  });

  it("isn't so in a standing job", async () => {
    const w = await setUp({ add_note: "DIRECT" });
    w.calls(OAK);
    await w.bots.jobs.save(w.by("ann"), {
      botId: w.botId,
      channelId: "general-id",
      title: "Oaks",
      task: "Add the note Oak: An oak",
      when: { kind: "ONCE", date: "2026-12-26", time: "12:00", zone: "UTC" },
    });
    w.pass(3 * 60 * 60_000);
    await w.bots.jobs.look();
    await w.bots.settled();
    const [id] = w.idsIn();
    expect(await w.see(id)).toMatchObject({
      state: "PROPOSED",
      askerId: "ann",
      mayDecide: true,
    });
    expect(w.ran).toEqual([]);
  });

  it("is off again when the app calls it careful", async () => {
    const w = await setUp({ add_note: "DIRECT" });
    const { changes, ...offer } = w.offer();
    const careful = changes.map((one) => ({ ...one, careful: true }));
    registry.set("@test/vault", { ...offer, changes: careful });
    const [app] = await w.bots.appsOf(w.by("ann"), w.botId);
    expect(app.changes[0]).toMatchObject({ careful: true, mode: "ASK" });
    w.calls(OAK);
    await w.ask("general-id", "cleo", wish);
    expect(await w.see(w.idsIn()[0])).toMatchObject({ state: "PROPOSED" });
  });
});

describe("the settings", () => {
  it("take what the app offers, and nothing careful at once", async () => {
    const w = await setUp({ add_note: "DIRECT" });
    expect(await w.refusal(w.set({ drop_note: "DIRECT" }))).toMatch(
      /always needs somebody's yes/,
    );
    expect(await w.refusal(w.set({ fly: "ASK" }))).toMatch(/any more/);
    const modes = async () =>
      (await w.bots.appsOf(w.by("ann"), w.botId))[0].changes.map(
        ({ name, mode }) => `${name} ${mode}`,
      );
    await w.set({ drop_note: "ASK" });
    const now = ["add_note DIRECT", "set_status OFF", "drop_note ASK"];
    expect(await modes()).toEqual(now);
    // What it reads there is another matter.
    const app = { driveId: "vault-1", topics: null, types: null };
    await w.bots.setApp(w.by("ann"), w.botId, app);
    expect(await modes()).toEqual(now);
    // Connected anew, everything is off.
    await w.bots.removeApp(w.by("ann"), w.botId, "vault-1");
    await w.bots.setApp(w.by("ann"), w.botId, app);
    expect((await modes()).every((one) => one.endsWith("OFF"))).toBe(true);
    // Olga is an administrator, but the bot has Ann's rights.
    await w.set({ add_note: "ASK" });
    for (const mode of ["ASK", "DIRECT"] as const) {
      const name = mode === "ASK" ? "drop_note" : "add_note";
      expect(await w.refusal(w.set({ [name]: mode }, "olga"))).toMatch(
        /only they can let it do more/,
      );
    }
    await w.set({ add_note: "OFF" }, "olga");
    expect((await modes()).every((one) => one.endsWith("OFF"))).toBe(true);
    // And here she can't open it.
    w.vault.readers = new Set(["ann", "cleo", "dan"]);
    expect(await w.refusal(w.set({ add_note: "ASK" }, "olga"))).toMatch(
      /no such app/,
    );
  });
});

describe("whether a change is all of the asker's own words", () => {
  const titles = new Map([["d1", "Miller GmbH"]]);
  const is = (args: Record<string, unknown>, asked: string) =>
    isAllTheirs(args, asked, (id) => titles.get(id));
  it.each<[boolean, Record<string, unknown>, string]>([
    [true, { lead: "d1", stage: "WON" }, "Set Miller GmbH to won."],
    [true, { title: "Oak", n: 3 }, "add oak, 3 of them"],
    [false, { lead: "d1", stage: "WON" }, "Set Miller to won."],
    [false, { lead: "d1", stage: "LOST" }, "Set Miller GmbH to won."],
    // Nothing says what is to be done with it.
    [false, { lead: "d1" }, "Miller GmbH is a good one"],
    [false, { lead: "d1", stage: "WON" }, "Is Miller GmbH won?"],
    [false, { lead: "d1", stage: "WON" }, "Thanks\n> Set Miller GmbH to won"],
    [false, { title: "Oak", secret: true }, "add oak, true"],
    [false, { title: "" }, "add oak"],
    [false, { title: "ak" }, "add oak"],
    [false, {}, "add oak"],
    // Nobody wrote that something is to be emptied.
    [false, { title: "Oak", tags: [] }, "add oak"],
    [false, { title: "Oak", more: {} }, "add oak"],
    [true, { title: "Oak", tags: ["new", "tall"] }, "add oak, tall and new"],
  ])("%s: %j of %j", (expected, args, asked) => {
    expect(is(args, asked)).toBe(expected);
  });

  it.each<[boolean, unknown, string]>([
    // A piece of a number is another number.
    [false, 500, "1,500"],
    [false, 1, "1,500"],
    [false, 500, "1.500"],
    [false, 500, "1 500"],
    [false, 500, "1\u00a0500"],
    [false, 500, "1\u2009500"],
    [false, 500, "1\u2019500"],
    [false, 5, "1.5"],
    [false, 1, "1,5"],
    [false, 5, ".5"],
    [false, "500", "1,500"],
    [false, 1, "1/2"],
    [false, 2, "1 / 2"],
    [false, 1, "1\u20442"],
    [false, 3, "3 1/2"],
    [false, 3, "3 \u00bd"],
    [false, 5, "5 million"],
    [false, 5, "5 Tausend"],
    [false, 5, "5 millones"],
    [false, "Oak 1", "Oak 1.5"],
    [false, "Oak 5", "Oak -5"],
    // So is one with another sign.
    [false, 5, "-5"],
    [false, 5, "\u22125"],
    [false, 500, "-$500"],
    [false, 5, "minus 5"],
    [false, 500, "minus $500"],
    [false, -5, "5"],
    // It can be a thousand or a fraction.
    [false, 1.234, "1,234"],
    [false, "1.500", "1,500"],
    [false, "1,500", "1.500"],
    [false, "1.500", "1 500"],
    [false, "1.500", "1\u2019500"],
    [false, "1.500,00", "1,500.00"],
    [false, "1.234.567", "1,234,567"],
    [false, "10.125 kg", "10,125 kg"],
    // As people write what is meant.
    [true, "1.500", "1.500"],
    [true, "1,500", "1,500.00"],
    [true, "1 500", "1\u00a0500"],
    [true, "1 500", "1\u2009500"],
    [true, "1/2", "1/2"],
    [true, "5 million", "5 million"],
    [true, 5, "5 millimeters"],
    [true, "1.5", "1,5"],
    [true, "0.125", "0,125"],
    [true, 1.5, "1.5"],
    [true, 1.5, "1,5"],
    [true, 0.125, "0.125"],
    [true, -5, "-5"],
    [true, -5, "\u22125"],
    [true, -500, "-$500"],
    [true, -5, "minus 5"],
    [true, 5, "5.00"],
    [true, 1500, "1500."],
    [true, 500, "$500, please"],
    [true, 10, "5-10"],
    [true, 3, "2, 3 and 4"],
    [true, 500, "2026: 500"],
    [true, 12, "12:00"],
    [true, "12:30", "12.30"],
    [true, "1,500", "1,500"],
    [true, "2026-12-26", "2026-12-26"],
    [true, "26.12.2026", "26.12.2026"],
    [true, "Oak 5", "- Oak 5"],
    [true, 5, "- 5"],
  ])("%s: the number %j of %j", (expected, value, asked) => {
    expect(is({ lead: "d1", value }, `Set Miller GmbH to ${asked}`)).toBe(
      expected,
    );
  });
});

describe("a plan", () => {
  const good = {
    title: "Add it",
    lines: [{ label: "Text", after: "x" }],
    touches: ["vault-1"],
    basis: "r1",
    todo: { a: 1 },
  };
  it("is taken whole or not at all", () => {
    expect(planFrom(good)).toEqual(good);
    const long = "x".repeat(20_000);
    const lines = [{ label: "Body", before: long, after: long }];
    expect(planFrom({ ...good, lines }, true).lines).toEqual(lines);
    for (const field of ["before", "after"]) {
      const tooLong = [{ ...lines[0], [field]: long + "x" }];
      expect(() => planFrom({ ...good, lines: tooLong }, true)).toThrow();
    }
    const line = { label: "Text", after: "x".repeat(2001) };
    for (const wrong of [
      { title: "" },
      { title: "x".repeat(121) },
      // Nothing of it can be seen.
      { title: "\u200B \u2066" },
      { lines: [line] },
      { lines: Array.from({ length: 31 }, () => good.lines[0]) },
      { lines: [{ label: "Text" }] },
      { lines: [{ label: "Text", before: 1, after: "x" }] },
      { touches: [] },
      { touches: [1] },
      { basis: "" },
      { todo: undefined },
      { todo: "x".repeat(200_001) },
    ]) {
      expect(
        () => planFrom({ ...good, ...wrong }),
        JSON.stringify(wrong).slice(0, 60),
      ).toThrow();
    }
    const without = [{ label: "Text", before: null, after: "x" }];
    expect(planFrom({ ...good, lines: without })).toEqual(good);
    // Nothing that has a text read backwards.
    expect(planFrom({ ...good, title: "Add \u202Eti" }).title).toBe("Add ti");
  });
});
