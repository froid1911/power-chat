import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import {
  buildASTSchema,
  type DocumentNode,
  graphql,
  type GraphQLObjectType,
  parse,
  subscribe as listen,
} from "graphql";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatServerV1 } from "../../document-models/chat-server/index.js";
import { ChatApi } from "../../editors/power-chat/lib/api.js";
import { MessageIndex } from "../../processors/message-index/index.js";
import { up } from "../../processors/message-index/migrations.js";
import type { DB } from "../../processors/message-index/schema.js";
import { type ChatEvent, publish } from "./bus.js";
import {
  asServer,
  type ConversationState,
  setBlocked,
} from "./conversations.js";
import { PowerChatApiSubgraph } from "./stand-in-api.js";
import { addBan } from "./moderation.js";
import { MAX_PINS, PINS_NAMESPACE, type PinsDB, setUpPins } from "./pins.js";

const address = (letter: string) => `0x${letter.repeat(40)}`;
const [ANN, BOB, CAT, DAN] = ["a", "b", "c", "d"].map(address);
const PEOPLE: Record<string, string> = { ann: ANN, bob: BOB, cat: CAT };
const NAMES: Record<string, string> = { [ANN]: "Ann", [BOB]: "Bob" };
NAMES[CAT] = "Cat";
NAMES[DAN] = "Dan";
const joinedAt = "2026-12-25T10:00:00.000Z";

const { actions, reducer, utils } = ChatServerV1;
type Action = Parameters<typeof reducer>[1];
/** Ann manages messages, Cat manages channels; only Ann and Cat see #ops. */
const base = [
  actions.addChannel({ id: "general", name: "general", kind: "TEXT" }),
  actions.addChannel({ id: "ops", name: "ops", kind: "TEXT" }),
  ...["MANAGE_MESSAGES", "MANAGE_CHANNELS"].map((permission) =>
    actions.addRole({
      id: permission,
      name: permission,
      color: "#fff",
      permissions: [permission as "MANAGE_MESSAGES"],
      hoist: false,
    }),
  ),
  ...[ANN, BOB, CAT, "guest-1"].map((id) =>
    actions.addMember({ id, name: NAMES[id] ?? "Guest", joinedAt }),
  ),
  actions.assignRole({ memberId: ANN, roleId: "MANAGE_MESSAGES" }),
  actions.assignRole({ memberId: CAT, roleId: "MANAGE_CHANNELS" }),
  actions.setChannelPrivacy({ channelId: "ops", private: true }),
  actions.setChannelAccess({ channelId: "ops", memberId: ANN, level: "READ" }),
];

const talk = (
  kind: "DIRECT" | "GROUP",
  ...people: string[]
): ConversationState => ({
  kind,
  name: null,
  createdBy: people[0],
  participants: people.map((id) => ({
    id,
    name: NAMES[id],
    avatarColor: null,
    joinedAt,
  })),
});

const holder = globalThis as unknown as Record<symbol, unknown>;
const CACHE = Symbol.for("power-chat.cache");
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  // With it go the messages that are remembered, and who pinned how many.
  delete holder[CACHE];
});

let marks = 0;

