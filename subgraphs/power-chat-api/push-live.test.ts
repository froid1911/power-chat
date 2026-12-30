/** Notifications as the whole API sends them: who uses a chat, and restarts. */
import type { Context, SubgraphArgs } from "@powerhousedao/reactor-api";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatServer } from "../../document-models/chat-server/index.js";
import { up } from "../../processors/message-index/migrations.js";
import { MessageIndex } from "../../processors/message-index/processor.js";
import type { DB } from "../../processors/message-index/schema.js";
import { BOTS_NAMESPACE, type BotsDB } from "./bots/store.js";
import { addEntry, addTask } from "./bots/task-store.js";
import { type ChatEvent, subscribe } from "./bus.js";
import { PowerChatApiSubgraph } from "./stand-in-api.js";
import { addDue, leftDue } from "./push-due.js";
import type { PushAnswer, PushPayload } from "./push-send.js";
import type { PushService } from "./push-service.js";
import {
  endSubscription,
  saveSubscription,
  setPreference,
  subscriptionsFor,
} from "./push-store.js";
import { firstSeen, markRead } from "./reads.js";

const ANN = `0x${"a".repeat(40)}`;
const BOB = `0x${"b".repeat(40)}`;
const PHONE = "https://fcm.googleapis.com/fcm/send/bobs-phone";
const KEYS = { p256dh: "B".repeat(87), auth: "a".repeat(22) };
const CACHE = Symbol.for("power-chat.cache");
const holder = globalThis as unknown as Record<symbol, unknown>;

const { actions, reducer, utils } = ChatServer;
const joinedAt = "2026-12-25T10:00:00.000Z";
const stateWith = (channelId: string) =>
  [
    actions.addChannel({ id: channelId, name: "general", kind: "TEXT" }),
    actions.addRole({
      id: "callers",
      name: "Callers",
      color: "#fff",
      permissions: ["MENTION_EVERYONE"],
      hoist: false,
    }),
    actions.addMember({
      id: ANN,
      name: "Ann",
      joinedAt,
      roleIds: channelId === "s2-general" ? ["callers"] : [],
    }),
    actions.addMember({ id: BOB, name: "Bob", joinedAt }),
    actions.addMember({ id: "bot:pow", name: "Powpow", joinedAt }),
  ].reduce((doc, action) => reducer(doc, action), utils.createDocument()).state
    .global;

type Resolver = (
  parent: unknown,
  args: object,
  context: Context,
) => Promise<unknown>;

/**
 * An API for the chats "s1" and "s2" and the conversation "talk", all of Ann
 * and Bob. Each has one channel. Only in "s2" may Ann mention everyone.
 * `next` is the API after a restart.
 */
