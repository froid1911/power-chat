/** What administrators see and choose of other apps, and where it is kept. */
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import type { PHDocument } from "document-model";
import { expect, it, onTestFinished } from "vitest";
import { type AppSource, appsOn } from "./app-source.js";
import { ASSISTANTS } from "./assistants.js";
import { standIn } from "./stand-in.js";
import { fillApps } from "./stand-in-apps.js";
import {
  addRun,
  appsOf,
  type BotsDB,
  putApp,
  runsOf,
  setUpBots,
} from "./store.js";

async function ready() {
  const chat = await standIn();
  const drives = fillApps(chat.apps);
  const id = await chat.make();
  const set = (
    driveId: string,
    what: { topics?: string[]; types?: string[] } = {},
    who = "ann",
  ) => {
    chat.pass(1000);
    return chat.bots.setApp(chat.by(who), id, {
      driveId,
      topics: what.topics ?? null,
      types: what.types ?? null,
    });
  };
  return { ...chat, ...drives, id, set };
}

it("offers what both the owner and the caller can open", async () => {
  const chat = await ready();
  const mine = await chat.bots.appChoices(chat.by("ann"), chat.id);
  expect(mine).toEqual([
    {
      driveId: "vault-2",
      name: "Board vault",
      appName: "Knowledge vault",
      kind: "VAULT",
      known: true,
      about: "1 note",
      topics: [{ name: "board", count: 1 }],
      types: [],
    },
    expect.objectContaining({
      driveId: "sales-1",
      appName: "Power BD",
      kind: "RECORDS",
      known: true,
      about: "2 leads, 1 contact",
      topics: [],
    }),
    expect.objectContaining({ driveId: "vault-1", about: "4 notes" }),
  ]);
  const { types } = mine[1];
  expect(types[0]).toEqual({
    type: "powerbd/lead",
    name: "Leads",
    count: 2,
    on: true,
    note: "Confidential items always stay out.",
  });
  // What there may be later is there to tick, and what is closed isn't.
  expect(types.map(({ type }) => type)).toContain("powerbd/opportunity");
  expect(types.map(({ type }) => type)).not.toContain("powerbd/settings");
  chat.apps.add({ id: "empty", name: "Empty" });
  expect(await chat.bots.appChoices(chat.by("ann"), chat.id)).toHaveLength(3);
  // Olga gets to know nothing of the board, though the bot's owner is on it.
  const olgas = await chat.bots.appChoices(chat.by("olga"), chat.id);
  expect(olgas.map(({ name }) => name)).toEqual(["Sales", "Team vault"]);
});

it("connects, changes and removes", async () => {
  const chat = await ready();
  await chat.set("vault-2");
  await chat.set("sales-1", { types: ["powerbd/lead"] });
  await chat.set("sales-1", { types: ["powerbd/contact"] });
  const apps = await chat.set("vault-1", { topics: ["funding", "funding"] });
  expect(apps).toMatchObject([
    { name: "Board vault", topics: null, open: true, addedByName: "Ann" },
    { name: "Sales", kind: "RECORDS", known: true, addedByName: "Ann" },
    { name: "Team vault", topics: ["funding"], types: [], closedIn: [] },
  ]);
  const ticked = apps[1].types.filter(({ on }) => on);
  expect(ticked.map(({ type }) => type)).toEqual(["powerbd/contact"]);
  // In #general, not everybody can open the board's vault.
  expect(apps[0].closedIn).toEqual([
    { channelId: "general-id", people: ["Olga", "Cleo", "Dan"], more: 0 },
  ]);
  const names = ["Board vault", "Sales", "Team vault"];
  const [bot] = await chat.bots.list(chat.by("ann"));
  expect(bot.apps).toEqual(names);
  const [face] = await chat.bots.faces(chat.by("cleo"));
  expect(face.apps).toEqual(names);
  await chat.bots.removeApp(chat.by("ann"), chat.id, "vault-2");
  await chat.bots.remove(chat.by("ann"), chat.id);
  expect(await appsOf(chat.db, [chat.id])).toEqual([]);
});

