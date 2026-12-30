/** A service that reads along: what it gets, from where, and who is told. */
import { describe, expect, it, vi } from "vitest";
import { ChatServer } from "../../../document-models/chat-server/index.js";
import { MessageIndex } from "../../../processors/message-index/processor.js";
import type { DB } from "../../../processors/message-index/schema.js";
import type { ChannelMessageBody } from "../outgoing-bodies.js";
import { EXAMPLES } from "../outgoing-examples.js";
import {
  ANN,
  BOB,
  CLEO,
  DAN,
  failure,
  GUEST,
  service,
} from "../outgoing-stand-in.js";
import { atEveryWrite, type Power } from "../stand-in-db.js";
import { type Lent, withKey, type WithKey } from "./stand-in.js";

const { actions } = ChatServer;
type Shown = Record<string, unknown>;
type Event = { result: string; reason: string | null; messageId: string };

const team = (world: WithKey, who = ANN, webhookId = world.id) => ({
  ...{ serverId: "team", userId: who, webhookId },
});
/** Switches it on or off, as the page of the bot does. */
const read = async (
  world: WithKey,
  {
    on = true,
    who = ANN,
    channelId = world.general,
    isPrivate = false,
    webhookId = world.id,
    signedIn = true,
  } = {},
) => {
  const name = "powerChatReadAlongOutgoingWebhook";
  const args = { ...team(world, who, webhookId), channelId, on, isPrivate };
  const shown = await world.ask<Shown>(name, signedIn ? who : undefined, args);
  await world.settled();
  return shown;
};
/** All bodies of a kind that came to its address. */
const got = ({ to }: WithKey, event = "channel_message") =>
  (to.bodies() as unknown as ChannelMessageBody[]).filter(
    (body) => (body.event as string) === event,
  );
const texts = (bodies: readonly ChannelMessageBody[]) =>
  bodies.map(({ messages: [{ text }] }) => text);
/** What a program took, but for the orders among it. */
const beside = (lent: readonly Lent[]) =>
  lent
    .filter(({ body }) => (body.event as string) === "channel_message")
    .map(({ body }) => body as unknown as ChannelMessageBody);
const events = (world: WithKey, webhookId = world.id) =>
  world.ask<Event[]>(
    "powerChatOutgoingEvents",
    ANN,
    team(world, ANN, webhookId),
  );
/** What the server wrote in the bot's name, but for what stands under one. */
const notes = (world: WithKey) =>
  world
    .messages()
    .filter(({ id, replyToId }) => id.startsWith("out-") && !replyToId)
    .map(({ content }) => content);
const listed = async (world: WithKey, viewerId = CLEO) => {
  const { bots } = await world.ask<{ bots: Shown[] }>(
    "powerChatBotDirectory",
    viewerId === GUEST ? undefined : viewerId,
    { serverId: "team", viewerId },
  );
  return bots.find(({ handle }) => handle === "fleet");
};
const readsIn = async (world: WithKey, viewerId = CLEO) =>
  (await listed(world, viewerId))?.readsAlongIn;
const rows = async (world: WithKey) =>
  (await world.db()).selectFrom("service_reading").selectAll().execute();
const quiet = (world: WithKey, isQuiet: boolean, who = CLEO) =>
  world.ask("powerChatQuietOutgoingWebhook", who, {
    ...{ ...team(world, who), channelId: world.general, quiet: isQuiet },
  });

const push = (more = {}) => {
  // The clock of an earlier world in the same test stands still.
  vi.spyOn(Date, "now").mockRestore();
  return withKey({ via: "PUSH", ...more });
};

