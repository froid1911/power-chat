/** A chat in memory with bots in it, and an AI that does what a test says. */
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { onTestFinished } from "vitest";
import { ChatServer } from "../../../document-models/chat-server/index.js";
import type { AskOptions, AskResult } from "../bot-ai/types.js";
import type { ConversationState } from "../conversations.js";
import type { ServerState } from "../permissions.js";
import type { BotDeps, BotMessage, MemberChange } from "./deps.js";
import { type BotInput, Bots, type By } from "./index.js";
import type { JobEnd, Task, Work } from "./kinds.js";
import type { ReadFile, ReadMessage } from "./message.js";
import { isWithin } from "./reach.js";
import { isBefore, isOnPage } from "./reading.js";
import { standInApps } from "./stand-in-apps.js";
import { BOTS_NAMESPACE, type BotsDB, setUpBots } from "./store.js";
import type { MadeFile } from "./turn.js";
import { TRIGGERS } from "./triggers.js";
import {
  EVENTS_NAMESPACE,
  type EventsDB,
  setUpEvents,
} from "../events/event-store.js";
import { GATHER_MS, Gathering } from "../events/gathering.js";
import type { HookFacts } from "../webhooks.js";

const { actions, reducer, utils } = ChatServer;
type Action = Parameters<typeof reducer>[1];
export const START = Date.parse("2026-12-26T10:00:00.000Z");
const joinedAt = "2026-12-01T10:00:00.000Z";

/**
 * Ann and Olga are administrators, Cleo and Dan members, Eve is nobody.
 * Everyone reads #general and #help, only Dan and the administrators #ops.
 */
const chat = () =>
  [
    actions.setServerProfile({ name: "Team" }),
    actions.addRole({
      id: "admin",
      name: "Admin",
      color: "#ffffff",
      permissions: ["ADMINISTRATOR"],
      hoist: true,
    }),
    ...["Ann", "Olga", "Cleo", "Dan"].map((name) =>
      actions.addMember({ id: name.toLowerCase(), name, joinedAt }),
    ),
    actions.assignRole({ memberId: "ann", roleId: "admin" }),
    actions.assignRole({ memberId: "olga", roleId: "admin" }),
    ...["general", "help", "ops"].map((id) =>
      actions.addChannel({ id: `${id}-id`, name: id, kind: "TEXT" }),
    ),
    actions.setChannelPrivacy({ channelId: "ops-id", private: true }),
    actions.setChannelAccess({
      channelId: "ops-id",
      memberId: "dan",
      level: "WRITE",
    }),
  ].reduce(applied, utils.createDocument());

function applied(document: ReturnType<typeof utils.createDocument>, a: Action) {
  const next = reducer(document, a);
  const error = next.operations.global.at(-1)?.error;
  if (error) throw new Error(error);
  return next;
}

export const nothingSpent = {
  costIsEstimate: false,
  tokensIn: 0,
  tokensOut: 0,
  steps: 1,
};
export const said = (text: string, costUsd = 0.01): AskResult => ({
  ...nothingSpent,
  ok: true,
  text,
  endedBy: "ANSWER",
  costUsd,
});

export const SETTINGS: BotInput = {
  name: "Fred",
  purpose: "Knows the team",
  instructions: "",
  examples: [],
  strictPrivacy: true,
  makesPictures: true,
  askers: "EVERYONE",
  askerIds: [],
  directAskers: "EVERYONE",
  directAskerIds: [],
  monthlyLimitUsd: 20,
  dailyLimitUsd: 5,
  questionsPerPerson: 20,
};

export type Asked = AskOptions & {
  call: (name: string, args?: object) => Promise<string>;
};

