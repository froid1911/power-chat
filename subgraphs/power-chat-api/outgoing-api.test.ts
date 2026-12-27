import type { Context } from "@powerhousedao/reactor-api";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import type { PHDocument } from "document-model";
import { compileSubgraph, createSubgraphEntryBuilders } from "document-model";
import type { GraphQLResolveInfo } from "graphql";
import { createHmac } from "node:crypto";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatServer } from "../../document-models/chat-server/index.js";
import { MessageBucket } from "../../document-models/message-bucket/index.js";
import { up } from "../../processors/message-index/migrations.js";
import { MessageIndex } from "../../processors/message-index/processor.js";
import type { DB } from "../../processors/message-index/schema.js";
import { setServerWriter } from "../../processors/message-index/server-writer.js";
import { KeyBox } from "./bot-ai/index.js";
import { PowerChatApiSubgraph } from "./stand-in-api.js";
import { Door } from "./moderation.js";
import { OUTGOING_NEEDS_KEY } from "./outgoing.js";
import { OUTGOING_NAMESPACE, type OutgoingDB } from "./outgoing-store.js";
import {
  PROFILES_NAMESPACE,
  type ProfilesDB,
  setUpProfiles,
} from "./profile-store.js";

const { actions, reducer, utils } = ChatServer;
const wallet = (digit: string) => "0x" + digit.repeat(40);
const [ANN, BOB, CLEO, DAN] = ["a", "b", "c", "d"].map(wallet);
const GUEST = "guest-12345678";
const joinedAt = "2026-12-22T10:00:00.000Z";
const SECRET = "a secret of theirs";
const PATH = "/hooks/token-nobody-may-see";