describe("what it gets", () => {
  it("is nothing until its owner switches it on", async () => {
    const world = await push();
    await world.post("A secret");
    expect(got(world)).toEqual([]);
    expect(await readsIn(world)).toEqual([]);
    await read(world);
    await world.post("The deploy is done", { as: CLEO });
    expect(texts(got(world))).toEqual(["The deploy is done"]);
  });

  it("is what the example says, and can't be taken for an order", async () => {
    const world = await push();
    await read(world);
    const { id } = await world.post("The deploy is done", { as: CLEO });
    const [body] = got(world);
    expect(Object.keys(body).sort()).toEqual(
      Object.keys(EXAMPLES.channel_message).sort(),
    );
    expect(body).toMatchObject({
      ...{ version: 1, event: "channel_message" },
      bot: { id: world.id, name: "The fleet" },
      chat: { id: "team" },
      channel: { id: world.general, name: "general" },
      messages: [
        {
          ...{ id, text: "The deploy is done", saidBy: "member" },
          author: {
            id: expect.stringMatching(/^person-[0-9a-f]{32}$/) as string,
            name: "Cleo",
          },
          inReplyTo: null,
        },
      ],
    });
    expect(Object.keys(body.messages[0]).sort()).toEqual(
      Object.keys(EXAMPLES.channel_message.messages[0]).sort(),
    );
    const { headers } = world.to.got.at(-1)!;
    expect(headers["x-powerchat-delivery"]).toBe(body.delivery);
    expect(headers).toHaveProperty("x-hub-signature-256");
    // No talk, no answer, no mark, and it isn't among the orders.
    const db = await world.db();
    expect(await db.selectFrom("outgoing_talks").selectAll().execute()).toEqual(
      [],
    );
    expect(await world.rows()).toEqual([]);
    expect(world.messages().find((one) => one.id === id)?.reactions).toEqual(
      [],
    );
    await world.post("Thanks", { replyToId: id });
    expect(got(world, "message")).toEqual([]);
    expect(await events(world)).toMatchObject([
      { result: "SENT", status: 202, channelId: world.general },
      { result: "SENT", messageId: id, event: "channel_message" },
    ]);
    expect(JSON.stringify(await events(world))).not.toMatch(/deploy|Cleo/);
  });

  it("tells people apart without the addresses of their wallets", async () => {
    const world = await push();
    const other = await service();
    vi.stubEnv("POWER_CHAT_WEBHOOK_HOSTS", `${world.to.host},${other.host}`);
    await world.restart();
    const { id: second } = await world.make({
      ...{ name: "Scout", word: "scout", address: other.address },
    });
    await read(world);
    await read(world, { webhookId: second });
    for (const as of [CLEO, BOB, CLEO]) await world.post("Hello", { as });
    const ids = got(world).map(({ messages: [{ author }] }) => author.id);
    expect(ids[0]).toBe(ids[2]);
    expect(new Set([...ids, CLEO, BOB]).size).toBe(4);
    for (const body of [...world.to.bodies(), ...other.bodies()]) {
      expect(JSON.stringify(body)).not.toContain(CLEO);
      expect(JSON.stringify(body)).not.toContain(BOB);
    }
    const theirs = other.bodies() as unknown as ChannelMessageBody[];
    expect(ids).not.toContain(theirs[0].messages[0].author.id);
  });

  it("is an order as an order, and only that", async () => {
    const world = await push();
    await read(world);
    await world.order("fix it");
    await world.post("@fleet", { as: CLEO });
    expect(got(world, "message")).toHaveLength(1);
    expect(texts(got(world))).toEqual(["@fleet"]);
  });

  it("is an order to another bot, too, and nothing that bots write", async () => {
    const world = await push();
    const other = await service();
    vi.stubEnv("POWER_CHAT_WEBHOOK_HOSTS", `${world.to.host},${other.host}`);
    await world.restart();
    const { id: second } = await world.make({
      ...{ name: "Scout", word: "scout", who: "EVERYONE" },
      address: other.address,
    });
    await read(world);
    await read(world, { webhookId: second });
    await world.post("@scout look", { as: CLEO });
    expect(texts(got(world))).toEqual(["@scout look"]);
    const [order] = other.bodies();
    expect(order).toMatchObject({ event: "message", text: "look" });
    // Neither what the one answers nor what it says by itself wakes the other.
    await world.answer(order.answerUrl, "Found it");
    await world.say({ text: "An alert" });
    await world.settled();
    expect(texts(got(world))).toEqual(["@scout look"]);
    expect(other.got).toHaveLength(1);
    // What a person writes comes to both.
    await world.post("Hello", { as: CLEO });
    expect(texts(got(world))).toEqual(["@scout look", "Hello"]);
    expect(other.got).toHaveLength(2);
  });

  it("is only from its channel, and never from another chat", async () => {
    const world = await push();
    const second = `${world.general}-2`;
    await world.change(world.id, { channelIds: [world.general, second] });
    await read(world);
    await world.post("elsewhere", { channelId: second });
    // The same id for a channel, in a chat that somebody else made.
    const others = world.world.chats.get("others")!;
    const channel = { id: world.general, name: "x", kind: "TEXT" } as const;
    world.world.chats.set(
      "others",
      ChatServer.reducer(others, actions.addChannel(channel)),
    );
    await world.post("another chat", { serverId: "others" });
    await world.post("here");
    expect(texts(got(world))).toEqual(["here"]);
    // The others weren't even noted.
    expect(await events(world)).toHaveLength(1);
  });

  it("quotes only what it could have read", async () => {
    const world = await push();
    const before = await world.post("The old password");
    await read(world);
    const since = await world.post("A new question");
    const own = await world.say({ text: "An alert of mine" });
    const quoted = async (replyToId: string) => {
      await world.post("Yes", { as: CLEO, replyToId });
      return got(world).at(-1)?.messages[0].inReplyTo;
    };
    expect(await quoted(before.id)).toBeNull();
    expect(await quoted(since.id)).toEqual({
      ...{ text: "A new question", author: "Ann" },
    });
    expect(await quoted(own.body.id as string)).toEqual({
      ...{ text: "An alert of mine", author: "The fleet" },
    });
    expect(JSON.stringify(got(world))).not.toContain("password");
  });

  it("is what guests write, too, and no files", async () => {
    const world = await push();
    await read(world);
    await world.post("Hi", { as: GUEST, signedIn: false });
    expect(got(world)).toMatchObject([
      { messages: [{ author: { name: "Gus" } }] },
    ]);
  });
});

