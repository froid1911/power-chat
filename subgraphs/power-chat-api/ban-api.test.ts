import type { Context } from "@powerhousedao/reactor-api";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { compileSubgraph, createSubgraphEntryBuilders } from "document-model";
import type { GraphQLResolveInfo } from "graphql";
import { describe, expect, it, vi } from "vitest";
import { ChatServer } from "../../document-models/chat-server/index.js";
import { Conversation } from "../../document-models/conversation/index.js";
import { MessageBucket } from "../../document-models/message-bucket/index.js";
import { up } from "../../processors/message-index/migrations.js";
import { MessageIndex } from "../../processors/message-index/processor.js";
import type { DB } from "../../processors/message-index/schema.js";
import { cache, withLock } from "./core/cache.js";
import { type ChatEvent, publish, subscribe } from "./bus.js";
import {
  asServer,
  CONVERSATIONS_NAMESPACE,
  type ConversationState,
  type PersonalDB,
  setUpPersonal,
} from "./conversations.js";
import type { DriveLevel } from "./drive-access.js";
import { PowerChatApiSubgraph } from "./stand-in-api.js";
import {
  addBan,
  bansOf,
  Door,
  grantsDue,
  guestsAllowed,
  MODERATION_NAMESPACE,
  type ModerationDB,
  setUpModeration,
} from "./moderation.js";
import type { ServerState } from "./permissions.js";
import { CallBook } from "./calls.js";
import { OPEN_CALLS } from "./lockout.js";
import { PresenceBook } from "./presence.js";
import {
  PUSH_NAMESPACE,
  type PushDB,
  saveSubscription,
  setUpPush,
} from "./push-store.js";
import {
  firstSeen,
  READS_NAMESPACE,
  type ReadsDB,
  setUpReads,
  visitsWith,
} from "./reads.js";

const { actions, reducer, utils } = ChatServer;
const wallet = (digit: string) => "0x" + digit.repeat(40);
const [ANN, BOB, CLEO, DAN, ROOT, EVE, FRANK] = [
  "a",
  "b",
  "c",
  "d",
  "e",
  "1",
  "2",
].map(wallet);
const joinedAt = "2026-12-22T10:00:00.000Z";

// Ann is the administrator and Bob a moderator. Cleo holds a role and a
// place in a private channel, which a ban by mistake must not cost her.
const base = [
  actions.addRole({
    id: "admin",
    name: "Admin",
    color: "#fff",
    permissions: ["ADMINISTRATOR"],
    hoist: true,
  }),
  actions.addRole({
    id: "mod",
    name: "Mod",
    color: "#fff",
    permissions: ["MANAGE_SERVER"],
    hoist: true,
  }),
  actions.addRole({
    id: "helper",
    name: "Helper",
    color: "#fff",
    permissions: [],
    hoist: false,
  }),
  ...[
    [ANN, "Ann"],
    [BOB, "Bob"],
    [CLEO, "Cleo"],
    [DAN, "Dan"],
  ].map(([id, name]) => actions.addMember({ id, name, joinedAt })),
  actions.assignRole({ memberId: ANN, roleId: "admin" }),
  actions.assignRole({ memberId: BOB, roleId: "mod" }),
  actions.assignRole({ memberId: CLEO, roleId: "helper" }),
  actions.addChannel({ id: "general", name: "general", kind: "TEXT" }),
  actions.addChannel({ id: "inner", name: "inner", kind: "TEXT" }),
  actions.setChannelPrivacy({ channelId: "inner", private: true }),
  actions.setChannelAccess({
    channelId: "inner",
    memberId: CLEO,
    level: "WRITE",
  }),
].reduce((doc, action) => {
  const next = reducer(doc, action);
  expect(next.operations.global.at(-1)?.error).toBeUndefined();
  return next;
}, utils.createDocument());

const talk = (
  kind: "DIRECT" | "GROUP",
  people: Array<[string, string]>,
): ConversationState & { kind: "DIRECT" | "GROUP"; createdBy: string } => ({
  kind,
  name: null,
  createdBy: people[0][0],
  participants: people.map(([id, name]) => ({
    id,
    name,
    avatarColor: null,
    joinedAt,
  })),
});

/** As a stranger stores a chat past the API: theirs, with whom they like on it. */
const madeUp = (owner: string, others: string[]) =>
  [
    actions.addRole({
      id: "admin",
      name: "Admin",
      color: "#fff",
      permissions: ["ADMINISTRATOR"],
      hoist: true,
    }),
    ...[owner, ...others].map((id, i) =>
      actions.addMember({ id, name: `Someone ${i}`, joinedAt }),
    ),
    actions.assignRole({ memberId: owner, roleId: "admin" }),
    actions.addChannel({ id: "hall", name: "hall", kind: "TEXT" }),
  ].reduce((doc, action) => reducer(doc, action), utils.createDocument());

/**
 * The API over one chat ("team" in the drive "drive"), where everyone has
 * been, two conversations and Switchboard's own access lists, all in memory.
 * `addChat` stores another.
 */
async function setUp(policy = "DOCUMENT_PERMISSIONS") {
  const store = createTestRelationalDb();
  const moderation =
    await store.createNamespace<ModerationDB>(MODERATION_NAMESPACE);
  await setUpModeration(moderation);
  const raw = await store.createNamespace<DB>(MessageIndex.getNamespace("x"));
  await up(raw);
  const index = MessageIndex.query("x", store);
  const personal = await store.createNamespace<PersonalDB>(
    CONVERSATIONS_NAMESPACE,
  );
  await setUpPersonal(personal);
  const pushes = await store.createNamespace<PushDB>(PUSH_NAMESPACE);
  await setUpPush(pushes);
  const reads = await store.createNamespace<ReadsDB>(READS_NAMESPACE);
  await setUpReads(reads);

  for (const userId of [ANN, BOB, CLEO, DAN]) {
    await firstSeen(reads, userId, "team", joinedAt);
  }

  const chats = new Map([["team", { document: base, driveId: "drive" }]]);
  const conversations: Record<string, ReturnType<typeof talk>> = {
    direct: talk("DIRECT", [
      [BOB, "Bob"],
      [CLEO, "Cleo"],
    ]),
    group: talk("GROUP", [
      [ANN, "Ann"],
      [BOB, "Bob"],
      [CLEO, "Cleo"],
    ]),
  };
  await raw
    .insertInto("servers")
    .values({ document_id: "team", drive_id: "drive" })
    .execute();
  const index_ = async (id: string) => {
    const conversation = conversations[id];
    await raw
      .insertInto("conversations")
      .values({
        document_id: id,
        kind: conversation.kind,
        created_by: conversation.createdBy,
        created_at: joinedAt,
      })
      .execute();
    await raw
      .insertInto("participants")
      .values(
        conversation.participants.map((p) => ({
          document_id: id,
          user_id: p.id,
          name: p.name,
          avatar_color: null,
          joined_at: joinedAt,
        })),
      )
      .execute();
  };
  for (const id of Object.keys(conversations)) await index_(id);
  const addTalk = async (id: string, conversation: ReturnType<typeof talk>) => {
    conversations[id] = conversation;
    await index_(id);
  };
  /** A chat of its owner's, in a drive of its own that others may read. */
  const addChat = async (
    id: string,
    owner: string,
    others: string[],
    readers = others,
  ) => {
    const driveId = `${id}-drive`;
    chats.set(id, { document: madeUp(owner, others), driveId });
    listOf(driveId).set(owner, "ADMIN");
    for (const reader of readers) listOf(driveId).set(reader, "READ");
    await raw
      .insertInto("servers")
      .values({ document_id: id, drive_id: driveId })
      .execute();
  };
  const removeChat = async (id: string) => {
    chats.delete(id);
    await raw.deleteFrom("servers").where("document_id", "=", id).execute();
  };

  // Switchboard's own lists: who may open which document.
  const lists = new Map<string, Map<string, DriveLevel>>();
  const listOf = (id: string) => {
    if (!lists.has(id)) lists.set(id, new Map());
    return lists.get(id) as Map<string, DriveLevel>;
  };
  const drive = { owner: ANN as string | null, protected: true };
  for (const id of [BOB, CLEO, DAN]) listOf("drive").set(id, "READ");
  const grants = {
    getUserPermission: async (id: string, address: string) =>
      listOf(id).get(address) ?? null,
    getDocumentOwner: async (id: string) =>
      id === "drive" ? drive.owner : null,
    isDocumentProtected: async (id: string) =>
      id === "drive" ? drive.protected : true,
    grantPermission: vi.fn(async (id: string, address: string, level) => {
      listOf(id).set(address, level as DriveLevel);
    }),
    revokePermission: vi.fn(async (id: string, address: string) => {
      listOf(id).delete(address);
    }),
    getDocumentPermissions: async (id: string) =>
      [...listOf(id)].map(([userAddress, permission]) => ({
        userAddress,
        permission,
      })),
    setDocumentProtection: async () => undefined,
  };

  const loadServer = async (_read: unknown, id: string) => {
    if (id in conversations) {
      return {
        id,
        state: asServer(id, conversations[id]),
        version: 2,
        document: null,
        conversation: conversations[id],
      };
    }
    // Whatever else a call names stands for the team's chat.
    const { document } = chats.get(id) ?? { document: base };
    const state = document.state.global;
    return { id, state, version: 2, document, conversation: null };
  };
  const execute = vi.fn(
    async (
      id: string,
      _branch: string,
      list: Parameters<typeof reducer>[1][],
    ) => {
      const chat = chats.get(id);
      if (chat) {
        chat.document = list.reduce(
          (doc, action) => reducer(doc, action),
          chat.document,
        );
      }
      return { readable: Promise.resolve({ job: { operations: [] } }) };
    },
  );
  const read = {
    resolveIdOrSlug: async (id: string) => id,
    get: async (id: string) => {
      if (chats.has(id)) return {};
      throw new Error(world.trouble ?? `Document not found: ${id}`);
    },
  };
  /** What the reactor says instead when it can't look. */
  const world: { trouble?: string } = {};
  const driveOf = (id: string) => chats.get(id)?.driveId ?? "drive";
  const checkVoice = vi.fn(async () => undefined);
  const calls = { gone: vi.fn(), closed: vi.fn(), all: () => [] };
  const api = Object.create(
    PowerChatApiSubgraph.prototype,
  ) as PowerChatApiSubgraph;
  for (const [key, value] of Object.entries({
    authorizationService: {
      config: { policy, admins: [ROOT] },
      canRead: async (id: string, address?: string) => {
        const at = chats.has(id) ? driveOf(id) : id;
        return (
          (at === "drive" && (!drive.protected || address === drive.owner)) ||
          address === ROOT ||
          (!!address && (listOf(at).has(address) || listOf(id).has(address)))
        );
      },
    },
    documentPermissionService:
      policy === "DOCUMENT_PERMISSIONS" ? grants : undefined,
    moderation: async () => moderation,
    door: new Door(async (id) => ({
      banned: new Set((await bansOf(moderation, id)).map((b) => b.userId)),
      guests: await guestsAllowed(moderation, id),
    })),
    index: () => index,
    personal: async () => personal,
    pushes: async () => pushes,
    reads: async () => reads,
    book: {
      known: async () => new Map(),
      latest: async () => undefined,
      refresh: async () => undefined,
    },
    serverDriveId: async (_read: unknown, id: string) => driveOf(id),
    isConversation: async (_read: unknown, id: string) => id in conversations,
    assertCanRead: async (driveId: string, request: Context) => {
      const allowed = await api.authorizationService.canRead(
        driveId as never,
        request.user?.address,
      );
      if (!allowed) throw new Error("Forbidden");
    },
    loadServer,
    glance: (id: string) => loadServer(null, id),
    clientsOf: () => ({ read }),
    checkVoice,
    calls,
    routes: [],
  })) {
    Object.defineProperty(api, key, { value, writable: true });
  }
  const as = (address?: string) =>
    ({
      user: address ? { address } : undefined,
      clients: { read, write: { execute } },
    }) as unknown as Context;
  return {
    api,
    as,
    moderation,
    pushes,
    grants,
    drive,
    onDrive: () => Object.fromEntries(listOf("drive")),
    failReading: (trouble?: string) => {
      world.trouble = trouble;
    },
    onDocument: (id: string) => Object.fromEntries(listOf(id)),
    listOf,
    state: (id = "team"): ServerState =>
      chats.get(id)?.document.state.global ?? base.state.global,
    addChat,
    addTalk,
    removeChat,
    reads,
    raw,
    checkVoice,
    conversations,
    calls,
    execute,
  };
}
type World = Awaited<ReturnType<typeof setUp>>;
const ban = ({ api, as }: World, userId = CLEO, by = ANN, chat = "team") =>
  api.ban(as(by).clients, chat, by, userId, "");