function setUp() {
  const relationalDb = createTestRelationalDb();
  const recent = new Map<string, object>();
  const sent: Array<PushPayload & { to: string }> = [];
  const answers: PushAnswer[] = [];
  const driveOf = vi.fn(() => Promise.resolve("drive-1"));
  /** How often no chat can be loaded. */
  const fails = { loads: 0 };
  /** Who else is in the chats. */
  const crowd: string[] = [];
  const next = () => {
    holder[CACHE] = { open: new Map(), recent, locks: new Map() };
    const routes = new Map<
      string,
      (request: unknown, ctx: { params: Record<string, string> }) => Response
    >();
    const route = (path: string, _options: unknown, handler: never) => {
      routes.set(path, handler);
      return { dispose() {} };
    };
    const api = new PowerChatApiSubgraph({
      relationalDb,
      readClient: { get: () => Promise.reject(new Error("not asked for")) },
      authorizationService: {
        config: { policy: "DOCUMENT_PERMISSIONS" },
        canRead: () => Promise.resolve(true),
      },
      http: { get: route, post: route, baseUrl: "https://sb.example/api" },
    } as unknown as SubgraphArgs);
    const loadServer = (_read: unknown, id: string) => {
      if (fails.loads > 0) {
        fails.loads--;
        return Promise.reject(new Error("The database is away."));
      }
      if (id === "gone") return Promise.reject(new Error("no such chat"));
      const isTalk = id === "talk";
      const participants = [
        { id: ANN, name: "Ann" },
        { id: BOB, name: "Bob" },
      ];
      const state = stateWith(`${id}-general`);
      const others = crowd.map((who) => ({
        ...state.members[1],
        ...{ id: who, name: who },
      }));
      return Promise.resolve({
        id,
        state: { ...state, members: [...state.members, ...others] },
        version: 1,
        document: null,
        conversation: isTalk ? { kind: "DIRECT", participants } : null,
      });
    };
    for (const [key, value] of Object.entries({
      loadServer,
      index: () => MessageIndex.query("x", relationalDb),
      isConversation: (_read: unknown, id: string) =>
        Promise.resolve(id === "talk"),
      serverDriveId: driveOf,
      barred: () => Promise.resolve(null),
      assertCanRead: () => Promise.resolve(),
      retryMirrors: () => Promise.resolve(),
      tendRecordings: () => {},
    })) {
      Object.defineProperty(api, key, { value });
    }
    const { pushService } = api as unknown as { pushService: PushService };
    vi.spyOn(pushService, "send").mockImplementation((device, payload) => {
      sent.push({ ...payload, to: device.endpoint });
      return Promise.resolve(answers.shift() ?? { status: 201 });
    });
    const as = (address: string) =>
      ({ user: { address }, clients: { read: {} } }) as unknown as Context;
    const ask = (name: string, address: string, args: object) =>
      (api.resolvers.Mutation as Record<string, Resolver>)[name](
        {},
        args,
        as(address),
      );
    return {
      api,
      ask,
      /** Bob's window in a chat reports. */
      beat: (serverId: string, more: object = {}) =>
        ask("powerChatHeartbeat", BOB, {
          serverId,
          userId: BOB,
          userName: "Bob",
          windowId: "w1",
          active: true,
          ...more,
        }),
      close: async (windowId: string) =>
        routes.get("leave/:windowId")?.({}, { params: { windowId } }),
    };
  };
  let n = 0;
  /** Ann's message, as the API has it. */
  const message = (serverId: string, content: string, id = `m${++n}`) => {
    const it = {
      id,
      serverId,
      channelId: `${serverId}-general`,
      authorId: ANN,
      authorName: "Ann",
      content,
      createdAt: new Date().toISOString(),
      deleted: false,
      reply: null,
      attachments: [],
      reactions: [],
    };
    recent.set(id, it);
    return it;
  };
  const post = async (
    { api }: { api: PowerChatApiSubgraph },
    serverId: string,
    content: string,
  ) => {
    const it = message(serverId, content);
    api.notifyOf(it as never, await api.loadServer({} as never, serverId));
    await settle();
  };
  const phone = (serverId: string, more: object = {}) => ({
    endpoint: PHONE,
    ...KEYS,
    userId: BOB,
    serverId,
    drivePath: "/d/chat",
    hideText: false,
    ...more,
  });
  return {
    ...{
      next,
      recent,
      sent,
      answers,
      driveOf,
      fails,
      crowd,
      message,
      post,
      phone,
    },
    relationalDb,
  };
}

/** The database answers in its own time, which stands still here. */
const settle = async () => {
  for (let i = 0; i < 40; i++) await new Promise((go) => setImmediate(go));
};
const pass = async (ms: number) => {
  await settle();
  for (let left = ms; left > 0; left -= 1000) {
    await vi.advanceTimersByTimeAsync(1000);
    await settle();
  }
};