it("lets only its owner give it more, and any administrator less", async () => {
  const chat = await ready();
  const both = ["powerbd/lead", "powerbd/contact"];
  const no = "only they can let it do more there";
  await expect(chat.set("sales-1", { types: both }, "olga")).rejects.toThrow(
    no,
  );
  await chat.set("sales-1", { types: both });
  await chat.set("sales-1", { types: ["powerbd/lead"] }, "olga");
  await expect(chat.set("sales-1", { types: both }, "olga")).rejects.toThrow(
    no,
  );
  await chat.set("vault-1", { topics: ["funding"] });
  for (const topics of [undefined, ["funding", "legal"]]) {
    await expect(chat.set("vault-1", { topics }, "olga")).rejects.toThrow(no);
  }
  await chat.set("vault-1");
  await chat.set("vault-1", { topics: ["legal"] }, "olga");
  // Once she runs it herself, it has her rights.
  await chat.bots.pause(chat.by("olga"), chat.id, true);
  await chat.bots.pause(chat.by("olga"), chat.id, false);
  await chat.set("sales-1", { types: both }, "olga");
  await expect(chat.set("vault-1")).rejects.toThrow(no);
  await chat.bots.removeApp(chat.by("ann"), chat.id, "vault-1");
});

it("lets only its owner open a vault that was connected as something else", async () => {
  const chat = await ready();
  const [lead] = chat.sales.records;
  const plans = chat.apps.add({ id: "plans", name: "Plans", records: [lead] });
  await chat.set("plans", { types: [lead.type] });
  plans.records.push({ ...lead, id: "config", type: "bai/vault-config" });
  await expect(chat.set("plans", {}, "olga")).rejects.toThrow(
    "only they can let it do more there",
  );
  expect(await appsOf(chat.db, [chat.id])).toMatchObject([{ kind: "RECORDS" }]);
  await chat.set("plans");
  expect(await appsOf(chat.db, [chat.id])).toMatchObject([{ kind: "VAULT" }]);
});

it("shows an administrator nothing of a vault that they can't open", async () => {
  const chat = await ready();
  await chat.set("vault-2", { topics: ["board"] });
  const [app] = await chat.bots.appsOf(chat.by("olga"), chat.id);
  expect(app).toMatchObject({ name: "Board vault", topics: [], types: [] });
  await chat.set("sales-1");
  chat.sales.readers = new Set(["ann"]);
  const [, sales] = await chat.bots.appsOf(chat.by("olga"), chat.id);
  expect(sales.types.every(({ count }) => count === 0)).toBe(true);
  // Once its owner can't open it, it isn't read, and nobody is told its name.
  chat.board.readers = new Set();
  const [closed] = await chat.bots.appsOf(chat.by("ann"), chat.id);
  expect(closed).toMatchObject({ open: false, topics: [] });
  expect((await chat.bots.faces(chat.by("cleo")))[0].apps).toEqual(["Sales"]);
  chat.apps.drives.delete("vault-2");
  const [gone] = await chat.bots.appsOf(chat.by("ann"), chat.id);
  expect(gone).toMatchObject({ name: "A drive that is gone", open: false });
});

it("keeps a ticked topic with a long name", async () => {
  const chat = await ready();
  for (const times of [40, 400]) {
    const topic = "funding ".repeat(times).trim();
    const apps = await chat.set("vault-1", { topics: [topic] });
    const vault = apps.find(({ driveId }) => driveId === "vault-1");
    expect(vault?.topics).toEqual([topic]);
  }
  await expect(
    chat.set("vault-1", { topics: ["funding", "x".repeat(200_001)] }),
  ).rejects.toThrow("The names of these topics are too long.");
});