/** Asks one call of the API as someone, the door included. */
const call = async (
  { api, as }: World,
  name: string,
  address: string | undefined,
  args: Record<string, unknown> = {},
): Promise<unknown> => {
  const found = callsOfTheApi.find((one) => one.name === name);
  if (!found) throw new Error(`no call ${name}`);
  return found.run({
    parent: undefined,
    args,
    request: as(address),
    info: {} as GraphQLResolveInfo,
    subgraph: api,
  });
};

// ── every call ────────────────────────────────────────────────────────────

/**
 * What stays open to a banned caller, on purpose. Whoever adds a call or a
 * route gets the door with it; whoever opens one to banned people says here
 * why.
 */
const OPEN_TO_THE_BANNED: Record<string, string> = {
  powerChatFeatures:
    "What this Switchboard offers holds nothing of any chat. Someone who joins another chat finds the whole app at once.",
  powerChatOwnProfile:
    "The caller's own name at Renown, for the same reason: they join by it.",
  "GET watch":
    "A browser's player can't sign in, so the route knows no caller. The pass in the address does: a ban of whoever got it closes it, as routes.test.ts shows.",
  "POST leave/:windowId":
    "A closing window says so with a beacon, which carries no sign-in: the route knows no caller. All it can do is end what the window with that random id was doing.",
  "GET run":
    "The frame in which a web page from a message runs. A frame carries no sign-in, and this one is the same for everyone: nothing of the chat is in it.",
  "POST answers/:token":
    "A service answers a message here, and has no sign-in: the route knows no caller. Whoever has the address, which only the service gets, can reply to that one message, as the webhook. A ban of the webhook's owner closes it.",
  ...Object.fromEntries(
    [
      ...["GET me", "POST messages", "PATCH messages/:messageId"],
      ...["POST events/take", "POST events/ack"],
    ].map((route) => [
      route.replace(" ", " bots/v1/"),
      "A program of a service bot has a key and no sign-in. While the bot's owner is banned, the key is good for nothing: service-bots/checks.test.ts shows it for each of them.",
    ]),
  ),
  "GET computer":
    "The program for somebody's own computer. It is the same for everyone: nothing of any chat is in it.",
  "POST computers/claim":
    "A computer has no sign-in. All it can do here is use up a code that an administrator just made, and a ban of theirs closes that.",
  ...Object.fromEntries(
    ["join", "leave", "wait", "answers/:orderId"].map((path) => [
      `POST computers/${path}`,
      "A computer proves itself with a secret of its own. While its owner is banned, it gets nothing to do and nothing of it is taken: computers.test.ts shows it.",
    ]),
  ),
};

const compiled = compileSubgraph<
  PowerChatApiSubgraph,
  Context,
  GraphQLResolveInfo
>({
  name: "power-chat-api",
  entries: PowerChatApiSubgraph.getSchema(createSubgraphEntryBuilders()),
});
const callsOfTheApi = [...compiled.bindings.values()].flatMap((binding) =>
  binding.kind === "query" || binding.kind === "mutation"
    ? [{ name: binding.fieldName, run: binding.resolve }]
    : binding.kind === "subscription"
      ? [{ name: binding.fieldName, run: binding.subscribe }]
      : [],
);

/** Arguments that fit any call: every one of them names its caller and a place somehow. */
const ARGS = {
  serverId: "team",
  channelId: "general",
  conversationId: "direct",
  driveId: "drive",
  messageId: "m1",
  messageIds: ["m1"],
  recordingId: "r1",
  userIds: [BOB],
  windowId: "w1",
  endpoint: "https://fcm.googleapis.com/fcm/send/abc",
  query: "hello",
  content: "hello",
  emoji: "👍",
  actions: "[]",
  level: "ALL",
  kind: "HANDLE",
  userName: "Cleo",
  authorName: "Cleo",
  ownerName: "Cleo",
};
const WHO = ["actorId", "authorId", "ownerId", "viewerId", "userId"];