describe("the channel", () => {
  it("is told before the first message goes out, and when it ends", async () => {
    const world = await push();
    await read(world);
    expect(notes(world)).toEqual([
      `The fleet reads along here from now on. Every message that people write in this channel goes to ${world.to.host}, which Ann runs. What was written before doesn't.`,
    ]);
    expect(await readsIn(world)).toEqual([world.general]);
    // Again says it once.
    await read(world);
    expect(notes(world)).toHaveLength(1);
    await read(world, { on: false });
    await read(world, { on: false });
    expect(notes(world).slice(1)).toEqual([
      "The fleet no longer reads along here: whoever runs it switched that off.",
    ]);
    expect(await readsIn(world)).toEqual([]);
    expect(await rows(world)).toEqual([]);
    await world.post("too late");
    expect(got(world)).toEqual([]);
  });

  it("sees at any time who reads along there", async () => {
    const world = await push();
    const ops = `${world.general}-ops`;
    await world.change(world.id, { channelIds: [world.general, ops] });
    await read(world);
    await read(world, { channelId: ops, isPrivate: true });
    expect(await readsIn(world, ANN)).toEqual([world.general, ops]);
    // Not of a channel that they can't see.
    expect(await readsIn(world, CLEO)).toEqual([world.general]);
    expect(await readsIn(world, GUEST)).toEqual([world.general]);
    const here = { serverId: "team", viewerId: CLEO };
    expect(
      await world.ask("powerChatOutgoingHere", CLEO, {
        ...{ ...here, channelId: world.general },
      }),
    ).toMatchObject([{ readsAlong: true, ownerName: "Ann" }]);
    expect(await world.call(["GET", "me"])).toMatchObject({
      body: { channels: [{ readsAlong: true }, { readsAlong: true }] },
    });
  });

  it("isn't read when it can't be told", async () => {
    const world = await push();
    const { execute } = world.writer;
    const works = execute.getMockImplementation();
    execute.mockImplementation(() => {
      throw new Error("the disk is full");
    });
    await read(world);
    if (works) execute.mockImplementation(works);
    await world.post("nobody knows yet");
    expect(got(world)).toEqual([]);
    expect(await readsIn(world)).toEqual([]);
    await world.later(61_000);
    expect(notes(world)).toHaveLength(1);
    await world.post("now they do");
    expect(texts(got(world))).toEqual(["now they do"]);
  });

  it("is told anew when its messages go to another place", async () => {
    const world = await push();
    await read(world);
    const other = await service();
    vi.stubEnv("POWER_CHAT_WEBHOOK_HOSTS", `${world.to.host},${other.host}`);
    await world.restart();
    await world.change(world.id, { address: other.address });
    await world.settled();
    expect(notes(world)).toHaveLength(2);
    expect(notes(world)[1]).toContain(`goes to ${other.host}, which Ann runs`);
    await world.change(world.id, { via: "PULL" });
    await world.settled();
    expect(notes(world)[2]).toContain("goes to Ann's program");
  });

  it("hears that it ends, also when it wasn't told of the new place", async () => {
    const world = await push();
    await read(world);
    const other = await service();
    vi.stubEnv("POWER_CHAT_WEBHOOK_HOSTS", `${world.to.host},${other.host}`);
    await world.restart();
    const { execute } = world.writer;
    const works = execute.getMockImplementation()!;
    execute.mockImplementation(() => {
      throw new Error("the disk is full");
    });
    await world.change(world.id, { address: other.address });
    await world.settled();
    execute.mockImplementation(works);
    expect(await rows(world)).toMatchObject([{ state: "STARTING" }]);
    await read(world, { on: false });
    expect(await rows(world)).toEqual([]);
    expect(notes(world)).toEqual([
      expect.stringContaining("reads along here from now on"),
      expect.stringContaining("no longer reads along here"),
    ]);
  });

  it("has notes that the bot itself can't change", async () => {
    const world = await push();
    await read(world);
    const [{ id }] = world.messages().filter((one) => /^out-/.test(one.id));
    const way = ["PATCH", `messages/${id}`] as const;
    expect(await world.call(way, { text: "Nothing" })).toMatchObject({
      status: 404,
    });
  });
});

describe("who switches it on", () => {
  it("is only whoever runs it, signed in, for a channel it is in", async () => {
    const world = await push();
    for (const [who, code] of [
      [BOB, "NOT_YOURS"],
      [CLEO, "FORBIDDEN"],
    ] as const) {
      expect(await failure(read(world, { who }))).toBe(code);
    }
    expect(await failure(read(world, { who: DAN }))).not.toBeNull();
    expect(await failure(read(world, { signedIn: false }))).not.toBeNull();
    const elsewhere = { channelId: `${world.general}-2` };
    expect(await failure(read(world, elsewhere))).toBe("CHANNEL_GONE");
    expect(await rows(world)).toEqual([]);
    // Nor does another administrator switch it off: they can pause the bot.
    await read(world);
    expect(await failure(read(world, { who: BOB, on: false }))).toBe(
      "NOT_YOURS",
    );
  });

  it("is refused when the channel isn't as they saw it", async () => {
    const world = await push();
    expect(await failure(read(world, { isPrivate: true }))).toBe(
      "CHANGED_SINCE",
    );
    const { general: channelId } = world;
    world.inChat(actions.setChannelPrivacy({ channelId, private: true }));
    expect(await failure(read(world))).toBe("CHANGED_SINCE");
    expect(await rows(world)).toEqual([]);
  });

  it("is its owner in an old channel that doesn't say whether it is private", async () => {
    const world = await push();
    const chat = structuredClone(world.world.chats.get("team")!);
    const { channels } = chat.state.global;
    channels.find(({ id }) => id === world.general)!.private = null;
    world.world.chats.set("team", chat);
    expect(await failure(read(world, { isPrivate: true }))).toBe(
      "CHANGED_SINCE",
    );
    await read(world);
    await world.post("among all");
    expect(texts(got(world))).toEqual(["among all"]);
  });

  it("is nobody where the server doesn't check who is writing", async () => {
    const world = await push();
    await read(world);
    const { config } = world.current.api.authorizationService as unknown as {
      config: { policy: string };
    };
    config.policy = "OPEN";
    expect(await failure(read(world))).toBe("NEEDS_SIGN_IN");
    await world.post("Hello");
    expect(got(world)).toEqual([]);
    expect(notes(world)[1]).toContain("doesn't check any more who is writing");
    expect(await readsIn(world)).toEqual([]);
  });
});