it("refuses what can't be read, in the same words as what isn't there", async () => {
  const chat = await ready();
  const why = (work: Promise<unknown>) =>
    work.then(
      () => null,
      (error: Error) => error.message,
    );
  const none =
    "There is no such app here that both you and the bot's owner can open.";
  expect(await why(chat.set("nowhere"))).toBe(none);
  expect(await why(chat.set("vault-2", {}, "olga"))).toBe(none);
  chat.board.readers = new Set(["olga"]);
  expect(await why(chat.set("vault-2", {}, "olga"))).toBe(none);
  expect(await why(chat.set("vault-1", { topics: [] }))).toMatch(/^Tick/);
  expect(await why(chat.set("sales-1", { types: [] }))).toMatch(/^Tick/);
  for (const type of ["powerbd/settings", "made/up"]) {
    expect(await why(chat.set("sales-1", { types: [type] }))).toBe(
      "A bot can't read all of these kinds.",
    );
  }
  for (let n = 0; n < 20; n++) {
    chat.apps.add({ id: `v${n}`, name: `V${n}`, editor: "knowledge-vault" });
    await chat.set(`v${n}`);
  }
  expect(await why(chat.set("vault-1"))).toBe("A bot reads at most 20 apps.");
  await chat.set("v3", { topics: ["a"] });
});

it("starts closed with an app that it doesn't know", async () => {
  const chat = await ready();
  chat.apps.add({
    id: "todo-1",
    name: "Chores",
    editor: "todo-lists",
    records: [
      {
        id: "t1",
        type: "acme/todo-list",
        name: "Kitchen",
        changedAt: "2026-12-01T10:00:00.000Z",
        state: { items: ["Mop"] },
      },
    ],
  });
  const choices = await chat.bots.appChoices(chat.by("ann"), chat.id);
  expect(choices.find(({ driveId }) => driveId === "todo-1")).toMatchObject({
    appName: "Todo lists",
    known: false,
    types: [
      {
        name: "Todo list",
        on: false,
        note: "Power Chat doesn't know which of its fields are private, so the bot would read all of them.",
      },
    ],
  });
  await expect(chat.set("todo-1")).rejects.toThrow("Tick at least one kind");
  const apps = await chat.set("todo-1", { types: ["acme/todo-list"] });
  expect(apps).toMatchObject([{ known: false, appName: "Todo lists" }]);
});

it("names an app as it calls itself, with its kinds ticked before there are any", async () => {
  const chat = await ready();
  chat.apps.add({
    id: "yard-1",
    name: "Our issues",
    editor: "workspace-app",
    records: ["workspace", "view", "roster"].map((kind) => ({
      id: kind,
      type: `issueyard/${kind}`,
      name: kind,
      changedAt: "2026-12-01T10:00:00.000Z",
      state: {},
    })),
  });
  const seen = async () =>
    (await chat.bots.appChoices(chat.by("ann"), chat.id)).find(
      ({ driveId }) => driveId === "yard-1",
    );
  // Without Issueyard's own word, nobody knows what is private in there.
  expect(await seen()).toBeUndefined();

  const types = ["workspace", "project", "issue", "view"].map(
    (kind) => `issueyard/${kind}`,
  );
  const key = Symbol.for("powerhouse.assistants");
  const all = globalThis as Record<symbol, unknown>;
  onTestFinished(() => void delete all[key]);
  all[key] = new Map([
    [
      "issueyard",
      {
        ...{ version: 1, editors: ["workspace-app"], types },
        ...{ name: "Issueyard", about: "Issues.", instructions: "Look." },
        clean: () => Promise.resolve([]),
        tools: [
          {
            ...{ name: "issueyard_issues", description: "Lists issues." },
            ...{ parameters: { type: "object", properties: {} }, reads: true },
            run: () => Promise.resolve({ text: "None.", documents: [] }),
          },
        ],
      },
    ],
  ]);
  const choice = await seen();
  expect(choice).toMatchObject({ appName: "Issueyard", known: true });
  expect(choice?.types.map(({ name, on }) => [name, on])).toEqual([
    ["Workspace and members", true],
    ["Issues", true],
    ["Projects", true],
  ]);
  const set = { types: types.slice(0, 3) };
  expect(await chat.set("yard-1", set)).toMatchObject([
    { appName: "Issueyard", known: true },
  ]);
});

const [TIME, TIME_NAME] = ["time-tracking", "Time Tracking"];
const [SHEETS, TEAM] = ["timesheet", "timetracking-workspace"].map(
  (kind) => `powerhouse/${kind}`,
);
const [HOURS, HOURS_TOOL, OBJECT] = ["Hours.", "time_hours", "object"];
const [LONG_AGO, NOTHING_SET, NONE] = ["2026-12-01T10:00:00.000Z", "{}", "[]"];
const [ANN, SALES, RECORDS] = ["ann", "sales-1", "RECORDS"] as const;
const TICK_ONE = "Tick at least one kind";
const KINDS = ["Team, projects and clients", "Timesheets"];