describe("every call of the API", () => {
  const codeOf = async (run: () => unknown): Promise<string | undefined> => {
    try {
      await run();
      return undefined;
    } catch (error) {
      return (
        (error as { extensions?: { code?: string } }).extensions?.code ??
        `threw: ${(error as Error).message}`
      );
    }
  };
  const ask = (
    { api, as }: World,
    run: (typeof callsOfTheApi)[number]["run"],
    address: string | undefined,
    args: Record<string, unknown>,
  ) =>
    codeOf(() =>
      run({
        parent: undefined,
        args,
        request: as(address),
        info: {} as GraphQLResolveInfo,
        subgraph: api,
      }),
    );

  it("compiles, and there are as many as the source declares", () => {
    expect(compiled.diagnostics).toEqual([]);
    expect(callsOfTheApi.length).toBeGreaterThan(55);
  });

  it("refuses a banned person, whatever they ask for and wherever", async () => {
    const world = await setUp();
    await ban(world);
    const places: Array<Record<string, unknown>> = [
      // In the chat that banned them, in a conversation, and nowhere at all.
      ARGS,
      { ...ARGS, serverId: "direct", conversationId: "group" },
      { ...ARGS, serverId: undefined, conversationId: undefined },
      { ...ARGS, serverId: "made-up", conversationId: "made-up" },
      {},
    ];
    const open: string[] = [];
    for (const { name, run } of callsOfTheApi) {
      for (const args of places) {
        const code = await ask(world, run, CLEO, args);
        if (code !== "BANNED") open.push(name);
      }
    }
    // Where no chat is in the drive that is named, none bans: see below.
    expect(new Set(open)).toEqual(new Set(OPEN_CALLS));
    // Hundreds of calls: a busy machine takes its time.
  }, 30_000);

  it("refuses a banned guest by the id they claim, under any name for it", async () => {
    const world = await setUp("OPEN");
    await addBan(world.moderation, "team", {
      userId: "guest-1",
      userName: "A guest",
      reason: null,
      bannedBy: ANN,
      bannedAt: joinedAt,
      driveLevel: null,
      member: null,
    });
    const open: string[] = [];
    for (const { name, run } of callsOfTheApi) {
      for (const who of WHO) {
        // A call that knows its caller by sign-in alone refuses a guest
        // anyway; the door doesn't wait for it.
        const code = await ask(world, run, undefined, {
          ...ARGS,
          [who]: "guest-1",
        });
        if (code !== "BANNED") open.push(name);
      }
    }
    expect(new Set(open)).toEqual(new Set(OPEN_CALLS));
  });

  it("knows a guest by their id as it is written, capitals and all", async () => {
    const world = await setUp("OPEN");
    const { api, as } = world;
    await world.addTalk(
      "guests",
      talk("GROUP", [
        ["Guest-A", "A guest"],
        [BOB, "Bob"],
      ]),
    );
    expect(await api.barred("guests", undefined, "Guest-A")).toBeNull();
    expect(await api.barred("guests", undefined, "guest-a")).toBe("FORBIDDEN");
    await world.addChat("hall", "Guest-A", ["Guest-B"]);
    const { clients } = as();
    await expect(
      api.startConversation(clients, "hall", "Guest-A", ["Guest-A"], null),
    ).rejects.toThrow("Pick someone else.");
    for (const id of ["Guest-A", "Guest-B"])
      await firstSeen(world.reads, id, "hall", joinedAt);
    await addBan(world.moderation, "hall", {
      userId: "Guest-B",
      userName: "Another guest",
      reason: null,
      bannedBy: "Guest-A",
      bannedAt: joinedAt,
      driveLevel: null,
      member: null,
    });
    api.lockouts.forget();
    await expect(
      api.addToConversation(clients, "guests", "hall", "Guest-A", ["Guest-B"]),
    ).rejects.toThrow(/They are banned/);
  });

  it("lets everyone else through to the call's own checks", async () => {
    const world = await setUp();
    await ban(world);
    for (const { name, run } of callsOfTheApi) {
      expect([name, await ask(world, run, DAN, ARGS)]).not.toEqual([
        name,
        "BANNED",
      ]);
    }
  });

  it("refuses them on every route, but for those that know no caller", async () => {
    const world = await setUp();
    await ban(world);
    type Handler = (
      request: Request,
      ctx: { params: Record<string, string>; user?: { address: string } },
    ) => Promise<Response>;
    const made: Array<{ route: string; auth: string; handler: Handler }> = [];
    const register =
      (method: string) =>
      (path: string, options: { auth: string }, handler: Handler) => {
        made.push({
          route: `${method} ${path}`,
          auth: options.auth,
          handler,
        });
        return { dispose: () => undefined };
      };
    Object.defineProperty(world.api, "http", {
      value: {
        baseUrl: "http://switchboard/power-chat-api",
        get: register("GET"),
        post: register("POST"),
        patch: register("PATCH"),
      },
    });
    const catchUp = vi.spyOn(world.api, "catchUpWithBans");
    await world.api.onSetup();
    // Bans from before an update reach documents with the start.
    expect(catchUp).toHaveBeenCalled();
    const timers = world.api as unknown as Record<string, NodeJS.Timeout>;
    clearInterval(timers.voiceTimer);
    clearInterval(timers.callTimer);

    expect(made.length).toBeGreaterThanOrEqual(4);
    const params = new Proxy({}, { get: () => "x" });
    const open: string[] = [];
    for (const { route, auth, handler } of made) {
      const answer = await handler(new Request("http://switchboard/x"), {
        params,
        user: { address: CLEO },
      });
      const body = (await answer
        .clone()
        .json()
        .catch(() => null)) as { code?: string } | null;
      if (answer.status === 403 && body?.code === "BANNED") continue;
      open.push(route);
      // Only a route without any sign-in is let off.
      expect([route, auth]).toEqual([route, "public"]);
    }
    expect([...OPEN_CALLS, ...open]).toEqual(Object.keys(OPEN_TO_THE_BANNED));
  });
});

// ── what a ban does ───────────────────────────────────────────────────────