type Change = (world: WithKey) => Promise<unknown> | void;
const setPrivate = (
  { inChat, general: channelId }: WithKey,
  isPrivate = true,
) => inChat(actions.setChannelPrivacy({ channelId, private: isPrivate }));

describe("it ends", () => {
  it.each<[string, Change, string, Change | null]>([
    [
      "when the channel becomes private",
      (world) => setPrivate(world),
      "this channel became private.",
      (world) => setPrivate(world, false),
    ],
    [
      "when somebody tells the bot to be quiet there",
      (world) => quiet(world, true),
      "it was told to be quiet.",
      (world) => quiet(world, false, BOB),
    ],
    [
      "when it is handed over",
      async (world) => {
        const name = "powerChatHandOverOutgoingWebhook";
        await world.ask(name, ANN, { ...team(world), toId: BOB });
        await world.accept(BOB);
      },
      "somebody else runs it now.",
      null,
    ],
    [
      "when it is taken over",
      async (world) => {
        world.inChat(actions.unassignRole({ memberId: ANN, roleId: "admin" }));
        const name = "powerChatTakeOverOutgoingWebhook";
        await world.ask(name, BOB, team(world, BOB));
      },
      "somebody else runs it now.",
      (world) =>
        world.change(
          world.id,
          { paused: false, address: world.to.address },
          BOB,
        ),
    ],
    [
      "when its owner is no administrator any more",
      ({ inChat }) =>
        inChat(actions.unassignRole({ memberId: ANN, roleId: "admin" })),
      "whoever ran it is no longer an administrator, or can't open this chat any more.",
      ({ inChat }) =>
        inChat(actions.assignRole({ memberId: ANN, roleId: "admin" })),
    ],
    [
      "when it is taken out of the channel",
      (world) => world.change(world.id, { channelIds: [`${world.general}-2`] }),
      "it isn't in this channel any more.",
      (world) => world.change(world.id, { channelIds: [world.general] }),
    ],
  ])("%s, and doesn't come back by itself", async (_, end, why, back) => {
    const world = await push();
    await read(world);
    await world.post("one");
    await end(world);
    await world.post("two");
    await world.later(61_000);
    expect(notes(world).at(-1)).toBe(
      `The fleet no longer reads along here: ${why}`,
    );
    expect(await rows(world)).toEqual([]);
    await back?.(world);
    await world.later(61_000);
    await world.post("three");
    expect(texts(got(world))).toEqual(["one"]);
    expect(notes(world)).toHaveLength(2);
  });

  it("when the bot is deleted, which the channel hears", async () => {
    const world = await push();
    await read(world);
    await world.ask("powerChatDeleteOutgoingWebhook", BOB, team(world, BOB));
    await world.settled();
    expect(notes(world).at(-1)).toContain("it was deleted.");
    const db = await world.db();
    for (const table of ["service_reading", "service_events"] as const) {
      expect(await db.selectFrom(table).selectAll().execute()).toEqual([]);
    }
  });

  it("while it is paused, and goes on with a note of its own", async () => {
    const world = await push();
    await read(world);
    await world.change(world.id, { paused: true }, BOB);
    await world.post("during the pause");
    await world.later(61_000);
    expect(notes(world)).toHaveLength(2);
    expect(notes(world)[1]).toContain("it is paused.");
    expect(await readsIn(world, ANN)).toEqual([]);
    await world.change(world.id, { paused: false });
    await world.settled();
    expect(notes(world)[2]).toContain("reads along here from now on");
    await world.post("after it");
    expect(texts(got(world))).toEqual(["after it"]);
  });

  it("in a private channel only until its owner allows that anew", async () => {
    const world = await push();
    await read(world);
    setPrivate(world);
    await world.later(61_000);
    expect(await rows(world)).toEqual([]);
    await read(world, { isPrivate: true });
    await world.post("among us");
    expect(texts(got(world))).toEqual(["among us"]);
  });

  it("when that is said while the channel is still being told", async () => {
    const world = await push();
    const { execute } = world.writer;
    const works = execute.getMockImplementation()!;
    let goOn: () => void = () => undefined;
    const wait = new Promise<void>((done) => (goOn = done));
    execute.mockImplementationOnce(async (...args) => {
      await wait;
      return works(...args);
    });
    const on = read(world);
    await vi.waitFor(() => expect(execute).toHaveBeenCalled());
    const off = read(world, { on: false });
    await new Promise((done) => setTimeout(done, 100));
    goOn();
    await Promise.all([on, off]);
    await world.settled();
    expect(await rows(world)).toEqual([]);
    expect(notes(world)).toEqual([
      expect.stringContaining("reads along here from now on"),
      expect.stringContaining("no longer reads along here"),
    ]);
  });

  it("before what waits goes out", async () => {
    const world = await withKey();
    await read(world);
    await world.post("waits");
    await read(world, { on: false });
    await read(world);
    expect(await world.take()).toEqual([]);
    expect(await events(world)).toMatchObject([
      { result: "FAILED", reason: "It doesn't read along there any more." },
    ]);
  });
});