/** The API with its own tables, over the message index and these messages. */
async function setUp(...list: Array<[id: string, place: string]>) {
  const store = createTestRelationalDb();
  const index = await store.createNamespace<DB>(MessageIndex.getNamespace("x"));
  await up(index);
  let document = base.reduce(
    (doc, action) => reducer(doc, action as Action),
    utils.createDocument(),
  );
  const change = (...list: Action[]) => {
    document = list.reduce((doc, action) => reducer(doc, action), document);
    expect(document.operations.global.at(-1)?.error).toBeUndefined();
  };
  const talks: Record<string, ConversationState> = {
    direct: talk("DIRECT", ANN, BOB),
    group: talk("GROUP", ANN, BOB, CAT),
  };
  const write = (id: string, place: string) => {
    const [serverId, channelId = serverId] = place.split("/");
    return index
      .insertInto("messages")
      .values({
        message_id: id,
        document_id: "bucket",
        server_id: serverId,
        channel_id: channelId,
        author_id: BOB,
        author_name: "Bob",
        author_color: null,
        content: `text of ${id}`,
        created_at: joinedAt,
        edited_at: null,
        deleted: false,
        reply_to_id: null,
        attachments: null,
      })
      .execute();
  };
  /** As a change in the message's document reaches the index. */
  const alter = (id: string, change: { content?: string; deleted?: boolean }) =>
    index
      .updateTable("messages")
      .set({
        ...change,
        // Deleting isn't editing.
        ...(change.deleted ? {} : { edited_at: new Date().toISOString() }),
      })
      .where("message_id", "=", id)
      .execute();
  for (const [id, place] of list) await write(id, place);

  const host = new PowerChatApiSubgraph({} as never);
  const loadServer = (_read: unknown, id: string) => {
    const conversation = talks[id];
    if (!conversation && id !== "s" && id !== "s2") {
      return Promise.reject(new Error("This chat was deleted."));
    }
    const state = conversation
      ? asServer(id, conversation)
      : document.state.global;
    return Promise.resolve({ id, state, conversation: conversation ?? null });
  };
  const canRead = (_drive: string, who?: string) =>
    Promise.resolve(who !== DAN);
  for (const [key, value] of Object.entries({
    relationalDb: store,
    index: () => MessageIndex.query("x", store),
    authorizationService: { config: { policy: "PERMISSIONS" }, canRead },
    clientsOf: () => ({ read: {} }),
    serverDriveId: () => Promise.resolve("drive"),
    assertCanRead: (_id: string, { user }: { user?: { address: string } }) =>
      user?.address === DAN
        ? Promise.reject(new Error("Forbidden"))
        : Promise.resolve(),
    isConversation: (_read: unknown, id: string) =>
      Promise.resolve(id in talks),
    loadServer,
    glance: (id: string) => loadServer(null, id),
    applyToMessage: async (
      _clients: unknown,
      message: { id: string; serverId: string; channelId: string },
      action: { type: string; input: { content: string } },
      kind: ChatEvent["kind"],
    ) => {
      const deleted = action.type === "DELETE_MESSAGE";
      await alter(
        message.id,
        deleted ? { deleted } : { content: action.input.content },
      );
      const { id: messageId, serverId, channelId } = message;
      publish({ kind, serverId, channelId, messageId, at: "" });
      return { ...message, deleted };
    },
  })) {
    Object.defineProperty(host, key, { value, configurable: true });
  }

  // As Switchboard serves it, and the app's own client for it.
  const { typeDefs, resolvers } = host as unknown as {
    typeDefs: DocumentNode;
    resolvers: Record<string, Record<string, unknown>>;
  };
  const schema = buildASTSchema(typeDefs);
  for (const [type, fields] of Object.entries(resolvers)) {
    const known = (schema.getType(type) as GraphQLObjectType).getFields();
    for (const [name, resolver] of Object.entries(fields)) {
      Object.assign(
        known[name],
        typeof resolver === "function" ? { resolve: resolver } : resolver,
      );
    }
  }
  const asWhom = (who: string) => ({
    user: PEOPLE[who] ? { address: PEOPLE[who] } : undefined,
    clients: { read: {} },
  });
  vi.stubGlobal("fetch", async (url: string, init: { body: string }) => {
    const { query, variables } = JSON.parse(init.body) as {
      query: string;
      variables: Record<string, unknown>;
    };
    const who = new URL(url).hostname.split(".")[0];
    const answer = await graphql({
      schema,
      source: query,
      variableValues: variables,
      contextValue: asWhom(who),
    });
    return Response.json(answer, { status: answer.data ? 200 : 400 });
  });
  /** The app as this person; "guest" isn't signed in. */
  const app = (who: string, viewerId?: string) => {
    const api = new ChatApi(`http://${who}.test/graphql`, viewerId);
    const place = (at: string): [string, string] => {
      const [serverId, channelId = serverId] = at.split("/");
      return [serverId, channelId];
    };
    return {
      api,
      pin: (messageId: string, at = "s/general", pinned = true) =>
        api.pin(place(at)[0], messageId, pinned, viewerId ?? ""),
      pins: async (at = "s/general") =>
        (await api.pins(...place(at), false))!.map((pin) => pin.messageId),
      list: (at = "s/general") => api.pins(...place(at), true),
    };
  };
  const pinsDb = await store.createNamespace<PinsDB>(PINS_NAMESPACE);
  await setUpPins(pinsDb);
  /** What is kept, whoever may see it. */
  const kept = async () =>
    (await pinsDb.selectFrom("pins").select("message_id").execute())
      .map((row) => row.message_id)
      .sort();
  /** The pins that someone hears of from now on, over the line of a chat. */
  const hears = async (who: string, serverId = "s") => {
    const stream = (await listen({
      schema,
      document: parse(
        `subscription { powerChatEvents(serverId:"${serverId}"){ kind channelId messageId } }`,
      ),
      contextValue: asWhom(who),
    })) as AsyncIterableIterator<unknown>;
    return async () => {
      const mark = `mark ${marks++}`;
      publish({ kind: "SERVER_UPDATED", serverId, messageId: mark, at: "" });
      const got: string[] = [];
      for (;;) {
        const { value } = (await stream.next()) as {
          value: { data: { powerChatEvents: ChatEvent } };
        };
        const { kind, messageId } = value.data.powerChatEvents;
        if (messageId === mark) return got;
        if (kind === "PINS") got.push(messageId ?? "");
      }
    };
  };
  return { host, store, schema, app, change, talks, write, alter, kept, hears };
}