/** Time Tracking as it tells of itself, with a space that has nothing in it. */
function withTimeTracking({ apps }: Awaited<ReturnType<typeof ready>>) {
  const all = globalThis as Record<symbol, unknown>;
  onTestFinished(() => void delete all[ASSISTANTS]);
  const parameters = { type: OBJECT, properties: {} };
  const run = () => Promise.resolve({ text: HOURS, documents: [] });
  const does = { description: HOURS, parameters, reads: true, run };
  const about = { name: TIME_NAME, about: HOURS, instructions: HOURS };
  const clean = () => Promise.resolve([]);
  const has = { version: 1, editors: [TIME], types: [SHEETS, TEAM], clean };
  const tools = [{ name: HOURS_TOOL, ...does }];
  all[ASSISTANTS] = new Map([[TIME, { ...about, ...has, tools }]]);
  return apps.add({ id: TIME, name: TIME_NAME, editor: TIME });
}
const recordOf = (type: string) => {
  return { id: type, type, name: type, changedAt: LONG_AGO, state: {} };
};
type Kinds = { types: Array<{ name: string; on: boolean }> };
const kindsOf = ({ types }: Kinds) =>
  Object.fromEntries(types.map(({ name, on }) => [name, on]));
const NOTHING_ON = Object.fromEntries(KINDS.map((name) => [name, false]));

it("lets an app's kinds be ticked before there are any, and ticks none itself", async () => {
  const chat = await ready();
  const space = withTimeTracking(chat);
  const { bots, id, by } = chat;
  const choice = await bots.appChoice(by(ANN), id, TIME);
  expect(choice).toMatchObject({ appName: TIME_NAME, known: true });
  expect(kindsOf(choice!)).toEqual(NOTHING_ON);
  // Without a tick it isn't connected, only to read nothing for ever.
  await expect(chat.set(TIME)).rejects.toThrow(TICK_ONE);
  await expect(chat.set(TIME, { types: [] })).rejects.toThrow(TICK_ONE);

  await chat.set(TIME, { types: [SHEETS] });
  space.records.push(recordOf(SHEETS), recordOf(TEAM));
  const [app] = await bots.appsOf(by(ANN), id);
  const ticked = app.types.filter(({ on }) => on);
  expect(ticked).toMatchObject([{ type: SHEETS, count: 1 }]);
});

it("shows what could be ticked in an app that reads nothing yet", async () => {
  const chat = await ready();
  const space = withTimeTracking(chat);
  const { bots, id, by } = chat;
  // As one was connected while its space was empty.
  await putApp(chat.db, {
    ...{ bot_id: id, drive_id: TIME, kind: RECORDS, topics: null },
    ...{ types: NONE, changes: NOTHING_SET },
    ...{ added_at: LONG_AGO, added_by_name: ANN },
  });
  const seen = async () => kindsOf((await bots.appsOf(by(ANN), id))[0]);
  expect(await seen()).toEqual(NOTHING_ON);
  // Nor is it read once there is something: that is for somebody to tick.
  space.records.push(recordOf(SHEETS), recordOf(TEAM));
  expect(await seen()).toEqual(NOTHING_ON);
});

it("has nothing to tick in a calendar, which answers through its own tools", async () => {
  const chat = await ready();
  withTimeTracking(chat);
  const all = globalThis as Record<symbol, unknown>;
  const offers = all[ASSISTANTS] as Map<string, object>;
  const CALENDAR = "calendar";
  const types = ["calendar/calendar", "calendar/meeting-room"];
  offers.set(CALENDAR, { ...offers.get(TIME), editors: [CALENDAR], types });
  chat.apps.add({ id: CALENDAR, name: CALENDAR, editor: CALENDAR });
  const [app] = await chat.set(CALENDAR);
  expect(app).toMatchObject({ driveId: CALENDAR, open: true, types: [] });
});