describe("a message that waits", () => {
  it.each<[string, (world: WithKey, id: string) => unknown, string]>([
    [
      "whose author was removed",
      ({ inChat }) => inChat(actions.removeMember({ id: CLEO })),
      "Its author is no longer in this channel.",
    ],
    [
      "whose author was banned",
      ({ world }) => world.banned.add(CLEO),
      "Its author is no longer in this channel.",
    ],
    [
      "that was deleted",
      (world, id) =>
        world.ask("powerChatDelete", CLEO, {
          ...{ serverId: "team", actorId: CLEO, messageId: id },
        }),
      "The message was deleted.",
    ],
  ])("%s doesn't go out", async (_, change, reason) => {
    const world = await withKey();
    await read(world);
    const { id } = await world.post("waits", { as: CLEO });
    await change(world, id);
    expect(await world.take()).toEqual([]);
    expect(await events(world)).toMatchObject([{ result: "FAILED", reason }]);
  });

  it("goes out as it reads by then", async () => {
    const world = await withKey();
    await read(world);
    const { id } = await world.post("the frist", { as: CLEO });
    await world.ask("powerChatEdit", CLEO, {
      ...{ serverId: "team", actorId: CLEO, messageId: id, content: "first" },
    });
    expect(texts(beside(await world.take()))).toEqual(["first"]);
  });

  it("is over after 15 minutes, and the chat isn't told", async () => {
    const world = await withKey();
    await read(world);
    const { id } = await world.post("waits");
    await world.later(15 * 60_000 + 1000);
    expect(await world.take()).toEqual([]);
    expect(world.under(id)).toEqual([]);
    expect(await events(world)).toMatchObject([
      { result: "FAILED", reason: "It couldn't go out within 15 minutes." },
    ]);
  });
});

describe("to an address", () => {
  it.each([503, 429, 400, "never"] as const)(
    "is tried once, whatever comes back (%s)",
    async (answer) => {
      const world = await push();
      await read(world);
      world.to.answers.push(answer);
      const { id } = await world.post("once");
      await world.later(60_000);
      await world.later(5 * 60_000);
      expect(world.to.got).toHaveLength(1);
      expect(world.under(id)).toEqual([]);
      expect(await events(world)).toMatchObject([{ result: "FAILED" }]);
    },
  );

  it("goes out once where two servers find it at the same time", async () => {
    const world = await push();
    await read(world);
    await world.post("once", { as: CLEO });
    const db = await world.db();
    const waits = { result: "WAITING", begun_at: null, status: null } as const;
    await db.updateTable("service_events").set(waits).execute();
    const both = [
      await world.start(true, world.store),
      await world.start(true, world.store),
    ];
    await Promise.all(both.map((api) => api.outgoing.sendDue()));
    await Promise.all(both.map((api) => api.outgoing.settled()));
    expect(texts(got(world))).toEqual(["once", "once"]);
  });

  it("holds up no order and no other bot while it is slow", async () => {
    const world = await push();
    const other = await service();
    vi.stubEnv("POWER_CHAT_WEBHOOK_HOSTS", `${world.to.host},${other.host}`);
    await world.restart();
    const { id: second } = await world.make({
      ...{ name: "Scout", word: "scout", address: other.address },
    });
    await read(world);
    await read(world, { webhookId: second });
    let answer: (status: number) => void = () => undefined;
    world.to.answers.push(new Promise<number>((done) => (answer = done)));
    const posts = ["one", "two", "@fleet now"].map((text) =>
      world.post(text, { as: CLEO }),
    );
    await vi.waitFor(() => expect(other.got).toHaveLength(3), 5000);
    await vi.waitFor(() => expect(got(world, "message")).toHaveLength(1), 5000);
    // One at a time: the second waits for the answer to the first.
    expect(got(world)).toHaveLength(1);
    answer(200);
    await Promise.all(posts);
    expect(got(world)).toHaveLength(2);
  });

  it("lets an order that is on its way go first", async () => {
    const world = await push();
    await read(world);
    let answer: (status: number) => void = () => undefined;
    world.to.answers.push(new Promise<number>((done) => (answer = done)));
    const order = world.order();
    await vi.waitFor(() => expect(got(world, "message")).toHaveLength(1), 5000);
    const other = world.post("beside it", { as: CLEO });
    await vi.waitFor(async () => expect(await events(world)).toHaveLength(1));
    await new Promise((done) => setTimeout(done, 100));
    expect(got(world)).toEqual([]);
    answer(200);
    await Promise.all([order, other]);
    expect(texts(got(world))).toEqual(["beside it"]);
  });
});