describe("a ban", () => {
  it("takes the member off, and their access to the drive with them", async () => {
    const world = await setUp();
    expect(world.onDrive()[CLEO]).toBe("READ");
    await ban(world);
    expect(world.state().members.map((m) => m.name)).toEqual([
      "Ann",
      "Bob",
      "Dan",
    ]);
    expect(world.onDrive()[CLEO]).toBeUndefined();
    expect(world.onDrive()[DAN]).toBe("READ");
    const [kept] = await bansOf(world.moderation, "team");
    expect(kept).toMatchObject({
      userId: CLEO,
      userName: "Cleo",
      driveLevel: "READ",
      member: {
        name: "Cleo",
        joinedAt,
        roleIds: ["helper"],
        access: [{ channelId: "inner", level: "WRITE" }],
      },
    });
  });

  it("closes their conversations to them at once, and nobody else's", async () => {
    const world = await setUp();
    const { api, as } = world;
    await api.assertCanUseServer("direct", as(CLEO), CLEO, "ANY");
    await ban(world);
    await expect(
      api.assertCanUseServer("direct", as(CLEO), CLEO, "ANY"),
    ).rejects.toMatchObject({ extensions: { code: "BANNED" } });
    expect(await api.barred("group", CLEO)).toBe("BANNED");
    expect(await api.barred("group", BOB)).toBeNull();
    expect(await api.barred("direct", DAN)).toBe("FORBIDDEN");
  });

  it("closes the documents of all their conversations, however many", async () => {
    const world = await setUp();
    const ids = Array.from({ length: 201 }, (_, i) => `talk-${i}`);
    for (const id of ids) {
      await world.addTalk(
        id,
        talk("GROUP", [
          [BOB, "Bob"],
          [CLEO, "Cleo"],
        ]),
      );
      for (const who of [BOB, CLEO]) world.listOf(id).set(who, "READ");
    }
    await ban(world);
    const isOpenTo = (who: string) =>
      ids.filter((id) => world.listOf(id).has(who));
    expect(isOpenTo(CLEO)).toEqual([]);
    expect(isOpenTo(BOB)).toEqual(ids);
  });

  it("ends their live lines, with one last word to each", async () => {
    const world = await setUp();
    const { api, as } = world;
    const line = async (field: string, args: Record<string, string>) => {
      const binding = compiled.bindings.get(`Subscription.${field}`);
      if (binding?.kind !== "subscription") throw new Error("no such line");
      return (await binding.subscribe({
        parent: undefined,
        args,
        request: as(CLEO),
        info: {} as GraphQLResolveInfo,
        subgraph: api,
      })) as AsyncIterableIterator<Record<string, { kind: string }>>;
    };
    const mine = await line("powerChatMyEvents", { viewerId: CLEO });
    const chat = await line("powerChatEvents", {
      serverId: "team",
      viewerId: CLEO,
    });
    const typing = { kind: "TYPING", at: "" } as const;
    publish({ ...typing, serverId: "direct" });
    expect((await mine.next()).value).toEqual({
      powerChatMyEvents: { ...typing, serverId: "direct" },
    });
    await ban(world);
    // What the others do now reaches her no more.
    publish({ ...typing, serverId: "direct" });
    publish({ ...typing, serverId: "team", channelId: "general" });
    expect((await mine.next()).value).toMatchObject({
      powerChatMyEvents: { kind: "CONVERSATION_UPDATED", serverId: "" },
    });
    expect((await mine.next()).done).toBe(true);
    expect((await chat.next()).value).toMatchObject({
      powerChatEvents: { kind: "SERVER_UPDATED", serverId: "team" },
    });
    expect((await chat.next()).done).toBe(true);
  });

  it("sends an open line nothing of a conversation it closed", async () => {
    const world = await setUp();
    const event = { kind: "TYPING", serverId: "direct", at: "" } as const;
    const filter = world.api.ownEvents(CLEO);
    expect(await filter(event)).toEqual(event);
    await ban(world);
    expect(await filter(event)).toBeNull();
    expect(await world.api.ownEvents(BOB)(event)).toEqual(event);
  });

  it("ends the call they are in, and stops their phone ringing", async () => {
    const inside = ["ann", "cleo"];
    const deps = {
      now: () => 1_000_000,
      inside: () => inside,
      inUse: () => false,
      changed: vi.fn(),
      ring: vi.fn(),
      hush: vi.fn(),
      over: vi.fn(),
    };
    const book = new CallBook(deps);
    const call = (conversationId: string, others: string[]) =>
      book.start({
        id: `call-${conversationId}`,
        conversationId,
        direct: conversationId === "direct",
        callerId: "ann",
        video: false,
        others: others.map((id) => ({ id, quiet: false })),
      });
    // One she answered, between two; one that rings for her and Bob.
    book.answer(call("direct", ["cleo"]).conversationId, "cleo", true, "w1");
    call("group", ["bob", "cleo"]);
    expect(book.of("direct")?.answeredAt).not.toBeNull();
    // What the ban does: nobody reports from her any more.
    inside.pop();
    book.gone("cleo", "direct");
    expect(book.of("group")?.ringing.has("cleo")).toBe(true);
    book.gone("cleo", "group");
    expect(book.of("direct")).toBeUndefined();
    expect(deps.over).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: "direct" }),
      "ANSWERED",
      expect.any(Number),
    );
    expect(deps.hush).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: "group" }),
      "cleo",
      "UNANSWERED",
      undefined,
    );
    // It rings on for Bob.
    expect([...(book.of("group")?.ringing.keys() ?? [])]).toEqual(["bob"]);
  });

  it("rings nobody who is banned", async () => {
    const world = await setUp();
    const people = [ANN, BOB, CLEO];
    expect(await world.api.toRing(people, ANN)).toEqual([BOB, CLEO]);
    await ban(world);
    expect(await world.api.toRing(people, ANN)).toEqual([BOB]);
  });

  it("takes them out of presence and out of every call", async () => {
    const world = await setUp();
    const leaves = subscribe(null, BOB);
    await world.api.listConversations(BOB);
    // Where the API keeps who is online, as its heartbeat fills it.
    const kept = globalThis as unknown as Record<
      symbol,
      { online?: PresenceBook }
    >;
    const online = (kept[Symbol.for("power-chat.cache")].online ??=
      new PresenceBook());
    for (const userId of [BOB, CLEO]) {
      const beat = { userId, userName: "", avatarColor: null, windowId: "w" };
      online.beat(
        "group",
        { ...beat, voiceChannelId: "group:call", muted: false },
        Date.now(),
      );
    }
    await ban(world);
    expect(online.anywhere(CLEO, Date.now())).toBe(false);
    expect(online.anywhere(BOB, Date.now())).toBe(true);
    expect(world.calls.gone.mock.calls).toEqual(
      expect.arrayContaining([
        [CLEO, "direct"],
        [CLEO, "group"],
      ]),
    );
    // The others in their conversations are told to look again.
    const kinds = new Set<string>();
    while (kinds.size < 3) {
      const value = (await leaves.next()).value as ChatEvent;
      kinds.add(`${value.kind} ${value.serverId}`);
    }
    await leaves.return?.();
    expect([...kinds].sort()).toEqual([
      "CONVERSATION_UPDATED direct",
      "CONVERSATION_UPDATED group",
      "SERVER_UPDATED team",
    ]);
  });

  it("stops what Switchboard itself serves of their conversations", async () => {
    const world = await setUp();
    for (const id of [BOB, CLEO]) world.listOf("direct").set(id, "READ");
    await ban(world);
    expect(world.onDocument("direct")).toEqual({ [BOB]: "READ" });
    await world.api.unban(world.as(ANN).clients, "team", ANN, CLEO);
    expect(world.onDocument("direct")).toEqual({
      [BOB]: "READ",
      [CLEO]: "READ",
    });
  });

  it("notifies none of their devices, of a chat or a conversation", async () => {
    const world = await setUp();
    const device = (userId: string, serverId: string) =>
      saveSubscription(
        world.pushes,
        {
          endpoint: `https://fcm.googleapis.com/fcm/send/${userId.slice(0, 4)}`,
          userId,
          serverId,
          p256dh: "p",
          auth: "a",
          drivePath: "/d/chat",
          hideText: false,
        },
        joinedAt,
      );
    await device(CLEO, "team");
    await device(BOB, "team");
    const devicesFor = (id: string) =>
      (
        world.api as unknown as {
          devicesFor(id: string): Promise<Array<{ userId: string }>>;
        }
      )
        .devicesFor(id)
        .then((devices) => devices.map((d) => d.userId).sort());
    expect(await devicesFor("team")).toEqual([BOB, CLEO]);
    expect(await devicesFor("direct")).toEqual([BOB, CLEO]);
    await ban(world);
    expect(await devicesFor("team")).toEqual([BOB]);
    expect(await devicesFor("direct")).toEqual([BOB]);
    expect(await devicesFor("group")).toEqual([BOB]);
    // Kept for when the ban is lifted.
    await world.api.unban(world.as(ANN).clients, "team", ANN, CLEO);
    expect(await devicesFor("direct")).toEqual([BOB, CLEO]);
  });

  it("tells them nothing of what was waiting when the ban came", async () => {
    const world = await setUp();
    const channelOf = {
      team: world.state().channels[0].id,
      direct: "direct",
    };
    const canStillSee = (serverId: keyof typeof channelOf) =>
      (
        world.api as unknown as {
          canStillSee(
            userId: string,
            message: { serverId: string; channelId: string },
          ): Promise<boolean>;
        }
      ).canStillSee(CLEO, { serverId, channelId: channelOf[serverId] });
    expect(await canStillSee("team")).toBe(true);
    expect(await canStillSee("direct")).toBe(true);
    await ban(world);
    expect(await canStillSee("team")).toBe(false);
    expect(await canStillSee("direct")).toBe(false);
  });

  it("shows the others that they are banned, and takes no message for them", async () => {
    const world = await setUp();
    const { api } = world;
    const marks = async (viewer: string) =>
      Object.fromEntries(
        (await api.listConversations(viewer)).map((c) => [
          c.id,
          c.participants.filter((p) => p.banned).map((p) => p.userName),
        ]),
      );
    expect(await marks(BOB)).toEqual({ group: [] });
    await ban(world);
    expect(await marks(BOB)).toEqual({ group: ["Cleo"] });
    // Her own list is empty: nothing of them is hers to open.
    expect(await api.listConversations(CLEO)).toEqual([]);
    await expect(
      api.assertNotBlocked(world.conversations.direct, BOB),
    ).rejects.toThrow("Cleo is banned and doesn't get messages.");
    await expect(
      api.assertNotBlocked(world.conversations.direct, BOB, "call"),
    ).rejects.toThrow("Cleo is banned and can't be called.");
    // In a group the others go on writing.
    await api.assertNotBlocked(world.conversations.group, BOB);
  });

  it("starts no conversation, nor lets anyone start one or add them", async () => {
    const world = await setUp();
    const { api, as } = world;
    await ban(world);
    // Still on the members, as in a chat someone made up.
    world.execute.mockClear();
    const state = world.state();
    const cleo = { id: CLEO, name: "Cleo", roleIds: [], joinedAt };
    vi.spyOn(api, "requireMember").mockResolvedValue({
      ...state,
      members: [...state.members, { ...cleo, avatarColor: null }],
    });
    const { clients } = as(CLEO);
    await expect(
      api.startConversation(clients, "team", CLEO, [ANN, BOB], "psst"),
    ).rejects.toMatchObject({ extensions: { code: "NOT_DELIVERED" } });
    await expect(
      api.startConversation(clients, "team", ANN, [CLEO], null),
    ).rejects.toThrow(/They are banned/);
    await expect(
      api.addToConversation(clients, "group", "team", ANN, [CLEO]),
    ).rejects.toThrow(/They are banned/);
    expect(world.execute).not.toHaveBeenCalled();
  });

  it("is refused to whoever administers the drive less, with the reason", async () => {
    const world = await setUp();
    world.listOf("drive").set(CLEO, "ADMIN");
    // Bob manages the chat, and only reads the drive.
    await expect(ban(world, CLEO, BOB)).rejects.toMatchObject({
      message:
        "Cleo can manage this chat's drive and you can't, so you can't take their access away. Ask someone who manages the drive to ban them.",
      extensions: { code: "DRIVE_ABOVE" },
    });
    expect(await bansOf(world.moderation, "team")).toEqual([]);
    expect(world.state().members.some((m) => m.id === CLEO)).toBe(true);
    expect(world.onDrive()[CLEO]).toBe("ADMIN");
    // As much as they have themselves, they may take.
    await ban(world, DAN, BOB);
    expect(world.onDrive()[DAN]).toBeUndefined();
  });

  it("can't keep someone who runs the Switchboard from its documents, and says so", async () => {
    const world = await setUp();
    world.listOf("drive").set(ROOT, "READ");
    const effect = await world.api.banEffect(
      world.as(ANN).clients.read,
      "team",
      ANN,
      ROOT,
      world.state(),
    );
    expect(effect.drive).toBe("STAYS_SWITCHBOARD");
    expect(effect.refused).toMatch(/runs this Switchboard/);
  });

  it("says beforehand what it will do", async () => {
    const world = await setUp();
    const effect = (userId: string, by = ANN) =>
      world.api.banEffect(
        world.as(by).clients.read,
        "team",
        by,
        userId,
        world.state(),
      );
    expect(await effect(CLEO)).toEqual({
      drive: "TAKEN",
      level: "READ",
      refused: null,
      driveOpen: false,
      guest: false,
      guestsAllowed: true,
      checksIdentity: true,
      otherChats: 0,
    });
    world.drive.protected = false;
    expect(await effect("guest-1")).toMatchObject({
      drive: "NONE",
      driveOpen: true,
      guest: true,
    });
    // Where the Switchboard keeps no lists, there is nothing to take.
    const open = await setUp("OPEN");
    expect(
      await open.api.banEffect(
        open.as(ANN).clients.read,
        "team",
        ANN,
        CLEO,
        open.state(),
      ),
    ).toMatchObject({ drive: "NO_LISTS", checksIdentity: false });
  });
});

