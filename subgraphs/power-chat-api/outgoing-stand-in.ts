/**
 * A chat with the whole API around it, and a service on this computer that
 * its outgoing webhooks lead to. For tests.
 */
import type { Context } from "@powerhousedao/reactor-api";
import type { IWebhookScope } from "@powerhousedao/shared/processors";
import type { Action, PHDocument } from "document-model";
import { compileSubgraph, createSubgraphEntryBuilders } from "document-model";
import type { GraphQLResolveInfo } from "graphql";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, expect, vi } from "vitest";
import { ChatServer } from "../../document-models/chat-server/index.js";
import { MessageBucket } from "../../document-models/message-bucket/index.js";
import { up } from "../../processors/message-index/migrations.js";
import { MessageIndex } from "../../processors/message-index/processor.js";
import type { DB } from "../../processors/message-index/schema.js";
import { setServerWriter } from "../../processors/message-index/server-writer.js";
import { KeyBox } from "./bot-ai/index.js";
import type { BotDeps } from "./bots/index.js";
import { standInApps } from "./bots/stand-in-apps.js";
import { cache } from "./core/cache.js";
import { PowerChatApiSubgraph } from "./stand-in-api.js";
import { Door } from "./moderation.js";
import type { OrderBody } from "./outgoing-bodies.js";
import { OUTGOING_NAMESPACE, type OutgoingDB } from "./outgoing-store.js";
import {
  PROFILES_NAMESPACE,
  type ProfilesDB,
  setUpProfiles,
} from "./profile-store.js";
import { Power, testDb } from "./stand-in-db.js";

const { actions, reducer, utils } = ChatServer;
const wallet = (digit: string) => "0x" + digit.repeat(40);
export const [ANN, BOB, CLEO, DAN] = ["a", "b", "c", "d"].map(wallet);
export const GUEST = "guest-12345678";
export const joinedAt = "2026-12-22T10:00:00.000Z";
export const SECRET = "a secret of theirs";
export const PATH = "/hooks/token-nobody-may-see";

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

export const compiled = compileSubgraph<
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

/** What the service reads in a delivery. Every order here can be answered. */
export type Body = OrderBody & { answerUrl: string };
type Got = { url: string; headers: IncomingHttpHeaders; raw: Buffer };