const refusal = (code: string) =>
  expect.objectContaining({ code }) as unknown as Error;
const FORBIDDEN = refusal("FORBIDDEN");
const NOT_THERE = refusal("MESSAGE_NOT_FOUND");

describe("a message in a channel", () => {
  it("is pinned by who manages messages, and seen by every reader", async () => {
    const { app, hears, kept } = await setUp(
      ["one", "s/general"],
      ["two", "s/general"],
    );
    const bob = await hears("bob");
    expect(await app("ann").pin("one")).toBe(true);
    await new Promise((go) => setTimeout(go, 3));
    expect(await app("ann").pin("two")).toBe(true);
    expect(await bob()).toEqual(["one", "two"]);
    // The newest pin first.
    expect(await app("bob").pins()).toEqual(["two", "one"]);
    expect((await app("bob").api.pins("s", "general", false))![1]).toEqual({
      messageId: "one",
      pinnedById: ANN,
      pinnedByName: "Ann",
      pinnedAt: expect.any(String) as string,
      message: null,
    });
    expect(await app("ann").pin("one", "s/general", false)).toBe(true);
    expect(await bob()).toEqual(["one"]);
    expect(await kept()).toEqual(["two"]);
  });

  it("is neither pinned nor unpinned by anyone else", async () => {
    const { app, kept } = await setUp(["one", "s/general"], ["in", "s/ops"]);
    await expect(app("bob").pin("one")).rejects.toEqual(FORBIDDEN);
    // Managing channels isn't managing messages.
    await expect(app("cat").pin("in", "s/ops")).rejects.toEqual(FORBIDDEN);
    await app("ann").pin("one");
    await expect(app("bob").pin("one", "s/general", false)).rejects.toEqual(
      FORBIDDEN,
    );
    // Without a sign-in, a claimed address counts for nothing.
    await expect(
      app("guest", ANN).pin("one", "s/general", false),
    ).rejects.toEqual(FORBIDDEN);
    expect(await kept()).toEqual(["one"]);
  });

  it("is pinned once, by whoever was first, also when two do it at once", async () => {
    const { app, change, hears, host } = await setUp(["one", "s/general"]);
    change(actions.assignRole({ memberId: BOB, roleId: "MANAGE_MESSAGES" }));
    const cat = await hears("cat");
    const both = await Promise.all([
      app("ann").pin("one"),
      app("bob").pin("one"),
      app("ann").pin("one"),
    ]);
    expect(both.filter(Boolean)).toHaveLength(1);
    expect(await app("cat").pins()).toEqual(["one"]);
    expect(await cat()).toEqual(["one"]);
    // Not pinned: nothing to take away, and nobody is told.
    const off = () => app("bob").pin("one", "s/general", false);
    expect([await off(), await off()]).toEqual([true, false]);
    expect(await cat()).toEqual(["one"]);
    expect(await host.pins.remove("never")).toBe(false);
  });

  it("is one that is there, in this chat, and that the caller sees", async () => {
    const { app, change, alter, kept } = await setUp(
      ["gone", "s/general"],
      ["other", "s2/general"],
      ["ours", "direct"],
      ["in", "s/ops"],
      ["call-1", "s/general"],
    );
    await alter("gone", { deleted: true });
    change(actions.removeChannelAccess({ channelId: "ops", memberId: ANN }));
    for (const id of ["gone", "missing", "other", "ours", "in"]) {
      await expect(app("ann").pin(id)).rejects.toEqual(NOT_THERE);
    }
    await expect(app("ann").pin("call-1")).rejects.toEqual(
      refusal("NOT_PINNABLE"),
    );
    expect(await kept()).toEqual([]);
  });

  it("shows only where it was written, though channels share an id", async () => {
    const { app } = await setUp(["here", "s/general"], ["there", "s2/general"]);
    await app("ann").pin("here");
    await app("ann").pin("there", "s2/general");
    expect(await app("bob").pins()).toEqual(["here"]);
    expect(await app("bob").pins("s2/general")).toEqual(["there"]);
  });

  it("is shown as it is now, and not once it is deleted", async () => {
    const { app, alter, kept } = await setUp(
      ["one", "s/general"],
      ["two", "s/general"],
    );
    await app("ann").pin("one");
    await app("ann").pin("two");
    const shown = async () =>
      Object.fromEntries(
        (await app("cat").list())!.map((pin) => [
          pin.messageId,
          pin.message?.content,
        ]),
      );
    await app("bob").api.edit("s", "one", "new text", BOB);
    expect(await shown()).toEqual({ one: "new text", two: "text of two" });
    await app("bob").api.remove("s", "one", BOB);
    // Before anyone looks.
    expect(await kept()).toEqual(["two"]);
    expect(await shown()).toEqual({ two: "text of two" });
    // In the document itself, past this API.
    await alter("two", { content: "changed there" });
    expect(await shown()).toEqual({ two: "changed there" });
    await alter("two", { deleted: true });
    expect(await shown()).toEqual({});
    expect(await kept()).toEqual([]);
  });

  it("keeps its pin while the index doesn't list it", async () => {
    const { app, host, store, alter, kept } = await setUp(["one", "s/general"]);
    await app("ann").pin("one");
    const index = await store.createNamespace<DB>(
      MessageIndex.getNamespace("x"),
    );
    const [row] = await index.deleteFrom("messages").returningAll().execute();
    expect(await app("bob").pins()).toEqual([]);
    expect(await kept()).toEqual(["one"]);
    // Posted a moment ago, it is known before it is listed.
    const message = {
      ...{ id: "one", serverId: "s", channelId: "general", content: "hi" },
      ...{ deleted: false, editedAt: null, reply: null, reactions: [] },
      ...{ bucketId: "b", authorId: BOB, authorName: "Bob", createdAt: "" },
      attachments: [],
    };
    const recent = new Map([["one", message]]);
    holder[CACHE] = { recent, locks: new Map() };
    expect(await app("bob").pins()).toEqual(["one"]);
    // Changed here a moment ago: the index has the old text still.
    await index.insertInto("messages").values(row).execute();
    recent.set("one", {
      ...message,
      content: "new",
      editedAt: "2027",
    } as never);
    expect((await host.messagesNow(["one"]))[0].content).toBe("new");
    recent.set("one", { ...message, deleted: true });
    expect((await host.messagesNow(["one"]))[0].deleted).toBe(true);
    // Remembered here as it was, and deleted in its document since.
    recent.set("one", message);
    expect(await app("bob").pins()).toEqual(["one"]);
    await alter("one", { deleted: true });
    expect(await app("bob").pins()).toEqual([]);
  });
});

