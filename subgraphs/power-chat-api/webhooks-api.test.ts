import type { Context } from "@powerhousedao/reactor-api";
import type { IWebhookScope } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import type { PHDocument } from "document-model";
import { compileSubgraph, createSubgraphEntryBuilders } from "document-model";
import type { GraphQLResolveInfo } from "graphql";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatServer } from "../../document-models/chat-server/index.js";
import { MessageBucket } from "../../document-models/message-bucket/index.js";
import { BUCKET_CAPACITY } from "../../processors/message-index/config.js";
import { up } from "../../processors/message-index/migrations.js";
import { MessageIndex } from "../../processors/message-index/processor.js";
import type { DB } from "../../processors/message-index/schema.js";
import { setServerWriter } from "../../processors/message-index/server-writer.js";
import { PowerChatApiSubgraph } from "./stand-in-api.js";
import { Door } from "./moderation.js";
import {
  PROFILES_NAMESPACE,
  type ProfilesDB,
  setUpProfiles,
} from "./profile-store.js";
import { noteWriters, type ReadsDB, setUpReads } from "./reads.js";

const { actions, reducer, utils } = ChatServer;
const wallet = (digit: string) => "0x" + digit.repeat(40);
const [ANN, BOB, CLEO, DAN] = ["a", "b", "c", "d"].map(wallet);
const joinedAt = "2026-12-22T10:00:00.000Z";
const ARCHIVE = "archive";

/** Ann is the administrator, Bob may manage the server, Cleo is a member. */
const chatOf = (channelId: string) =>
  [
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
      permissions: ["MANAGE_SERVER", "MANAGE_MESSAGES"],
      hoist: true,
    }),
    actions.addMember({ id: ANN, name: "Ann", joinedAt }),
    actions.addMember({ id: BOB, name: "Bob", joinedAt }),
    actions.addMember({ id: CLEO, name: "Cleo", joinedAt }),
    actions.assignRole({ memberId: ANN, roleId: "admin" }),
    actions.assignRole({ memberId: BOB, roleId: "mod" }),
    actions.addChannel({ id: channelId, name: "general", kind: "TEXT" }),
  ].reduce((doc, action) => {
    const next = reducer(doc, action);
    expect(next.operations.global.at(-1)?.error).toBeUndefined();
    return next;
  }, utils.createDocument());

const compiled = compileSubgraph<
  PowerChatApiSubgraph,
  Context,
  GraphQLResolveInfo
>({
  name: "power-chat-api",
  entries: PowerChatApiSubgraph.getSchema(createSubgraphEntryBuilders()),
});

const open: PowerChatApiSubgraph[] = [];
afterEach(async () => {
  for (const api of open.splice(0)) await api.webhooks.stop();
});

let worlds = 0;
/**
 * The API over a chat, with buckets that are real documents in memory, and
 * the archive drive's writer as the only way to write them.
 */
