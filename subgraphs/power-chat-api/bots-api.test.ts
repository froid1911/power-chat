import { createHash, generateKeyPairSync, sign } from "node:crypto";
import type { Context } from "@powerhousedao/reactor-api";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import type { PHDocument } from "document-model";
import { compileSubgraph, createSubgraphEntryBuilders } from "document-model";
import type { GraphQLResolveInfo } from "graphql";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import { ChatServer } from "../../document-models/chat-server/index.js";
import { Conversation } from "../../document-models/conversation/index.js";
import { MessageBucket } from "../../document-models/message-bucket/index.js";
import { signChange } from "../../editors/power-chat/lib/signing.js";
import { up } from "../../processors/message-index/migrations.js";
import { MessageIndex } from "../../processors/message-index/processor.js";
import type { DB } from "../../processors/message-index/schema.js";
import {
  type ServerAttachments,
  setServerAttachments,
} from "../../processors/message-index/server-attachments.js";
import {
  serverWriter,
  setServerWriter,
} from "../../processors/message-index/server-writer.js";
import { KeyBox } from "./bot-ai/index.js";
import { ASSISTANTS, type ChangeCtx } from "./bots/assistants.js";
import { BOT_MESSAGE } from "./bots/engine.js";
import { said, SETTINGS } from "./bots/stand-in.js";
import { standInApps } from "./bots/stand-in-apps.js";
import type { BotDeps, By } from "./bots/index.js";
import type { Task } from "./bots/kinds.js";
import { pageOf, searchOf } from "./bots/reading.js";
import { type ChatEvent, subscribe } from "./bus.js";
import { CONVERSATION_TYPE } from "./conversations.js";
import { cache } from "./core/cache.js";
import { PowerChatApiSubgraph } from "./stand-in-api.js";
import { administrators, Door } from "./moderation.js";
import {
  PROFILES_NAMESPACE,
  type ProfilesDB,
  setUpProfiles,
} from "./profile-store.js";

const { actions, reducer, utils } = ChatServer;
const wallet = (digit: string) => "0x" + digit.repeat(40);
const [ANN, BOB, CLEO, DAN] = ["a", "b", "c", "d"].map(wallet);
const joinedAt = "2026-12-22T10:00:00.000Z";

/**
 * Ann is the administrator, Bob may manage the server, Cleo is a member, Dan
 * isn't. Only Ann and Bob see #ops.
 */