it("tells a drive that is gone from one that can't be looked at", async () => {
  const chat = await ready();
  const { bots, id, by, apps } = chat;
  await chat.set(SALES);
  const isGone = async () => (await bots.appsOf(by(ANN), id))[0].gone;
  expect(await isGone()).toBe(false);
  const { drive } = apps.deps;
  apps.deps.drive = () => Promise.reject(new Error());
  expect(await isGone()).toBeNull();
  apps.deps.drive = drive;
  apps.drives.delete(SALES);
  expect(await isGone()).toBe(true);
});

it("goes on with the tables of a server without apps", async () => {
  const db =
    await createTestRelationalDb().createNamespace<BotsDB>("power-chat-bots");
  await setUpBots(db);
  await db.schema.dropTable("bot_apps").execute();
  for (const column of ["documents", "apps"]) {
    await db.schema.alterTable("bot_runs").dropColumn(column).execute();
  }
  const old = {
    ...{ id: "r", bot_id: "b", server_id: "s", place_id: "s" },
    ...{ channel_id: "c", question_id: "q", asker_id: "a", asker_name: "A" },
    ...{ at: "2026-12-26", ended_at: null, result: "ANSWERED", reason: null },
    ...{ tries: 1, steps: 1, messages_read: 2, files: 0, cost: 3 },
    ...{ model: null, message_id: null, trial: false },
  };
  await addRun(db, old as Parameters<typeof addRun>[1]);
  await setUpBots(db);
  await setUpBots(db);
  expect(await runsOf(db, "b", null)).toEqual([
    {
      ...old,
      documents: 0,
      apps: "[]",
      job_id: null,
      job: null,
      task: false,
      batch_id: null,
    },
  ]);
  expect(await appsOf(db, ["b"])).toEqual([]);
});

// ── the drives of a Switchboard ───────────────────────────────────────────

const WALLET = `0x${"A".repeat(40)}`;
const document = (id: string, type: string, more: object = {}) =>
  ({
    header: {
      ...{ id, documentType: type, name: id, slug: id },
      lastModifiedAtUtcIso: "2026-12-26T10:00:00.000Z",
      meta: { preferredEditor: "power-bd" },
    },
    state: { global: { a: 1 }, local: { mine: "PRIVATE" }, document: {} },
    ...more,
  }) as unknown as PHDocument;

function switchboard(change: Partial<AppSource> = {}) {
  const DRIVE = "powerhouse/document-drive";
  const asked: Array<string | undefined> = [];
  const lying = new Map([
    ["sales", [document("lead", "powerbd/lead")]],
    ["chat", [document("team", "powerchat/chat-server")]],
    ["archive", []],
  ]);
  const deleted = { state: { document: { isDeleted: true } } };
  const all = [
    ...[...lying.keys()].map((id) => document(id, DRIVE)),
    document("gone", DRIVE, deleted),
    document("new", DRIVE, {
      header: {
        id: "new",
        documentType: DRIVE,
        meta: { preferredEditor: "power-chat" },
      },
    }),
    ...[...lying.values()].flat(),
  ];
  const apps = appsOn({
    read: {
      get: () => Promise.reject(new Error("not used")),
      // One at a time, to see that all pages are read.
      find: ({ type, parentId, ids }) => {
        const results = (parentId ? (lying.get(parentId) ?? []) : all).filter(
          ({ header }) =>
            (!type || header.documentType === type) &&
            (!ids || ids.includes(header.id)),
        );
        const page = (
          at: number,
        ): Awaited<ReturnType<AppSource["read"]["find"]>> => ({
          results: results.slice(at, at + 1),
          ...(at + 1 < results.length && {
            next: () => Promise.resolve(page(at + 1)),
          }),
        });
        return Promise.resolve(page(0));
      },
      getIncomingRelationshipEdges: (targetId) => {
        const isIn = ([, inside]: [string, PHDocument[]]) =>
          inside.some(({ header }) => header.id === targetId);
        const holders = [...lying].filter(isIn);
        const results = holders.map(([sourceId]) => ({ sourceId }));
        return Promise.resolve({ results });
      },
      drives: {
        listNodes: (_, __, { cursor }) =>
          Promise.resolve(
            cursor === ""
              ? {
                  results: [
                    { id: "f1", kind: "folder" },
                    { id: "l1", kind: "file", documentType: "powerbd/lead" },
                  ],
                  nextCursor: "2",
                }
              : {
                  results: [
                    { id: "l2", kind: "file", documentType: "powerbd/lead" },
                  ],
                },
          ),
      },
    },
    archiveId: () => Promise.resolve("archive"),
    canRead: (_, address) => {
      asked.push(address);
      return Promise.resolve(true);
    },
    hasLists: true,
    isAdmin: () => false,
    hasGrant: (_, address) => Promise.resolve(address === WALLET.toLowerCase()),
    ask: () => Promise.resolve({ data: { a: 1 } }),
    canWrite: () => Promise.resolve(true),
    change: () => Promise.resolve({ data: { a: 1 } }),
    ...change,
  });
  return { apps, asked };
}