/** A service on this computer that answers as it is told. */
export async function service() {
  const got: Got[] = [];
  type Answer = number | "never" | { to: string };
  /** For the next ones, in their order. One that is awaited is late. */
  const answers: Array<Answer | Promise<Answer>> = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    const reply = async () => {
      const answer = await (answers.shift() ?? 202);
      if (answer === "never") request.socket.destroy();
      else if (typeof answer === "number") {
        response.writeHead(answer).end("the service's own secret words");
      } else response.writeHead(302, { location: answer.to }).end();
    };
    request.on("end", () => {
      got.push({
        url: request.url ?? "",
        headers: request.headers,
        raw: Buffer.concat(chunks),
      });
      void reply();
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

/** What the bots ask of the rest of the chat, where a test has some. */
const FOR_BOTS = {
  book: { known: () => Promise.resolve(new Map()) },
  isArchived: () => Promise.resolve(true),
  findDirect: () => Promise.resolve(null),
};

let worlds = 0;
export async function setUp({
  policy = "DOCUMENT_PERMISSIONS",
  baseUrl = "https://chat.example/api/@froid1911/power-chat",
  botAi,
  hooks,
}: {
  policy?: string;
  baseUrl?: string;
  /** What bots think with. Without it, the chat has none. */
  botAi?: BotDeps["ai"];
  /** Through which services write into channels. Without it, none does. */
  hooks?: IWebhookScope;
} = {}) {
  // A server of its own, on which nobody has written anything yet.
  cache().allowances = undefined;
  const to = await service();
  vi.stubEnv("POWER_CHAT_WEBHOOK_HOSTS", to.host);
  const general = `general-${++worlds}`;
  const { store, close } = await testDb();
  cleanUp.push(close);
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
    execute: vi.fn((id: string, _branch: string, list: Action[]) => {
      return world.power.write(() => {
        const chat = world.chats.get(id);
        if (chat) {
          const next = list.reduce(
            (doc, action) => reducer(doc, action as never),
            chat,
          );
          const error = next.operations.global.at(-1)?.error;
          if (!error) world.chats.set(id, next);
          const kind = error ? "rejected" : "applied";
          const actions = [{ kind, message: error }];
          return done({ status: "READ_READY", result: { actions } });
        }
        let doc = documents.get(id);
        if (!doc) throw new Error(`Document not found: ${id}`);
        const outcomes = list.map((action) => {
          doc = MessageBucket.reducer(doc as never, action);
          const error = doc.operations.global.at(-1)?.error;
          return { kind: error ? "rejected" : "applied", message: error };
        });
        documents.set(id, doc);
        return done({ status: "READ_READY", result: { actions: outcomes } });
      });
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
    /** Whether a message is for a bot: for none, unless a test has some. */
    askedOfBots: vi.fn<() => Promise<never[]>>(() => Promise.resolve([])),
    /** What the newest server runs on. */
    power: new Power(),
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
  const start = async (
    box = true,
    relationalDb = store,
    power = new Power(),
  ) => {
    world.power = power;
    const api = Object.create(
      PowerChatApiSubgraph.prototype,
    ) as PowerChatApiSubgraph;
    for (const [key, value] of Object.entries({
      authorizationService: {
        config: { policy, admins: [] },
        canRead: () => Promise.resolve(true),
      },
      relationalDb: power.on(relationalDb),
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
      serviceBotsPath: "/bots/v1",
      ...(botAi
        ? { botAi, otherApps: standInApps().deps, ...FOR_BOTS }
        : {
            bots: {
              meant: world.askedOfBots,
              namesIn: () => Promise.resolve([]),
              faces: () => Promise.resolve([]),
              messageGone: () => Promise.resolve(),
              isOn: false,
              triggers: { listenersTo: () => Promise.resolve([]) },
            },
          }),
    })) {
      Object.defineProperty(api, key, { value, writable: true });
    }
    const keys = box
      ? KeyBox.from({ PH_WORKFLOWS_SECRETS_MASTER_KEY: "ab".repeat(32) })
      : null;
    if (hooks) await api.webhooks.start(hooks);
    api.outgoing.start(keys);
    if (hooks) await api.outgoing.addresses.start(hooks);
    if (botAi) await api.bots.start(keys).catch(() => undefined);
    if (hooks) api.gathering.start();
    await api.hearing.start();
    cleanUp.push(() => stop(api));
    return api;
  };
  const settled = async (api = current.api) => {
    const { hearing, outgoing, bots } = api;
    if (hooks) await api.gathering.settled();
    await hearing.settled();
    await outgoing.settled();
    if (botAi) await bots.settled();
  };
  const stop = async (api: PowerChatApiSubgraph) => {
    if (hooks) {
      await api.webhooks.stop();
      await api.gathering.stop();
    }
    await api.hearing.stop();
    await api.outgoing.stop();
    if (botAi) await api.bots.stop();
  };
  const current = { api: await start() };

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
      id?: string;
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
    await settled();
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
  const answer = (
    url: string,
    text = "Done.",
    headers: Record<string, string> = {},
    wait = false,
  ) =>
    current.api.outgoing.answer(url.split("/answers/")[1], {
      raw: Buffer.from(text),
      headers,
      wait,
    });
  /** Stops the server where its power went off, and starts it again. */
  const restart = async (power?: Power, isCold = false) => {
    await settled();
    await stop(current.api);
    // The index of this chat stays empty: from here on, only the documents
    // know of a message, as when the index lags.
    if (isCold) {
      cache().recent.clear();
      cache().open.clear();
    }
    current.api = await start(true, store, power);
    await settled();
  };
  /** The clock goes on by so much, and the server looks what is due. */
  let clock = 0;
  const later = async (ms: number) => {
    clock += ms;
    const real = performance.timeOrigin + performance.now();
    vi.spyOn(Date, "now").mockReturnValue(Math.round(real) + clock);
    if (hooks) await current.api.gathering.look();
    await current.api.hearing.look();
    await current.api.hearing.settled();
    await current.api.outgoing.sendDue();
    await settled();
  };
  return {
    ...{ to, general, store, world, documents, writer, current, start },
    ...{ ask, input, make, change, post, messages, db, deliveries },
    ...{ answer, later, restart, settled },
  };
}

export const failure = async (task: Promise<unknown>) => {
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

export type World = Awaited<ReturnType<typeof setUp>>;