describe("to a program that asks", () => {
  it("comes after the orders, is lent once, and needs its lease", async () => {
    const world = await withKey();
    await read(world);
    await world.post("first", { as: CLEO });
    await world.order("an order");
    const lent = await world.take();
    expect(lent.map(({ body }) => body.event)).toEqual([
      ...["message", "channel_message"],
    ]);
    expect(texts(beside(lent))).toEqual(["first"]);
    const [, event] = lent;
    const wrong = { ...event, lease: "another" };
    expect(await world.ack([wrong])).toMatchObject({ status: 409 });
    expect(await world.ack(lent)).toMatchObject({
      status: 200,
      body: { refused: [] },
    });
    // The same again says the same.
    expect(await world.ack([event])).toMatchObject({ status: 200 });
    expect(await events(world)).toMatchObject([{ result: "SENT" }]);
    expect(await world.take()).toEqual([]);
  });

  it("holds back no order when it can't be made ready", async () => {
    const world = await withKey();
    await read(world);
    await world.post("first", { as: CLEO });
    await world.order("an order");
    const linkTo = vi
      .spyOn(world.current.api.outgoing["deps"], "linkTo")
      .mockRejectedValue(new Error("The database is away."));
    const lent = await world.take();
    expect(lent.map(({ body }) => body.event)).toEqual(["message"]);
    // With nothing to hand out, its program hears that something is wrong.
    const taking = ["POST", "events/take"] as const;
    expect(await world.call(taking, { wait: 0 })).toMatchObject({
      status: 503,
    });
    linkTo.mockRestore();
    expect(texts(beside(await world.take()))).toEqual(["first"]);
  });

  it("isn't lent again when nobody says that they have it", async () => {
    const world = await withKey();
    await read(world);
    await world.post("once");
    const lent = await world.take();
    expect(lent).toHaveLength(1);
    await world.later(61_000);
    expect(await world.take()).toEqual([]);
    expect(await world.ack(lent)).toMatchObject({ status: 409 });
    expect(await events(world)).toMatchObject([
      {
        result: "FAILED",
        reason: expect.stringMatching(/picked up/) as string,
      },
    ]);
  });

  it("wakes a request that waits", async () => {
    const world = await withKey();
    await read(world);
    const taking = world.take(20);
    await new Promise((done) => setTimeout(done, 300));
    const from = Date.now();
    await world.post("at once");
    expect(texts(beside(await taking))).toEqual(["at once"]);
    expect(Date.now() - from).toBeLessThan(5000);
  });

  it("is up to 20 at once, the orders first", async () => {
    const world = await withKey();
    await read(world);
    for (let n = 0; n < 22; n++) await world.post(`m${n}`, { as: CLEO });
    await world.order("the order");
    const lent = await world.take();
    expect(lent).toHaveLength(20);
    expect(lent[0].body.event).toBe("message");
    expect(await world.take()).toHaveLength(3);
  });

  it("isn't held up by many whose message was never stored", async () => {
    const world = await withKey();
    await read(world);
    for (let n = 0; n < 25; n++) await heard(world, { id: `never-${n}` });
    for (let n = 0; n < 22; n++) await world.post(`m${n}`, { as: CLEO });
    const lent = [await world.take(), await world.take()];
    expect(lent.map(({ length }) => length)).toEqual([20, 2]);
    expect(new Set(texts(beside(lent.flat()))).size).toBe(22);
  });
});

/** What is noted for those that read along, as if it had just been written. */
const heard = (world: WithKey, message: Record<string, unknown>) =>
  world.current.api.outgoing.reading.heard(
    {
      ...{ state: world.world.chats.get("team")!.state.global },
      ...{ conversation: null, proved: true },
      message: {
        ...{ serverId: "team", channelId: world.general, content: "x" },
        ...{ authorId: CLEO, replyToId: null, ...message },
      } as never,
    },
    [],
  );

describe("whatever way it comes", () => {
  it("is nothing that a bot or a webhook wrote", async () => {
    const world = await withKey();
    await read(world);
    for (const authorId of ["bot:b1", "webhook:w1", `webhook:${world.id}`]) {
      await heard(world, { id: `by-${authorId}`, authorId });
    }
    expect(await events(world)).toEqual([]);
  });

  it("is nothing that was written before", async () => {
    const world = await withKey();
    const { id } = await world.post("The old password", { as: CLEO });
    await read(world);
    await heard(world, { id });
    expect(await world.take()).toEqual([]);
    expect(await events(world)).toMatchObject([
      { result: "FAILED", reason: expect.stringMatching(/before/) as string },
    ]);
  });
});