/** Ann and Bob are administrators, Cleo and a guest are members, Dan isn't. */
const chatOf = (general: string) =>
  [
    actions.addRole({
      id: "admin",
      name: "Admin",
      color: "#fff",
      permissions: ["ADMINISTRATOR"],
      hoist: true,
    }),
    actions.addMember({ id: ANN, name: "Ann", joinedAt }),
    actions.addMember({ id: BOB, name: "Bob", joinedAt }),
    actions.addMember({ id: CLEO, name: "Cleo", joinedAt }),
    actions.addMember({ id: GUEST, name: "Gus", joinedAt }),
    actions.addMember({ id: "bot:1", name: "Robo", joinedAt }),
    actions.assignRole({ memberId: ANN, roleId: "admin" }),
    actions.assignRole({ memberId: BOB, roleId: "admin" }),
    actions.addChannel({ id: general, name: "general", kind: "TEXT" }),
    actions.addChannel({ id: `${general}-2`, name: "other", kind: "TEXT" }),
    actions.addChannel({ id: `${general}-ops`, name: "ops", kind: "TEXT" }),
    actions.setChannelPrivacy({ channelId: `${general}-ops`, private: true }),
    actions.addChannel({ id: `${general}-v`, name: "talk", kind: "VOICE" }),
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

const cleanUp: Array<() => Promise<unknown> | void> = [];
afterEach(async () => {
  for (const task of cleanUp.splice(0).reverse()) await task();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

/** What the service reads in a delivery. */
type Body = {
  event: string;
  text: string;
  author: { id: string; name: string };
  conversation: string;
  isFollowUp: boolean;
  inReplyTo: { text: string; author: string } | null;
  message: { id: string; url: string | null };
  answerUrl: string;
};
type Got = { url: string; headers: IncomingHttpHeaders; raw: Buffer };

/** A service on this computer that answers as it is told. */
async function service() {
  const got: Got[] = [];
  const answers: Array<number | "never" | { to: string }> = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      got.push({
        url: request.url ?? "",
        headers: request.headers,
        raw: Buffer.concat(chunks),
      });
      const answer = answers.shift() ?? 202;
      if (answer === "never") request.socket.destroy();
      else if (typeof answer === "number") {
        response.writeHead(answer).end("the service's own secret words");
      } else response.writeHead(302, { location: answer.to }).end();
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  cleanUp.push(() => {
    server.closeAllConnections();
    server.close();
  });
  const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  const bodies = () => got.map(({ raw }) => JSON.parse(raw.toString()) as Body);
  return { got, bodies, answers, host, address: `http://${host}${PATH}` };
}

let worlds = 0;
async function setUp({
  policy = "DOCUMENT_PERMISSIONS",
  baseUrl = "https://chat.example/api/@froid1911/power-chat",
} = {}) {
  const to = await service();
  vi.stubEnv("POWER_CHAT_WEBHOOK_HOSTS", to.host);
  const general = `general-${++worlds}`;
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
      if (id === "drive") {
        return Promise.resolve({ header: { id, slug: "our-team" } });
      }
      const document = documents.get(id) ?? world.chats.get(id);
      return document
        ? Promise.resolve(document)
        : Promise.reject(new Error(`Document not found: ${id}`));
    },
    newDocument: () => Promise.resolve(MessageBucket.utils.createDocument()),
    waitForJob: (id: string) => Promise.resolve(jobs[Number(id)]),
    getJobStatus: (id: string) => Promise.resolve(jobs[Number(id)]),
  };
  const world = {
    chats: new Map<string, ReturnType<typeof chatOf>>([
      ["team", chatOf(general)],
      ["others", chatOf(`${general}-others`)],
    ]),
    banned: new Set<string>(),
    heardByBots: vi.fn(),
  };
  const loadServer = (_read: unknown, id: string) => {
    const document = world.chats.get(id);
    if (!document) {
      return Promise.reject(new Error(`Document not found: ${id}`));
    }
    const state = document.state.global;
    return Promise.resolve({
      id,
      state,
      version: 2,
      document,
      conversation: null,
    });
  };
  /** Another server beside it, or the same one after a restart. */
  const start = (box = true, relationalDb = store) => {
    const api = Object.create(
      PowerChatApiSubgraph.prototype,
    ) as PowerChatApiSubgraph;
    for (const [key, value] of Object.entries({
      authorizationService: {
        config: { policy, admins: [] },
        canRead: () => Promise.resolve(true),
      },
      relationalDb,
      door: new Door(() =>
        Promise.resolve({ banned: world.banned, guests: true }),
      ),
      index: () => MessageIndex.query("x", store),
      profiles: () => Promise.resolve(profiles),
      serverDriveId: () => Promise.resolve("drive"),
      isConversation: () => Promise.resolve(false),
      assertCanRead: () => Promise.resolve(),
      cameIn: () => Promise.resolve(),
      archiveDriveId: () => Promise.resolve("archive"),
      mirrorChannel: () => Promise.resolve(),
      catchingUp: { stored: () => undefined },
      loadServer,
      glance: (id: string) => loadServer(null, id),
      clientsOf: () => ({ read }),
      notifyOf: () => undefined,
      lockouts: { shutOut: () => Promise.resolve(false) },
      letIn: () => Promise.resolve(),
      http: { baseUrl },
      answersPath: "/answers",
      bots: { heard: world.heardByBots },
    })) {
      Object.defineProperty(api, key, { value, writable: true });
    }
    api.outgoing.start(
      box
        ? KeyBox.from({ PH_WORKFLOWS_SECRETS_MASTER_KEY: "ab".repeat(32) })
        : null,
    );
    cleanUp.push(() => api.outgoing.stop());
    return api;
  };
  const current = { api: start() };

  const clients = {
    read,
    write: {
      execute: async (id: string, branch: string, list: never[]) => {
        const { id: jobId } = await writer.execute(id, branch, list);
        const job = { job: jobs[Number(jobId)] };
        return {
          jobId,
          written: Promise.resolve(job),
          readable: Promise.resolve(job),
        };
      },
      create: async (document: PHDocument, driveId: string) => {
        const made = await writer.createInDrive(driveId, document);
        const job = Promise.resolve({ job: jobs[Number(made.id)] });
        return { documentId: made.documentId, written: job, readable: job };
      },
      isDocumentIdTaken: () => Promise.resolve(true),
    },
  };
  const ask = async <T = unknown>(
    name: string,
    address: string | undefined,
    args: Record<string, unknown>,
  ): Promise<T> => {
    const binding = [...compiled.bindings.values()].find(
      (one) => "fieldName" in one && one.fieldName === name,
    );
    if (binding?.kind !== "query" && binding?.kind !== "mutation") {
      throw new Error(`no call ${name}`);
    }
    return (await binding.resolve({
      parent: undefined,
      args,
      request: {
        user: address ? { address } : undefined,
        clients,
      } as unknown as Context,
      info: {} as GraphQLResolveInfo,
      subgraph: current.api,
    })) as T;
  };
  const input = {
    name: "The fleet",
    word: "fleet",
    channelIds: [general],
    address: to.address,
    secret: SECRET,
  };
  const make = (more: Record<string, unknown> = {}, who = ANN) =>
    ask<{ id: string }>("powerChatCreateOutgoingWebhook", who, {
      serverId: "team",
      userId: who,
      input: { ...input, ...more },
    });
  const change = (id: string, more: Record<string, unknown>, who = ANN) =>
    ask("powerChatUpdateOutgoingWebhook", who, {
      serverId: "team",
      userId: who,
      webhookId: id,
      input: more,
    });
  /** Posts as someone signed in, or only as someone who says who they are. */
  const post = async (
    content: string,
    {
      as = ANN,
      signedIn = true,
      ...more
    }: {
      as?: string;
      signedIn?: boolean;
      replyToId?: string;
      channelId?: string;
      serverId?: string;
    } = {},
  ) => {
    const message = await ask("powerChatPost", signedIn ? as : undefined, {
      serverId: "team",
      channelId: general,
      content,
      authorId: as,
      authorName: "Whoever",
      ...more,
    });
    await current.api.outgoing.settled();
    return message as { id: string };
  };
  const messages = () =>
    [...documents.values()].flatMap(
      (doc) =>
        (doc as ReturnType<typeof MessageBucket.utils.createDocument>).state
          .global.messages,
    );
  const db = () => store.createNamespace<OutgoingDB>(OUTGOING_NAMESPACE);
  const deliveries = (webhookId: string) =>
    ask<Array<Record<string, unknown>>>("powerChatOutgoingDeliveries", ANN, {
      serverId: "team",
      userId: ANN,
      webhookId,
    });
  const answer = (url: string, text = "Done.", api = current.api) =>
    api.outgoing.answer(url.split("/answers/")[1], {
      raw: Buffer.from(text),
      headers: {},
      wait: false,
    });
  /** The clock goes on by so much, and the server looks what is due. */
  let clock = 0;
  const later = async (ms: number) => {
    clock += ms;
    const real = performance.timeOrigin + performance.now();
    vi.spyOn(Date, "now").mockReturnValue(Math.round(real) + clock);
    await current.api.outgoing.sendDue();
    await current.api.outgoing.settled();
  };
  return {
    ...{ to, general, store, world, documents, writer, current, start },
    ...{ ask, input, make, change, post, messages, db, deliveries },
    ...{ answer, later },
  };
}

const failure = async (task: Promise<unknown>) => {
  try {
    await task;
    return null;
  } catch (error) {
    const { extensions, message } = error as {
      extensions?: { code?: string };
      message: string;
    };
    return extensions?.code ?? message;
  }
};

describe("what goes out", () => {
  it("is a message that starts with the word, as the contract says", async () => {
    const { to, make, post, messages, general } = await setUp();
    const { id } = await make();
    const message = await post("@Fleet fix the login test\nin power-chat");
    const [{ url, headers, raw }] = to.got;
    expect(url).toBe(PATH);
    expect(headers).toMatchObject({
      "content-type": "application/json",
      "user-agent": "PowerChat-Webhooks",
      "x-hub-signature-256": `sha256=${createHmac("sha256", SECRET).update(raw).digest("hex")}`,
    });
    const [body] = to.bodies();
    expect(body).toEqual({
      event: "message",
      delivery: headers["x-powerchat-delivery"],
      text: "fix the login test\nin power-chat",
      author: { id: ANN, name: "Ann" },
      chat: { id: "team", name: "" },
      channel: { id: general, name: "general" },
      message: {
        id: message.id,
        url: `https://chat.example/d/our-team?channel=${general}&message=${message.id}`,
        sentAt: expect.any(String) as unknown,
      },
      conversation: message.id,
      isFollowUp: false,
      inReplyTo: null,
      answerUrl: expect.stringMatching(
        /^https:\/\/chat\.example\/api\/%40froid1911\/power-chat\/answers\/\S+$/,
      ) as unknown,
    });
    expect(messages()[0].reactions).toEqual([
      { emoji: "📨", userIds: [`webhook:${id}`] },
    ]);
  });

  it("is nothing else", async () => {
    const { to, make, post, general, ask } = await setUp();
    await make();
    for (const text of [
      "Hello @fleet, fix it",
      "@fleets fix it",
      "@fleet, fix it",
      "@fleet",
      "@fleet  \n ",
      "fleet fix it",
      "`@fleet fix it`",
    ]) {
      await post(text);
    }
    await post("@fleet fix it", { channelId: `${general}-2` });
    await post("@fleet fix it", {
      serverId: "others",
      channelId: `${general}-others`,
    });
    // An edit makes no new message.
    const { id } = await post("fix it");
    await ask("powerChatEdit", ANN, {
      serverId: "team",
      messageId: id,
      content: "@fleet fix it",
      actorId: ANN,
    });
    expect(to.got).toHaveLength(0);
    await post("@fleet fix it");
    expect(to.got).toHaveLength(1);
  });

  it("isn't what a webhook, a bot or a conversation says", async () => {
    const { to, make, post, current } = await setUp();
    await make({ who: "EVERYONE" });
    const { id } = await post("hello");
    const message = (await current.api.findMessage(id))!;
    const text = { ...message, content: "@fleet fix it" };
    const hear = async (authorId: string, isConversation = false) => {
      current.api.outgoing.heard({ ...text, authorId }, isConversation, true);
      await current.api.outgoing.settled();
    };
    await hear("webhook:1");
    await hear("bot:1");
    await hear(ANN, true);
    expect(to.got).toHaveLength(0);
    await hear(ANN);
    expect(to.got).toHaveLength(1);
  });

  it("goes on by a reply to the first message or to an answer, and no other", async () => {
    const { to, make, post, answer, messages } = await setUp();
    await make({ who: "EVERYONE" });
    const root = await post("@fleet fix it");
    await answer(to.bodies()[0].answerUrl, "Which @fleet test?");
    const said = messages().at(-1)!;
    expect(said).toMatchObject({ replyToId: root.id });
    const more = await post("The login one", {
      as: CLEO,
      replyToId: said.id,
    });
    expect(to.bodies()[1]).toMatchObject({
      text: "The login one",
      conversation: root.id,
      isFollowUp: true,
      inReplyTo: { text: "Which @fleet test?", author: "The fleet" },
      author: { id: CLEO, name: "Cleo" },
    });
    await post("And be quick", { replyToId: root.id });
    expect(to.bodies()[2]).toMatchObject({
      text: "And be quick",
      conversation: root.id,
    });
    // The word again changes nothing about the talk.
    await post("@fleet please", { replyToId: root.id });
    expect(to.bodies()[3]).toMatchObject({
      text: "please",
      conversation: root.id,
      isFollowUp: true,
    });
    // People among themselves.
    await post("Good idea", { replyToId: more.id });
    const other = await post("Lunch?");
    await post("Yes", { replyToId: other.id });
    expect(to.got).toHaveLength(4);
  });
});

describe("whose messages go out", () => {
  it("are the owner's alone, by their sign-in and not by an id", async () => {
    const { to, make, post } = await setUp();
    await make();
    await post("@fleet as a guest", { as: GUEST, signedIn: false });
    await post("@fleet as Bob", { as: BOB });
    // On a server that checks, an address without a token is nobody.
    expect(
      await failure(post("@fleet as Ann", { as: ANN, signedIn: false })),
    ).not.toBeNull();
    expect(to.got).toHaveLength(0);
    await post("@fleet as Ann");
    expect(to.bodies().map(({ text }) => text)).toEqual(["as Ann"]);
  });

  it("are those of the people picked, and of nobody who only claims to be one", async () => {
    const { to, make, post, change } = await setUp();
    const { id } = await make({ who: "CHOSEN", people: [CLEO] });
    await post("@fleet Bob", { as: BOB });
    await post("@fleet Cleo", { as: CLEO });
    await post("@fleet Ann");
    expect(to.bodies().map(({ text }) => text)).toEqual(["Cleo", "Ann"]);
    // A guest can't be picked: anyone could say their id.
    expect(await failure(change(id, { people: [GUEST] }))).toBe(
      "INVALID_PEOPLE",
    );
    await change(id, { who: "EVERYONE" });
    await post("@fleet Gus", { as: GUEST, signedIn: false });
    expect(to.bodies().at(-1)).toMatchObject({ text: "Gus" });
  });

  it("can only be everyone's where nobody is checked", async () => {
    const { to, make, post, ask, current } = await setUp({ policy: "OPEN" });
    expect(await failure(make())).toBe("NEEDS_SIGN_IN");
    expect(await failure(make({ who: "CHOSEN" }))).toBe("NEEDS_SIGN_IN");
    const { id } = await make({ who: "EVERYONE" });
    expect(
      await ask("powerChatOutgoingWebhooks", ANN, {
        serverId: "team",
        userId: ANN,
      }),
    ).toMatchObject({ provesPeople: false, available: true });
    await post("@fleet hi", { as: CLEO, signedIn: false });
    expect(to.got).toHaveLength(1);
    // One from a time when this server did check stays closed, though the
    // request names its owner or someone picked, and even has their address.
    const db = await current.api.outgoing["deps"].db();
    for (const who of ["OWNER", "CHOSEN"] as const) {
      await db
        .updateTable("outgoing_webhooks")
        .set({ who, people: JSON.stringify([CLEO]) })
        .where("id", "=", id)
        .execute();
      for (const as of [ANN, CLEO]) {
        await post("@fleet hi", { as, signedIn: false });
        await post("@fleet hi", { as });
      }
    }
    expect(to.got).toHaveLength(1);
  });
});

describe("whose webhook it is", () => {
  it("every administrator chooses its picture, and nothing else with it", async () => {
    const { make, change, ask } = await setUp();
    const { id } = await make();
    const picture =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    expect(await change(id, { picture }, BOB)).toMatchObject({
      ...{ picture, madeBy: ANN, isMine: false, standing: "ON" },
    });
    expect(await failure(change(id, { picture: null, word: "x1" }, BOB))).toBe(
      "NOT_YOURS",
    );
    expect(await failure(change(id, { picture: "no picture" }, BOB))).toBe(
      "INVALID_PICTURE",
    );
    expect(await failure(change(id, { picture: null }, CLEO))).toBe(
      "FORBIDDEN",
    );
    const list = { serverId: "team", userId: ANN };
    expect(await ask("powerChatOutgoingWebhooks", ANN, list)).toMatchObject({
      webhooks: [{ picture }],
    });
    // Together with a pause, and away again.
    expect(
      await change(id, { picture: null, paused: true }, BOB),
    ).toMatchObject({ picture: null, paused: true });
  });
  it("only its owner changes and tests it; others pause and delete it", async () => {
    const { to, make, change, ask, post, current } = await setUp();
    const { id } = await make();
    for (const more of [
      { address: "https://elsewhere.example/x" },
      { word: "mine" },
      { channelIds: [] },
      { who: "EVERYONE" },
      { people: [BOB] },
      { secret: "" },
      { answers: false },
      { name: "Mine" },
      { paused: true, word: "mine" },
    ]) {
      expect(await failure(change(id, more, BOB)), JSON.stringify(more)).toBe(
        "NOT_YOURS",
      );
    }
    const call = { serverId: "team", userId: BOB, webhookId: id };
    expect(await failure(ask("powerChatTestOutgoingWebhook", BOB, call))).toBe(
      "NOT_YOURS",
    );
    expect(await change(id, { paused: true }, BOB)).toMatchObject({
      paused: true,
      isMine: false,
      standing: "PAUSED",
      madeBy: ANN,
    });
    await post("@fleet hi");
    expect(to.got).toHaveLength(0);
    // It leads to Ann's machine, so only Ann lets it go on.
    expect(await failure(change(id, { paused: false }, BOB))).toBe("NOT_YOURS");
    await change(id, { paused: false });
    await post("@fleet hi");
    expect(to.got).toHaveLength(1);
    expect(await ask("powerChatDeleteOutgoingWebhook", BOB, call)).toBe(true);
    await post("@fleet hi");
    expect(to.got).toHaveLength(1);
    const db = await current.api.outgoing["deps"].db();
    for (const table of [
      "outgoing_webhooks",
      "outgoing_deliveries",
      "outgoing_talks",
    ] as const) {
      expect(await db.selectFrom(table).selectAll().execute()).toEqual([]);
    }
  });

  it("isn't made by an administrator who only says who they are", async () => {
    const { make, world, input, ask } = await setUp();
    // Where only guests manage, they may, but anyone could say their id.
    let chat = world.chats.get("team")!;
    for (const action of [
      actions.assignRole({ memberId: GUEST, roleId: "admin" }),
      actions.unassignRole({ memberId: ANN, roleId: "admin" }),
      actions.unassignRole({ memberId: BOB, roleId: "admin" }),
    ]) {
      chat = reducer(chat, action);
    }
    world.chats.set("team", chat);
    const call = { serverId: "team", userId: GUEST };
    expect(
      await ask("powerChatOutgoingWebhooks", undefined, call),
    ).toMatchObject({ webhooks: [] });
    expect(
      await failure(
        ask("powerChatCreateOutgoingWebhook", undefined, { ...call, input }),
      ),
    ).toBe("SIGN_IN_REQUIRED");
    expect(await failure(make({}, ANN))).toBe("FORBIDDEN");
  });

  it("is for administrators of its chat", async () => {
    const { make, ask, input } = await setUp();
    const { id } = await make();
    for (const [name, args] of [
      ["powerChatOutgoingWebhooks", {}],
      ["powerChatOutgoingDeliveries", { webhookId: id }],
      ["powerChatCreateOutgoingWebhook", { input }],
      ["powerChatUpdateOutgoingWebhook", { webhookId: id, input: {} }],
      ["powerChatDeleteOutgoingWebhook", { webhookId: id }],
      ["powerChatTestOutgoingWebhook", { webhookId: id }],
    ] as const) {
      const team = { serverId: "team", ...args };
      for (const who of [CLEO, DAN]) {
        for (const userId of [who, ANN]) {
          expect(await failure(ask(name, who, { ...team, userId })), name).toBe(
            "FORBIDDEN",
          );
        }
      }
      expect(
        await failure(ask(name, undefined, { ...team, userId: ANN })),
        name,
      ).not.toBeNull();
      if (!("webhookId" in args)) continue;
      expect(
        await failure(
          ask(name, ANN, { ...team, serverId: "others", userId: ANN }),
        ),
        name,
      ).toBe("WEBHOOK_NOT_FOUND");
    }
  });

  it.each([
    ["is banned", (w: World) => w.world.banned.add(ANN)],
    [
      "isn't an administrator any more",
      (w: World) =>
        w.world.chats.set(
          "team",
          reducer(
            w.world.chats.get("team")!,
            actions.unassignRole({ memberId: ANN, roleId: "admin" }),
          ),
        ),
    ],
    [
      "left",
      (w: World) =>
        w.world.chats.set(
          "team",
          reducer(
            w.world.chats.get("team")!,
            actions.removeMember({ id: ANN }),
          ),
        ),
    ],
  ])("falls silent when its owner %s", async (_why, lose) => {
    const world = await setUp();
    const { make, post, to, answer, ask, messages } = world;
    await make({ who: "EVERYONE" });
    await post("@fleet hi", { as: CLEO });
    const { answerUrl } = to.bodies()[0];
    expect((await answer(answerUrl)).status).toBe(200);
    const before = messages().length;
    lose(world);
    world.current.api.door.forget("team");
    await post("@fleet hi", { as: CLEO });
    expect(to.got).toHaveLength(1);
    expect((await answer(answerUrl)).status).toBe(403);
    expect(messages()).toHaveLength(before + 1);
    const here = { serverId: "team", viewerId: CLEO };
    expect(
      await ask("powerChatOutgoingHere", CLEO, {
        ...here,
        channelId: world.general,
      }),
    ).toEqual([]);
  });
});
type World = Awaited<ReturnType<typeof setUp>>;

describe("what people see of it", () => {
  it("is who listens in a channel that they see", async () => {
    const { make, change, ask, general, to } = await setUp();
    const { id } = await make({
      channelIds: [general, `${general}-ops`],
      who: "CHOSEN",
      people: [CLEO],
    });
    const here = (viewer: string, channelId = general, signedIn = true) =>
      ask("powerChatOutgoingHere", signedIn ? viewer : undefined, {
        serverId: "team",
        viewerId: viewer,
        channelId,
      });
    expect(await here(CLEO)).toEqual([
      {
        ...{ id, name: "The fleet", color: null, picture: null },
        ...{ word: "fleet", host: to.host },
        ...{ who: "CHOSEN", mayUse: true, ownerName: "Ann" },
      },
    ]);
    expect(await here(BOB)).toMatchObject([{ mayUse: false }]);
    expect(await here(GUEST, general, false)).toMatchObject([
      { mayUse: false },
    ]);
    expect(await failure(here(CLEO, `${general}-ops`))).not.toBeNull();
    expect(await here(BOB, `${general}-ops`)).toHaveLength(1);
    expect(await here(BOB, `${general}-2`)).toEqual([]);
    await change(id, { paused: true });
    expect(await here(CLEO)).toEqual([]);
  });

  it("is never the address or a secret, not in a log or an error either", async () => {
    const logged: unknown[] = [];
    for (const way of ["log", "warn", "error", "info", "debug"] as const) {
      vi.spyOn(console, way).mockImplementation((...all: unknown[]) => {
        logged.push(...all);
      });
    }
    const world = await setUp();
    const { make, change, ask, post, to, deliveries, messages, later } = world;
    const told: unknown[] = [];
    const made = await make();
    told.push(made);
    to.answers.push("never", 500, { to: "http://127.0.0.1/x" }, 418);
    for (let i = 0; i < 3; i++) await post("@fleet hi");
    await later(21_000);
    told.push(await deliveries(made.id));
    const call = { serverId: "team", userId: ANN, webhookId: made.id };
    to.answers.push(500);
    told.push(await ask("powerChatTestOutgoingWebhook", ANN, call));
    told.push(await ask("powerChatOutgoingWebhooks", ANN, call));
    told.push(await change(made.id, { name: "Fleet two" }));
    for (const address of [
      `http://user:pass@${to.host}${PATH}`,
      `http://10.0.0.1${PATH}`,
      `ftp://${to.host}${PATH}`,
      `nonsense ${PATH}`,
    ]) {
      await change(made.id, { address }).catch((error: Error) =>
        told.push(error.message, JSON.stringify(error)),
      );
    }
    // Nor in the table as it is.
    const db = await world.db();
    for (const table of ["outgoing_webhooks", "outgoing_deliveries"] as const) {
      told.push(await db.selectFrom(table).selectAll().execute());
    }
    told.push(messages());
    const all = JSON.stringify([told, logged.map(String)]);
    for (const hidden of [
      "token-nobody-may-see",
      SECRET,
      "/answers/",
      "secret words",
    ]) {
      expect(all).not.toContain(hidden);
    }
    // Each of the four addresses was refused.
    expect(told).toHaveLength(16);
  });

  it("is the name and picture of its answers, for every member", async () => {
    const { make, ask, current } = await setUp();
    const { id } = await make();
    vi.spyOn(current.api.webhooks, "faces").mockResolvedValue([]);
    const args = { serverId: "team", viewerId: CLEO };
    expect(await ask("powerChatWebhookFaces", CLEO, args)).toEqual([
      { id: `webhook:${id}`, name: "The fleet", color: null, picture: null },
    ]);
  });
});

describe("the settings", () => {
  it("refuse a word that means someone, and what isn't a word", async () => {
    const { make } = await setUp();
    for (const [word, code] of [
      ["f", "INVALID_WORD"],
      ["two words", "INVALID_WORD"],
      ["ä".repeat(3), "INVALID_WORD"],
      ["x".repeat(25), "INVALID_WORD"],
      ["everyone", "WORD_TAKEN"],
      ["HERE", "WORD_TAKEN"],
      ["cleo", "WORD_TAKEN"],
      ["admin", "WORD_TAKEN"],
    ]) {
      expect([word, await failure(make({ word }))]).toEqual([word, code]);
    }
    expect(await make({ word: "@Fleet-1" })).toMatchObject({ word: "fleet-1" });
    expect(await failure(make({ word: "FLEET-1" }))).toBe("WORD_TAKEN");
  });

  it("refuse voice rooms, other chats' channels, and none", async () => {
    const { make, general } = await setUp();
    for (const channelIds of [
      [],
      [`${general}-v`],
      [general, `${general}-others`],
    ]) {
      expect(await failure(make({ channelIds }))).toBe("INVALID_CHANNEL");
    }
    const all = [general, `${general}-ops`];
    expect(await make({ channelIds: all })).toMatchObject({ channelIds: all });
  });

  it("allow ten in a chat", async () => {
    const { make } = await setUp();
    for (let i = 0; i < 10; i++) await make({ word: `fleet-${i}` });
    expect(await failure(make())).toBe("TOO_MANY_WEBHOOKS");
  });

  it("aren't there without a place for secrets, and say so", async () => {
    const world = await setUp();
    await world.make();
    world.current.api = world.start(false);
    expect(
      await world.ask("powerChatOutgoingWebhooks", ANN, {
        serverId: "team",
        userId: ANN,
      }),
    ).toMatchObject({
      available: false,
      whyNot: OUTGOING_NEEDS_KEY,
    });
    expect(await failure(world.make({ word: "two" }))).toBe("OUTGOING_OFF");
    await world.post("@fleet hi");
    expect(world.to.got).toHaveLength(0);
  });

  it("test it without a word in the chat", async () => {
    const { make, ask, to, messages, deliveries, change } = await setUp();
    const { id } = await make();
    const call = { serverId: "team", userId: ANN, webhookId: id };
    const test = () => ask("powerChatTestOutgoingWebhook", ANN, call);
    expect(await test()).toMatchObject({
      result: "SENT",
      status: 202,
      tries: 1,
    });
    expect(to.bodies()[0]).toMatchObject({
      event: "test",
      text: "A test from Power Chat",
      answerUrl: null,
    });
    to.answers.push(503);
    expect(await test()).toMatchObject({
      result: "FAILED",
      reason: "The service answered 503.",
    });
    await change(id, { paused: true });
    expect(await test()).toMatchObject({
      result: "FAILED",
      reason: "This webhook is paused.",
      tries: 0,
    });
    expect(to.got).toHaveLength(2);
    expect(await deliveries(id)).toHaveLength(3);
    expect(messages()).toHaveLength(0);
  });
});

describe("a message that doesn't arrive", () => {
  it("is sent again with the same id, and then says so once", async () => {
    const { make, post, to, later, deliveries, messages } = await setUp();
    const { id } = await make();
    to.answers.push(503, "never", 429, 500);
    const message = await post("@fleet hi");
    await later(19_000);
    expect(to.got).toHaveLength(1);
    await later(2_000);
    expect(to.got).toHaveLength(2);
    await later(121_000);
    expect(to.got).toHaveLength(3);
    expect(await deliveries(id)).toMatchObject([
      { result: "WAITING", status: 429, tries: 3 },
    ]);
    expect(messages()).toHaveLength(1);
    await later(601_000);
    expect(to.got).toHaveLength(4);
    const ids = to.got.map(({ headers }) => headers["x-powerchat-delivery"]);
    expect(new Set(ids).size).toBe(1);
    expect(new Set(to.got.map(({ raw }) => raw.toString())).size).toBe(1);
    expect(await deliveries(id)).toMatchObject([
      {
        result: "FAILED",
        status: 500,
        tries: 4,
        reason: "The service answered 500.",
      },
    ]);
    expect(messages()[1]).toMatchObject({
      authorId: `webhook:${id}`,
      replyToId: message.id,
      content: "This didn't arrive: the service answered 500.",
    });
    await later(3_600_000);
    expect(to.got).toHaveLength(4);
    expect(messages()).toHaveLength(2);
    // A reply to that isn't for the service.
    await post("Oh no", { replyToId: messages()[1].id });
    expect(to.got).toHaveLength(4);
  });

  it("fails at once when trying again is no use, and follows no redirect", async () => {
    const { make, post, to, later, messages } = await setUp();
    await make();
    to.answers.push(404, { to: `http://${to.host}/other` });
    await post("@fleet one");
    await post("@fleet two");
    await later(3_600_000);
    expect(to.got).toHaveLength(2);
    expect(messages().filter(({ replyToId }) => replyToId)).toMatchObject([
      { content: "This didn't arrive: the service answered 404." },
      {
        content:
          "This didn't arrive: the service sent it on to another address, which isn't followed.",
      },
    ]);
  });

  it("goes out once more after a restart, and by one server only", async () => {
    const world = await setUp();
    const { make, post, to, later, current, start, db } = world;
    await make();
    to.answers.push(503);
    await post("@fleet hi");
    await current.api.outgoing.stop();
    current.api = start();
    const other = start();
    await later(21_000);
    await other.outgoing.sendDue();
    await other.outgoing.settled();
    expect(to.got).toHaveLength(2);
    // Two that look in the same moment.
    to.answers.push(503);
    await post("@fleet again");
    expect(to.got).toHaveLength(3);
    const now = Date.now() + 21_000;
    vi.spyOn(Date, "now").mockReturnValue(now);
    await Promise.all([
      current.api.outgoing.sendDue(),
      other.outgoing.sendDue(),
    ]);
    await current.api.outgoing.settled();
    await other.outgoing.settled();
    expect(to.got).toHaveLength(4);
    // One that stopped in the middle of a try: due again when that is over.
    to.answers.push(503);
    await post("@fleet third");
    const table = await db();
    await table
      .updateTable("outgoing_deliveries")
      .set({ next_at: new Date(now + 60_000).toISOString() })
      .where("result", "=", "WAITING")
      .execute();
    await current.api.outgoing.sendDue();
    await current.api.outgoing.settled();
    expect(to.got).toHaveLength(5);
    vi.spyOn(Date, "now").mockReturnValue(now + 61_000);
    await current.api.outgoing.sendDue();
    await current.api.outgoing.settled();
    expect(to.got).toHaveLength(6);
    const ids = to.got.map(({ headers }) => headers["x-powerchat-delivery"]);
    expect(new Set(ids).size).toBe(3);
  });

  it("never goes out later than 15 minutes after the message", async () => {
    const { make, post, to, later, messages, deliveries } = await setUp();
    const { id } = await make();
    to.answers.push(503);
    await post("@fleet hi");
    await later(16 * 60_000);
    expect(to.got).toHaveLength(1);
    expect(await deliveries(id)).toMatchObject([{ result: "FAILED" }]);
    expect(messages().at(-1)?.content).toBe(
      "This didn't arrive: the service answered 503.",
    );
  });

  it.each([
    [
      "the message is deleted",
      (w: World, _id: string, messageId: string) =>
        w.ask("powerChatDelete", ANN, {
          serverId: "team",
          messageId,
          actorId: ANN,
        }),
    ],
    [
      "the webhook is paused",
      (w: World, id: string) => w.change(id, { paused: true }),
    ],
    [
      "its author may not use it any more",
      (w: World, id: string) => w.change(id, { people: [] }),
    ],
    [
      "its channel is taken away",
      (w: World, id: string) =>
        w.change(id, { channelIds: [`${w.general}-2`] }),
    ],
    [
      "its author is banned",
      (w: World) => {
        w.world.banned.add(CLEO);
        w.current.api.door.forget("team");
        return Promise.resolve();
      },
    ],
  ])("isn't sent again when %s meanwhile", async (_what, happens) => {
    const world = await setUp();
    const { make, post, to, later, deliveries, messages } = world;
    const { id } = await make({ who: "CHOSEN", people: [CLEO] });
    to.answers.push(503);
    const message = await post("@fleet hi", { as: CLEO });
    vi.spyOn(world.current.api.bots, "heard");
    Object.assign(world.current.api, {
      forgetPreviewsOf: () => Promise.resolve(),
    });
    Object.defineProperty(world.current.api, "pins", {
      value: { remove: () => Promise.resolve() },
    });
    Object.assign(world.current.api.bots, {
      messageGone: () => Promise.resolve(),
    });
    await happens(world, id, message.id);
    await later(3_600_000 / 6);
    expect(to.got).toHaveLength(1);
    expect(await deliveries(id)).toMatchObject([
      { result: "FAILED", tries: 2 },
    ]);
    expect(messages()).toHaveLength(1);
  });

  it("has a limit for each person and says so once a minute", async () => {
    const { make, post, to, messages } = await setUp();
    await make({ who: "EVERYONE" });
    for (let i = 0; i < 13; i++) await post(`@fleet ${i}`);
    expect(to.got).toHaveLength(10);
    const notes = messages().filter(({ replyToId }) => replyToId);
    expect(notes).toHaveLength(1);
    expect(notes[0].content).toContain("one person can send 10 messages");
    await post("@fleet hi", { as: CLEO });
    expect(to.got).toHaveLength(11);
  });

  it("has a limit for each webhook", async () => {
    const { make, post, to, messages } = await setUp({ policy: "OPEN" });
    await make({ who: "EVERYONE" });
    const people = [ANN, BOB, CLEO, GUEST];
    for (let i = 0; i < 34; i++) {
      await post(`@fleet ${i}`, { as: people[i % 4], signedIn: false });
    }
    expect(to.got).toHaveLength(30);
    expect(messages().filter(({ replyToId }) => replyToId)).toHaveLength(1);
  });
});

describe("an answer", () => {
  it("can't be sent by a changed address, for another message, or too late", async () => {
    const { make, post, to, answer, messages, later } = await setUp();
    await make();
    const one = await post("@fleet one");
    const two = await post("@fleet two");
    const [url, other] = to.bodies().map(({ answerUrl }) => answerUrl);
    const token = url.split("/answers/")[1];
    const statusOf = async (changed: string) =>
      (await answer(`/answers/${changed}`)).status;
    for (let at = 0; at < token.length; at++) {
      for (const letter of [token[at] === "a" ? "b" : "a", "0", "A"]) {
        if (letter === token[at]) continue;
        const changed = token.slice(0, at) + letter + token.slice(at + 1);
        expect([changed, await statusOf(changed)]).toEqual([changed, 404]);
      }
    }
    expect(await statusOf(token.replace(one.id, two.id))).toBe(404);
    expect(await statusOf(`${token}x`)).toBe(404);
    expect(messages()).toHaveLength(2);
    expect((await answer(url)).status).toBe(200);
    expect((await answer(other, "Two")).status).toBe(200);
    expect(messages().slice(2)).toMatchObject([
      { replyToId: one.id, content: "Done." },
      { replyToId: two.id, content: "Two" },
    ]);
    await later(7 * 24 * 60 * 60_000 + 60_000);
    expect(await answer(url)).toMatchObject({ status: 403 });
    expect(messages()).toHaveLength(4);
  });

  it("is taken 30 times", async () => {
    const { make, post, to, answer, messages } = await setUp();
    await make();
    await post("@fleet one");
    const { answerUrl } = to.bodies()[0];
    for (let i = 0; i < 30; i++) {
      expect((await answer(answerUrl, `${i}`)).status).toBe(200);
    }
    expect((await answer(answerUrl, "31")).status).toBe(403);
    expect(messages()).toHaveLength(31);
  });

  it("notifies nobody by a name, and wakes neither a bot nor a webhook", async () => {
    const world = await setUp();
    const { make, post, to, answer, messages } = world;
    const { id } = await make({ who: "EVERYONE" });
    await post("@fleet one");
    const heard = world.world.heardByBots.mock.calls.length;
    const body = JSON.stringify({ text: "@fleet go on, @Cleo and @everyone" });
    const { status } = await answer(to.bodies()[0].answerUrl, body);
    expect(status).toBe(200);
    await world.current.api.outgoing.settled();
    expect(to.got).toHaveLength(1);
    expect(world.world.heardByBots).toHaveBeenCalledTimes(heard);
    const { content, authorId } = messages().at(-1)!;
    expect(authorId).toBe(`webhook:${id}`);
    expect(content).not.toMatch(/@Cleo|@everyone/);
  });

  it("is refused once the message, the channel or the switch is gone", async () => {
    const world = await setUp();
    const { make, post, to, answer, change, messages, general } = world;
    const { id } = await make();
    await post("@fleet one");
    const { answerUrl } = to.bodies()[0];
    const refused = async () => {
      const { status, body } = await answer(answerUrl);
      expect(status).toBe(403);
      return (JSON.parse(body as string) as { message: string }).message;
    };
    await change(id, { answers: false });
    expect(await refused()).toMatch(/switched off/);
    await change(id, { answers: true, paused: true });
    expect(await refused()).toMatch(/paused/);
    await change(id, { paused: false, channelIds: [`${general}-2`] });
    expect(await refused()).toMatch(/channel/);
    await change(id, { channelIds: [general] });
    const large = await answer(answerUrl, "x".repeat(256 * 1024 + 1));
    expect(large.status).toBe(413);
    // Deleted in its bucket, as people do it.
    const [bucketId] = [...world.documents.keys()];
    const deleted = MessageBucket.actions.deleteMessage({
      id: messages()[0].id,
      deletedAt: joinedAt,
    });
    const found = (await world.current.api.findMessage(messages()[0].id))!;
    await world.writer.execute(bucketId, "main", [deleted] as never);
    vi.spyOn(world.current.api, "findMessage").mockResolvedValue({
      ...found,
      deleted: true,
    });
    expect(await refused()).toMatch(/deleted/);
    expect(messages()).toHaveLength(1);
  });

  it("has no address when switched off, or when the server doesn't know its own", async () => {
    const { make, post, to, change, ask } = await setUp({
      baseUrl: "http://localhost:4001/api/@froid1911/power-chat",
    });
    const { id } = await make();
    const seen = () =>
      ask("powerChatOutgoingWebhooks", ANN, { serverId: "team", userId: ANN });
    expect(await seen()).toMatchObject({ hasPublicAddress: false });
    await post("@fleet one");
    expect(to.bodies()[0]).toMatchObject({
      answerUrl: null,
      message: { url: null },
    });
    // Said by whoever runs it, for a service on the same machine.
    vi.stubEnv("PUBLIC_URL", "http://localhost:4001");
    expect(await seen()).toMatchObject({ hasPublicAddress: true });
    await post("@fleet two");
    expect(to.bodies()[1].answerUrl).toMatch(/^http:\/\/localhost:4001\//);
    await change(id, { answers: false });
    await post("@fleet three");
    expect(to.bodies()[2].answerUrl).toBeNull();
  });
});

describe("the address for answers", () => {
  // t3code breaks up every @ in what it writes into an AI's instructions.
  it("has no @, though the package's name does", async () => {
    const { make, post, to } = await setUp();
    await make();
    await post("@fleet hi");
    const { answerUrl } = to.bodies()[0] as { answerUrl: string };
    expect(answerUrl).toMatch(
      /^https:\/\/chat\.example\/api\/%40froid1911\/power-chat\/answers\/[\w.-]+$/,
    );
  });
});

describe("posting", () => {
  it("works when all of this is broken", async () => {
    const world = await setUp();
    const warned = vi.spyOn(console, "warn").mockReturnValue();
    await world.make();
    const broken = {
      createNamespace: () => Promise.reject(new Error("no database")),
    };
    world.current.api = world.start(true, broken as never);
    const { id } = await world.post("@fleet hi");
    expect(world.messages()).toMatchObject([{ id, content: "@fleet hi" }]);
    expect(world.to.got).toHaveLength(0);
    expect(warned).toHaveBeenCalledWith(expect.stringContaining("no database"));
    // Looked for every few seconds, and complained about once.
    warned.mockClear();
    for (let i = 0; i < 3; i++) await world.current.api.outgoing.sendDue();
    expect(warned).toHaveBeenCalledOnce();
  });

  it("doesn't wait for a service", async () => {
    const world = await setUp();
    await world.make();
    const { api } = world.current;
    let done = false;
    const send = vi
      .spyOn(api.outgoing as unknown as { take(): Promise<void> }, "take")
      .mockImplementation(async () => {
        await new Promise((resolve) => setTimeout(resolve, 200));
        done = true;
      });
    await world.ask("powerChatPost", ANN, {
      serverId: "team",
      channelId: world.general,
      content: "@fleet hi",
      authorId: ANN,
      authorName: "Ann",
    });
    expect(send).toHaveBeenCalledOnce();
    expect(done).toBe(false);
  });
});