describe("a channel", () => {
  it("shows its pins to nobody who may not read it", async () => {
    const { app, change, hears } = await setUp(
      ["in", "s/ops"],
      ["one", "s/general"],
    );
    const bob = await hears("bob");
    await app("ann").pin("in", "s/ops");
    await app("ann").pin("one");
    expect(await app("ann").pins("s/ops")).toEqual(["in"]);
    await expect(app("bob").pins("s/ops")).rejects.toEqual(FORBIDDEN);
    await expect(app("guest", ANN).pins("s/ops")).rejects.toEqual(FORBIDDEN);
    expect(await bob()).toEqual(["one"]);
    // It turns private: from then on the same goes for it.
    change(
      actions.setChannelPrivacy({ channelId: "general", private: true }),
      actions.setChannelAccess({
        channelId: "general",
        memberId: ANN,
        level: "READ",
      }),
    );
    await expect(app("bob").pins()).rejects.toEqual(FORBIDDEN);
    await app("ann").pin("one", "s/general", false);
    expect(await bob()).toEqual([]);
    // It is deleted.
    change(actions.removeChannel({ id: "ops" }));
    await expect(app("ann").pins("s/ops")).rejects.toEqual(FORBIDDEN);
    await expect(app("ann").pin("in", "s/ops")).rejects.toEqual(NOT_THERE);
  });

  it("holds a hundred, not counting those whose message is gone", async () => {
    const { app, host, write, alter } = await setUp(["else", "s2/general"]);
    // In another chat, whose channel has the same id.
    await app("ann").pin("else", "s2/general");
    for (let i = 0; i <= MAX_PINS + 1; i++) {
      await write(`m${i}`, "s/general");
      if (i >= MAX_PINS) continue;
      await host.pins.add({
        message_id: `m${i}`,
        server_id: "s",
        channel_id: "general",
        pinned_by: ANN,
        pinned_by_name: "Ann",
        pinned_at: joinedAt,
      });
    }
    await expect(app("ann").pin("m100")).rejects.toMatchObject({
      code: "TOO_MANY_PINNED",
      message:
        "There are 100 pinned messages here already, which is the most. Unpin one first.",
    });
    // One of them already: nothing changes, and nothing is refused.
    expect(await app("ann").pin("m5")).toBe(false);
    await alter("m5", { deleted: true });
    // Two at once for the one place that is free.
    const tries = await Promise.allSettled([
      app("ann").pin("m100"),
      app("ann").pin("m101"),
    ]);
    expect(tries.map((t) => t.status).sort()).toEqual([
      "fulfilled",
      "rejected",
    ]);
    expect(await app("bob").pins()).toHaveLength(MAX_PINS);
  });

  it("isn't pinned and unpinned in without end", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { app, hears } = await setUp(["one", "s/general"], ["dm", "direct"]);
    const bob = await hears("bob");
    for (let i = 0; i < 60; i++) {
      vi.advanceTimersByTime(500);
      await app("ann").pin("one", "s/general", i % 2 === 0);
    }
    await bob();
    await expect(app("ann").pin("one")).rejects.toMatchObject({
      code: "TOO_MANY_PINS",
      message: "That's a lot of pins in a minute. Try again a little later.",
    });
    expect(await bob()).toEqual([]);
    // It is each person's own count, and it runs out.
    expect(await app("bob").pin("dm", "direct")).toBe(true);
    vi.advanceTimersByTime(31_000);
    expect(await app("ann").pin("one")).toBe(true);
  });

  it("is closed to who is banned", async () => {
    const { app, host } = await setUp(["one", "s/general"]);
    await app("ann").pin("one");
    await addBan(await host.moderation(), "s", {
      userId: BOB,
      userName: "Bob",
      bannedBy: ANN,
      bannedByName: "Ann",
      bannedAt: joinedAt,
      reason: null,
      member: null,
      driveLevel: null,
    } as never);
    host.door.forget("s");
    host.lockouts.forget();
    await expect(app("bob").pins()).rejects.toEqual(refusal("BANNED"));
    await expect(app("bob").pin("one")).rejects.toEqual(refusal("BANNED"));
  });
});