async function setUp(policy = "DOCUMENT_PERMISSIONS") {
  const channelId = `general-${++worlds}`;
  const store = createTestRelationalDb();
  const raw = await store.createNamespace<DB>(MessageIndex.getNamespace("x"));
  await up(raw);
  const profiles = await store.createNamespace<ProfilesDB>(PROFILES_NAMESPACE);
  await setUpProfiles(profiles);

  const documents = new Map<string, PHDocument>();
  const jobs: unknown[] = [];
  const done = (job: unknown) => ({
    id: String(jobs.push(job) - 1),
    status: "PENDING",
  });
  const writer = {
    execute: vi.fn((id: string, _branch: string, list: never[]) => {
      let doc = documents.get(id);
      if (!doc) return Promise.reject(new Error(`Document not found: ${id}`));
      const outcomes = list.map((action) => {
        doc = MessageBucket.reducer(doc as never, action);
        const error = doc.operations.global.at(-1)?.error;
        return { kind: error ? "rejected" : "applied", message: error };
      });
      documents.set(id, doc);
      return Promise.resolve(
        done({ status: "READ_READY", result: { actions: outcomes } }),
      );
    }),
    createInDrive: vi.fn((_driveId: string, document: PHDocument) => {
      documents.set(document.header.id, document);
      return Promise.resolve({
        ...done({ status: "READ_READY", result: { actions: [] } }),
        documentId: document.header.id,
      });
    }),
  };
  setServerWriter(writer as never);
  const read = {
    get: (id: string) => {
      const document = documents.get(id);
      return document
        ? Promise.resolve(document)
        : Promise.reject(new Error(`Document not found: ${id}`));
    },
    newDocument: () => Promise.resolve(MessageBucket.utils.createDocument()),
    waitForJob: (id: string) => Promise.resolve(jobs[Number(id)]),
    getJobStatus: (id: string) => Promise.resolve(jobs[Number(id)]),
  };

  const world = {
    chats: new Map([
      ["team", chatOf(channelId)],
      ["others", chatOf(`${channelId}-other`)],
    ]),
    banned: new Set<string>(),
    /** Whom the chat's drive isn't open to, whatever their role says. */
    withoutDrive: new Set<string>(),
    notified: vi.fn(),
  };
  const loadServer = (_read: unknown, id: string) => {
    const document = world.chats.get(id);
    if (!document)
      return Promise.reject(new Error(`Document not found: ${id}`));
    const state = document.state.global;
    return Promise.resolve({
      id,
      state,
      version: 2,
      document,
      conversation: null,
    });
  };
  const api = Object.create(
    PowerChatApiSubgraph.prototype,
  ) as PowerChatApiSubgraph;
  for (const [key, value] of Object.entries({
    authorizationService: {
      config: { policy, admins: [] },
      canRead: (_driveId: string, address?: string) =>
        Promise.resolve(!world.withoutDrive.has(address ?? "")),
    },
    relationalDb: store,
    door: new Door(() =>
      Promise.resolve({ banned: world.banned, guests: true }),
    ),
    index: () => MessageIndex.query("x", store),
    profiles: () => Promise.resolve(profiles),
    serverDriveId: () => Promise.resolve("drive"),
    isConversation: () => Promise.resolve(false),
    assertCanRead: () => Promise.resolve(),
    archiveDriveId: () => Promise.resolve(ARCHIVE),
    mirrorChannel: () => Promise.resolve(),
    catchingUp: { stored: () => undefined },
    loadServer,
    glance: (id: string) => loadServer(null, id),
    clientsOf: () => ({ read }),
    notifyOf: world.notified,
  })) {
    Object.defineProperty(api, key, { value, writable: true });
  }
  const tokens = new Map<string, string>();
  await api.webhooks.start({
    register: () =>
      Promise.resolve({
        endpointFor: (key: string) => {
          const token = tokens.get(key) ?? `token-${tokens.size}`;
          tokens.set(key, token);
          return Promise.resolve({
            url: `https://chat.example/webhooks/${token}`,
            token,
            createdAt: 0,
          });
        },
        revoke: () => Promise.resolve(),
        list: () => Promise.resolve([]),
      }),
  } as unknown as IWebhookScope);
  open.push(api);

  const ask = async (
    name: string,
    address: string | undefined,
    args: Record<string, unknown>,
  ): Promise<unknown> => {
    const binding = [...compiled.bindings.values()].find(
      (one) => "fieldName" in one && one.fieldName === name,
    );
    if (binding?.kind !== "query" && binding?.kind !== "mutation") {
      throw new Error(`no call ${name}`);
    }
    return binding.resolve({
      parent: undefined,
      args,
      request: {
        user: address ? { address } : undefined,
        clients: { read },
      } as unknown as Context,
      info: {} as GraphQLResolveInfo,
      subgraph: api,
    });
  };
  const input = {
    name: "Builds",
    channelId,
    signature: "NONE",
    mentions: false,
  };
  const make = async () =>
    (await ask("powerChatSaveWebhook", ANN, {
      serverId: "team",
      userId: ANN,
      ...input,
    })) as { id: string; url: string };
  const send = (key: string, text: string) =>
    api.webhooks.receive({
      key,
      method: "POST",
      headers: {},
      queryParams: {},
      raw: Buffer.from(text),
    } as never);
  return {
    api,
    ask,
    make,
    send,
    input,
    writer,
    documents,
    world,
    raw,
    channelId,
    store,
  };
}
type World = Awaited<ReturnType<typeof setUp>>;
const failure = async (task: Promise<unknown>) => {
  try {
    await task;
    return null;
  } catch (error) {
    return (error as Error).message;
  }
};

/** Every call that is only for administrators, with what it takes. */
const callsFor = ({ input }: World, webhookId: string) =>
  [
    ["powerChatWebhooks", {}],
    ["powerChatWebhookDeliveries", { webhookId }],
    ["powerChatSaveWebhook", input],
    ["powerChatSaveWebhook", { ...input, webhookId }],
    ["powerChatPauseWebhook", { webhookId, paused: false }],
    ["powerChatRenewWebhook", { webhookId }],
    ["powerChatTestWebhook", { webhookId }],
    ["powerChatDeleteWebhook", { webhookId }],
  ] as const;