let running: PowerChatApiSubgraph[] = [];
let s: ReturnType<typeof setUp>;
const start = async (setup = false) => {
  const instance = s.next();
  running.push(instance.api);
  if (setup) await instance.api.onSetup();
  const db = await instance.api.pushes();
  return { ...instance, db };
};
beforeEach(() => {
  vi.useFakeTimers({
    toFake: [
      "setTimeout",
      "clearTimeout",
      "setInterval",
      "clearInterval",
      "Date",
    ],
  });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  s = setUp();
});
afterEach(async () => {
  for (const api of running) await api.onDisconnect();
  running = [];
  delete holder[CACHE];
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("drops a push when the same message id now points to another chat or channel", async () => {
  const on = await start();
  await saveSubscription(on.db, s.phone("s1"), joinedAt);
  await s.post(on, "s1", "@Bob first");
  await s.post(on, "s1", "@Bob second");
  s.message("s2", "@Bob private", "m1").channelId = "s1-general";
  s.message("s1", "@Bob private", "m2").channelId = "secret";
  await pass(8000);
  expect(s.sent).toEqual([]);
});

it("tells of a message also while the chat's icon can't be looked up", async () => {
  const on = await start();
  await saveSubscription(on.db, s.phone("s1"), joinedAt);
  s.driveOf.mockRejectedValueOnce(new Error("The database is away."));
  await s.post(on, "s1", "@Bob hello");
  await pass(6000);
  expect(s.sent.map(({ body }) => body)).toEqual(["@Bob hello"]);
});

it("tells of a bot's question a little later when the chat can't be loaded", async () => {
  const on = await start();
  await saveSubscription(on.db, s.phone("s1"), joinedAt);
  vi.spyOn(on.api.bots, "taskRow").mockResolvedValue({
    ask_id: "ask-1",
  } as never);
  s.fails.loads = 1;
  on.api.notifyOfAsk(
    {
      id: "t1",
      botId: "bot-1",
      serverId: "s1",
      channelId: "s1-general",
      messageId: "card-1",
      askerId: BOB,
      title: "Prices",
      ask: { id: "ask-1", question: "Euros?", at: new Date().toISOString() },
    } as never,
    "Powpow",
  );
  await pass(16_000);
  expect(s.sent.map(({ body }) => body)).toEqual(["Euros?"]);
});

it("holds back what is new in the chat someone uses, and not in another", async () => {
  const on = await start();
  for (const id of ["s1", "s2"]) {
    await saveSubscription(on.db, s.phone(id), joinedAt);
  }
  await on.beat("s1");
  await s.post(on, "s1", "@Bob in this one");
  await s.post(on, "s2", "@Bob in another");
  // Their conversations are in view in each.
  await s.post(on, "talk", "and to you");
  await pass(8000);
  expect(s.sent.map(({ body }) => body)).toEqual(["@Bob in another"]);
  await pass(30_000);
  expect(s.sent.map(({ body }) => body).sort()).toEqual([
    "@Bob in another",
    "@Bob in this one",
    "and to you",
  ]);
});

it("tells of a message in a channel whose id was read in another chat", async () => {
  const on = await start();
  await saveSubscription(on.db, s.phone("s1"), joinedAt);
  const reads = await on.api.reads();
  const until = new Date(Date.now() + 60_000).toISOString();
  const mark = { channelId: "s1-general", userId: BOB, at: until };
  await markRead(reads, { ...mark, serverId: "s2" });
  await s.post(on, "s1", "@Bob hello");
  await pass(6000);
  expect(s.sent.map(({ body }) => body)).toEqual(["@Bob hello"]);
  await markRead(reads, { ...mark, serverId: "s1" });
  await s.post(on, "s1", "@Bob read already");
  await pass(6000);
  expect(s.sent).toHaveLength(1);
});

it("tells of @everyone and @here only from who may use them", async () => {
  const on = await start();
  for (const id of ["s1", "s2"]) {
    await saveSubscription(on.db, s.phone(id), joinedAt);
  }
  await s.post(on, "s1", "@everyone here");
  await s.post(on, "s1", "@here too");
  await s.post(on, "s2", "@everyone there");
  await pass(12_000);
  expect(s.sent.map(({ body }) => body)).toEqual(["@everyone there"]);
  // What a webhook may not mention was made harmless before it was stored.
  const hook = { ...s.message("s1", "@everyone it broke") };
  Object.assign(hook, { authorId: "webhook:1", authorName: "Alerts" });
  s.recent.set(hook.id, hook);
  on.api.notifyOf(hook as never, await on.api.loadServer({} as never, "s1"));
  await pass(12_000);
  expect(s.sent.map(({ body }) => body).at(-1)).toContain("it broke");
});

const LAPTOP = "https://fcm.googleapis.com/fcm/send/bobs-laptop";
/** Bob's open page asks whether it may tell him. */
const mayTell = (
  on: Awaited<ReturnType<typeof start>>,
  messageId: string,
  more: object = {},
) =>
  on.ask("powerChatMayTell", BOB, {
    messageId,
    device: LAPTOP,
    windowId: "w1",
    inFront: false,
    ...more,
  });

it("leaves a message to the page that told of it, and lets the phone wait", async () => {
  const on = await start();
  await saveSubscription(on.db, s.phone("s1"), joinedAt);
  await saveSubscription(on.db, s.phone("s1", { endpoint: LAPTOP }), joinedAt);
  // He used this window until he went to another tab.
  await on.beat("s1");
  await s.post(on, "s1", "@Bob hello");
  expect(await mayTell(on, "m1")).toBe(true);
  // Another tab of the same browser hears of it as well.
  expect(await mayTell(on, "m1", { windowId: "w2" })).toBe(false);
  for (let i = 0; i < 2; i++) {
    await on.beat("s1", { active: false, chimes: LAPTOP });
    await pass(14_000);
  }
  expect(s.sent).toEqual([]);
  await pass(4000);
  expect(s.sent.map(({ to }) => to)).toEqual([PHONE]);
});

it("holds nothing back for an open page that doesn't answer", async () => {
  const on = await start();
  await saveSubscription(on.db, s.phone("s1"), joinedAt);
  await saveSubscription(on.db, s.phone("s1", { endpoint: LAPTOP }), joinedAt);
  await on.beat("s1", { active: false, chimes: LAPTOP });
  await s.post(on, "s1", "@Bob hello");
  await pass(6000);
  expect(s.sent.map(({ to, silent }) => [to, silent]).sort()).toEqual([
    [LAPTOP, false],
    [PHONE, false],
  ]);
  // Back, it is too late: the push has told him.
  expect(await mayTell(on, "m1")).toBe(false);
});

it("has no page tell of what he read, sees elsewhere, or isn't to hear of", async () => {
  const on = await start();
  const first = s.message("s1", "@Bob hello");
  await on.ask("powerChatMarkRead", BOB, {
    serverId: "s1",
    channelId: "s1-general",
    at: first.createdAt,
  });
  expect(await mayTell(on, "m1")).toBe(false);
  await pass(1000);
  s.message("s1", "@Bob again");
  s.message("talk", "and to you");
  s.message("s2", "@Bob in another chat");
  // He uses the chat on his phone, and has his conversations there too.
  await on.beat("s1", { windowId: "phone" });
  expect(await mayTell(on, "m2")).toBe(false);
  expect(await mayTell(on, "m3")).toBe(false);
  expect(await mayTell(on, "m4")).toBe(true);
  // A window in front shows it, whatever else is open.
  expect(await mayTell(on, "m2", { inFront: true })).toBe(true);
  s.message("s2", "gone");
  s.recent.set("m5", { ...s.recent.get("m5"), deleted: true });
  expect(await mayTell(on, "m5")).toBe(false);
  await expect(
    on.api.resolvers.Mutation.powerChatMayTell(
      {},
      { messageId: "m4", device: "x", windowId: "w1" },
      { clients: { read: {} } },
    ),
  ).rejects.toThrow(/Sign in/);
});

it("believes no late report of a window that has closed", async () => {
  const on = await start(true);
  await saveSubscription(on.db, s.phone("s1"), joinedAt);
  await on.beat("s1");
  expect((await on.close("w1"))?.status).toBe(204);
  // It was on its way when the page closed.
  await on.beat("s1", { chimes: "here" });
  await s.post(on, "s1", "@Bob hello");
  await pass(6000);
  expect(s.sent.map(({ body }) => body)).toEqual(["@Bob hello"]);
  // By the browser's Back it is a new window, which counts at once.
  await on.close("w1");
  await on.beat("s1", { windowId: "w2" });
  await s.post(on, "s1", "@Bob again");
  await pass(12_000);
  expect(s.sent).toHaveLength(1);
});

it("goes on after a restart, also when one chat can't be read", async () => {
  const before = await start(true);
  await saveSubscription(before.db, s.phone("s1"), joinedAt);
  await saveSubscription(before.db, s.phone("s2"), joinedAt);
  for (const [i, serverId] of ["gone", "s1"].entries()) {
    const it = s.message(serverId, `@Bob ${serverId}`);
    const createdAt = new Date(Date.now() - 10_000 + i).toISOString();
    await addDue(before.db, { ...it, createdAt, mentioned: true }, [BOB]);
  }
  await setPreference(before.db, BOB, "s2", "", { level: "ALL" });
  await s.post(before, "s2", "@Bob just before");
  await s.post(before, "s2", "and more");
  await pass(2000);
  // Nothing goes out any more from where it stopped.
  await before.api.onDisconnect();
  const after = await start(true);
  await pass(15_000);
  expect(s.sent).toEqual([]);
  await pass(25_000);
  expect(s.sent.map(({ body }) => body)).toEqual([
    "@Bob s1",
    "@Bob just before",
    "Ann: and more",
  ]);
  const left = await leftDue(after.db, new Date().toISOString());
  expect(left.map(({ messageId }) => messageId)).toEqual(["m1"]);
});

/** A bot's task that asks Bob something, in the tables and as it is told. */
async function asking() {
  const index = MessageIndex.getNamespace("x");
  await up(await s.relationalDb.createNamespace<DB>(index));
  const at = new Date().toISOString();
  const db = await s.relationalDb.createNamespace<BotsDB>(BOTS_NAMESPACE);
  await addTask(db, {
    ...{ id: "t1", bot_id: "pow", server_id: "s1", place_id: "s1" },
    ...{ channel_id: "s1-general", message_id: "card-1", question_id: "q1" },
    ...{ job_id: null, asker_id: BOB, asker_name: "Bob", title: "Prices" },
    ...{ state: "ASKING", steps: "[]", started_at: at, worked_ms: 0 },
    ...{ working_since: null, updated_at: at, ended_at: null },
    ...{ ended_why: null, result_id: null, ask_id: "ask-1", asked_at: at },
    ...{ revision: 1, door: "OPEN", carded: true, card_done: false },
    ...{ held_by: null, held_until: null, restarts: 0, memory: "" },
  });
  await addEntry(db, {
    ...{ id: "ask-1", task_id: "t1", at, kind: "ASKED", text: "Euros?" },
    ...{ author_id: "bot:pow", author_name: "Powpow", options: "[]" },
    ...{ anyone: false, ask_id: "ask-1", file: null, taken: true },
  });
  const task = {
    ...{ id: "t1", botId: "bot:pow", serverId: "s1", title: "Prices" },
    ...{ channelId: "s1-general", messageId: "card-1", askerId: BOB },
    ask: { id: "ask-1", question: "Euros?", at },
  };
  return { db, task: task as never };
}

it("tells of a bot's question after a restart, while it is open", async () => {
  const before = await start(true);
  await saveSubscription(before.db, s.phone("s1"), joinedAt);
  const { db, task } = await asking();
  before.api.notifyOfAsk(task, "Powpow");
  await pass(2000);
  await before.api.onDisconnect();
  const after = await start(true);
  await pass(15_000);
  expect(s.sent).toEqual([]);
  await pass(15_000);
  expect(s.sent.map(({ title, body }) => [title, body])).toEqual([
    ["Powpow needs you: Prices", "Euros?"],
  ]);
  expect(s.sent[0].path).toContain("message=card-1");
  expect(await leftDue(after.db, new Date().toISOString())).toEqual([]);
  // Answered while the server was away, it is no news.
  after.api.notifyOfAsk(task, "Powpow");
  await pass(2000);
  await after.api.onDisconnect();
  await db
    .updateTable("bot_tasks")
    .set({ state: "WAITING", ask_id: null })
    .execute();
  await start(true);
  await pass(30_000);
  expect(s.sent).toHaveLength(1);
});

it("tells of a missed call after a restart, whatever its line says", async () => {
  const before = await start(true);
  await saveSubscription(before.db, s.phone("s1"), joinedAt);
  const note = s.message("talk", "Call, 5 min", "call-1");
  before.api.notifyOf(
    { ...note, content: "Missed call" } as never,
    await before.api.loadServer({} as never, "talk"),
    [BOB],
  );
  await pass(2000);
  await before.api.onDisconnect();
  await start(true);
  await pass(30_000);
  expect(s.sent.map(({ body }) => body)).toEqual(["Missed call"]);
});

it("sends a message as it was edited, or not at all once deleted", async () => {
  const on = await start();
  await saveSubscription(on.db, s.phone("s1"), joinedAt);
  await setPreference(on.db, BOB, "s1", "", { level: "ALL" });
  s.answers.push({ status: 503 }, { status: 503 }, { status: 503 });
  await s.post(on, "s1", "@Bob the password is hunter2");
  await pass(6000);
  const change = (id: string, change: object) =>
    s.recent.set(id, { ...s.recent.get(id), ...change });
  change("m1", { content: "@Bob never mind" });
  await pass(10_000);
  expect(s.sent.map(({ body }) => body)).toEqual([
    "@Bob the password is hunter2",
    "@Bob never mind",
  ]);
  change("m1", { content: "", deleted: true });
  await pass(70_000);
  expect(s.sent).toHaveLength(2);
});

it("sends nothing of a chat that was muted while it waited", async () => {
  const on = await start();
  await saveSubscription(on.db, s.phone("s1"), joinedAt);
  await on.beat("s1");
  await s.post(on, "s1", "@Bob hello");
  await pass(10_000);
  await setPreference(on.db, BOB, "s1", "s1-general", {
    mutedUntil: "forever",
  });
  await pass(60_000);
  expect(s.sent).toEqual([]);
});

it("tells of a missed call whoever had it only on their screen", async () => {
  const on = await start(true);
  await saveSubscription(on.db, s.phone("s1"), joinedAt);
  // What the note says by then isn't always how it went for them.
  s.message("talk", "Call", "call-1");
  const beat = (active: boolean) =>
    on.beat("s1", { active, chimes: active ? PHONE : null });
  await beat(true);
  on.api.calls.start({
    id: "call-1",
    conversationId: "talk",
    direct: false,
    callerId: ANN,
    video: false,
    others: [{ id: BOB, quiet: false }],
  });
  // His window shows it.
  on.api.calls.shown(BOB, "w1");
  // Ann waits in the call.
  await on.ask("powerChatHeartbeat", ANN, {
    serverId: "talk",
    userId: ANN,
    userName: "Ann",
    windowId: "w2",
  });
  const inside = vi.spyOn(on.api.calls, "people").mockReturnValue([ANN]);
  for (let i = 0; i < 4; i++) {
    await pass(12_000);
    await beat(true);
  }
  expect(s.sent).toEqual([]);
  await beat(false);
  await pass(20_000);
  expect(s.sent.map(({ body, tag }) => [body, tag])).toEqual([
    ["Missed call", "talk:talk-general"],
  ]);
  inside.mockRestore();
});

it("tests only a device of whoever asks, and not without end", async () => {
  const on = await start();
  await saveSubscription(on.db, s.phone("s1"), joinedAt);
  const test = (address: string, endpoint = PHONE) =>
    on.ask("powerChatPushTest", address, { serverId: "s1", endpoint });
  // Ann knows the address of Bob's phone.
  expect(await test(ANN)).toEqual({ result: "UNKNOWN", service: "" });
  expect(s.sent).toEqual([]);
  expect(await test(BOB)).toEqual({ result: "SENT", service: "Google" });
  expect(s.sent.map(({ to }) => to)).toEqual([PHONE]);
  for (let i = 0; i < 29; i++) await test(BOB);
  await expect(test(BOB)).rejects.toThrow(/many tests/);
  expect(s.sent).toHaveLength(30);
  await expect(test(ANN)).resolves.toMatchObject({ result: "UNKNOWN" });
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  await expect(test(BOB)).resolves.toMatchObject({ result: "SENT" });
});

it("takes no address again that has ended, and says so", async () => {
  const on = await start();
  const subscribe = (endpoint: string) =>
    on.ask("powerChatPushSubscribe", BOB, {
      serverId: "s1",
      endpoint,
      ...KEYS,
      drivePath: "/d/chat",
    });
  expect(await subscribe(PHONE)).toBe(true);
  s.answers.push({ status: 410 }, { status: 410 }, { status: 410 });
  await s.post(on, "s1", "@Bob hello");
  await pass(70_000);
  expect(await subscriptionsFor(on.db, "s1")).toHaveLength(1);
  await pass(10_000);
  expect(await subscriptionsFor(on.db, "s1")).toEqual([]);
  expect(await subscribe(PHONE)).toBe(false);
  expect(await subscriptionsFor(on.db, "s1")).toEqual([]);
  expect(await subscribe(`${PHONE}-2`)).toBe(true);
  // What another chat's notification found out counts as well.
  await endSubscription(on.db, `${PHONE}-2`, new Date().toISOString());
  expect(await subscribe(`${PHONE}-2`)).toBe(false);
});

it("asks once for all the devices that a message goes to", async () => {
  const on = await start();
  for (let i = 0; i < 8; i++) {
    const endpoint = `${PHONE}-${i}`;
    await saveSubscription(on.db, s.phone("s1", { endpoint }), joinedAt);
  }
  const select = vi.spyOn(on.db, "selectFrom");
  await s.post(on, "s1", "@Bob hello");
  await pass(8000);
  expect(new Set(s.sent.map(({ to }) => to)).size).toBe(8);
  const times = (table: string) =>
    select.mock.calls.filter(([name]) => (name as unknown) === table).length;
  // Whom to tell, and once more as it goes out.
  expect(times("push_subscriptions")).toBe(2);
  expect(times("push_preferences")).toBe(2);
});

/** What someone's open page is told, wherever in Connect it is. */
const pageOf = (api: PowerChatApiSubgraph, who: string) => {
  const told: Array<ChatEvent | null> = [];
  const line = subscribe(null, who);
  const filter = api.ownEvents(who);
  void (async () => {
    for await (const event of line) told.push(await filter(event));
  })();
  return { told, close: () => line.return?.() };
};

it("tells the open pages of whoever a message is meant for at once, and nobody else's", async () => {
  const on = await start();
  const [ann, bob] = [ANN, BOB].map((who) => pageOf(on.api, who));
  await s.post(on, "s1", "nothing for anyone");
  // She may not mention everyone here, and this is a conversation.
  await s.post(on, "s1", "@everyone look");
  await s.post(on, "talk", "@Bob look");
  expect(bob.told).toEqual([]);
  // A muted channel counts mentions too.
  await setPreference(on.db, BOB, "s1", "s1-general", {
    mutedUntil: "forever",
  });
  await s.post(on, "s1", "@Bob a secret plan");
  await s.post(on, "s2", "@here look");
  const answer = s.message("s1", "yes");
  Object.assign(answer, { reply: { authorId: BOB } });
  on.api.notifyOf(answer as never, await on.api.loadServer({} as never, "s1"));
  await settle();
  // No word of what it says, or where in the chat.
  const at = expect.any(String) as string;
  expect(bob.told).toEqual(
    ["s1", "s2", "s1"].map((serverId) => ({ kind: "MENTIONED", serverId, at })),
  );
  expect(ann.told).toEqual([]);
  await Promise.all([ann.close(), bob.close()]);
});

it("tells no page of a mention that its person may not read", async () => {
  const on = await start();
  const bob = pageOf(on.api, BOB);
  const hidden = s.message("s1", "@Bob hidden");
  hidden.channelId = "secret";
  const place = await on.api.loadServer({} as never, "s1");
  on.api.notifyOf(hidden as never, place);
  await settle();
  // Banned, or the drive is closed to them.
  Object.defineProperty(on.api, "isOutOf", { value: async () => true });
  await s.post(on, "s1", "@Bob hello");
  expect(bob.told).toEqual([]);
  await bob.close();
});

it("tells no other page of a mention that is read as it comes", async () => {
  const on = await start();
  const bob = pageOf(on.api, BOB);
  const readIt = async () =>
    on.ask("powerChatMarkRead", BOB, {
      serverId: "s1",
      channelId: "s1-general",
      at: new Date().toISOString(),
    });
  const mentioned = () => bob.told.filter((it) => it?.kind === "MENTIONED");
  await on.beat("s1");
  await s.post(on, "s1", "@Bob look");
  expect(mentioned()).toEqual([]);
  await readIt();
  await pass(5000);
  expect(mentioned()).toEqual([]);
  // He uses the chat, but in another channel: his other pages hear of it.
  await s.post(on, "s1", "@Bob and this");
  await pass(3000);
  expect(mentioned()).toHaveLength(1);
  // Nor does using one chat hold back what is new in another.
  await s.post(on, "s2", "@Bob over there");
  expect(mentioned()).toHaveLength(2);
  await bob.close();
});

it("tells no page of a channel that its person lost while it waited", async () => {
  const on = await start();
  const bob = pageOf(on.api, BOB);
  await on.beat("s1");
  await s.post(on, "s1", "@Bob look");
  Object.defineProperty(on.api, "isOutOf", { value: async () => true });
  await pass(5000);
  expect(bob.told.filter((it) => it?.kind === "MENTIONED")).toEqual([]);
  await bob.close();
});

it("doesn't have everyone's pages ask at the same moment after @here", async () => {
  const on = await start();
  s.crowd.push(...Array.from({ length: 100 }, (_, i) => `guest-${i}`));
  const pages = s.crowd.map((who) => pageOf(on.api, who));
  const count = () => pages.filter(({ told }) => told.length > 0).length;
  let turn = 0;
  vi.spyOn(Math, "random").mockImplementation(() => (turn++ % 100) / 100);
  await s.post(on, "s2", "@here look");
  expect(count()).toBeLessThan(10);
  await vi.advanceTimersByTimeAsync(750);
  await settle();
  expect(count()).toBeGreaterThan(40);
  expect(count()).toBeLessThan(60);
  await vi.advanceTimersByTimeAsync(750);
  await settle();
  expect(count()).toBe(100);
  await Promise.all(pages.map(({ close }) => close()));
});

it("counts the mention by the time a page is told, also while the index is behind", async () => {
  const on = await start();
  await up(
    await s.relationalDb.createNamespace<DB>(MessageIndex.getNamespace("x")),
  );
  await firstSeen(await on.api.reads(), BOB, "s1", joinedAt);
  const line = subscribe(null, BOB);
  const count = line.next().then(() => on.api.unreadOf({} as never, "s1", BOB));
  const it = s.message("s1", "@Bob hello");
  // As it is stored; the index never gets it here.
  on.api.catchingUp.stored({
    id: it.id,
    channelId: it.channelId,
    people: null,
  });
  on.api.notifyOf(it as never, await on.api.loadServer({} as never, "s1"));
  expect(await count).toMatchObject({ unread: 1, mentions: 1 });
  await line.return?.();
});