describe("a conversation", () => {
  it("lets everyone in it pin and unpin, and nobody else see that", async () => {
    const { app, hears } = await setUp(["dm", "direct"], ["g", "group"]);
    const ann = await hears("ann", "direct");
    expect(await app("bob").pin("dm", "direct")).toBe(true);
    expect(await ann()).toEqual(["dm"]);
    expect(await app("ann").pins("direct")).toEqual(["dm"]);
    expect(await app("ann").pin("dm", "direct", false)).toBe(true);
    expect(await app("cat").pin("g", "group")).toBe(true);
    for (const work of [
      app("cat").pins("direct"),
      app("cat").pin("dm", "direct"),
      app("guest", ANN).pins("direct"),
      app("guest", ANN).pin("dm", "direct"),
    ]) {
      await expect(work).rejects.toEqual(FORBIDDEN);
    }
  });

  it("closes to who leaves, whose pins stay with their name", async () => {
    const { app, talks } = await setUp(["g", "group"]);
    await app("cat").pin("g", "group");
    talks.group = talk("GROUP", ANN, BOB);
    await expect(app("cat").pins("group")).rejects.toEqual(FORBIDDEN);
    await expect(app("cat").pin("g", "group", false)).rejects.toEqual(
      FORBIDDEN,
    );
    expect(await app("ann").list("group")).toMatchObject([
      { pinnedById: CAT, pinnedByName: "Cat", message: { id: "g" } },
    ]);
  });

  it("takes no pin between two of whom one blocked the other", async () => {
    const { app, host, kept } = await setUp(["dm", "direct"], ["g", "group"]);
    await app("ann").pin("dm", "direct");
    await setBlocked(await host.personal(), ANN, BOB, true, joinedAt);
    for (const who of ["ann", "bob"]) {
      await expect(app(who).pin("dm", "direct", false)).rejects.toEqual(
        refusal("NOT_DELIVERED"),
      );
      // Both can still read what is there.
      expect(await app(who).pins("direct")).toEqual(["dm"]);
    }
    // In a shared group they see each other, and pin.
    expect(await app("bob").pin("g", "group")).toBe(true);
    expect(await kept()).toEqual(["dm", "g"]);
  });
});

it("isn't there on a Switchboard from before, which the app takes for none", async () => {
  const { schema } = await setUp(["one", "s/general"]);
  const queries = (
    schema.getType("Query") as GraphQLObjectType
  ).getFields() as Record<string, unknown>;
  delete queries.powerChatPins;
  const ask = vi.mocked(fetch);
  const calls = vi.fn(ask);
  vi.stubGlobal("fetch", calls);
  const old = new ChatApi("http://ann.old.test/graphql");
  expect(await old.pins("s", "general", false)).toBeNull();
  expect(await old.pins("s", "ops", false)).toBeNull();
  // Asked once, and what else it does it goes on doing.
  expect(calls).toHaveBeenCalledTimes(1);
  expect((await old.features()).checksIdentity).toBe(true);
});