describe("after a new PH_WORKFLOWS_SECRETS_MASTER_KEY", () => {
  /** What was sealed before can't be opened any more. */
  const newMasterKey = async (world: WithKey) => {
    const was = "sealed before";
    await (
      await world.db()
    )
      .updateTable("outgoing_webhooks")
      .set({ answers_sealed: was })
      .execute();
    await (
      await world.db()
    )
      .updateTable("outgoing_webhooks")
      .set({ address_sealed: was, secret_sealed: was })
      .where("via", "=", "PUSH")
      .execute();
  };
  const why = async (world: WithKey) => (await events(world))[0].reason;

  it("it goes on once its address and its secret are entered again", async () => {
    const world = await push();
    await read(world);
    await newMasterKey(world);
    await world.post("lost");
    expect(await why(world)).toMatch(/enter its address again, and its secret/);
    const { address } = world.to;
    await world.change(world.id, { address, secret: "whsec_c2VjcmV0" });
    await read(world);
    await world.post("there");
    expect(texts(got(world))).toEqual(["there"]);
    await world.order("and an order");
    const { answerUrl } = world.to.bodies().at(-1)!;
    expect(await world.answer(answerUrl)).toMatchObject({ status: 200 });
  });

  it("it goes on where the address was entered before that helped", async () => {
    const world = await push({ secret: null });
    await read(world);
    await (
      await world.db()
    )
      .updateTable("outgoing_webhooks")
      .set({ answers_sealed: "sealed before" })
      .execute();
    await world.change(world.id, { address: world.to.address });
    await world.post("there");
    expect(texts(got(world))).toEqual(["there"]);
  });

  it("a bot that fetches goes on once its settings are saved again", async () => {
    const world = await withKey();
    await read(world);
    await newMasterKey(world);
    await world.post("lost");
    expect(await world.take()).toEqual([]);
    expect(await why(world)).toMatch(/save its settings again/);
    // As its page sends it when nothing in the form was changed.
    await world.change(world.id, {});
    await world.post("there");
    await world.order("and an order");
    const lent = await world.take();
    expect(texts(beside(lent))).toEqual(["there"]);
    expect(await world.answer(lent[0].body.answerUrl!)).toMatchObject({
      status: 200,
    });
  });

  it("keeps the addresses for answers that are still good", async () => {
    const world = await withKey();
    await world.order("one");
    const [{ body }] = await world.take();
    await world.change(world.id, { purpose: "Fixes things" });
    expect(await world.answer(body.answerUrl!)).toMatchObject({ status: 200 });
  });
});

describe("two servers on one database", () => {
  it("tell the same, and either lends what the other noted", async () => {
    const world = await withKey();
    const first = world.current.api;
    const second = await world.start(true, world.store);
    const on = async <T>(api: typeof first, task: () => Promise<T>) => {
      world.current.api = api;
      return task().finally(() => (world.current.api = first));
    };
    // Both have looked, and know of nothing.
    await second.outgoing.sendDue();
    expect(await on(second, () => readsIn(world))).toEqual([]);
    await read(world);
    expect(await on(second, () => readsIn(world))).toEqual([world.general]);
    await world.post("noted by the first", { as: CLEO });
    expect(texts(beside(await on(second, () => world.take())))).toEqual([
      "noted by the first",
    ]);
    await read(world, { on: false });
    expect(await on(second, () => readsIn(world))).toEqual([]);
  });
});

it("goes out within a minute when the server that noted it is gone", async () => {
  const world = await push();
  await read(world);
  const first = world.current.api;
  const second = await world.start();
  // It has looked, and knows of nothing.
  await second.outgoing.sendDue();
  await world.settled(second);
  // The first one stops before it sends what it noted.
  first.outgoing["events"]["ring"] = () => undefined;
  await world.post("left behind");
  await first.outgoing.stop();
  world.current.api = second;
  await world.later(61_000);
  expect(texts(got(world))).toEqual(["left behind"]);
  expect(await events(world)).toMatchObject([{ result: "SENT" }]);
});

describe("the limit", () => {
  it("is 120 a minute, and the list says what became of the rest", async () => {
    const world = await withKey();
    await read(world);
    const said = (n: number) => heard(world, { id: `m-${n}` });
    for (let n = 0; n < 130; n++) await said(n);
    const db = await world.db();
    const count = async (result: "WAITING" | "FAILED") =>
      (
        await db
          .selectFrom("service_events")
          .select("reason")
          .where("result", "=", result)
          .execute()
      ).map(({ reason }) => reason);
    expect(await count("WAITING")).toHaveLength(120);
    expect(await count("FAILED")).toEqual([
      expect.stringContaining("At most 120 messages a minute"),
    ]);
    // Its orders have limits of their own.
    await world.order("still there");
    expect((await world.take())[0].body.text).toBe("still there");
    await world.later(61_000);
    await said(200);
    expect(await count("WAITING")).toHaveLength(121);
  });

  it("keeps the newest 50 of what is over, and none of bots that are gone", async () => {
    const world = await push();
    const db = await world.db();
    const row = (n: number) => ({
      ...{
        id: `e${n}`,
        webhook_id: world.id,
        event: "channel_message" as const,
      },
      ...{ subject: `m${n}`, channel_id: world.general, lease: null },
      ...{ result: "SENT" as const, begun_at: null, acked_at: null },
      ...{ status: 200, reason: null },
      at: new Date(Date.now() - 2 * 3_600_000 - n * 1000).toISOString(),
    });
    await db
      .insertInto("service_events")
      .values([
        ...Array.from({ length: 60 }, (_, n) => row(n)),
        { ...row(70), webhook_id: "gone" },
      ])
      .execute();
    await world.current.api.outgoing.tidy();
    const kept = await db.selectFrom("service_events").select("id").execute();
    expect(kept).toHaveLength(50);
    expect(kept.map(({ id }) => id)).not.toContain("e70");
  });
});