export async function standIn() {
  let document = chat();
  let clock = START;
  let count = 0;
  const messages: ReadMessage[] = [];
  const conversations = new Map<string, ConversationState>();
  const posts: BotMessage[] = [];
  const reactions: Array<{ id: string; emoji: string; by: string }> = [];
  const works: Work[] = [];
  const jobEnds: JobEnd[] = [];
  const jobsChanged: string[] = [];
  const changesTold: string[] = [];
  const warnings: string[] = [];
  const edits: Array<{ id: string; content: string }> = [];
  const toldTasks: Task[] = [];
  const needed: Task[] = [];
  const stored: MadeFile[] = [];
  const files = new Map<string, Uint8Array>();
  const out = new Set<string>();
  const blocked = new Set<string>();
  const asked: Asked[] = [];
  const locks = new Map<string, Promise<unknown>>();
  const store = createTestRelationalDb();
  const db = await store.createNamespace<BotsDB>(BOTS_NAMESPACE);
  await setUpBots(db);
  const eventsDb = await store.createNamespace<EventsDB>(EVENTS_NAMESPACE);
  await setUpEvents(eventsDb);
  /** The incoming webhooks of the chat, by their ids. */
  const hooks = new Map<string, HookFacts>();
  const gathering = new Gathering({
    db: () => Promise.resolve(eventsDb),
    now: () => clock,
    followers: () => ({ [TRIGGERS]: bots.triggers }),
    canPost: () => world.canPost,
    find: (ids) => deps.find(ids),
    warn: (text) => void warnings.push(text),
  });
  const apps = standInApps();
  const world = {
    /** What the AI does with a question. */
    think: (options: Asked): Promise<AskResult> => {
      void options;
      return Promise.resolve(said("Hello!"));
    },
    beforePost: () => Promise.resolve(),
    canPost: true,
    /** What services listen for: none is there, unless a test has some. */
    wordsIn: (() => Promise.resolve([])) as BotDeps["wordsIn"],
    gone: false,
    /** How often the chat was read. */
    chatReads: 0,
    provesPeople: true,
    hasWebhooks: true,
  };
  const change = (list: readonly Action[]) => {
    document = list.reduce(applied, document);
  };
  const state = (): ServerState => document.state.global;

  const deps: BotDeps = {
    apps: apps.deps,
    db: () => Promise.resolve(db),
    now: () => clock,
    ai: {
      askBot: (options) => {
        const call = async (name: string, args: object = {}) => {
          const tool = options.tools.find((one) => one.name === name);
          if (!tool) throw new Error(`no tool ${name}`);
          return (await tool.run(args, options.signal)).text;
        };
        const all = { ...options, call };
        asked.push(all);
        return world.think(all);
      },
      checkKey: (_, key) =>
        Promise.resolve(
          key.startsWith("good")
            ? {
                ok: true,
                facts: {
                  hint: "good…",
                  limitUsd: 10,
                  remainingUsd: 10,
                  expiresAt: null,
                  keyPage: "https://openrouter.ai/settings/keys",
                },
              }
            : {
                ok: false,
                reason: "KEY_REFUSED",
                message: "OpenRouter doesn't know this key.",
              },
        ),
      listModels: () =>
        Promise.resolve([
          {
            id: "maker/model",
            name: "Model",
            company: "Maker",
            keepsNothing: true,
            readsPictures: true,
            readsPdfs: false,
            usesTools: true,
            contextTokens: 1000,
            inUsd: 1,
            outUsd: 1,
            perAnswerUsd: 0.01,
            suggested: null,
            free: false,
          },
          {
            id: "maker/keeps",
            name: "Keeps",
            company: "Maker",
            keepsNothing: false,
            readsPictures: false,
            readsPdfs: false,
            usesTools: true,
            contextTokens: null,
            inUsd: null,
            outUsd: null,
            perAnswerUsd: null,
            suggested: null,
            free: true,
          },
        ]),
      beginLogin: ({ returnTo }) => ({
        url: `https://openrouter.ai/auth?back=${returnTo}`,
        state: `state-${++count}`,
        verifier: "secret",
      }),
      finishLogin: ({ code }) =>
        Promise.resolve(
          code === "right"
            ? { ok: true, key: "good-from-login" }
            : { ok: false, message: "That didn't work." },
        ),
      makePicture: () =>
        Promise.resolve({
          ok: true,
          bytes: PNG,
          mimeType: "image/png",
          costUsd: 0.04,
        }),
    },
    chat: () => {
      world.chatReads++;
      return Promise.resolve(world.gone ? null : state());
    },
    conversation: (id) => Promise.resolve(conversations.get(id) ?? null),
    glance: (id) => Promise.resolve(conversations.get(id) ?? null),
    changeGroup: (id, actor, change) => {
      const group = conversations.get(id);
      if (!group?.participants.some((one) => one.id === actor)) {
        return Promise.reject(new Error("They aren't in this group"));
      }
      const others = group.participants.filter((one) => one.id !== change.id);
      const joined =
        change.is === "join"
          ? [{ id: change.id, name: change.name, avatarColor: null, joinedAt }]
          : [];
      conversations.set(id, { ...group, participants: [...others, ...joined] });
      return Promise.resolve();
    },
    isGone: () => Promise.resolve(world.gone),
    isShutOut: (_, id) => Promise.resolve(out.has(id)),
    isBanned: (_, id) => Promise.resolve(out.has(id)),
    isBlocked: (_, id) => Promise.resolve(blocked.has(id)),
    people: () =>
      Promise.resolve(state().members.map(({ id, name }) => ({ id, name }))),
    formerNames: () => Promise.resolve(new Map()),
    wordsIn: (serverId, hearing) => world.wordsIn(serverId, hearing),
    change: (_, changes) => {
      change(changes.flatMap(asActions));
      return Promise.resolve();
    },
    canPost: () => world.canPost,
    // As careless as can be: what may be read isn't its business.
    find: (ids) =>
      Promise.resolve(ids.flatMap((id) => messages.filter((m) => m.id === id))),
    page: (of) => {
      const listed = messages
        .filter((m) => m.channelId === of.channelId)
        .filter((m) => isOnPage({ ...of, since: null }, m))
        .sort((a, b) => (isBefore(a, b) ? -1 : 1));
      return Promise.resolve(
        of.after ? listed.slice(0, of.limit) : listed.slice(-of.limit),
      );
    },
    search: ({ words }) =>
      Promise.resolve(
        messages.filter((m) =>
          words.every((word) => m.content.toLowerCase().includes(word)),
        ),
      ),
    times: ({ serverId, channels, authorId, since, before }) =>
      Promise.resolve(
        messages
          .filter((m) => m.authorId === authorId)
          .filter((m) => m.createdAt > since && m.createdAt < before)
          .filter((m) => isWithin(channels, serverId, m))
          .map((m) => m.createdAt)
          .sort()
          .reverse(),
      ),
    bytesOf: (_, { id }, most = Infinity) => {
      const bytes = files.get(id);
      if (!bytes) return Promise.reject(new Error("gone"));
      if (bytes.length > most) return Promise.reject(new Error("too large"));
      return Promise.resolve(bytes);
    },
    store: (_, file) => {
      stored.push(file);
      const { fileName, mimeType, bytes } = file;
      const id = `stored-${stored.length}`;
      const sizeBytes = bytes.length;
      return Promise.resolve({ id, ref: id, fileName, mimeType, sizeBytes });
    },
    post: async (message) => {
      await world.beforePost();
      if (messages.some((m) => m.id === message.id)) return;
      posts.push(message);
      messages.push({
        ...message,
        bucketId: "bucket",
        createdAt: new Date(clock).toISOString(),
        deleted: false,
        replyToId: message.replyTo?.id ?? null,
        reply: message.replyTo && { authorId: message.replyTo.authorId },
        attachments: [],
      });
    },
    react: ({ id }, emoji, by) => {
      reactions.push({ id, emoji, by });
      return Promise.resolve();
    },
    edit: (id, content) => {
      edits.push({ id, content });
      const message = messages.find((one) => one.id === id);
      if (message) message.content = content;
      return Promise.resolve();
    },
    bytesOfStored: (_, { id }) => {
      const bytes = stored.at(Number(id.split("-")[1]) - 1)?.bytes;
      return bytes ? Promise.resolve(bytes) : Promise.reject(new Error("gone"));
    },
    tellTask: (task) => void toldTasks.push(task),
    needs: (task) => void needed.push(task),
    jobEnded: (ended) => {
      jobEnds.push(ended);
      bots.jobEnded(ended);
    },
    jobsChanged: (_, channelId) => void jobsChanged.push(channelId),
    changeTold: (_, __, ___, id) => void changesTold.push(id),
    provesPeople: () => world.provesPeople,
    hasWebhooks: () => world.hasWebhooks,
    hook: (id) => Promise.resolve(hooks.get(id) ?? null),
    events: () => gathering,
    tell: (work) => void works.push({ ...work }),
    changed: () => undefined,
    lock: async (key, task) => {
      const run = (locks.get(key) ?? Promise.resolve()).then(task, task);
      locks.set(
        key,
        run.catch(() => undefined),
      );
      return run;
    },
    warn: (text) => void warnings.push(text),
  };
  const keys = {
    seal: (value: string, to: string) =>
      Buffer.from(`${to}\n${value}`).toString("base64"),
    open: (sealed: string, to: string) => {
      const [bound, value] = Buffer.from(sealed, "base64")
        .toString()
        .split("\n");
      if (bound !== to) throw new Error("not for this one");
      return value;
    },
  };
  const bots = new Bots(deps);
  await bots.start(keys);
  gathering.start();
  /** What `post` told them, which they may still be hearing of. */
  const heard = new Set<Promise<void>>();
  const settled = bots.settled.bind(bots);
  bots.settled = async () => {
    while (heard.size > 0) await Promise.all(heard);
    await settled();
  };
  let isClosed = false;
  /** Each database takes much memory. */
  const close = async () => {
    if (isClosed) return;
    isClosed = true;
    await gathering.stop();
    await bots.stop();
    await store.destroy();
  };
  onTestFinished(close);
  const by = (actor: string): By => ({
    serverId: "team",
    state: state(),
    actor,
  });

  /** Puts a message there that nobody hears of. */
  const write = (
    channelId: string,
    authorId: string,
    content: string,
    more: { replyTo?: string; files?: ReadFile[]; at?: number } = {},
  ): ReadMessage => {
    clock += 1000;
    const other = messages.find(({ id }) => id === more.replyTo);
    const known = state().members.find(({ id }) => id === authorId);
    const message: ReadMessage = {
      id: `message-${++count}`,
      serverId: conversations.has(channelId) ? channelId : "team",
      channelId,
      bucketId: "bucket",
      authorId,
      authorName: known?.name ?? authorId,
      content,
      createdAt: new Date(more.at ?? clock).toISOString(),
      deleted: false,
      replyToId: other?.id ?? null,
      reply: other ? { authorId: other.authorId } : null,
      attachments: more.files ?? [],
    };
    messages.push(message);
    return message;
  };
  /** A webhook that writes into a channel, as its administrator made it. */
  const makeHook = (more: Partial<HookFacts> = {}): HookFacts => {
    const id = more.id ?? `hook${hooks.size + 1}`;
    const channelId = more.channelId ?? "general-id";
    const seals = { ADDRESS: id, CHANNEL: channelId, SIGNATURE: "", OWNER: "" };
    const facts: HookFacts = {
      ...{ id, serverId: "team", name: "Grafana", channelId, standing: "ON" },
      seals,
      ...more,
    };
    hooks.set(id, facts);
    return facts;
  };
  /** Something comes in through a webhook, as webhooks.ts has it written. */
  const comeIn = async (hookId: string, content: string): Promise<string> => {
    const channelId = hooks.get(hookId)?.channelId ?? "general-id";
    const coming = {
      ...{ id: `event-${++count}`, serverId: "team", channelId },
      ...{ authorId: `webhook:${hookId}`, mayBeThere: false },
    };
    clock += 1000;
    const isStored = await gathering.coming(coming);
    const message = write(channelId, coming.authorId, content);
    Object.assign(message, { id: coming.id, authorName: "Grafana" });
    await isStored();
    return coming.id;
  };
  /** So long later, whatever came in is looked at, and done. */
  const later = async (ms = GATHER_MS) => {
    clock += ms;
    await gathering.look();
    await bots.settled();
    await gathering.look();
    await bots.settled();
  };
  /** As a person who posts: the bots hear of it. */
  const post = (...args: Parameters<typeof write>): ReadMessage => {
    const message = write(...args);
    const conversation = conversations.get(message.serverId) ?? null;
    const heardBy = conversation
      ? { ...state(), members: conversation.participants as never }
      : state();
    const said = { message, state: heardBy, conversation, proved: true };
    const hearing = (async () => {
      const again = { message, conversation, proved: true, isAgain: false };
      for (const one of await bots.meant(said)) {
        await bots.carryOut({ ...one, ...again });
      }
    })().finally(() => heard.delete(hearing));
    heard.add(hearing);
    return message;
  };
  /** Posts, and waits until the bots are done. */
  const ask = async (...args: Parameters<typeof write>) => {
    const message = post(...args);
    await bots.settled();
    return message;
  };
  /** A bot that is ready to answer in #general, or as told. */
  const make = async (
    settings: Partial<BotInput> = {},
    channels: Array<[string, "MENTIONED" | "READS", boolean]> = [
      ["general-id", "MENTIONED", true],
    ],
  ) => {
    const input = { ...SETTINGS, ...settings };
    const { id } = await bots.save(by("ann"), null, input);
    await bots.setKey(by("ann"), id, "OPENROUTER", "good-key");
    await bots.save(by("ann"), id, { ...input, model: "maker/model" });
    for (const [channelId, listening, older] of channels) {
      await bots.setChannel(by("ann"), id, channelId, listening, older);
    }
    return id;
  };
  const talk = (person: string, botId: string) => {
    const id = `talk-${person}-${botId}`;
    const people = [person, `bot:${botId}`];
    conversations.set(id, {
      kind: "DIRECT",
      name: null,
      createdBy: person,
      participants: people.map((one) => ({
        id: one,
        name: state().members.find((m) => m.id === one)?.name ?? one,
        avatarColor: null,
        joinedAt,
      })),
    });
    return id;
  };
  const makeGroup = (id: string, ...people: string[]) => {
    conversations.set(id, {
      kind: "GROUP",
      name: null,
      createdBy: people[0],
      participants: people.map((one) => ({
        id: one,
        name: state().members.find((m) => m.id === one)?.name ?? one,
        avatarColor: null,
        joinedAt,
      })),
    });
    return id;
  };
  return {
    close,
    world,
    makeGroup,
    bots,
    db,
    deps,
    keys,
    by,
    change,
    state,
    write,
    post,
    ask,
    make,
    talk,
    messages,
    conversations,
    posts,
    reactions,
    works,
    jobEnds,
    jobsChanged,
    changesTold,
    warnings,
    edits,
    toldTasks,
    needed,
    stored,
    files,
    out,
    blocked,
    asked,
    apps,
    ...{ hooks, makeHook, comeIn, later, gathering, eventsDb },
    pass: (ms: number) => void (clock += ms),
    runs: (id: string) => bots.runs(by("ann"), id, null),
    /** All that the AI was given, as one text. */
    given: () =>
      asked
        .flatMap(({ system, turns }) => [
          system,
          ...turns.flatMap(({ parts }) =>
            parts.map((part) =>
              "text" in part ? part.text : `[${part.type}]`,
            ),
          ),
        ])
        .join("\n"),
  };
}

function asActions(change: MemberChange): Action[] {
  const { id } = change;
  switch (change.is) {
    case "join":
      return [
        actions.addMember({
          id,
          name: change.name,
          avatarColor: change.color,
          joinedAt,
        }),
      ];
    case "rename":
      return [actions.updateMember({ id, name: change.name })];
    case "leave":
      return [actions.removeMember({ id })];
    case "access": {
      const { channelId, level } = change;
      return [
        level === null
          ? actions.removeChannelAccess({ channelId, memberId: id })
          : actions.setChannelAccess({ channelId, memberId: id, level }),
      ];
    }
  }
}

/** One white pixel. */
export const PNG = new Uint8Array(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  ),
);