it("finds all drives but those of the chats", async () => {
  const { apps } = switchboard();
  const sales = { id: "sales", name: "sales", editor: "power-bd" };
  expect(await apps.drives()).toEqual([sales]);
  expect(await apps.drive("sales")).toEqual(sales);
  for (const id of ["chat", "new", "archive", "gone", "nowhere", "lead"]) {
    expect(await apps.drive(id), id).toBeNull();
  }
  expect([...(await apps.typesIn("sales"))]).toEqual([["powerbd/lead", 2]]);
  expect([...(await apps.documentsIn("sales")).keys()]).toEqual(["l1", "l2"]);
  const [lead] = await apps.records("sales", "powerbd/lead");
  expect(lead).toMatchObject({ id: "lead", state: { a: 1 } });
  expect(JSON.stringify(lead)).not.toContain("PRIVATE");
});

it("finds what an app linked to its reactor drive itself, which the drive doesn't list", async () => {
  const REACTOR = "powerhouse/reactor-drive";
  const post = (id: string, more?: object) =>
    document(id, "masthead/post", more);
  const inside = [
    document("paper", "masthead/publication"),
    post("p1"),
    post("p2"),
    post("p3", { state: { document: { isDeleted: true } } }),
  ];
  const { apps } = switchboard({
    read: {
      get: () => Promise.reject(new Error("not used")),
      find: ({ type, parentId, ids }) =>
        Promise.resolve({
          results: (parentId === "news"
            ? inside
            : [document("news", REACTOR)]
          ).filter(
            ({ header }) =>
              (!type || header.documentType === type) &&
              (!ids || ids.includes(header.id)),
          ),
        }),
      getIncomingRelationshipEdges: () => Promise.resolve({ results: [] }),
      drives: { listNodes: () => Promise.resolve({ results: [] }) },
    },
  });
  expect(await apps.typesIn("news")).toEqual(
    new Map([
      ["masthead/publication", 1],
      ["masthead/post", 2],
    ]),
  );
  expect([...(await apps.documentsIn("news")).keys()]).toEqual([
    "paper",
    "p1",
    "p2",
  ]);
});

it("finds what lies in a drive behind its first hundred documents", async () => {
  const REACTOR = "powerhouse/reactor-drive";
  const inside = [
    ...Array.from({ length: 150 }, (_, n) => document(`n${n}`, "acme/note")),
    document("late", "powerbd/lead"),
    document("later", "powerbd/contact"),
  ];
  const elsewhere = document("secret", "powerbd/lead");
  let looks = 0;
  const whole: string[] = [];
  const { apps } = switchboard({
    read: {
      get: () => Promise.reject(new Error("not used")),
      // As the reactor does it: it cuts first, looks at types only then, and
      // names no next page.
      find: ({ type, parentId, ids }, view, paging) => {
        const read = parentId
          ? inside.slice(0, paging?.limit ?? 100)
          : [document("news", REACTOR), ...inside, elsewhere].filter(
              ({ header }) => ids?.includes(header.id),
            );
        if (parentId) looks += 1;
        if (!view) whole.push(...read.map(({ header }) => header.id));
        return Promise.resolve({
          results: read.filter(
            ({ header }) => !type || header.documentType === type,
          ),
        });
      },
      getIncomingRelationshipEdges: () => Promise.resolve({ results: [] }),
      drives: {
        // Anybody who may write to a drive can put any id on its list.
        listNodes: () =>
          Promise.resolve({
            results: [
              { id: "secret", kind: "file", documentType: "powerbd/lead" },
            ],
          }),
      },
    },
  });
  const [leads, contacts] = await Promise.all([
    apps.records("news", "powerbd/lead"),
    apps.records("news", "powerbd/contact"),
  ]);
  expect(leads.map(({ id }) => id)).toEqual(["late"]);
  expect(contacts.map(({ id }) => id)).toEqual(["later"]);
  // It is gone through once for both, and only they are read in full.
  expect(looks).toBe(1);
  expect(whole.sort()).toEqual(["late", "later"]);
  const all = await apps.documentsIn("news");
  expect(inside.every(({ header }) => all.has(header.id))).toBe(true);
});