describe("lifting a ban", () => {
  it("gives back everything: the drive, the roles, private channels, conversations", async () => {
    const world = await setUp();
    const { api, as } = world;
    const before = world.state().members.find((m) => m.id === CLEO);
    await ban(world);
    await api.unban(as(ANN).clients, "team", ANN, CLEO);
    expect(await bansOf(world.moderation, "team")).toEqual([]);
    expect(world.onDrive()[CLEO]).toBe("READ");
    expect(world.state().members.find((m) => m.id === CLEO)).toEqual(before);
    expect(
      world.state().channels.find((c) => c.id === "inner")?.access,
    ).toEqual([{ memberId: CLEO, level: "WRITE" }]);
    await api.assertCanUseServer("team", as(CLEO), CLEO);
    await api.assertCanUseServer("direct", as(CLEO), CLEO, "ANY");
    expect((await api.listConversations(CLEO)).map((c) => c.id)).toEqual([
      "group",
    ]);
    await api.assertNotBlocked(world.conversations.direct, BOB);
  });

  it("gives back their conversations' documents after a stop in between", async () => {
    const world = await setUp();
    const { api, as, moderation } = world;
    world.listOf("direct").set(CLEO, "READ");
    await ban(world);
    expect(world.onDocument("direct")[CLEO]).toBeUndefined();
    // The process ends right after the ban did.
    Object.defineProperty(api, "mirrorTheirs", {
      value: () => Promise.resolve(),
    });
    await api.unban(as(ANN).clients, "team", ANN, CLEO);
    expect(await grantsDue(moderation)).toHaveLength(2);
    cache().mirrorAgain = undefined;
    await api.catchUp();
    await api.retryMirrors();
    expect(world.onDocument("direct")[CLEO]).toBe("READ");
    expect(world.onDocument("group")[CLEO]).toBe("READ");
    expect(await grantsDue(moderation)).toEqual([]);
  });

  it("leaves nothing to do when it went well", async () => {
    const world = await setUp();
    await ban(world);
    await world.api.unban(world.as(ANN).clients, "team", ANN, CLEO);
    expect(world.onDocument("direct")[CLEO]).toBe("READ");
    expect(await grantsDue(world.moderation)).toEqual([]);
  });

  it("says so when not all of it could be given back", async () => {
    const world = await setUp();
    const { api, as } = world;
    await ban(world);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(world.grants, "grantPermission").mockRejectedValueOnce(
      new Error("no database"),
    );
    await expect(
      api.unban(as(ANN).clients, "team", ANN, CLEO),
    ).rejects.toMatchObject({ extensions: { code: "NOT_ALL_GIVEN_BACK" } });
    expect(world.state().members.some((m) => m.id === CLEO)).toBe(true);
    // The ban is over all the same.
    expect(await bansOf(world.moderation, "team")).toEqual([]);
  });

  it("doesn't lower access someone gave them meanwhile", async () => {
    const world = await setUp();
    await ban(world);
    world.listOf("drive").set(CLEO, "WRITE");
    await world.api.unban(world.as(ANN).clients, "team", ANN, CLEO);
    expect(world.onDrive()[CLEO]).toBe("WRITE");
  });

  it("hands back no more than the one who lifts it may give", async () => {
    const world = await setUp();
    const { api, as } = world;
    world.listOf("drive").set(CLEO, "ADMIN");
    world.listOf("drive").set(ANN, "ADMIN");
    await ban(world);
    // Bob only reads the drive: he can't make her manage it again.
    await expect(
      api.unban(as(BOB).clients, "team", BOB, CLEO),
    ).rejects.toMatchObject({
      message:
        "Cleo could manage this chat's drive before the ban and you can't, so you can't give their access back. Ask someone who manages the drive to lift the ban.",
      extensions: { code: "DRIVE_ABOVE" },
    });
    expect((await bansOf(world.moderation, "team")).length).toBe(1);
    await api.unban(as(ANN).clients, "team", ANN, CLEO);
    expect(world.onDrive()[CLEO]).toBe("ADMIN");
  });

  it("says so when they couldn't be made a member again", async () => {
    const world = await setUp();
    // He has no role whose return would fail as well.
    await ban(world, DAN);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const result = { actions: [{ kind: "rejected", message: "full" }] };
    world.execute.mockResolvedValueOnce({
      readable: Promise.resolve({ job: { result } }),
    } as never);
    await expect(
      world.api.unban(world.as(ANN).clients, "team", ANN, DAN),
    ).rejects.toMatchObject(says("NOT_ALL_GIVEN_BACK"));
  });

  it("restores channel access after a failed role and reports the partial unban", async () => {
    const world = await setUp();
    await ban(world);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const apply = world.api.applyManageLocked.bind(world.api);
    const tried: string[] = [];
    Object.defineProperty(world.api, "applyManageLocked", {
      value: async (...args: Parameters<typeof apply>) => {
        const type = args[3][0].type;
        tried.push(type);
        if (type === "ASSIGN_ROLE") throw new Error("role gone");
        await apply(...args);
      },
    });
    await expect(
      world.api.unban(world.as(ANN).clients, "team", ANN, CLEO),
    ).rejects.toMatchObject(says("NOT_ALL_GIVEN_BACK"));
    expect(tried).toContain("SET_CHANNEL_ACCESS");
    expect(
      world.state().channels.find((c) => c.id === "inner")?.access,
    ).toContainEqual({ memberId: CLEO, level: "WRITE" });
  });

  it("gives back the member without the roles its lifter may not give", async () => {
    const world = await setUp();
    const { api, as } = world;
    await ban(world);
    // Bob manages the server, but no roles and not that channel.
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(
      api.unban(as(BOB).clients, "team", BOB, CLEO),
    ).rejects.toMatchObject(says("NOT_ALL_GIVEN_BACK"));
    expect(world.state().members.find((m) => m.id === CLEO)).toMatchObject({
      name: "Cleo",
      joinedAt,
      roleIds: [],
    });
  });
});

// ── what a ban leaves alone ───────────────────────────────────────────────

/** Where the API keeps who is online, as its heartbeat fills it. */
async function whoIsOnline(world: World): Promise<PresenceBook> {
  await world.api.listConversations(BOB);
  const kept = globalThis as unknown as Record<
    symbol,
    { online?: PresenceBook }
  >;
  return (kept[Symbol.for("power-chat.cache")].online ??= new PresenceBook());
}
const beatIn = (book: PresenceBook, serverId: string, userId: string) =>
  book.beat(
    serverId,
    {
      userId,
      userName: "",
      avatarColor: null,
      windowId: `w-${serverId}-${userId}`,
      voiceChannelId: null,
      muted: false,
    },
    Date.now(),
  );
const says = (name: string) => ({ extensions: { code: name } });

describe("a chat that anyone can make up", () => {
  it("lets a banned person back into nothing, also with a helper", async () => {
    const world = await setUp();
    const { api, as } = world;
    await ban(world);
    // Cleo makes a chat with everyone on it, and Bob follows the link.
    await world.addChat("mine", CLEO, [ANN, BOB, DAN]);
    await call(world, "powerChatJoin", CLEO, {
      serverId: "mine",
      userId: CLEO,
      userName: "Cleo",
      update: false,
    });
    await call(world, "powerChatUnread", CLEO, { serverId: "mine" });
    await call(world, "powerChatUnread", BOB, { serverId: "mine" });
    api.lockouts.forget();
    // She has Power Chat there, and nothing of what was.
    expect(await api.listConversations(CLEO)).toEqual([]);
    for (const id of ["direct", "group"]) {
      await expect(
        api.assertCanUseServer(id, as(CLEO), CLEO, "ANY"),
      ).rejects.toMatchObject(says("BANNED"));
      expect(await api.toRing([ANN, BOB, CLEO], ANN)).toEqual([BOB]);
    }
    await expect(
      api.startConversation(as(CLEO).clients, "mine", CLEO, [BOB], "psst"),
    ).rejects.toMatchObject(says("NOT_DELIVERED"));
    await expect(
      call(world, "powerChatUnread", CLEO, { serverId: "team" }),
    ).rejects.toMatchObject(says("BANNED"));
  });

  it("does nothing to a stranger whom it bans", async () => {
    const world = await setUp();
    const { api, as } = world;
    const book = await whoIsOnline(world);
    for (const id of ["team", "group"]) beatIn(book, id, BOB);
    // Dan's own, with everyone on its list; Ann even went to look.
    await world.addChat("strange", DAN, [ANN, BOB, CLEO]);
    await call(world, "powerChatUnread", ANN, { serverId: "strange" });
    await ban(world, BOB, DAN, "strange");
    for (const id of ["team", "group"]) {
      expect(book.of(id, BOB, Date.now())).toBeDefined();
    }
    expect(world.calls.gone).not.toHaveBeenCalled();
    await api.assertCanUseServer("group", as(BOB), BOB, "ANY");
    await call(world, "powerChatUnread", BOB, { serverId: "team" });
    expect(
      (await api.listConversations(ANN)).flatMap((c) =>
        c.participants.filter((p) => p.banned),
      ),
    ).toEqual([]);
    // Nor to someone who went there, with the people they know from elsewhere.
    await ban(world, ANN, DAN, "strange");
    await api.assertCanUseServer("group", as(ANN), ANN, "ANY");
    // That chat itself is closed to both.
    await expect(
      call(world, "powerChatUnread", BOB, { serverId: "strange" }),
    ).rejects.toMatchObject(says("BANNED"));
  });

  it("bans nobody any more once it is deleted", async () => {
    const world = await setUp();
    const { api, as } = world;
    // Eve and Bob know each other from there alone.
    await world.addChat("strange", DAN, [EVE, BOB]);
    await world.addTalk(
      "eves",
      talk("DIRECT", [
        [EVE, "Eve"],
        [BOB, "Bob"],
      ]),
    );
    for (const id of [EVE, BOB]) {
      await call(world, "powerChatUnread", id, { serverId: "strange" });
    }
    await ban(world, EVE, DAN, "strange");
    await expect(
      api.assertCanUseServer("eves", as(EVE), EVE, "ANY"),
    ).rejects.toMatchObject(says("BANNED"));
    await world.removeChat("strange");
    api.lockouts.forget();
    // Not while nobody can tell whether it is.
    world.failReading('relation "Document" does not exist');
    await expect(
      api.assertCanUseServer("eves", as(EVE), EVE, "ANY"),
    ).rejects.toMatchObject(says("BANNED"));
    world.failReading();
    api.lockouts.forget();
    await api.assertCanUseServer("eves", as(EVE), EVE, "ANY");
  });
});