const chatOf = (name: string) =>
  [
    actions.addRole({
      id: "admin",
      name: "Admin",
      color: "#ffffff",
      permissions: ["ADMINISTRATOR"],
      hoist: true,
    }),
    actions.addRole({
      id: "mod",
      name: "Mod",
      color: "#ffffff",
      permissions: ["MANAGE_SERVER", "MANAGE_ROLES", "MANAGE_CHANNELS"],
      hoist: true,
    }),
    actions.addMember({ id: ANN, name: "Ann", joinedAt }),
    actions.addMember({ id: BOB, name: "Bob", joinedAt }),
    actions.addMember({ id: CLEO, name: "Cleo", joinedAt }),
    actions.assignRole({ memberId: ANN, roleId: "admin" }),
    actions.assignRole({ memberId: BOB, roleId: "mod" }),
    actions.addChannel({
      id: `${name}-general`,
      name: "general",
      kind: "TEXT",
    }),
    actions.addChannel({ id: `${name}-ops`, name: "ops", kind: "TEXT" }),
    actions.setChannelPrivacy({ channelId: `${name}-ops`, private: true }),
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

const keys = {
  seal: (value: string) => Buffer.from(value).toString("base64"),
  open: (sealed: string) => Buffer.from(sealed, "base64").toString(),
};

const open: Array<{
  api: PowerChatApiSubgraph;
  store: ReturnType<typeof createTestRelationalDb>;
}> = [];
afterEach(async () => {
  for (const { api, store } of open.splice(0)) {
    await api.hearing.stop();
    await api.bots.stop();
    // Each database takes much memory.
    await store.destroy();
  }
});

let worlds = 0;
/** The API over real documents in memory, with an AI that is made up. */
async function setUp(policy = "DOCUMENT_PERMISSIONS") {
  const team = `team${++worlds}`;
  const others = `others${worlds}`;
  const store = createTestRelationalDb();
  const raw = await store.createNamespace<DB>(MessageIndex.getNamespace("x"));
  await up(raw);
  const profiles = await store.createNamespace<ProfilesDB>(PROFILES_NAMESPACE);
  await setUpProfiles(profiles);
  const documents = new Map<string, PHDocument>([
    [team, chatOf(team)],
    [others, chatOf(others)],
  ]);
  const jobs: unknown[] = [];
  const models = [ChatServer, Conversation, MessageBucket] as const;
  const run = (id: string, list: never[]) => {
    let doc = documents.get(id);
    if (!doc) throw new Error(`Document not found: ${id}`);
    const outcomes = list.map((action) => {
      const model = models.find((m) => m.utils.isDocumentOfType(doc as never));
      if (!model) throw new Error("no model");
      doc = (model.reducer as (d: unknown, a: unknown) => PHDocument)(
        doc,
        action,
      );
      const error = doc.operations.global.at(-1)?.error;
      return { kind: error ? "rejected" : "applied", message: error };
    });
    documents.set(id, doc);
    return { status: "READ_READY", result: { actions: outcomes } };
  };
  const queued = (job: unknown) => ({
    id: String(jobs.push(job) - 1),
    status: "PENDING",
  });
  setServerWriter({
    execute: (id: string, _: string, list: never[]) =>
      Promise.resolve(queued(run(id, list))),
    createInDrive: (_: string, document: PHDocument) => {
      documents.set(document.header.id, document);
      const job = { status: "READ_READY", result: { actions: [] } };
      const documentId = document.header.id;
      return Promise.resolve({ ...queued(job), documentId });
    },
  } as never);
  const read = {
    get: (id: string) => {
      const document = documents.get(id);
      return document
        ? Promise.resolve(document)
        : Promise.reject(new Error(`Document not found: ${id}`));
    },
    newDocument: (type: string) =>
      Promise.resolve(
        type === CONVERSATION_TYPE
          ? Conversation.utils.createDocument()
          : MessageBucket.utils.createDocument(),
      ),
    waitForJob: (id: string) => Promise.resolve(jobs[Number(id)]),
    getJobStatus: (id: string) => Promise.resolve(jobs[Number(id)]),
  };
  const settledJob = (job: unknown) => ({
    jobId: queued(job).id,
    written: Promise.resolve({ job }),
    readable: Promise.resolve({ job }),
  });
  const write = {
    execute: (id: string, _: string, list: never[]) =>
      Promise.resolve(settledJob(run(id, list))),
    create: (document: PHDocument) => {
      documents.set(document.header.id, document);
      const job = { status: "READ_READY", result: { actions: [] } };
      const documentId = document.header.id;
      return Promise.resolve({ ...settledJob(job), documentId });
    },
    upgradeDocument: () => Promise.resolve(),
  };
  const banned = new Set<string>();
  const world = {
    think: (() => Promise.resolve(said("Hello!"))) as BotDeps["ai"]["askBot"],
  };
  const notified = vi.fn();
  const apps = standInApps();
  const api = Object.create(
    PowerChatApiSubgraph.prototype,
  ) as PowerChatApiSubgraph;
  const none = () => Promise.resolve(false);
  for (const [key, value] of Object.entries({
    authorizationService: {
      config: { policy, admins: [] },
      canRead: () => Promise.resolve(true),
    },
    relationalDb: store,
    door: new Door(
      (id) =>
        Promise.resolve({
          banned: id === team ? banned : new Set<string>(),
          guests: true,
        }),
      0,
    ),
    lockouts: {
      bannedIn: () => Promise.resolve(undefined),
      bansAnyone: none,
      shutOut: none,
      shutOutWith: none,
      shutOutAmong: () => Promise.resolve(new Set()),
    },
    index: () => MessageIndex.query("x", store),
    serverDriveId: () => Promise.resolve("drive"),
    assertCanRead: () => Promise.resolve(),
    isArchived: () => Promise.resolve(true),
    archiveDriveId: () => Promise.resolve("archive"),
    mirrorChannel: () => Promise.resolve(),
    mirrorConversation: () => Promise.resolve(),
    untilListed: () => Promise.resolve(),
    findDirect: () => Promise.resolve(null),
    checkVoice: () => Promise.resolve(),
    upgradeServer: () => Promise.resolve(),
    catchingUp: { stored: () => undefined },
    clientsOf: () => ({ read }),
    otherApps: apps.deps,
    notifyOf: notified,
    book: { known: () => Promise.resolve(new Map()) },
    syncing: new Map(),
    profilesTended: new Map(),
    pins: { remove: () => Promise.resolve() },
    previews: {
      forget: () => Promise.resolve(),
      closedFor: () => Promise.resolve(() => false),
      of: (links: Map<string, string>) =>
        Promise.resolve(
          new Map([...links.keys()].map((link) => [link, { pending: true }])),
        ),
    },
    botAi: {
      askBot: (options) => world.think(options),
      checkKey: () =>
        Promise.resolve({
          ok: true,
          facts: {
            hint: "sk…",
            limitUsd: null,
            remainingUsd: null,
            expiresAt: null,
            keyPage: null,
          },
        }),
      listModels: () =>
        Promise.resolve([
          {
            id: "maker/model",
            name: "Model",
            company: "Maker",
            keepsNothing: true,
            readsPictures: false,
            readsPdfs: false,
            usesTools: true,
            contextTokens: null,
            inUsd: null,
            outUsd: null,
            perAnswerUsd: null,
            suggested: null,
            free: false,
          },
        ]),
      beginLogin: () => ({ url: "https://x", state: "s", verifier: "v" }),
      finishLogin: () => Promise.resolve({ ok: true, key: "k" }),
      makePicture: () => Promise.reject(new Error("no")),
    } satisfies BotDeps["ai"],
  })) {
    Object.defineProperty(api, key, { value, writable: true });
  }
  await api.bots.start(keys);
  await api.hearing.start();
  open.push({ api, store });

  const ask = async <T = unknown>(
    name: string,
    address: string | undefined,
    args: Record<string, unknown>,
    appKey?: string,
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
        user: address ? { address, appKey } : undefined,
        clients: { read, write },
      } as unknown as Context,
      info: {} as GraphQLResolveInfo,
      subgraph: api,
    })) as T;
  };
  const state = (id = team) =>
    (documents.get(id) as ReturnType<typeof chatOf>).state.global;
  const by: () => By = () => ({ serverId: team, state: state(), actor: ANN });
  const admin = { serverId: team, userId: ANN };
  const make = async (settings = {}) => {
    const input = { ...SETTINGS, ...settings };
    const { id } = await ask<{ id: string }>("powerChatSaveBot", ANN, {
      ...admin,
      ...input,
    });
    const botId = id;
    const provider = "OPENROUTER";
    const key = "sk-secret";
    await ask("powerChatSetBotKey", ANN, { ...admin, botId, provider, key });
    const model = "maker/model";
    await ask("powerChatSaveBot", ANN, { ...admin, botId, ...input, model });
    await ask("powerChatSetBotChannel", ANN, {
      ...admin,
      botId,
      channelId: `${team}-general`,
      listening: "MENTIONED",
      olderMessages: true,
    });
    return id;
  };
  const post = async (
    who: string | undefined,
    content: string,
    more: Record<string, unknown> = {},
  ) => {
    const message = await ask<{ id: string; content: string }>(
      "powerChatPost",
      who,
      {
        serverId: team,
        channelId: `${team}-general`,
        content,
        authorId: who,
        authorName: "x",
        ...more,
      },
    );
    await api.hearing.settled();
    await api.bots.settled();
    return message;
  };
  const messagesIn = (channelId: string) =>
    [...documents.values()].flatMap((doc) =>
      MessageBucket.utils.isDocumentOfType(doc) &&
      doc.state.global.channelId === channelId
        ? doc.state.global.messages
        : [],
    );
  return {
    api,
    ask,
    by,
    make,
    post,
    team,
    others,
    state,
    world,
    banned,
    notified,
    documents,
    messagesIn,
    read,
    write,
    raw,
    store,
    admin,
    apps,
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

const jobIn = (team: string, botId: string, more = {}) => ({
  botId,
  channelId: `${team}-general`,
  title: "The day",
  task: "Sum up the day",
  when: {
    kind: "WEEKLY",
    days: ["FRI"],
    time: "16:00",
    zone: "Europe/Berlin",
  },
  ...more,
});

const IN_VAULT = "vault-1";
const callsFor = ({ team }: World, botId: string) =>
  [
    ["powerChatBots", {}],
    ["powerChatBotRuns", { botId }],
    ["powerChatBotModels", { provider: "OPENROUTER", botId }],
    ["powerChatSaveBot", SETTINGS],
    ["powerChatSaveBot", { ...SETTINGS, botId }],
    [
      "powerChatSetBotChannel",
      {
        botId,
        channelId: `${team}-general`,
        listening: "MENTIONED",
        olderMessages: true,
      },
    ],
    ["powerChatRemoveBotChannel", { botId, channelId: `${team}-general` }],
    ["powerChatSetBotKey", { botId, provider: "OPENAI", key: "sk" }],
    ["powerChatRemoveBotKey", { botId }],
    ["powerChatBeginBotLogin", { botId, returnTo: "https://chat.example" }],
    ["powerChatFinishBotLogin", { state: "s", code: "c" }],
    ["powerChatTryBot", { botId, text: "hi" }],
    ["powerChatComputers", {}],
    ["powerChatLinkComputer", { botId }],
    ["powerChatAllowComputer", { computerId: "c", allowed: true }],
    ["powerChatRemoveComputer", { computerId: "c" }],
    ["powerChatSetBotComputer", { botId, computerId: "c", offerId: "chatgpt" }],
    ["powerChatBotApps", { botId }],
    ["powerChatBotAppChoices", { botId }],
    ["powerChatBotAppChoice", { botId, driveId: IN_VAULT }],
    ["powerChatSetBotApp", { botId, driveId: "vault-1" }],
    ["powerChatRemoveBotApp", { botId, driveId: "vault-1" }],
    [
      "powerChatSetBotAppChanges",
      { botId, driveId: "vault-1", changes: [{ name: "add", mode: "ASK" }] },
    ],
    ["powerChatPauseBot", { botId, paused: false }],
    ["powerChatSaveBotJob", jobIn(team, botId)],
    ["powerChatPauseAllBots", { paused: true }],
    ["powerChatDeleteBot", { botId }],
  ] as const;

describe("who may do what with bots", () => {
  it("is for administrators alone, not for who only says to be one", async () => {
    const world = await setUp();
    const botId = await world.make();
    const before = JSON.stringify(world.state());
    for (const [name, args] of callsFor(world, botId)) {
      for (const who of [BOB, CLEO, DAN]) {
        const mine = { serverId: world.team, userId: who, ...args };
        expect([name, await failure(world.ask(name, who, mine))]).toEqual([
          name,
          expect.stringMatching(/permission|haven't joined/),
        ]);
        const claimed = { ...mine, userId: ANN };
        expect(await failure(world.ask(name, who, claimed))).not.toBeNull();
      }
      const guest = { ...world.admin, ...args };
      expect(await failure(world.ask(name, undefined, guest))).not.toBeNull();
    }
    expect(JSON.stringify(world.state())).toBe(before);
  });

  it("knows no bot of another chat", async () => {
    const world = await setUp();
    const botId = await world.make();
    for (const [name, args] of callsFor(world, botId)) {
      if (!("botId" in args)) continue;
      const there = { serverId: world.others, userId: ANN, ...args };
      expect([name, await failure(world.ask(name, ANN, there))]).toEqual([
        name,
        "This chat has no such bot any more.",
      ]);
    }
  });

  it("tells members what they may know, and no more", async () => {
    const world = await setUp();
    await world.make({ instructions: "INNER" });
    const viewer = { serverId: world.team, viewerId: CLEO };
    const faces = await world.ask("powerChatBotFaces", CLEO, viewer);
    expect(faces).toMatchObject([{ name: "Fred", awake: true, mayAsk: true }]);
    expect(JSON.stringify(faces)).not.toMatch(/INNER|sk-secret|sk…/);
    expect(
      await failure(
        world.ask("powerChatBotFaces", DAN, { ...viewer, viewerId: DAN }),
      ),
    ).not.toBeNull();
    const all = await world.ask("powerChatBots", ANN, world.admin);
    expect(JSON.stringify(all)).not.toContain("sk-secret");
    // Nor does anybody's document say it.
    expect(JSON.stringify([...world.documents.values()])).not.toMatch(
      /INNER|sk-secret/,
    );
  });
});

describe("a bot in a channel", () => {
  it("answers through the API like a member, by an id that is only its own", async () => {
    const world = await setUp();
    const id = await world.make();
    const question = await world.post(CLEO, "@Fred hi");
    const messages = world.messagesIn(`${world.team}-general`);
    expect(messages).toMatchObject([
      { authorId: CLEO },
      {
        authorId: `bot:${id}`,
        authorName: "Fred",
        content: "Hello!",
        replyToId: question.id,
      },
    ]);
    expect(messages[1].id).toMatch(/^bot-/);
    expect(world.notified).toHaveBeenCalledTimes(2);
    expect(
      await failure(world.post(CLEO, "mine", { id: messages[1].id })),
    ).toBe("Only a bot can write with such an id.");
  });

  it("doesn't keep whoever posts waiting", async () => {
    const world = await setUp();
    await world.make();
    let end: () => void = () => undefined;
    world.world.think = () =>
      new Promise((resolve) => {
        end = () => resolve(said("At last"));
      });
    const seen: ChatEvent[] = [];
    const events = subscribe(world.team, CLEO);
    void (async () => {
      for await (const event of events) seen.push(event);
    })();
    await world.ask("powerChatPost", CLEO, {
      serverId: world.team,
      channelId: `${world.team}-general`,
      content: "@Fred hi",
      authorId: CLEO,
      authorName: "x",
    });
    expect(world.messagesIn(`${world.team}-general`)).toHaveLength(1);
    await vi.waitFor(async () => {
      const work = await world.ask("powerChatBotWork", CLEO, {
        serverId: world.team,
        viewerId: CLEO,
      });
      expect(work).toMatchObject([{ askerId: CLEO, state: "THINKING" }]);
    });
    await vi.waitFor(() => {
      end();
      expect(world.messagesIn(`${world.team}-general`)).toHaveLength(2);
    });
    await world.api.bots.settled();
    const works = seen.filter(({ kind }) => kind === "BOT_WORK");
    expect(works.map(({ botWork }) => botWork?.state)).toEqual([
      "WAITING",
      "THINKING",
      "DONE",
    ]);
    // An app from before there were bots looks for a message, and finds none.
    expect(works.every(({ message }) => message === undefined)).toBe(true);
    await events.return?.();
  });

  it("tells of its work only those who see the channel", async () => {
    const world = await setUp();
    const event = {
      kind: "BOT_WORK",
      serverId: world.team,
      channelId: `${world.team}-ops`,
      at: joinedAt,
    } as ChatEvent;
    const sees = (who: string) => world.api.eventFilter(world.team, who)(event);
    expect(await sees(ANN)).toEqual(event);
    expect(await sees(CLEO)).toBeNull();
    expect(await sees(DAN)).toBeNull();
  });

  it("isn't anyone to be: a claimed id is nobody", async () => {
    const world = await setUp("OPEN");
    const memberId = `bot:${await world.make()}`;
    for (const claimed of [memberId, ` ${memberId}`, memberId.toUpperCase()]) {
      expect(world.api.actorFor(undefined, claimed)).toBe("");
      expect(
        await failure(world.post(undefined, "Me", { authorId: claimed })),
      ).not.toBeNull();
      expect(
        await failure(
          world.ask("powerChatJoin", undefined, {
            serverId: world.team,
            userId: claimed,
            userName: "Me",
          }),
        ),
      ).not.toBeNull();
      expect(
        await failure(
          world.ask("powerChatManage", undefined, {
            serverId: world.team,
            actorId: claimed,
            actions: "[]",
          }),
        ),
      ).not.toBeNull();
    }
  });

  it("gets no preview of its links, but of messages", async () => {
    const world = await setUp();
    await world.make();
    const text = "See https://example.com/?secret";
    world.world.think = () => Promise.resolve(said(text));
    const mine = await world.post(CLEO, `@Fred ${text}`);
    const answer = world.messagesIn(`${world.team}-general`)[1];
    const previews = await world.api.previewsOf([mine.id, answer.id], CLEO, "");
    expect(previews.map(({ pending }) => pending)).toEqual([true, false]);
  });
});

describe("a bot among the members", () => {
  const manage = (
    { ask, team }: World,
    who: string,
    type: string,
    input: object,
  ) =>
    failure(
      ask("powerChatManage", who, {
        serverId: team,
        actorId: who,
        actions: JSON.stringify([{ type, input }]),
      }),
    );

  it("isn't renamed or given a role by hand", async () => {
    const world = await setUp();
    const id = `bot:${await world.make()}`;
    expect(
      await manage(world, ANN, "UPDATE_MEMBER", { id, name: "Boss" }),
    ).toContain("in its settings");
    expect(
      await manage(world, ANN, "ASSIGN_ROLE", {
        memberId: id,
        roleId: "admin",
      }),
    ).toContain("Bots have no roles");
    expect(world.state().members.at(-1)).toMatchObject({
      name: "Fred",
      roleIds: [],
    });
  });

  it("pauses when somebody takes it out", async () => {
    const world = await setUp();
    const botId = await world.make();
    expect(
      await manage(world, BOB, "REMOVE_MEMBER", { id: `bot:${botId}` }),
    ).toBeNull();
    const bots = await world.ask("powerChatBots", ANN, world.admin);
    expect(bots).toMatchObject([{ standing: "PAUSED" }]);
    await world.post(CLEO, "@Fred hi");
    expect(world.messagesIn(`${world.team}-general`)).toHaveLength(1);
    // Back only by an administrator.
    await world.ask("powerChatPauseBot", ANN, {
      ...world.admin,
      botId,
      paused: false,
    });
    expect(world.state().members.at(-1)?.id).toBe(`bot:${botId}`);
  });

  it("is no administrator, whatever everyone may do", async () => {
    const world = await setUp();
    const id = `bot:${await world.make()}`;
    const state = structuredClone(world.state());
    const member = state.members.find((m) => m.id === id);
    member?.roleIds.push("admin");
    expect(administrators(state)).toEqual([ANN]);
  });
});

const IN_SETTINGS =
  "An administrator adds a bot to a group in the bot's settings.";

describe("a direct conversation with a bot", () => {
  const start = (
    { ask, team }: World,
    who: string,
    userIds: string[],
    serverId = team,
  ) =>
    ask<string>("powerChatStartConversation", who, {
      serverId,
      actorId: who,
      userIds,
    });

  it("is started like any other, and answered", async () => {
    const world = await setUp();
    const memberId = `bot:${await world.make()}`;
    const id = await start(world, CLEO, [memberId]);
    await world.post(CLEO, "hi", { serverId: id, channelId: id });
    expect(world.messagesIn(id).map(({ authorId }) => authorId)).toEqual([
      CLEO,
      memberId,
    ]);
    // Blocked, nothing gets through either way.
    await world.ask("powerChatBlock", CLEO, {
      actorId: CLEO,
      userId: memberId,
      blocked: true,
    });
    const more = { serverId: id, channelId: id };
    expect(await failure(world.post(CLEO, "hi", more))).not.toBeNull();
    expect(world.messagesIn(id)).toHaveLength(2);
  });

  it("isn't for groups, nor where the bot takes no messages", async () => {
    const world = await setUp();
    const memberId = `bot:${await world.make({ directAskers: "OWNER" })}`;
    expect(await failure(start(world, CLEO, [memberId]))).toBe(
      "Fred doesn't take direct messages from you.",
    );
    expect(await failure(start(world, CLEO, [memberId, ANN]))).toBe(
      IN_SETTINGS,
    );
    const group = await start(world, CLEO, [ANN, BOB]);
    expect(
      await failure(
        world.ask("powerChatAddToConversation", CLEO, {
          conversationId: group,
          actorId: CLEO,
          serverId: world.team,
          userIds: [memberId],
        }),
      ),
    ).toBe(IN_SETTINGS);
  });

  it("is never a call", async () => {
    const world = await setUp();
    const memberId = `bot:${await world.make()}`;
    const id = await start(world, CLEO, [memberId]);
    const { read } = world.api.clientsOf(undefined);
    expect(
      await failure(world.api.ringOthers({ read } as never, id, CLEO, false)),
    ).toBe("Fred is a bot and can't be called.");
    expect(await world.api.toRing([CLEO, ANN, memberId], CLEO)).toEqual([ANN]);
  });
});

describe("a bot in a private group", () => {
  /** Cleo's group with Ann, who runs the bot, and Bob. */
  const inGroup = async () => {
    const world = await setUp();
    const botId = await world.make();
    const memberId = `bot:${botId}`;
    const group = await world.ask<string>("powerChatStartConversation", CLEO, {
      serverId: world.team,
      actorId: CLEO,
      userIds: [ANN, BOB],
    });
    const place = { ...world.admin, botId, channelId: group };
    const add = (who = ANN) =>
      world.ask("powerChatSetBotChannel", who, {
        ...place,
        userId: who,
        listening: "MENTIONED",
        olderMessages: false,
      });
    const people = async () => {
      const { read } = world.api.clientsOf(undefined);
      const { conversation } = await world.api.loadServer(read, group);
      return conversation?.participants.map(({ id }) => id);
    };
    const remove = (who: string, userId: string) =>
      world.ask("powerChatRemoveFromConversation", who, {
        conversationId: group,
        actorId: who,
        userId,
      });
    const say = async (who: string, content: string) => {
      await world.post(who, content, { serverId: group, channelId: group });
      return world.messagesIn(group).map(({ authorId }) => authorId);
    };
    return {
      ...world,
      botId,
      memberId,
      group,
      place,
      add,
      people,
      remove,
      say,
    };
  };

  it("joins through its settings, tells them, and answers", async () => {
    const world = await inGroup();
    const { memberId, group } = world;
    expect(await failure(world.add(CLEO))).not.toBeNull();
    expect(await world.people()).toEqual([CLEO, ANN, BOB]);
    await world.add();
    expect(await world.people()).toEqual([CLEO, ANN, BOB, memberId]);
    const [told, ...others] = world.messagesIn(group);
    expect(others).toEqual([]);
    expect(told.authorId).toBe(memberId);
    expect(told.content).toContain("added me to this group");
    expect(await world.say(BOB, "anyone?")).toEqual([memberId, BOB]);
    expect(await world.say(BOB, "@Fred, and you?")).toEqual([
      memberId,
      BOB,
      BOB,
      memberId,
    ]);
  });

  it("can be removed by everybody there, who can't remove each other", async () => {
    const world = await inGroup();
    await world.add();
    expect(await failure(world.remove(BOB, CLEO))).not.toBeNull();
    await world.remove(BOB, world.memberId);
    expect(await world.people()).toEqual([CLEO, ANN, BOB]);
    expect(await world.say(BOB, "@Fred?")).toEqual([world.memberId, BOB]);
    expect(await failure(world.remove(DAN, world.memberId))).not.toBeNull();
  });

  it("goes with whoever runs it, and when it is taken off its list", async () => {
    const world = await inGroup();
    await world.add();
    await world.ask("powerChatRemoveBotChannel", ANN, world.place);
    expect(await world.people()).toEqual([CLEO, ANN, BOB]);
    await world.add();
    await world.remove(ANN, ANN);
    expect(await world.people()).toEqual([CLEO, BOB]);
  });

  it("doesn't keep the others from calling each other", async () => {
    const world = await inGroup();
    await world.add();
    const { read } = world.api.clientsOf(undefined);
    const refusal = await failure(
      world.api.ringOthers({ read } as never, world.group, CLEO, false),
    );
    expect(refusal ?? "").not.toContain("is a bot");
  });
});

describe("what a bot finds in the index", () => {
  it("is within its channels, from their day on, and without what was deleted", async () => {
    const { raw, store } = await setUp();
    const at = (minute: number) =>
      new Date(Date.parse(joinedAt) + minute * 60_000).toISOString();
    const rows = [
      ["a1", "a", 1, "red apple", false],
      ["a2", "a", 2, "green apple", false],
      ["a3", "a", 3, "gone apple", true],
      ["a4", "a", 4, "blue plum", false],
      ["b1", "b", 1, "early apple", false],
      ["b2", "b", 5, "late apples", false],
      ["c1", "c", 1, "foreign apple", false],
      // Another chat gave its channel the same id.
      ["e1", "a", 6, "eves apple", false],
    ] as const;
    for (const [id, channel, minute, content, deleted] of rows) {
      await raw
        .insertInto("messages")
        .values({
          message_id: id,
          document_id: "bucket",
          server_id: id === "e1" ? "eves" : "s",
          channel_id: channel,
          author_id: "x",
          author_name: id === "a1" ? "Ann_1" : "Annie",
          author_color: null,
          content,
          created_at: at(minute),
          edited_at: null,
          deleted,
          reply_to_id: null,
          attachments: null,
        })
        .execute();
    }
    const index = MessageIndex.query<DB>("x", store);
    const page = (more: object) =>
      pageOf(index, {
        serverId: "s",
        channelId: "a",
        since: null,
        limit: 10,
        ...more,
      });
    const message = (id: string, minute: number) =>
      ({ id, createdAt: at(minute) }) as never;
    expect(await page({})).toEqual(["a4", "a2", "a1"]);
    expect(await page({ since: at(1) })).toEqual(["a4", "a2"]);
    expect(await page({ before: message("a4", 4), limit: 1 })).toEqual(["a2"]);
    expect(await page({ after: message("a1", 1), limit: 1 })).toEqual(["a2"]);
    const search = (words: string[], from: string | null = null) =>
      searchOf(index, {
        serverId: "s",
        channels: new Map([
          ["a", null],
          ["b", at(3)],
        ]),
        words,
        from,
        limit: 10,
      });
    expect(await search(["apple"])).toEqual(["b2", "a2", "a1"]);
    expect(await search(["apple"], "Ann_")).toEqual(["a1"]);
    // With all of the words first, then with some.
    expect(await search(["apple", "green"])).toEqual(["a2", "b2", "a1"]);
    expect(await search(["pear", "plum"])).toEqual(["a4"]);
    expect(await search(["foreign", "early", "gone"])).toEqual([]);
  });
});

describe("changes in other apps", () => {
  type Change = {
    id: string;
    state: string;
    mayDecide: boolean;
    whyNot: string | null;
    lines: unknown[];
    result: string | null;
  };
  const registry = new Map<string, unknown>();
  beforeEach(() => {
    (globalThis as Record<symbol, unknown>)[ASSISTANTS] = registry;
  });
  afterEach(() => {
    delete (globalThis as Record<symbol, unknown>)[ASSISTANTS];
  });

  async function vaultWith(more = {}) {
    const world = await setUp();
    const { ask, team, apps } = world;
    registry.set("@test/vault", {
      ...{ version: 1, editors: ["knowledge-vault"], types: [] },
      ...{ name: "Vault", about: "", instructions: "", tools: [] },
      changes: [
        {
          ...{ name: "add", label: "Add a note", about: "Adds one." },
          ...{ description: "Adds a note.", careful: false },
          parameters: { type: "object", properties: {} },
          plan: () =>
            Promise.resolve({
              title: "Add the note “Oak”",
              lines: [{ label: "Text", after: "An oak." }],
              ...{ touches: ["vault-1"], basis: "r1", todo: {} },
            }),
          run: async (_: unknown, ctx: ChangeCtx) => {
            await ctx.change(null, "mutation { add }");
            return { text: "It is there.", documents: [] };
          },
          ...more,
        },
      ],
    });
    apps.add({
      ...{ id: "vault-1", name: "Team vault", editor: "knowledge-vault" },
      readers: new Set([ANN, BOB, CLEO]),
      writers: new Set([ANN, CLEO]),
    });
    const botId = await world.make();
    const mine = { ...world.admin, botId, driveId: "vault-1" };
    await ask("powerChatSetBotApp", ANN, mine);
    const changes = [{ name: "add", mode: "ASK" }];
    expect(
      await ask("powerChatSetBotAppChanges", ANN, { ...mine, changes }),
    ).toMatchObject([
      { changes: [{ name: "add", label: "Add a note", mode: "ASK" }] },
    ]);
    expect(world.api.features()).toMatchObject({ botChanges: true });

    world.world.think = async ({ tools, signal }) => {
      await tools.find(({ name }) => name === "add")?.run({}, signal);
      return said("Here it is.");
    };
    const propose = async () => {
      await world.post(BOB, "@Fred add the oak");
      const { content } = world.messagesIn(`${team}-general`)[1];
      expect(content).toContain("?change=");
      return /<\?change=([\w-]+)>/.exec(content)?.[1] ?? "";
    };
    return { ...world, propose };
  }

  it("are allowed, proposed and decided through the API", async () => {
    const world = await vaultWith();
    const { ask, team, apps } = world;
    const events: ChatEvent[] = [];
    const heard = subscribe(team, CLEO);
    void (async () => {
      for await (const event of heard) events.push(event);
    })();
    const id = await world.propose();
    const see = (who: string | undefined, viewerId = who) =>
      ask<Change | null>("powerChatBotChange", who, { id, viewerId });
    expect(await see(CLEO)).toMatchObject({
      ...{ state: "PROPOSED", mayDecide: true, whyNot: null },
      lines: [{ label: "Text", before: null, after: "An oak." }],
    });
    expect(await see(BOB)).toMatchObject({ mayDecide: false });
    // Whoever only says to be Cleo is nobody, and nobody sees nothing.
    expect(await see(undefined, CLEO)).toBeNull();
    expect(
      await ask("powerChatBotChange", ANN, { id: "x", viewerId: ANN }),
    ).toBe(null);
    const decide = (who: string | undefined, userId = who) =>
      ask<Change>("powerChatDecideBotChange", who, { id, userId, yes: true });
    expect(await failure(decide(undefined, CLEO))).toMatch(/no such change/);
    expect(await failure(decide(BOB))).toMatch(/may not change this/);
    expect(apps.changed).toEqual([]);
    expect(await decide(CLEO)).toMatchObject({
      ...{ state: "DONE", result: "It is there.", decidedBy: CLEO },
    });
    expect(apps.changed).toMatchObject([{ owner: ANN, subgraph: null }]);

    // Everybody hears of it with their own eyes.
    await heard.return?.();
    const told = events.filter(({ kind }) => kind === "BOT_CHANGE");
    expect(told).toHaveLength(2);
    expect(JSON.stringify(told)).not.toMatch(/Oak|oak|It is there/);
    const as = (who: string) => world.api.eventFilter(team, who)(told[1]);
    expect(await as(CLEO)).toMatchObject({
      botChange: { id, state: "DONE", result: "It is there." },
    });
    const vault = apps.drives.get("vault-1");
    if (vault) vault.readers = new Set([ANN, CLEO]);
    expect(await as(BOB)).toMatchObject({
      botChange: { id, state: "DONE", result: null, lines: [] },
    });
    // Who isn't a member is told nothing about it.
    expect(await as("guest-9")).toMatchObject({ botChange: null });
  });

  it("takes only the decider's signed actions, once, and only while the app runs", async () => {
    const at = String(Date.now());
    const prepare = vi.fn(async (_: unknown, by: string) => [
      {
        documentId: "vault-1",
        actions: [
          {
            type: "EDIT_BRIEF",
            id: "action",
            scope: "global",
            timestampUtcMs: at,
            input: { brief: "An oak.", by: { id: by }, at },
          },
        ],
      },
    ]);
    let send: NonNullable<ChangeCtx["signed"]>["send"] | undefined;
    const { ask, apps, propose } = await vaultWith({
      sign: prepare,
      run: async (_: unknown, ctx: ChangeCtx) => {
        const signed = ctx.signed!;
        send = signed.send;
        await send(null, "mutation { edit }", {
          documents: signed.documents,
          by: signed.by,
        });
        await ctx.change(null, "mutation { done }");
        return { text: "Done.", documents: [] };
      },
    });
    const id = await propose();
    const see = () => ask("powerChatBotChange", CLEO, { id, viewerId: CLEO });
    expect(await see()).toMatchObject({ needsSignature: true, careful: false });
    await expect(
      ask("powerChatBotChangeToSign", CLEO, { id, userId: CLEO }),
    ).rejects.toThrow(/Renown/);
    expect(prepare).not.toHaveBeenCalled();

    const { privateKey, publicKey } = generateKeyPairSync("ec", {
      namedCurve: "P-256",
    });
    // did:key is the compressed P-256 point with its multicodec, in base58btc.
    const { x, y } = publicKey.export({ format: "jwk" });
    const prefix = Buffer.from([
      128,
      36,
      2 + (Buffer.from(y!, "base64url")[31] & 1),
    ]);
    const bytes = Buffer.concat([prefix, Buffer.from(x!, "base64url")]);
    let encoded = "";
    const alphabet =
      "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
    for (let n = BigInt("0x" + bytes.toString("hex")); n; n /= 58n)
      encoded = alphabet[Number(n % 58n)] + encoded;
    const did = "did:key:z" + encoded;
    const toSign = (who?: string) =>
      ask("powerChatBotChangeToSign", who, { id, userId: CLEO }, did);
    await expect(toSign()).rejects.toThrow(/no such change/);
    await expect(toSign(BOB)).rejects.toThrow(/may not change/);
    const signedBy = (address: string) =>
      signChange(
        {
          did,
          user: { address, networkId: "eip155", chainId: 1 },
          signer: {
            sign: async (message) =>
              sign("sha256", message, {
                key: privateKey,
                dsaEncoding: "ieee-p1363",
              }),
          },
        },
        address,
        [{ label: "Text", before: null, after: "An oak." }],
        () => toSign(address),
      );
    const decide = (signed?: unknown, key = did) =>
      ask(
        "powerChatDecideBotChange",
        CLEO,
        { id, userId: ANN, yes: true, signed },
        key,
      );
    await expect(decide()).rejects.toMatchObject({
      message: "Reload the page, then say yes once more.",
      extensions: { code: "SIGNATURE_NEEDED" },
    });
    const good = await signedBy(CLEO);
    const changed = structuredClone(good);
    Object.assign(changed[0].actions[0].input as object, { brief: "Other" });
    const broken = structuredClone(good);
    broken[0].actions[0].context!.signer!.signatures[0][4] =
      "0x" + "0".repeat(128);
    for (const bad of [
      await signedBy(ANN),
      changed,
      broken,
      [{ ...good[0], documentId: "other" }],
      [],
      await toSign(CLEO),
    ]) {
      await expect(decide(bad)).rejects.toThrow(/signatures/);
    }
    await expect(decide(good, "another browser")).rejects.toThrow(/signatures/);
    const vault = apps.drives.get("vault-1")!;
    vault.writers.delete(ANN);
    await expect(toSign(CLEO)).rejects.toThrow(/may not change/);
    await expect(decide(good)).rejects.toThrow(/may not change/);
    expect(await see()).toMatchObject({ state: "PROPOSED" });
    expect(apps.changed).toEqual([]);
    vault.writers.add(ANN);
    expect(await decide(good)).toMatchObject({
      state: "DONE",
      decidedBy: CLEO,
    });
    await expect(toSign(CLEO)).rejects.toThrow(/no such change/);
    await expect(send!(null, "mutation { late }")).rejects.toThrow();
    expect(apps.changed).toMatchObject([
      { owner: CLEO, values: { by: CLEO, documents: good } },
      { owner: ANN },
    ]);
  });
});

describe("standing jobs", () => {
  type Job = { id: string; state: string; mayChange: boolean };
  const listFor = ({ ask, team }: World, who: string, serverId = team) =>
    ask<Job[]>("powerChatBotJobs", who, { serverId, viewerId: who });

  it("are proposed, set up, run, paused and deleted through the API", async () => {
    const world = await setUp();
    const { ask, team } = world;
    const botId = await world.make();
    const events: ChatEvent[] = [];
    const heard = subscribe(team, CLEO);
    void (async () => {
      for await (const event of heard) events.push(event);
    })();
    world.world.think = async ({ tools, signal }) => {
      await tools
        .find(({ name }) => name === "propose_job")
        ?.run(
          {
            title: "Numbers",
            task: "Sum up the numbers",
            when: { kind: "WEEKLY", days: ["FRI"], time: "16:00" },
            saidWhen: ["every Friday at 16:00"],
          },
          signal,
        );
      return said("Here is what I would do.");
    };
    await world.post(CLEO, "@Fred the numbers, every Friday at 16:00");
    const [job] = await listFor(world, CLEO);
    expect(job).toMatchObject({ state: "PROPOSED", mayChange: false });
    expect(world.messagesIn(`${team}-general`)[1].content).toBe(
      `Here is what I would do.\n\n[Numbers](<?job=${job.id}>)`,
    );
    const zone = "Europe/Berlin";
    const decide = (who: string) =>
      ask<Job>("powerChatDecideBotJob", who, {
        id: job.id,
        userId: who,
        yes: true,
        zone,
      });
    expect(await failure(decide(CLEO))).toMatch(/Only an administrator/);
    expect(await decide(ANN)).toMatchObject({
      state: "ON",
      botId: `bot:${botId}`,
      when: { zone },
      mayChange: true,
    });
    world.world.think = () => Promise.resolve(said("Three new customers."));
    const mine = { id: job.id, userId: ANN };
    await ask("powerChatRunBotJob", ANN, mine);
    await world.api.bots.settled();
    const last = world.messagesIn(`${team}-general`).at(-1);
    expect(last).toMatchObject({
      authorId: `bot:${botId}`,
      content: "Three new customers.",
    });
    expect(last?.replyToId ?? null).toBeNull();
    const pause = { ...mine, paused: true };
    expect(await ask("powerChatPauseBotJob", ANN, pause)).toMatchObject({
      state: "PAUSED",
      lastMessageId: last?.id,
    });
    expect(await ask("powerChatDeleteBotJob", ANN, mine)).toBe(true);
    expect(await ask("powerChatDeleteBotJob", ANN, mine)).toBe(false);
    expect(await listFor(world, ANN)).toEqual([]);
    await heard.return?.();
    const told = events.filter(({ kind }) => kind === "BOT_JOB");
    expect(told.length).toBeGreaterThan(3);
    // Where it is, and nothing about it.
    expect(JSON.stringify(told)).not.toMatch(/Numbers|numbers/);
    expect(told[0]).toMatchObject({
      serverId: team,
      channelId: `${team}-general`,
    });
  });

  /** Two proposals of the same, where the second one's answer breaks. */
  async function brokenAt(
    breakAt: (world: World, isPosting: () => boolean) => void,
  ) {
    vi.spyOn(console, "warn").mockReturnValue();
    const world = await setUp();
    await world.make();
    const proposeAt = async (time: string) => {
      world.world.think = async ({ tools, signal }) => {
        await tools
          .find(({ name }) => name === "propose_job")
          ?.run(
            {
              title: "Numbers",
              task: "Sum up the numbers",
              when: { kind: "WEEKLY", days: ["FRI"], time },
              saidWhen: [`every Friday at ${time}`],
            },
            signal,
          );
        return said("Here is what I would do.");
      };
      await world.post(CLEO, `@Fred the numbers, every Friday at ${time}`);
    };
    await proposeAt("16:00");
    const [{ id }] = await listFor(world, CLEO);
    // It begins with a look whether the answer is there already.
    let isPosting = false;
    const findMessage = world.api.findMessage.bind(world.api);
    Object.defineProperty(world.api, "findMessage", {
      configurable: true,
      value: (messageId: string) => {
        isPosting ||= messageId.startsWith(BOT_MESSAGE);
        return findMessage(messageId);
      },
    });
    breakAt(world, () => isPosting);
    await proposeAt("17:00");
    expect(isPosting).toBe(true);
    expect(world.messagesIn(`${world.team}-general`)).toHaveLength(3);
    return { id, jobs: await listFor(world, CLEO) };
  }

  it.each(["findMessage", "loadServer", "into", "reserveSlot"] as const)(
    "are taken back when posting breaks before anything is written: %s",
    async (step) => {
      const { id, jobs } = await brokenAt(({ api }, isPosting) => {
        const real = api[step].bind(api) as (...of: unknown[]) => unknown;
        let isBroken = false;
        Object.defineProperty(api, step, {
          value: (...of: unknown[]) => {
            const done = real(...of);
            if (isBroken || !isPosting()) return done;
            isBroken = true;
            return Promise.reject(new Error("no database"));
          },
        });
      });
      expect(jobs).toMatchObject([
        { id, state: "PROPOSED", when: { time: "16:00" } },
      ]);
    },
  );

  it("stay when writing the answer broke, which may still arrive", async () => {
    const { jobs } = await brokenAt((_, isPosting) => {
      const writer = serverWriter()!;
      const execute = writer.execute.bind(writer);
      vi.spyOn(writer, "execute").mockImplementation((...of) =>
        isPosting()
          ? Promise.reject(new Error("Operation aborted"))
          : execute(...of),
      );
    });
    expect(jobs).toMatchObject([
      { state: "PROPOSED", when: { time: "17:00" } },
    ]);
  });

  it("aren't there for who doesn't see their channel", async () => {
    const world = await setUp();
    const { ask, team } = world;
    const botId = await world.make();
    const channelId = `${team}-ops`;
    await ask("powerChatSetBotChannel", ANN, {
      ...world.admin,
      botId,
      channelId,
      listening: "MENTIONED",
      olderMessages: true,
    });
    const { id } = await ask<Job>("powerChatSaveBotJob", ANN, {
      ...world.admin,
      ...jobIn(team, `bot:${botId}`, { channelId }),
    });
    expect(await listFor(world, ANN)).toHaveLength(1);
    expect(await listFor(world, CLEO)).toEqual([]);
    const one = (who: string) =>
      ask("powerChatBotJob", who, { id, viewerId: who });
    expect(await one(ANN)).toMatchObject({ id });
    expect(await one(CLEO)).toBeNull();
    const words = "There is no such job any more.";
    for (const [name, more] of [
      ["powerChatPauseBotJob", { paused: true }],
      ["powerChatRunBotJob", {}],
      ["powerChatDecideBotJob", { yes: true, zone: "UTC" }],
    ] as const) {
      const theirs = { id, userId: CLEO, ...more };
      expect(await failure(ask(name, CLEO, theirs))).toBe(words);
      const claimed = { ...theirs, userId: ANN };
      expect(await failure(ask(name, undefined, claimed))).not.toBeNull();
      expect(await failure(ask(name, CLEO, claimed))).not.toBeNull();
      const unknown = { ...theirs, id: "nothing" };
      expect(await failure(ask(name, CLEO, unknown))).toBe(words);
    }
    expect(await listFor(world, ANN)).toMatchObject([{ state: "ON" }]);
  });

  it("of a direct conversation are for its two alone", async () => {
    const world = await setUp();
    const { ask, team } = world;
    const memberId = `bot:${await world.make()}`;
    const place = await ask<string>("powerChatStartConversation", CLEO, {
      serverId: team,
      actorId: CLEO,
      userIds: [memberId],
    });
    world.world.think = async ({ tools, signal }) => {
      await tools
        .find(({ name }) => name === "propose_job")
        ?.run(
          {
            title: "Tea",
            task: "Remind me of my tea",
            when: { kind: "ONCE", inMinutes: 60 },
            saidWhen: ["in an hour"],
          },
          signal,
        );
      return said("Gladly.");
    };
    await world.post(CLEO, "My tea, in an hour", {
      serverId: place,
      channelId: place,
    });
    const [job] = await listFor(world, CLEO, place);
    expect(job).toMatchObject({ state: "PROPOSED", mayChange: true });
    expect(await listFor(world, ANN)).toEqual([]);
    const seen = { id: job.id, viewerId: ANN };
    expect(await ask("powerChatBotJob", ANN, seen)).toBeNull();
    const yes = { id: job.id, yes: true, zone: "Asia/Kolkata" };
    expect(
      await failure(ask("powerChatDecideBotJob", ANN, { ...yes, userId: ANN })),
    ).toBe("There is no such job any more.");
    expect(
      await ask("powerChatDecideBotJob", CLEO, { ...yes, userId: CLEO }),
    ).toMatchObject({ state: "ON", serverId: place });
  });

  it("aren't said to be gone while somebody's sign-in is missing", async () => {
    const world = await setUp();
    const { ask, team } = world;
    const bot = `bot:${await world.make()}`;
    const { id } = await ask<Job>("powerChatSaveBotJob", ANN, {
      ...world.admin,
      ...jobIn(team, bot),
    });
    // The same for one that never was: it tells nothing.
    for (const one of [id, "nothing"]) {
      const mine = { id: one, userId: ANN, viewerId: ANN };
      for (const name of ["powerChatBotJob", "powerChatDeleteBotJob"]) {
        expect(await failure(ask(name, undefined, mine))).toBe(
          "Sign in with Renown to do this.",
        );
      }
    }
    expect(await listFor(world, ANN)).toMatchObject([{ id, state: "ON" }]);
  });
});

describe("longer work", () => {
  /** A bot with a task in #general, or in the private #ops, that asks Cleo or Bob. */
  const asking = async (
    place: "general" | "ops" | "DIRECT" = "general",
    settings = {},
    withFile = false,
  ) => {
    const world = await setUp();
    const posted = vi.fn(() => Promise.resolve());
    const asked = <T>(ask: () => Promise<T>) => ask();
    Object.defineProperty(world.api, "pushSender", {
      value: { posted, asked },
    });
    const { team } = world;
    const botId = await world.make(settings);
    const isDirect = place === "DIRECT";
    const placeId = isDirect
      ? await world.ask<string>("powerChatStartConversation", CLEO, {
          serverId: team,
          actorId: CLEO,
          userIds: [`bot:${botId}`],
        })
      : team;
    const channelId = isDirect ? placeId : `${team}-${place}`;
    if (place === "ops") {
      await world.ask("powerChatSetBotChannel", ANN, {
        ...world.admin,
        botId,
        channelId,
        listening: "MENTIONED",
        olderMessages: true,
      });
    }
    let stretch = 0;
    world.world.think = async (o) => {
      const call = (name: string, args: object) =>
        o.tools.find((tool) => tool.name === name)?.run(args, o.signal);
      stretch += 1;
      if (stretch > 1) return said("In euros.");
      await call("start_task", { title: "Prices", steps: ["Read", "Write"] });
      await call("note", { text: "Tom wants **4** euros" });
      if (withFile)
        await call("make_file", { fileName: "a.csv", content: "1" });
      const options = ["Euros", "Pounds"];
      await call("ask_person", { question: "Which money?", options });
      return { ...said(""), endedBy: "PAUSE" } as Awaited<
        ReturnType<BotDeps["ai"]["askBot"]>
      >;
    };
    const who = place === "ops" ? ANN : CLEO;
    const question = await world.post(who, "@Fred compare", {
      serverId: placeId,
      channelId,
    });
    const tasksOf = (viewerId: string, more = {}) =>
      world.ask<Task[]>("powerChatBotTasks", viewerId, {
        serverId: placeId,
        viewerId,
        ...more,
      });
    const [task] = await tasksOf(who);
    const answer = (userId: string, more: object, address = userId) =>
      world.ask<boolean>("powerChatAnswerBotAsk", address, {
        taskId: task.id,
        userId,
        askId: task.ask?.id,
        ...more,
      });
    const add = (userId: string, text: string) =>
      world.ask<boolean>("powerChatAddToBotTask", userId, {
        taskId: task.id,
        userId,
        text,
      });
    const room = (viewerId: string) =>
      world.ask<{ task: Task; entries: object[] } | null>(
        "powerChatBotRoom",
        viewerId,
        { taskId: task.id, viewerId },
      );
    return {
      ...world,
      channelId,
      question,
      task,
      tasksOf,
      answer,
      add,
      room,
      posted,
    };
  };

  it("shows a card and a room to whoever sees the channel", async () => {
    const w = await asking();
    const [, card] = w.messagesIn(w.channelId);
    expect(card).toMatchObject({
      id: w.task.messageId,
      content: `[Prices](<?task=${w.task.id}>)`,
      replyToId: w.question.id,
    });
    expect(w.task).toMatchObject({
      serverId: w.team,
      channelId: w.channelId,
      questionId: w.question.id,
      askerId: CLEO,
      state: "ASKING",
      doing: null,
      ask: { question: "Which money?", options: ["Euros", "Pounds"] },
    });
    expect(await w.tasksOf(CLEO, { ids: [w.task.id, "other"] })).toHaveLength(
      1,
    );
    expect(await w.tasksOf(CLEO, { channelId: "elsewhere" })).toEqual([]);
    expect((await w.room(BOB))?.entries).toMatchObject([
      { kind: "NOTE", text: "Tom wants **4** euros", authorName: "Fred" },
      { kind: "ASKED", text: "Which money?", options: ["Euros", "Pounds"] },
    ]);
    expect(await w.room(DAN)).toBeNull();
    // For the question alone: the card notifies nobody, the asker is told.
    expect(w.notified).toHaveBeenCalledTimes(1);
    expect(w.posted).toHaveBeenCalledTimes(1);
    expect(w.posted.mock.calls[0]).toMatchObject([
      {
        id: w.task.ask?.id,
        content: "Which money?",
        replyToAuthorId: CLEO,
        ask: { cardId: w.task.messageId, title: "Prices" },
      },
      [CLEO],
    ]);
  });

  it("keeps a private channel's tasks from everybody else", async () => {
    const w = await asking("ops");
    expect(await w.tasksOf(CLEO)).toEqual([]);
    expect(await w.tasksOf(CLEO, { ids: [w.task.id] })).toEqual([]);
    expect(await w.room(CLEO)).toBeNull();
    for (const attempt of [
      w.answer(CLEO, { option: 0 }),
      w.add(CLEO, "x"),
      w.add(DAN, "x"),
    ]) {
      expect(await failure(attempt)).toBe("This task isn't there any more.");
    }
    const stop = { serverId: w.team, userId: CLEO, runId: w.task.id };
    expect(await failure(w.ask("powerChatStopBot", CLEO, stop))).toBe(
      "Only whoever asked can stop this.",
    );
    const event: ChatEvent = {
      kind: "BOT_TASK",
      serverId: w.team,
      channelId: w.channelId,
      botTask: w.task,
      at: joinedAt,
    };
    expect(await w.api.eventFilter(w.team, CLEO)(event)).toBeNull();
    expect(await w.api.eventFilter(w.team, ANN)(event)).toEqual(event);
  });

  it("is for the person alone in a direct conversation", async () => {
    const w = await asking("DIRECT");
    expect(w.task).toMatchObject({
      serverId: w.channelId,
      channelId: w.channelId,
      askerId: CLEO,
      state: "ASKING",
    });
    // Not for the chat's administrator, nor the bot's owner, who Ann is both.
    expect(await failure(w.tasksOf(ANN))).not.toBeNull();
    expect(await failure(w.tasksOf(ANN, { ids: [w.task.id] }))).not.toBeNull();
    expect(await w.tasksOf(ANN, { serverId: w.team })).toEqual([]);
    const ids = [w.task.id];
    expect(await w.tasksOf(ANN, { serverId: w.team, ids })).toEqual([]);
    expect(await w.room(ANN)).toBeNull();
    for (const attempt of [w.answer(ANN, { option: 0 }), w.add(ANN, "x")]) {
      expect(await failure(attempt)).toBe("This task isn't there any more.");
    }
    expect((await w.room(CLEO))?.task.id).toBe(w.task.id);
    expect(await w.answer(CLEO, { text: "Francs" })).toBe(true);
    await w.api.bots.settled();
    expect((await w.tasksOf(CLEO, { ids }))[0].state).toBe("DONE");
  });

  it("gives a file under its card to whoever sees the channel alone", async () => {
    setServerAttachments({
      preprocess: (_file: Blob, more: object) =>
        Promise.resolve({ ...more, ref: "attachment://v1:a", sizeBytes: 1 }),
      upload: () => Promise.resolve(),
      download: () => Promise.resolve({ header: { sizeBytes: 1 }, body: "1" }),
    } as unknown as ServerAttachments);
    onTestFinished(() => setServerAttachments(undefined));
    for (const place of ["general", "ops"] as const) {
      const w = await asking(place, {}, true);
      const { entries } = (await w.room(ANN)) as unknown as {
        entries: { file: { id: string } | null }[];
      };
      const file = entries.find((entry) => entry.file)?.file;
      const card = w.task.messageId;
      const get = async (who: string, id = file?.id ?? "") =>
        (await w.api.serveFile(card, id, who, who)).status;
      expect(await get(ANN)).toBe(200);
      expect(await get(CLEO)).toBe(place === "ops" ? 404 : 200);
      expect(await get(ANN, "another")).toBe(404);
    }
  });

  it("goes on with an answer, and tells everyone how it ended", async () => {
    const w = await asking();
    const events = subscribe(w.team, CLEO);
    expect(await failure(w.answer(BOB, { option: 0 }))).toContain("for you");
    // Nor for who only says to be her.
    expect(await failure(w.answer(CLEO, { option: 0 }, BOB))).not.toBeNull();
    expect(await failure(w.answer(CLEO, {}))).toBe(
      "Choose an answer, or write one.",
    );
    expect(await w.add(BOB, "without tax")).toBe(true);
    expect(await w.answer(CLEO, { option: 0 })).toBe(true);
    expect(await w.answer(ANN, { option: 1 })).toBe(false);
    await w.api.bots.settled();
    const [, card, result] = w.messagesIn(w.channelId);
    expect(result).toMatchObject({
      content: "In euros.",
      replyToId: w.question.id,
    });
    expect(card.content).toMatch(
      /^\[Prices\]\(<\?task=\w+>\) · done in \d+ s$/,
    );
    const [task] = await w.tasksOf(CLEO, { ids: [w.task.id] });
    expect(task).toMatchObject({ state: "DONE", resultId: result.id });
    expect(await w.tasksOf(CLEO)).toEqual([]);
    expect(await w.add(BOB, "too late")).toBe(false);
    let last: ChatEvent | undefined;
    while (last?.botTask?.state !== "DONE") {
      last = (await events.next()).value as ChatEvent;
    }
    expect(last).toMatchObject({ kind: "BOT_TASK", channelId: w.channelId });
    await events.return?.();
    const runs = await w.ask("powerChatBotRuns", ANN, {
      ...w.admin,
      botId: task.botId.slice(4),
    });
    expect(runs).toMatchObject([{ task: true, result: "ANSWERED" }]);
    expect(JSON.stringify(runs)).not.toMatch(/Prices|Tom|euros/i);
  });

  it("says on its card how it ended, also while the index doesn't know the card", async () => {
    const w = await asking();
    // As after a restart: only the documents know of what was written.
    cache().recent.clear();
    expect(await w.answer(CLEO, { option: 0 })).toBe(true);
    await w.api.bots.settled();
    const [, card] = w.messagesIn(w.channelId);
    expect(card.content).toMatch(
      /^\[Prices\]\(<\?task=\w+>\) · done in \d+ s$/,
    );
  });

  it("ends when its card or question is deleted, or the asker taken off", async () => {
    for (const how of ["card", "question", "leaves"]) {
      const w = await asking();
      if (how === "leaves") {
        await w.api.applyManage(
          { read: w.read, write: w.write } as never,
          w.team,
          ANN,
          [{ type: "REMOVE_MEMBER", input: { id: CLEO } }],
        );
      } else {
        await w.ask("powerChatDelete", ANN, {
          serverId: w.team,
          messageId: how === "card" ? w.task.messageId : w.question.id,
          actorId: ANN,
        });
      }
      const [task] = await w.tasksOf(ANN, { ids: [w.task.id] });
      if (how === "card") {
        expect(task).toBeUndefined();
        expect(await w.room(ANN)).toBeNull();
        const card = w
          .messagesIn(w.channelId)
          .find(({ id }) => id === w.task.messageId);
        expect(card?.deleted).toBe(true);
        expect(card?.content).not.toContain("stopped");
      } else expect(task.state).toBe("STOPPED");
    }
  });

  it("has limits of its own, which an older app leaves alone", async () => {
    const w = await setUp();
    const botId = await w.make();
    const save = (more: object) =>
      w.ask<{ taskLimitUsd: number; taskMinutes: number }>(
        "powerChatSaveBot",
        ANN,
        { ...w.admin, botId, ...SETTINGS, model: "maker/model", ...more },
      );
    expect(await save({})).toMatchObject({ taskLimitUsd: 1, taskMinutes: 30 });
    await save({ taskLimitUsd: 2.5, taskMinutes: 45 });
    expect(await save({})).toMatchObject({
      taskLimitUsd: 2.5,
      taskMinutes: 45,
    });
    for (const wrong of [
      { taskLimitUsd: 0.05 },
      { taskLimitUsd: 51 },
      { taskMinutes: 4 },
      { taskMinutes: 121 },
    ]) {
      expect(await failure(save(wrong))).toMatch(/task/i);
    }
    expect(w.api.features().botTasks).toBe(true);
  });
});

describe("a computer over the API", () => {
  it("is linked, allowed, used and unlinked", async () => {
    const w = await setUp();
    const botId = await w.make();
    type Shown = { id: string; isWaiting: boolean; isOn: boolean };
    const args = { ...w.admin, botId };
    const { code } = await w.ask<{ code: string }>(
      "powerChatLinkComputer",
      ANN,
      args,
    );
    const { computers } = w.api.bots;
    computers.times.hold = 5;
    const secret = "s".repeat(43);
    const { computerId } = await computers.claim({
      code,
      secretHash: createHash("sha256").update(secret).digest("hex"),
      name: "nuc",
      system: "Linux",
      version: "1",
    });
    const header = `${computerId}.${secret}`;
    await computers.join(header);
    const list = () => w.ask<Shown[]>("powerChatComputers", ANN, w.admin);
    expect(await list()).toMatchObject([{ id: computerId, isWaiting: true }]);
    const one = { ...w.admin, computerId };
    await w.ask("powerChatAllowComputer", ANN, { ...one, allowed: true });
    const offers = [
      {
        id: "chatgpt",
        kind: "CHATGPT",
        title: "ChatGPT Plus",
        ready: true,
        models: [{ id: "gpt-7-sol", tools: true }],
      },
    ];
    await computers.wait(header, { version: "1", offers, working: [] });
    expect(await list()).toMatchObject([{ isWaiting: false, isOn: true }]);
    const bot = await w.ask("powerChatSetBotComputer", ANN, {
      ...one,
      botId,
      offerId: "chatgpt",
    });
    expect(bot).toMatchObject({
      askers: "OWNER",
      ai: {
        provider: "CHATGPT",
        keyHint: "",
        keySetByName: null,
        computer: { name: "nuc", isMine: true, title: "ChatGPT Plus" },
      },
    });
    const seen = { serverId: w.team, viewerId: ANN };
    const { bots } = await w.ask<{ bots: object[] }>(
      "powerChatBotDirectory",
      ANN,
      seen,
    );
    expect(bots).toMatchObject([{ onComputer: true, mayAsk: true }]);
    expect(await w.ask("powerChatBotFaces", ANN, seen)).toMatchObject([
      { onComputer: true },
    ]);
    const models = await w.ask("powerChatBotModels", ANN, {
      ...args,
      provider: "CHATGPT",
    });
    expect(models).toMatchObject([{ id: "gpt-7-sol", free: true }]);
    expect(await w.ask("powerChatRemoveComputer", ANN, one)).toBe(true);
    expect(await list()).toEqual([]);
    expect(await w.ask("powerChatBots", ANN, w.admin)).toMatchObject([
      { ai: null, standing: "NO_AI" },
    ]);
  });
});

describe("the directory of all bots", () => {
  const EVE = wallet("e");
  const GUEST = "guest-12345678";
  type Directory = {
    bots: Array<Record<string, unknown> & { id: string; channelIds: string[] }>;
    unread: string[];
  };

  /**
   * As above, with Bob an administrator, Eve, who may manage the chat but not
   * its channels, and a guest. Fred listens in #general.
   */
  const inChat = async () => {
    const world = await setUp();
    const { team, documents, api, ask } = world;
    const change = (...list: Array<Parameters<typeof reducer>[1]>) => {
      for (const action of list) {
        const next = reducer(documents.get(team) as never, action);
        expect(next.operations.global.at(-1)?.error).toBeUndefined();
        documents.set(team, next);
      }
    };
    change(
      actions.addMember({ id: EVE, name: "Eve", joinedAt }),
      actions.addMember({ id: GUEST, name: "Gus", joinedAt }),
      actions.addRole({
        ...{ id: "helper", name: "Helper", color: "#ffffff", hoist: true },
        permissions: ["MANAGE_SERVER", "MANAGE_ROLES"],
      }),
      actions.assignRole({ memberId: EVE, roleId: "helper" }),
      actions.assignRole({ memberId: BOB, roleId: "admin" }),
    );
    vi.stubEnv("POWER_CHAT_WEBHOOK_HOSTS", "127.0.0.1:1001,127.0.0.1:1002");
    onTestFinished(() => void vi.unstubAllEnvs());
    api.outgoing.start(
      KeyBox.from({ PH_WORKFLOWS_SECRETS_MASTER_KEY: "ab".repeat(32) }),
    );
    onTestFinished(() => api.outgoing.stop());
    const botId = await world.make();
    const service = (more: object = {}, id?: string) =>
      ask<{ id: string }>(
        id
          ? "powerChatUpdateOutgoingWebhook"
          : "powerChatCreateOutgoingWebhook",
        ANN,
        {
          ...world.admin,
          webhookId: id,
          input: id
            ? more
            : {
                ...{ name: "The fleet", word: "fleet", who: "EVERYONE" },
                ...{
                  purpose: "Starts agents",
                  channelIds: [`${team}-general`],
                },
                ...{ address: "http://127.0.0.1:1001/hook", ...more },
              },
        },
      );
    const seen = (who: string) =>
      ask<Directory>("powerChatBotDirectory", who === GUEST ? undefined : who, {
        serverId: team,
        viewerId: who,
      });
    const listen = (channelId: string) =>
      ask("powerChatSetBotChannel", ANN, {
        ...{ ...world.admin, botId, channelId },
        ...{ listening: "MENTIONED", olderMessages: true },
      });
    return { ...world, botId, change, service, seen, listen };
  };

  it("tells a member the same of both kinds", async () => {
    const { seen, service, team, botId } = await inChat();
    const { id } = await service();
    expect(await seen(CLEO)).toEqual({
      bots: [
        {
          ...{ kind: "AI", id: `bot:${botId}`, name: "Fred", handle: "Fred" },
          ...{ color: null, picture: null, purpose: "Knows the team" },
          ...{ owner: ANN, ownerName: "Ann", awake: true, awayWhy: null },
          ...{ mayAsk: true, channelIds: [`${team}-general`], who: null },
          ...{ textsGoTo: expect.stringContaining("OpenRouter") as string },
          ...{ examples: [], directMessages: true, quietChannelIds: [] },
          ...{ apps: [], modelName: "Model", isPulled: false },
          ...{ turnedPrivateIds: [], readsAlongIn: [] },
          ...{ arrivesIn: [], passesOnIn: [], onComputer: false },
        },
        {
          ...{ kind: "SERVICE", id: `webhook:${id}`, name: "The fleet" },
          ...{ color: null, picture: null, purpose: "Starts agents" },
          ...{ owner: ANN, ownerName: "Ann", awake: true, awayWhy: null },
          ...{ mayAsk: true, channelIds: [`${team}-general`] },
          ...{ who: "EVERYONE", handle: "fleet", textsGoTo: "127.0.0.1:1001" },
          ...{ examples: [], directMessages: false, quietChannelIds: [] },
          ...{ apps: [], modelName: null, isPulled: false },
          ...{ turnedPrivateIds: [], readsAlongIn: [] },
          ...{ arrivesIn: [], passesOnIn: [], onComputer: false },
        },
      ],
      unread: [],
    });
  });

  it("says nothing of a private channel to whoever isn't in it", async () => {
    const { seen, service, listen, change, team } = await inChat();
    const { id } = await service();
    const outside = [CLEO, EVE, GUEST];
    const before = await Promise.all(outside.map(seen));
    expect(before.map(({ bots }) => bots.length)).toEqual([2, 2, 2]);
    // Both bots listen there as well, and one more service only there.
    const ops = `${team}-ops`;
    await listen(ops);
    await service({ channelIds: [`${team}-general`, ops] }, id);
    const { id: hidden } = await service({
      ...{ name: "Night shift", word: "night", channelIds: [ops] },
      address: "http://127.0.0.1:1002/hook",
    });
    // To the letter what it was: no name, id, host, and no number either.
    expect(await Promise.all(outside.map(seen))).toEqual(before);
    const { bots } = await seen(ANN);
    expect(bots.map(({ channelIds }) => channelIds)).toEqual([
      [`${team}-general`, ops],
      [`${team}-general`, ops],
      [ops],
    ]);
    expect(bots[2]).toMatchObject({
      ...{ id: `webhook:${hidden}`, textsGoTo: "127.0.0.1:1002" },
    });
    // Let in, one sees all of it; out again, nothing.
    const into = { channelId: ops, memberId: CLEO };
    change(actions.setChannelAccess({ ...into, level: "READ" }));
    const inside = await seen(CLEO);
    expect(inside.bots.map((bot) => bot.id)).toEqual(bots.map(({ id }) => id));
    // Who can only read there can't ask it.
    expect(inside.bots[2].mayAsk).toBe(false);
    change(actions.removeChannelAccess(into));
    expect(await seen(CLEO)).toEqual(before[0]);
  });

  it("goes for administrators by the chat's own rule: channels yes, others' groups no", async () => {
    const { seen, service, listen, ask, team } = await inChat();
    await service({ channelIds: [`${team}-ops`] });
    // On no list of #ops; an administrator sees every channel all the same.
    const before = await seen(BOB);
    expect(before.bots[1].channelIds).toEqual([`${team}-ops`]);
    const group = await ask<string>("powerChatStartConversation", CLEO, {
      ...{ serverId: team, actorId: CLEO, userIds: [ANN, EVE] },
    });
    await listen(group);
    expect((await seen(CLEO)).bots[0].channelIds).toContain(group);
    expect(await seen(BOB)).toEqual(before);
    expect(JSON.stringify(await seen(GUEST))).not.toContain(group);
    // Whoever leaves it doesn't see it there any more.
    await ask("powerChatRemoveFromConversation", CLEO, {
      ...{ conversationId: group, actorId: CLEO, userId: CLEO },
    });
    expect(JSON.stringify(await seen(CLEO))).not.toContain(group);
  });

  it("is for members alone: not for who is banned, or says they are another", async () => {
    const { seen, service, ask, team, banned, api } = await inChat();
    await service();
    expect(await failure(seen(DAN))).toContain("haven't joined");
    const asAnn = { serverId: team, viewerId: ANN };
    expect(
      await failure(ask("powerChatBotDirectory", undefined, asAnn)),
    ).toContain("haven't joined");
    // Signed in, it is the sign-in that counts.
    expect(await ask("powerChatBotDirectory", CLEO, asAnn)).toEqual(
      await seen(CLEO),
    );
    banned.add(CLEO).add(BOB);
    api.door.forget(team);
    for (const who of [CLEO, BOB]) {
      expect(await failure(seen(who))).toBe("You're banned from this chat.");
    }
  });

  it("tells only administrators of a service that is asleep", async () => {
    const { seen, service, change, team } = await inChat();
    const { id } = await service({ channelIds: [`${team}-ops`] });
    await service({ paused: true }, id);
    for (const who of [CLEO, EVE, GUEST]) {
      expect((await seen(who)).bots).toHaveLength(1);
    }
    expect((await seen(BOB)).bots[1]).toMatchObject({
      ...{ awake: false, awayWhy: "It is paused." },
      ...{ channelIds: [`${team}-ops`], textsGoTo: "127.0.0.1:1001" },
    });
    // Nobody vouches for a guest, whatever role they have.
    change(actions.assignRole({ memberId: GUEST, roleId: "admin" }));
    expect((await seen(GUEST)).bots).toHaveLength(1);
    // The host is for who sees one of its channels, and it has none left.
    change(actions.removeChannel({ id: `${team}-ops` }));
    await service({ paused: false }, id);
    expect((await seen(BOB)).bots[1]).toMatchObject({
      ...{ awake: false, awayWhy: "It has no channel any more." },
      ...{ channelIds: [], textsGoTo: null, mayAsk: false },
    });
  });

  it("says which kind it couldn't read, and fails without either", async () => {
    const { seen, service, api } = await inChat();
    await service();
    vi.spyOn(console, "warn").mockReturnValue();
    const away = () => Promise.reject(new Error("away"));
    const services = vi.spyOn(api.outgoing, "knownTo").mockImplementation(away);
    expect(await seen(CLEO)).toMatchObject({
      ...{ bots: [{ kind: "AI" }], unread: ["SERVICE"] },
    });
    const ai = vi.spyOn(api.bots, "faces").mockImplementation(away);
    expect(await failure(seen(CLEO))).toBe("away");
    services.mockRestore();
    expect(await seen(CLEO)).toMatchObject({
      ...{ bots: [{ kind: "SERVICE" }], unread: ["AI"] },
    });
    ai.mockRestore();
  });

  it("costs the same with many bots as with one", async () => {
    const world = await inChat();
    const { seen, service, listen, ask, team, read, store, api, apps } = world;
    await service();
    const group = await ask<string>("powerChatStartConversation", CLEO, {
      ...{ serverId: team, actorId: CLEO, userIds: [ANN, EVE] },
    });
    await listen(group);
    apps.add({ id: "vault-1", name: "Team vault", editor: "knowledge-vault" });
    const app = { ...world.admin, driveId: "vault-1" };
    await ask("powerChatSetBotApp", ANN, { ...app, botId: world.botId });

    const db = await store.createNamespace("any");
    let base = Object.getPrototypeOf(db.getExecutor()) as object;
    while (!Object.hasOwn(base, "executeQuery")) {
      base = Object.getPrototypeOf(base) as object;
    }
    const queries = vi.spyOn(base as { executeQuery(): void }, "executeQuery");
    onTestFinished(() => queries.mockRestore());
    const documents = vi.spyOn(read, "get");
    const drives = vi.spyOn(api.otherApps, "drive");
    const rights = vi.spyOn(api, "isOutOf");
    const cost = async () => {
      const all = [queries, documents, drives, rights];
      for (const spy of all) spy.mockClear();
      const { bots } = await seen(CLEO);
      const [asked, got, apps, owners] = all.map(
        (spy) => spy.mock.calls.length,
      );
      return { bots: bots.length, asked, got, apps, owners };
    };
    // The chat's document alone; group and app were read for whoever came first.
    const one = { bots: 2, asked: 8, got: 1, apps: 0, owners: 2 };
    expect(await cost()).toEqual({ ...one, got: 2, apps: 1 });
    expect(await cost()).toEqual(one);
    for (let i = 0; i < 4; i++) {
      const botId = await world.make({ name: `Bot ${i}` });
      await ask("powerChatSetBotApp", ANN, { ...app, botId });
      await service({ name: `Service ${i}`, word: `service-${i}` });
    }
    await cost();
    expect(await cost()).toEqual({ ...one, bots: 10 });
  });
});