it("asks for people by their wallets, and for guests as for anybody", async () => {
  const { apps, asked } = switchboard();
  for (const id of [WALLET, "guest-1", null]) await apps.mayRead("sales", id);
  expect(asked).toEqual([WALLET.toLowerCase(), undefined, undefined]);
  expect(await apps.readsAllIn("sales", WALLET)).toBe(true);
  expect(await apps.readsAllIn("sales", "guest-1")).toBe(false);
  const { apps: without } = switchboard({ hasLists: false });
  expect(await without.readsAllIn("sales", "guest-1")).toBe(true);
});

it("lets nobody write who isn't signed in, however open all is", async () => {
  const asked: string[] = [];
  const { apps } = switchboard({
    canWrite: (id, address) => {
      asked.push(`${id} ${address}`);
      return Promise.resolve(true);
    },
  });
  expect(await apps.mayWrite("sales", WALLET)).toBe(true);
  expect(await apps.mayWrite("sales", "guest-1")).toBe(false);
  expect(asked).toEqual([`sales ${WALLET.toLowerCase()}`]);
});

it("changes something as a wallet and as nobody else", async () => {
  const to: unknown[][] = [];
  const { apps } = switchboard({
    change: (...mutation) => {
      to.push(mutation);
      return Promise.resolve(
        to.length < 3
          ? { data: { a: 1 } }
          : { data: null, errors: [{ message: "Forbidden: no" }] },
      );
    },
  });
  expect(await apps.change(WALLET, null, "mutation{a}")).toEqual({ a: 1 });
  await apps.change(WALLET, "sales-book", "mutation{b}", { b: 2 });
  const wallet = WALLET.toLowerCase();
  expect(to).toEqual([
    ["r", "mutation{a}", {}, wallet],
    ["sales-book", "mutation{b}", { b: 2 }, wallet],
  ]);
  await expect(apps.change("guest-1", null, "mutation{a}")).rejects.toThrow(
    /signed-in/,
  );
  expect(to).toHaveLength(2);
  await expect(apps.change(WALLET, null, "mutation{c}")).rejects.toThrow(
    "Forbidden: no",
  );
});

it("asks any subgraph as a wallet, and the Switchboard's own by default", async () => {
  const to: unknown[][] = [];
  const { apps } = switchboard({
    ask: (...query) => {
      to.push(query);
      return Promise.resolve({ data: { a: 1 } });
    },
  });
  expect(await apps.ask(WALLET, null, "query{a}")).toEqual({ a: 1 });
  await apps.ask(WALLET, "sales-book", "query{b}", { b: 2 });
  await apps.askVault("guest-1", "query{c}", {});
  const wallet = WALLET.toLowerCase();
  expect(to).toEqual([
    ["r", "query{a}", {}, wallet],
    ["sales-book", "query{b}", { b: 2 }, wallet],
    ["knowledge-graph", "query{c}", {}, undefined],
  ]);
});

it("takes a vault's errors for no answer", async () => {
  const { apps } = switchboard({
    ask: () => Promise.resolve({ data: { a: 1 }, errors: [{ message: "no" }] }),
  });
  await expect(apps.askVault("ann", "query{a}", {})).rejects.toThrow("no");
});