describe("with a second chat", () => {
  /** Cleo and Dan are in the club too, since before any ban. */
  const withClub = async () => {
    const world = await setUp();
    await world.addChat("club", EVE, [CLEO, DAN]);
    for (const id of [EVE, CLEO, DAN]) {
      await firstSeen(world.reads, id, "club", joinedAt);
    }
    await world.addTalk(
      "dans",
      talk("DIRECT", [
        [CLEO, "Cleo"],
        [DAN, "Dan"],
      ]),
    );
    return world;
  };

  it("ends what they do in the chat that bans them and in the talks it closes, and nothing else", async () => {
    const world = await withClub();
    const book = await whoIsOnline(world);
    for (const id of ["team", "club", "direct", "dans"]) beatIn(book, id, CLEO);
    await ban(world);
    const still = (id: string) => !!book.of(id, CLEO, Date.now());
    expect(["team", "club", "direct", "dans"].filter(still)).toEqual([
      "club",
      "dans",
    ]);
    expect(
      world.calls.gone.mock.calls.map(([, id]) => String(id)).sort(),
    ).toEqual(["direct", "group"]);
    await world.api.assertCanUseServer("dans", world.as(CLEO), CLEO, "ANY");
  });

  it("tells who may not write to someone why, and not that this chat banned them", async () => {
    const world = await withClub();
    const { api, as } = world;
    await ban(world, CLEO, EVE, "club");
    // Dan knows her from the club, and from the team since long: that goes on.
    expect(await api.lockouts.shutOutWith(CLEO, [DAN])).toBe(false);
    // Frank is in the team's chat now, whom she knows from the club alone.
    await firstSeen(world.reads, FRANK, "club", joinedAt);
    api.lockouts.forget();
    await expect(
      api.startConversation(as(CLEO).clients, "team", CLEO, [FRANK], null),
    ).rejects.toMatchObject({
      message:
        "You were banned from a chat you shared with them, so you can't write to them.",
      extensions: { code: "NOT_DELIVERED" },
    });
  });

  it("adds nobody to a group that a ban closes to them", async () => {
    const world = await withClub();
    const { api, as } = world;
    await ban(world);
    await world.addTalk(
      "party",
      talk("GROUP", [
        [EVE, "Eve"],
        [BOB, "Bob"],
      ]),
    );
    // Eve herself may write to her; with Bob there it would stay closed.
    expect(await api.lockouts.shutOutWith(CLEO, [EVE])).toBe(false);
    await expect(
      api.addToConversation(as(EVE).clients, "party", "club", EVE, [CLEO]),
    ).rejects.toThrow(/They are banned/);
  });

  it("answers for the chat in the drive that is named", async () => {
    const world = await withClub();
    await ban(world);
    const door = (driveId: string) =>
      call(world, "powerChatBanned", CLEO, { driveId });
    await expect(door("drive")).rejects.toMatchObject(says("BANNED"));
    expect(await door("club-drive")).toBe(false);
    // Accounting has no chat, and a mistyped address no drive: also for
    // someone who is out of Power Chat altogether.
    expect(await door("accounting")).toBe(false);
    await ban(world, CLEO, EVE, "club");
    expect(await world.api.lockouts.shutOut(CLEO)).toBe(true);
    expect(await door("accounting")).toBe(false);
    await expect(door("club-drive")).rejects.toMatchObject(says("BANNED"));
  });

  it("gives someone who joins another chat Power Chat there at once", async () => {
    const world = await setUp();
    const { api } = world;
    await ban(world);
    await expect(
      call(world, "powerChatConversations", CLEO, { viewerId: CLEO }),
    ).rejects.toMatchObject(says("BANNED"));
    // What the app asks before anyone joins.
    await call(world, "powerChatFeatures", CLEO);
    await call(world, "powerChatOwnProfile", CLEO);
    await world.addChat("club", EVE, [], [CLEO]);
    Object.defineProperty(api, "nameToJoin", {
      value: async () => () => "Cleo",
    });
    await call(world, "powerChatJoin", CLEO, {
      serverId: "club",
      userId: CLEO,
      userName: "Cleo",
    });
    expect(
      await call(world, "powerChatConversations", CLEO, { viewerId: CLEO }),
    ).toEqual([]);
  });

  it("tells a manager only of chats where they have been themselves", async () => {
    const world = await withClub();
    const others = async (by: string) =>
      (
        await world.api.banEffect(
          world.as(by).clients.read,
          "team",
          by,
          CLEO,
          world.state(),
        )
      ).otherChats;
    expect(await others(ANN)).toBe(0);
    await firstSeen(world.reads, ANN, "club", joinedAt);
    expect(await others(ANN)).toBe(1);
  });
});

describe("having been in a chat", () => {
  const beenIn = async (world: World, serverId: string) =>
    (await visitsWith(world.reads, [serverId], [ROOT])).map((v) => v.userId);

  it("is noted with any call there, not only by an app that asks for unread counts", async () => {
    const world = await setUp();
    await world.addChat("club", EVE, [CLEO, DAN]);
    await call(world, "powerChatJoin", CLEO, {
      serverId: "club",
      userId: CLEO,
      userName: "Cleo",
      update: false,
    });
    expect(await beenIn(world, "club")).toEqual([CLEO]);
    // Only by those who may be there, as who they are.
    await call(world, "powerChatUnread", BOB, { serverId: "club" }).catch(
      () => undefined,
    );
    await call(world, "powerChatUnread", undefined, {
      serverId: "club",
      viewerId: DAN,
    }).catch(() => undefined);
    expect(await beenIn(world, "club")).toEqual([CLEO]);
  });

  it("closes a banned person's talks with someone the moment they first come", async () => {
    const world = await setUp();
    const { api, as } = world;
    await world.addChat("club", EVE, [CLEO, FRANK]);
    await firstSeen(world.reads, CLEO, "club", joinedAt);
    await world.addTalk(
      "franks",
      talk("DIRECT", [
        [CLEO, "Cleo"],
        [FRANK, "Frank"],
      ]),
    );
    for (const id of [CLEO, FRANK]) world.listOf("franks").set(id, "READ");
    await ban(world, CLEO, EVE, "club");
    await api.assertCanUseServer("franks", as(CLEO), CLEO, "ANY");
    await call(world, "powerChatUnread", FRANK, { serverId: "club" });
    await expect(
      api.assertCanUseServer("franks", as(CLEO), CLEO, "ANY"),
    ).rejects.toMatchObject(says("BANNED"));
    await vi.waitFor(() =>
      expect(world.onDocument("franks")).toEqual({ [FRANK]: "READ" }),
    );
  });

  it("counts for who wrote there before anyone was noted", async () => {
    const world = await setUp();
    const { api, as } = world;
    await world.reads.deleteFrom("server_reads").execute();
    await firstSeen(world.reads, BOB, "team", joinedAt);
    await world.raw
      .insertInto("messages")
      .values({
        message_id: "m1",
        document_id: "bucket",
        server_id: "team",
        channel_id: "general",
        author_id: CLEO,
        author_name: "Cleo",
        author_color: null,
        content: "hello",
        created_at: joinedAt,
        edited_at: null,
        reply_to_id: null,
        attachments: null,
      })
      .execute();
    // She has a chat of her own to come back through.
    await world.addChat("mine", CLEO, []);
    await ban(world);
    await expect(
      api.assertCanUseServer("direct", as(CLEO), CLEO, "ANY"),
    ).rejects.toMatchObject(says("BANNED"));
  });
});

// ── a ban that doesn't quite work out ─────────────────────────────────────

describe("when a part of it fails", () => {
  const moderation = (world: World, by = ANN) =>
    call(world, "powerChatModeration", by, {
      serverId: "team",
      actorId: by,
    }) as Promise<{
      bans: Array<{
        userId: string;
        driveAccess: string | null;
        otherWay: boolean | null;
      }>;
    }>;
  const quiet = () =>
    vi.spyOn(console, "warn").mockImplementation(() => undefined);

  it("the drive is closed and calls end though the member can't be taken off, and the administrator hears of it", async () => {
    quiet();
    const world = await setUp();
    world.execute.mockRejectedValueOnce(new Error("no space left"));
    await expect(ban(world)).rejects.toMatchObject({
      message: expect.stringMatching(/They are banned .* once more/) as string,
      extensions: { code: "STILL_LISTED" },
    });
    expect(world.onDrive()[CLEO]).toBeUndefined();
    expect(world.calls.gone).toHaveBeenCalledWith(CLEO, "direct");
    // Once more does the rest, and keeps what the first one took.
    await ban(world);
    expect(world.state().members.some((m) => m.id === CLEO)).toBe(false);
    expect((await bansOf(world.moderation, "team"))[0]).toMatchObject({
      driveLevel: "READ",
      member: { roleIds: ["helper"] },
    });
  });

  it("keeps guests out as asked though the member can't be taken off", async () => {
    quiet();
    const world = await setUp();
    world.execute.mockRejectedValueOnce(new Error("no space left"));
    await expect(
      call(world, "powerChatBan", ANN, {
        serverId: "team",
        actorId: ANN,
        userId: CLEO,
        keepGuestsOut: true,
      }),
    ).rejects.toMatchObject({ extensions: { code: "STILL_LISTED" } });
    expect(await moderation(world)).toMatchObject({ guests: false });
  });

  it("takes the drive access away at the second try", async () => {
    const world = await setUp();
    world.grants.revokePermission.mockRejectedValueOnce(new Error("busy"));
    await ban(world);
    expect(world.onDrive()[CLEO]).toBeUndefined();
    expect((await moderation(world)).bans[0].driveAccess).toBeNull();
  });

  it("says that the access is still there if it can't be taken, and takes it when asked again", async () => {
    quiet();
    const world = await setUp();
    world.grants.revokePermission.mockImplementation(async (id: string) => {
      if (id === "drive") throw new Error('update "DocumentPermission" failed');
    });
    await ban(world);
    expect((await moderation(world)).bans[0].driveAccess).toBe("READ");
    const again = () =>
      call(world, "powerChatCloseDrive", ANN, {
        serverId: "team",
        actorId: ANN,
        userId: CLEO,
      });
    await expect(again()).rejects.toMatchObject({
      message:
        "Their access to the drive couldn't be taken away. Try again in a moment.",
    });
    world.grants.revokePermission.mockImplementation(
      async (id: string, address: string) => {
        world.listOf(id).delete(address);
      },
    );
    await again();
    expect((await moderation(world)).bans[0].driveAccess).toBeNull();
  });

  it("says that they get at the chat's document by another way", async () => {
    const world = await setUp();
    await ban(world);
    expect((await moderation(world)).bans[0].otherWay).toBe(false);
    // Linked to a drive of her own, which Switchboard goes by.
    world.listOf("team").set(CLEO, "WRITE");
    expect((await moderation(world)).bans[0]).toMatchObject({
      driveAccess: null,
      otherWay: true,
    });
  });

  it("goes on with the bans it knew while they can't be read, without the database's words", async () => {
    quiet();
    const world = await setUp();
    const { api, as } = world;
    await ban(world);
    await expect(
      api.assertCanUseServer("direct", as(CLEO), CLEO, "ANY"),
    ).rejects.toMatchObject(says("BANNED"));
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 60_000 });
    try {
      Object.defineProperty(api, "moderation", {
        value: async () => {
          throw new Error('select * from "bans" - connection refused');
        },
      });
      await call(world, "powerChatUnread", BOB, { serverId: "team" });
      await expect(
        call(world, "powerChatUnread", CLEO, { serverId: "team" }),
      ).rejects.toMatchObject(says("BANNED"));
      api.lockouts.forget();
      await expect(
        call(world, "powerChatUnread", BOB, { serverId: "team" }),
      ).rejects.toThrow(/^Power Chat can't look up right now/);
    } finally {
      vi.useRealTimers();
    }
  });

  it("holds nobody up while it goes through many conversations", async () => {
    const world = await setUp();
    const { api, as } = world;
    let go: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (go = resolve));
    const mirroring = vi.fn(() => held);
    Object.defineProperty(api, "mirrorConversation", { value: mirroring });
    const banning = ban(world);
    await vi.waitFor(() => expect(mirroring).toHaveBeenCalled());
    // The chat's lock is free: someone else is banned meanwhile.
    await api.applyManage(as(ANN).clients, "team", ANN, [
      { type: "REMOVE_MEMBER", input: { id: DAN } },
    ]);
    go();
    await banning;
  });
});