describe("who may do what with webhooks", () => {
  it("is for administrators alone: not for members, nor for who may manage the server", async () => {
    const world = await setUp();
    const { id } = await world.make();
    for (const [name, args] of callsFor(world, id)) {
      for (const who of [BOB, CLEO, DAN]) {
        const said = await failure(
          world.ask(name, who, { serverId: "team", userId: who, ...args }),
        );
        expect([name, who, said]).toEqual([
          name,
          who,
          expect.stringMatching(/permission|haven't joined/),
        ]);
        // Nor by saying to be the administrator.
        const claimed = await failure(
          world.ask(name, who, { serverId: "team", userId: ANN, ...args }),
        );
        expect(claimed).not.toBeNull();
      }
      const guest = { serverId: "team", userId: ANN, ...args };
      expect(await failure(world.ask(name, undefined, guest))).not.toBeNull();
    }
    expect(world.writer.execute).not.toHaveBeenCalled();
  });

  it("ends with a ban, and at the border of a chat", async () => {
    const world = await setUp();
    const { id } = await world.make();
    // Ann is an administrator there too.
    for (const [name, args] of callsFor(world, id)) {
      if (!("webhookId" in args)) continue;
      expect(
        await failure(
          world.ask(name, ANN, {
            serverId: "others",
            userId: ANN,
            ...args,
            channelId: `${world.channelId}-other`,
          }),
        ),
      ).toBe("This chat has no such webhook any more.");
    }
    world.world.banned.add(ANN);
    world.api.door.forget("team");
    for (const [name, args] of callsFor(world, id)) {
      expect(
        await failure(
          world.ask(name, ANN, { serverId: "team", userId: ANN, ...args }),
        ),
      ).not.toBeNull();
    }
    // And what a banned administrator made is silent.
    expect((await world.send(id, "Hi")).status).toBe(403);
  });

  it("ends when the chat's drive is closed to its maker, until it is open again", async () => {
    const world = await setUp();
    const { id } = await world.make();
    expect((await world.send(id, "One")).status).toBe(200);
    // Still a member and an administrator, as far as the chat knows.
    world.world.withoutDrive.add(ANN);
    expect((await world.send(id, "Two")).status).toBe(403);
    world.world.withoutDrive.clear();
    expect((await world.send(id, "Three")).status).toBe(200);
  });

  it("shows every member the faces, and nobody a secret", async () => {
    const world = await setUp();
    const { id } = await world.make();
    const faces = await world.ask("powerChatWebhookFaces", CLEO, {
      serverId: "team",
      viewerId: CLEO,
    });
    expect(faces).toEqual([
      { id: `webhook:${id}`, name: "Builds", color: null, picture: null },
    ]);
    expect(
      await failure(
        world.ask("powerChatWebhookFaces", DAN, {
          serverId: "team",
          viewerId: DAN,
        }),
      ),
    ).toMatch(/haven't joined/);
    await world.ask("powerChatSaveWebhook", ANN, {
      serverId: "team",
      userId: ANN,
      ...world.input,
      webhookId: id,
      signature: "TOKEN",
      secret: "a secret of theirs",
    });
    const all = await world.ask("powerChatWebhooks", ANN, {
      serverId: "team",
      userId: ANN,
    });
    expect(JSON.stringify(all)).not.toContain("a secret of theirs");
    expect(all).toMatchObject([
      { hasSecret: true, url: "https://chat.example/webhooks/token-0" },
    ]);
  });

  it("lets nobody call themselves a webhook", async () => {
    const { api } = await setUp("OPEN");
    const asGuest = { user: undefined } as unknown as Context;
    expect(api.actor(asGuest, "guest-1")).toBe("guest-1");
    for (const id of ["webhook:1", "WebHook:1", " webhook:1"]) {
      expect(api.actor(asGuest, id)).toBe("");
    }
  });
});

describe("a webhook's messages", () => {
  it("go on into the next bucket, with nobody signed in", async () => {
    const world = await setUp();
    const { id } = await world.make();
    // More than one bucket, in less time than a minute's limit allows.
    const now = vi.spyOn(Date, "now");
    const start = Date.now();
    const count = BUCKET_CAPACITY + 3;
    try {
      for (let i = 0; i < count; i++) {
        now.mockReturnValue(start + i * 1_100);
        const { status } = await world.send(id, `Message ${i}`);
        expect([i, status]).toEqual([i, 200]);
      }
    } finally {
      now.mockRestore();
    }
    expect(world.writer.createInDrive).toHaveBeenCalledTimes(2);
    expect(world.writer.createInDrive.mock.calls[0][0]).toBe(ARCHIVE);
    const buckets = [...world.documents.values()].map(
      (doc) =>
        (doc as ReturnType<typeof MessageBucket.utils.createDocument>).state
          .global,
    );
    expect(
      buckets.map((b) => [b.sequence, b.sealed, b.messages.length]),
    ).toEqual([
      [0, true, BUCKET_CAPACITY],
      [1, false, 3],
    ]);
    expect(buckets[1].messages[0]).toMatchObject({
      authorId: `webhook:${id}`,
      authorName: "Builds",
      content: `Message ${BUCKET_CAPACITY}`,
    });
    expect(world.world.notified).toHaveBeenCalledTimes(count);
  }, 60_000);

  it("leave no trace of a reader", async () => {
    const { raw, store } = await setUp();
    const reads = await store.createNamespace<ReadsDB>("reads-test");
    await setUpReads(reads);
    for (const [i, author] of [ANN, "webhook:1"].entries()) {
      await raw
        .insertInto("messages")
        .values({
          message_id: `m${i}`,
          document_id: "b1",
          server_id: "team",
          channel_id: "general",
          author_id: author,
          author_name: "Someone",
          author_color: null,
          content: "hi",
          created_at: joinedAt,
          edited_at: null,
          deleted: false,
          reply_to_id: null,
          attachments: null,
        })
        .execute();
    }
    await noteWriters(MessageIndex.query("x", store), reads, "team");
    const rows = await reads
      .selectFrom("server_reads")
      .select("user_id")
      .execute();
    expect(rows).toEqual([{ user_id: ANN }]);
  });
});
