/** Calls as the whole API puts them through: who uses it, and which devices. */
import type { Context, SubgraphArgs } from "@powerhousedao/reactor-api";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import pkg from "../../package.json" with { type: "json" };
import { type CallPush, FIND_MS } from "./calls.js";
import { PowerChatApiSubgraph } from "./stand-in-api.js";
import { roomOf, setCall } from "./voice.js";

const ANN = `0x${"a".repeat(40)}`;
const BOB = `0x${"b".repeat(40)}`;
const CACHE = Symbol.for("power-chat.cache");
const holder = globalThis as unknown as Record<symbol, unknown>;

type Resolver = (
  parent: unknown,
  args: object,
  context: Context,
) => Promise<unknown>;
type SeenCall = {
  reach: Array<{ userId: string; state: string; unheard: boolean }>;
};

/** An API with the conversation "talk" of Ann and Bob, and Bob's devices. */
function setUp(
  remembered: unknown = {
    ...{ open: new Map(), recent: new Map(), locks: new Map() },
  },
) {
  holder[CACHE] = remembered;
  const route = () => ({ dispose() {} });
  const api = new PowerChatApiSubgraph({
    relationalDb: createTestRelationalDb(),
    readClient: { get: () => Promise.reject(new Error("not asked for")) },
    authorizationService: {
      config: { policy: "DOCUMENT_PERMISSIONS" },
      canRead: () => Promise.resolve(true),
    },
    http: { get: route, post: route, baseUrl: "https://sb.example/api" },
  } as unknown as SubgraphArgs);
  const participants = [
    { id: ANN, name: "Ann" },
    { id: BOB, name: "Bob" },
  ];
  const talk = {
    id: "talk",
    state: { members: participants, channels: [] },
    conversation: { kind: "DIRECT", participants },
  };
  const devices: Array<{ userId: string; endpoint: string }> = [];
  const send = vi.fn(() => Promise.resolve({ status: 201 }));
  for (const [key, value] of Object.entries({
    glance: () => Promise.resolve(talk),
    loadServer: () => Promise.resolve(talk),
    isConversation: () => Promise.resolve(true),
    assertCanUseServer: () => Promise.resolve(),
    shownAs: () => Promise.resolve({ name: "Bob", color: null }),
    presenceFor: () => Promise.resolve([]),
    devicesFor: () => Promise.resolve(devices),
    pushService: { send },
  })) {
    Object.defineProperty(api, key, { value });
  }
  const ask = (kind: "Query" | "Mutation", name: string, args: object) => {
    const { userId, viewerId } = args as Record<string, string | undefined>;
    return (api.resolvers[kind] as Record<string, Resolver>)[name]({}, args, {
      user: { address: userId ?? viewerId ?? ANN },
      clients: { read: {} },
    } as unknown as Context);
  };
  return {
    api,
    ask,
    devices,
    send,
    /** Ann calls Bob. */
    ring: () =>
      api.calls.start({
        id: "call-1",
        conversationId: "talk",
        direct: true,
        callerId: ANN,
        video: false,
        others: [{ id: BOB, quiet: false }],
      }),
    /** What Ann is told of it. */
    reach: async () => {
      const calls = await ask("Query", "powerChatCalls", { viewerId: ANN });
      return (calls as SeenCall[])[0].reach;
    },
    /** Bob uses the chat in one of his windows. */
    use: () =>
      ask("Mutation", "powerChatHeartbeat", {
        serverId: "talk",
        userId: BOB,
        userName: "Bob",
        windowId: "w1",
        active: true,
      }),
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
  delete holder[CACHE];
});
/** Lets the server's own waits pass. */
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

it("tells the caller how many devices took the notification", async () => {
  const { devices, ring, reach, send } = setUp();
  devices.push({ userId: BOB, endpoint: "https://fcm.googleapis.com/bob" });
  ring();
  await pass(100);
  expect(send).toHaveBeenCalledTimes(1);
  expect(await reach()).toEqual([
    { userId: BOB, state: "NOTIFIED", unheard: false },
  ]);
});

it("forgets a device that was made for another key, as messages do", async () => {
  const { api, devices, ring, send } = setUp();
  const endpoint = "https://fcm.googleapis.com/bob";
  devices.push({ userId: BOB, endpoint });
  const db = await api.pushes();
  await db
    .insertInto("push_subscriptions")
    .values({
      ...{ endpoint, server_id: "talk", user_id: BOB, p256dh: "p", auth: "a" },
      ...{ drive_path: "/d/x", hide_text: false },
      created_at: new Date().toISOString(),
    })
    .execute();
  const kept = () => db.selectFrom("push_subscriptions").selectAll().execute();
  send.mockResolvedValue({ status: 403, reason: "wrong key" } as never);
  ring();
  const [call] = api.calls.all();
  const { callPush } = api as unknown as { callPush: CallPush };
  const again = async () => {
    await pass(16_000);
    await callPush.ring(call, BOB);
  };
  await pass(100);
  expect(await kept()).toHaveLength(1);
  await again();
  await again();
  expect(await kept()).toEqual([]);
});

it("knows who uses the chat, in an app that shows no calls", async () => {
  const { ring, reach, use } = setUp();
  await use();
  ring();
  await pass(FIND_MS);
  expect(await reach()).toEqual([
    { userId: BOB, state: "NOWHERE", unheard: true },
  ]);
});

it("knows whose app shows calls, also when none does now", async () => {
  const { ask, ring, reach, use } = setUp();
  await ask("Query", "powerChatCalls", { viewerId: BOB, windowId: "w1" });
  await use();
  ring();
  await pass(FIND_MS);
  expect(await reach()).toEqual([
    { userId: BOB, state: "NOWHERE", unheard: false },
  ]);
});

it("says which version it is", async () => {
  const { ask } = setUp();
  expect(await ask("Query", "powerChatVersion", {})).toBe(pkg.version);
});

it("says how a call went, also when the code was loaded again meanwhile", async () => {
  const written: string[] = [];
  /** What a call needs to write into its conversation. */
  const writes = (api: PowerChatApiSubgraph) => {
    for (const [key, value] of Object.entries({
      assertNotBlocked: () => Promise.resolve(),
      toRing: () => Promise.resolve([BOB]),
      unasked: () => ({}),
      storeMessage: (_: unknown, message: { content: string }) => {
        written.push(message.content);
        return Promise.resolve({ message, posted: true });
      },
      applyToMessage: (
        ...[, , action]: [unknown, unknown, { input: { content: string } }]
      ) => Promise.resolve(void written.push(action.input.content)),
    })) {
      Object.defineProperty(api, key, { value });
    }
  };
  const first = setUp();
  writes(first.api);
  const db = await first.api.voices();
  const room = await roomOf(db, "talk", "talk:call");
  await setCall(db, ANN, { room, windowId: "w2" });
  await first.api.ringOthers({ read: {} } as never, "talk", ANN, false);
  expect(written).toEqual(["Call"]);
  // What is remembered stays; the rest is made anew.
  const next = setUp(holder[CACHE]);
  writes(next.api);
  next.api.calls.answer("talk", BOB, false, "w1");
  await pass(100);
  expect(written).toEqual(["Call", "Declined call"]);
});