describe("a ban, and a second one", () => {
  it("asks the voice rooms who may still be there", async () => {
    const world = await setUp();
    await ban(world);
    expect(world.checkVoice).toHaveBeenCalled();
    world.checkVoice.mockClear();
    // Also of someone who is no member any more, as in a room they left open.
    await ban(world);
    expect(world.checkVoice).toHaveBeenCalled();
  });

  it("counts at once, whatever was known a moment before", async () => {
    const world = await setUp();
    expect(await world.api.lockouts.shutOut(CLEO, "team")).toBe(false);
    let during: boolean | undefined;
    world.grants.revokePermission.mockImplementationOnce(async () => {
      during = await world.api.lockouts.shutOut(CLEO, "team");
    });
    await ban(world);
    expect(during).toBe(true);
  });

  it("keeps what the first one took, and its time", async () => {
    const world = await setUp();
    await ban(world);
    const [first] = await bansOf(world.moderation, "team");
    await world.api.ban(world.as(ANN).clients, "team", ANN, CLEO, "spam");
    expect(await bansOf(world.moderation, "team")).toEqual([
      { ...first, reason: "spam" },
    ]);
    expect(first).toMatchObject({
      driveLevel: "READ",
      member: { roleIds: ["helper"] },
    });
    await world.api.unban(world.as(ANN).clients, "team", ANN, CLEO);
    expect(world.onDrive()[CLEO]).toBe("READ");
    expect(world.state().members.find((m) => m.id === CLEO)?.roleIds).toEqual([
      "helper",
    ]);
  });

  it("bans nobody where guests are to be kept out by someone who may not", async () => {
    const world = await setUp();
    vi.spyOn(world.api, "assertMayCloseToGuests").mockImplementation(() => {
      throw new Error("not you");
    });
    await expect(
      call(world, "powerChatBan", ANN, {
        serverId: "team",
        actorId: ANN,
        userId: CLEO,
        keepGuestsOut: true,
      }),
    ).rejects.toThrow("not you");
    expect(await bansOf(world.moderation, "team")).toEqual([]);
  });

  it("shows them no call that is going on", async () => {
    const world = await setUp();
    Object.defineProperty(world.api, "calls", {
      value: {
        ...world.calls,
        shown: () => undefined,
        people: () => [],
        all: () => [
          {
            id: "c1",
            conversationId: "direct",
            callerId: BOB,
            startedAt: 0,
            answeredAt: null,
            ringing: new Map(),
          },
        ],
      },
    });
    expect((await world.api.callsOf(CLEO)).length).toBe(1);
    await ban(world);
    expect(await world.api.callsOf(CLEO)).toEqual([]);
    expect((await world.api.callsOf(BOB)).length).toBe(1);
  });

  it("lifted, gives them another name when theirs was taken meanwhile", async () => {
    const world = await setUp();
    await ban(world);
    await world.api.applyManage(world.as(ANN).clients, "team", ANN, [
      { type: "UPDATE_MEMBER", input: { id: DAN, name: "Cleo" } },
    ]);
    await world.api.unban(world.as(ANN).clients, "team", ANN, CLEO);
    const back = world.state().members.find((m) => m.id === CLEO);
    expect(back?.name).toBe("0xcccc…cccc");
  });

  it("lifted, gives back a name that another's differed from only by case", async () => {
    const world = await setUp();
    await world.execute("team", "main", [
      actions.updateMember({ id: DAN, name: "Мария" }),
      actions.updateMember({ id: CLEO, name: "мария" }),
    ]);
    await ban(world);
    await world.api.unban(world.as(ANN).clients, "team", ANN, CLEO);
    const back = world.state().members.find((m) => m.id === CLEO);
    expect(back?.name).toBe("мария");
  });
});

describe("a ban from before the update", () => {
  const old = (world: World) =>
    addBan(world.moderation, "team", {
      userId: CLEO,
      userName: "Cleo",
      reason: null,
      bannedBy: ANN,
      bannedAt: joinedAt,
      driveLevel: null,
      member: null,
      old: true,
    });

  it("is a full ban now, and changes nobody's access by itself", async () => {
    const world = await setUp();
    await old(world);
    expect(await world.api.barred("direct", CLEO)).toBe("BANNED");
    expect(world.onDrive()[CLEO]).toBe("READ");
    expect(world.grants.revokePermission).not.toHaveBeenCalled();
  });

  it("takes their access to the drive away with one call, and gives it back when lifted", async () => {
    const world = await setUp();
    const { api, as } = world;
    await old(world);
    await api.closeDrive(as(ANN).clients, "team", ANN, CLEO);
    expect(world.onDrive()[CLEO]).toBeUndefined();
    expect((await bansOf(world.moderation, "team"))[0].driveLevel).toBe("READ");
    await api.unban(as(ANN).clients, "team", ANN, CLEO);
    expect(world.onDrive()[CLEO]).toBe("READ");
  });

  it("closes their conversations' documents as well: with that call, or after a start", async () => {
    const world = await setUp();
    const { api, as } = world;
    const restore = () => {
      for (const id of [BOB, CLEO]) world.listOf("direct").set(id, "READ");
    };
    restore();
    await old(world);
    await api.closeDrive(as(ANN).clients, "team", ANN, CLEO);
    expect(world.onDocument("direct")).toEqual({ [BOB]: "READ" });
    restore();
    await api.catchUpWithBans();
    await api.retryMirrors();
    expect(world.onDocument("direct")).toEqual({ [BOB]: "READ" });
  });

  it("closes them a little later when their list couldn't be read", async () => {
    const world = await setUp();
    const { api } = world;
    world.listOf("direct").set(CLEO, "READ");
    await old(world);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      const index = vi.spyOn(api, "index").mockImplementationOnce(() => {
        throw new Error("no database");
      });
      await api.mirrorTheirs(CLEO);
      expect(index).toHaveBeenCalled();
      expect(world.onDocument("direct")[CLEO]).toBe("READ");
      vi.advanceTimersByTime(30_000);
    } finally {
      vi.useRealTimers();
    }
    await vi.waitFor(() =>
      expect(world.onDocument("direct")[CLEO]).toBeUndefined(),
    );
  });

  it("leaves no documents to look after where they have no permissions", async () => {
    const waiting = async (policy?: string) => {
      const world = await setUp(policy);
      await old(world);
      cache().mirrorAgain = undefined;
      await world.api.catchUpWithBans();
      return [...(cache().mirrorAgain?.keys() ?? [])];
    };
    expect(await waiting()).not.toEqual([]);
    expect(await waiting("OPEN")).toEqual([]);
  });

  it("only for someone who is banned, and by who may", async () => {
    const world = await setUp();
    const { api, as } = world;
    await expect(
      api.closeDrive(as(ANN).clients, "team", ANN, DAN),
    ).rejects.toThrow(/aren't banned/);
    expect(world.onDrive()[DAN]).toBe("READ");
    await old(world);
    world.listOf("drive").set(CLEO, "WRITE");
    await expect(
      api.closeDrive(as(BOB).clients, "team", BOB, CLEO),
    ).rejects.toMatchObject({ extensions: { code: "DRIVE_ABOVE" } });
    expect(world.onDrive()[CLEO]).toBe("WRITE");
  });
});