describe("the list", () => {
  it("shows and keeps what it got of its address, however much it reads along", async () => {
    const world = await push();
    const db = await world.db();
    const row = (
      id: string,
      event: "channel_message" | "trigger",
      n: number,
    ) => ({
      ...{ id, event, webhook_id: world.id, subject: id, lease: null },
      ...{ channel_id: world.general, status: 200, reason: null },
      ...{ result: "SENT" as const, begun_at: null, acked_at: null },
      at: new Date(Date.now() - 2 * 3_600_000 - n * 1000).toISOString(),
    });
    await db
      .insertInto("service_events")
      .values([
        ...Array.from({ length: 60 }, (_, n) =>
          row(`m${n}`, "channel_message", n),
        ),
        row("t1", "trigger", 99),
      ])
      .execute();
    const shown = async () =>
      ((await events(world)) as unknown as { id: string }[]).map(
        ({ id }) => id,
      );
    const newest = Array.from({ length: 50 }, (_, n) => `m${n}`);
    expect(await shown()).toEqual([...newest, "t1"]);
    await world.current.api.outgoing.tidy();
    expect(await shown()).toEqual([...newest, "t1"]);
  });
});

describe("posting", () => {
  it("notes nothing on a server where nothing can go out", async () => {
    const world = await push();
    await read(world);
    world.current.api.outgoing.start(null);
    await world.post("nobody gets this", { as: CLEO });
    expect(await events(world)).toEqual([]);
  });

  it("doesn't fail when the message can't be noted", async () => {
    const world = await push();
    await read(world);
    const db = await world.db();
    await db.schema.dropTable("service_events").execute();
    const { id } = await world.post("still stored", { as: CLEO });
    expect(world.messages().some((one) => one.id === id)).toBe(true);
    await world.order("and an order goes out");
    expect(got(world, "message")).toHaveLength(1);
  });
});

describe("a server that stops", () => {
  /** What the index finds in the documents, a little later. */
  const index = async (world: WithKey) => {
    const table = await world.store.createNamespace<DB>(
      MessageIndex.getNamespace("x"),
    );
    const seen = world.messages().map((message) => ({
      ...{ message_id: message.id, document_id: "bucket", server_id: "team" },
      ...{ channel_id: world.general, author_id: message.authorId },
      ...{ author_name: message.authorName, author_color: null },
      ...{ content: message.content, created_at: message.createdAt },
      ...{ edited_at: null, deleted: message.deleted },
      reply_to_id: message.replyToId,
    }));
    await table.insertInto("messages").values(seen).execute();
  };
  const during = async (
    world: WithKey,
    power: Power,
    task: () => Promise<unknown>,
  ) => {
    await world.restart(power);
    await task().catch(() => undefined);
    await world.settled().catch(() => undefined);
    await world.restart();
    await world.later(61_000);
  };

  it("at any write of switching it on tells the channel once, and first", async () => {
    await atEveryWrite(1, async (power) => {
      const world = await push();
      await during(world, power, () => read(world));
      const wanted = await rows(world);
      // Either it never began, or all of it is there.
      expect(notes(world)).toHaveLength(wanted.length);
      await world.post("after it", { as: CLEO });
      expect(got(world)).toHaveLength(wanted.length);
      expect(await readsIn(world)).toHaveLength(wanted.length);
    });
  }, 240_000);

  it("at any write of switching it off has read its last, and says so once", async () => {
    await atEveryWrite(1, async (power) => {
      const world = await push();
      await read(world);
      await during(world, power, () => read(world, { on: false }));
      const left = await rows(world);
      expect(notes(world)).toHaveLength(left.length === 0 ? 2 : 1);
      await world.post("after it", { as: CLEO });
      expect(got(world)).toHaveLength(left.length);
    });
  }, 240_000);

  it("at any write of a message sends it at most once, and once if it can", async () => {
    await atEveryWrite(1, async (power, where) => {
      const world = await push();
      await read(world);
      const id = `one-${where.replaceAll(" ", "-")}`;
      const send = () => world.post("one", { as: CLEO, id });
      await during(world, power, send);
      // The app sends it again until it is there.
      await send();
      await index(world);
      await world.later(61_000);
      expect(
        world.messages().filter(({ content }) => content === "one"),
      ).toHaveLength(1);
      const noted = await events(world);
      expect(noted.length).toBeLessThanOrEqual(1);
      const came = texts(got(world));
      expect(came.length).toBeLessThanOrEqual(1);
      // Not at all only where it was begun with, or never noted.
      if (came.length === 0) {
        expect(noted.filter(({ result }) => result !== "FAILED")).toEqual([]);
      } else expect(came).toEqual(["one"]);
      expect(world.under(id)).toEqual([]);
    });
  }, 240_000);
});