describe("the people in a conversation", () => {
  it("adds all of the people to a group or, where they don't fit, nobody", async () => {
    const world = await setUp();
    const { api, as, execute, reads } = world;
    const others = Array.from({ length: 8 }, (_, i): [string, string] => [
      `0x${String(i).repeat(40)}`,
      `Person ${i}`,
    ]);
    await world.addTalk("crowd", talk("GROUP", [[ANN, "Ann"], ...others]));
    await expect(
      api.addToConversation(as(ANN).clients, "crowd", "team", ANN, [BOB, DAN]),
    ).rejects.toThrow("A group has at most 10 people.");
    expect(execute).not.toHaveBeenCalled();
    // What Bob, who is in this one already, hasn't read stays unread.
    await api.addToConversation(as(ANN).clients, "group", "team", ANN, [
      BOB,
      DAN,
    ]);
    const seen = await reads
      .selectFrom("channel_reads")
      .select("user_id")
      .where("server_id", "=", "group")
      .execute();
    expect(new Set(seen.map((row) => row.user_id))).toEqual(new Set([DAN]));
  });

  it("shows a new name in all of someone's conversations, however many", async () => {
    const world = await setUp();
    const ids = Array.from({ length: 201 }, (_, i) => `talk-${i}`);
    for (const id of ids) {
      await world.addTalk(
        id,
        talk("GROUP", [
          [BOB, "Bob"],
          [CLEO, "Cleopatra"],
        ]),
      );
    }
    await world.api.refreshNameOf(world.as(CLEO).clients, "team", CLEO);
    expect(world.execute.mock.calls.map(([id]) => id).sort()).toEqual(
      ids.sort(),
    );
  });
});

// ── one channel id in two chats ───────────────────────────────────────────

describe("a chat that names its channel like another chat's", () => {
  /** Eve's own chat has a channel "inner" too; the team's holds a message. */
  const twice = async () => {
    const world = await setUp();
    await world.addChat("eves", EVE, []);
    const bucket = (id: string, server_id: string, sequence: number) => ({
      document_id: id,
      server_id,
      channel_id: "inner",
      sequence,
      capacity: 100,
      message_count: 1,
      opened_at: joinedAt,
    });
    await world.raw
      .insertInto("buckets")
      .values(bucket("team-bucket", "team", 4))
      .execute();
    world.listOf("team-bucket").set(CLEO, "READ");
    const manage = (actions: unknown[]) =>
      call(world, "powerChatManage", EVE, {
        serverId: "eves",
        actorId: EVE,
        actions: JSON.stringify(actions),
      });
    await manage([
      { type: "ADD_CHANNEL", input: { id: "inner", name: "x", kind: "TEXT" } },
    ]);
    return { world, manage, bucket };
  };

  it("revokes a removed private channel's grants even after a restart", async () => {
    const { world } = await twice();
    const { api, moderation } = world;
    // Lose the process just after the server write.
    Object.defineProperty(api, "followChange", {
      value: () => Promise.resolve(),
    });
    await api.applyManage(world.as(ANN).clients, "team", ANN, [
      { type: "REMOVE_CHANNEL", input: { id: "inner", channelId: "other" } },
    ]);
    expect(world.state().channels.some((c) => c.id === "inner")).toBe(false);
    expect(await grantsDue(moderation)).toEqual([
      { serverId: "team", channelId: "inner" },
    ]);
    await api.catchUp();
    await api.retryMirrors();
    expect(world.onDocument("team-bucket")).toEqual({});
    expect(await grantsDue(moderation)).toEqual([]);
  });

  it("notes a departure before writing and retries the conversation document with its buckets", async () => {
    const { world, bucket } = await twice();
    const { api, moderation, execute, conversations, grants } = world;
    await world.raw
      .insertInto("buckets")
      .values({ ...bucket("group-bucket", "group", 0), channel_id: "group" })
      .execute();
    for (const id of ["group", "group-bucket"])
      world.listOf(id).set(CLEO, "READ");
    const due = [{ serverId: "group", channelId: "group" }];
    execute.mockImplementationOnce(async () => {
      expect(await grantsDue(moderation)).toEqual(due);
      conversations.group.participants =
        conversations.group.participants.filter((p) => p.id !== CLEO);
      return { readable: Promise.resolve({ job: { operations: [] } }) };
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    grants.revokePermission.mockRejectedValueOnce(new Error("busy"));
    await api.changeConversation(world.as(ANN).clients, "group", ANN, () =>
      Promise.resolve([Conversation.actions.removeParticipant({ id: CLEO })]),
    );
    expect(world.onDocument("group")[CLEO]).toBe("READ");
    expect(world.onDocument("group-bucket")[CLEO]).toBeUndefined();
    expect(await grantsDue(moderation)).toEqual(due);
    await api.retryMirrors();
    expect(world.onDocument("group")[CLEO]).toBeUndefined();
    expect(await grantsDue(moderation)).toEqual([]);
  });

  it("notes who may read a new conversation before it is written", async () => {
    const world = await setUp();
    const { api, moderation, execute } = world;
    const { clients } = world.as(ANN);
    const made = {
      read: { ...clients.read, newDocument: () => Promise.resolve({}) },
      write: {
        execute,
        create: () =>
          Promise.resolve({ documentId: "new", written: Promise.resolve() }),
      },
    } as unknown as typeof clients;
    Object.defineProperty(api, "archiveDriveId", {
      value: () => Promise.resolve("archive"),
    });
    // The process ends with the write.
    execute.mockRejectedValueOnce(new Error("gone"));
    await expect(
      api.startConversation(made, "team", ANN, [BOB, DAN], null),
    ).rejects.toThrow("gone");
    expect(await grantsDue(moderation)).toEqual([
      { serverId: "new", channelId: "new" },
    ]);
  });

  it("clears no note of a conversation that is being changed, when a ban ends", async () => {
    const { api, moderation } = (await twice()).world;
    const due = [{ serverId: "group", channelId: "group" }];
    let mirrored = Promise.resolve();
    await withLock("server:group", async () => {
      await api.noteChange("group", new Set(["group"]));
      mirrored = api.mirrorTheirs(CLEO);
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(await grantsDue(moderation)).toEqual(due);
    });
    await mirrored;
    expect(await grantsDue(moderation)).toEqual([]);
  });

  it("changes nothing about who may read the other one", async () => {
    const { world, manage } = await twice();
    await manage([
      {
        type: "SET_CHANNEL_PRIVACY",
        input: { channelId: "inner", private: true },
      },
    ]);
    expect(world.onDocument("team-bucket")).toEqual({ [CLEO]: "READ" });
  });

  it("keeps its messages apart from the other one's", async () => {
    const { world } = await twice();
    const { api } = world;
    const made: string[] = [];
    Object.defineProperty(api, "createBucket", {
      value: async (_clients: unknown, serverId: string) => {
        made.push(serverId);
        return `${serverId}-new-${made.length}`;
      },
    });
    Object.defineProperty(api, "isArchived", { value: async () => true });
    const clients = {
      read: {
        get: async (id: string) =>
          id === "team-bucket"
            ? [
                MessageBucket.actions.initBucket({
                  serverId: "team",
                  channelId: "inner",
                  sequence: 4,
                  capacity: 100,
                  openedAt: joinedAt,
                }),
              ].reduce(
                (doc, action) => MessageBucket.reducer(doc, action),
                MessageBucket.utils.createDocument(),
              )
            : Promise.reject(new Error("not found")),
      },
      write: { execute: async () => ({ written: Promise.resolve() }) },
    } as unknown as Parameters<typeof api.reserveSlot>[0];
    const slot = (serverId: string) =>
      api.reserveSlot(clients, serverId, "inner", "inner");
    // Whichever writes first, each goes on in its own.
    expect((await slot("team")).bucketId).toBe("team-bucket");
    expect((await slot("eves")).bucketId).toBe("eves-new-1");
    expect((await slot("team")).bucketId).toBe("team-bucket");
    expect(made).toEqual(["eves"]);
  });

  it("reads only its own, and doesn't keep the others from reading", async () => {
    const { world, bucket } = await twice();
    Object.defineProperty(world.api, "catchingUp", {
      value: { inChannel: async () => false, unlisted: async () => [] },
    });
    await world.raw
      .insertInto("buckets")
      .values(bucket("eves-bucket", "eves", 0))
      .execute();
    for (const [server_id, user] of [
      ["team", CLEO],
      ["eves", EVE],
    ]) {
      await world.raw
        .insertInto("messages")
        .values({
          message_id: `${server_id}-message`,
          document_id: `${server_id}-bucket`,
          server_id,
          channel_id: "inner",
          author_id: user,
          author_name: "Somebody",
          content: "hello",
          created_at: joinedAt,
        })
        .execute();
    }
    for (const [serverId, viewerId] of [
      ["team", CLEO],
      ["eves", EVE],
    ]) {
      const page = (await call(world, "powerChatMessages", viewerId, {
        serverId,
        channelId: "inner",
        viewerId,
      })) as { messages: Array<{ id: string }>; total?: number };
      expect(page.messages.map(({ id }) => id)).toEqual([
        `${serverId}-message`,
      ]);
      expect(await world.api.channelTotal(serverId, "inner")).toBe(1);
    }
  });

  it("quotes nothing from the other one", async () => {
    const { world } = await twice();
    const message = (id: string, server_id: string, reply: string | null) => ({
      message_id: id,
      document_id: `${server_id}-bucket`,
      server_id,
      channel_id: "inner",
      author_id: CLEO,
      author_name: "Somebody",
      content: `words of ${server_id}`,
      created_at: joinedAt,
      reply_to_id: reply,
    });
    await world.raw
      .insertInto("messages")
      .values([
        message("said", "team", null),
        message("answer", "team", "said"),
        message("copy", "eves", "said"),
      ] as never)
      .execute();
    const quoted = async (id: string) =>
      (await world.api.findMessage(id))?.reply?.content ?? null;
    expect(await quoted("answer")).toBe("words of team");
    expect(await quoted("copy")).toBeNull();
  });
});
