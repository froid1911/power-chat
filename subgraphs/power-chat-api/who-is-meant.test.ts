/**
 * Whom a message is for: AI bots, services, both or nobody. An order that goes
 * to a service may be carried out by a coding agent with full access to
 * somebody's computer, so what is in here changes on purpose or not at all.
 */
import { ChatServer } from "../../document-models/chat-server/index.js";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { expect, it, onTestFinished } from "vitest";
import { SETTINGS, standIn } from "./bots/stand-in.js";
import { Outgoing } from "./outgoing.js";
import { Hearing } from "./spoken/hearing.js";
import {
  setUpSpoken,
  SPOKEN_NAMESPACE,
  type SpokenDB,
} from "./spoken/spoken-store.js";
import { service } from "./outgoing-stand-in.js";
import {
  OUTGOING_NAMESPACE,
  type OutgoingDB,
  setUpOutgoing,
} from "./outgoing-store.js";

/** `fleet` and `build` listen in #general, `ops` only in #help. */
async function team(bots = ["Fred", "Frida"]) {
  const all = await standIn();
  const to = await service();
  const store = createTestRelationalDb();
  const db = await store.createNamespace<OutgoingDB>(OUTGOING_NAMESPACE);
  await setUpOutgoing(db);
  const heard = createTestRelationalDb();
  const spoken = await heard.createNamespace<SpokenDB>(SPOKEN_NAMESPACE);
  await setUpSpoken(spoken);
  const hearing: Hearing = new Hearing({
    db: () => Promise.resolve(spoken),
    now: () => all.deps.now(),
    bots: () => all.bots,
    services: () => outgoing,
    find: async (id) => (await all.deps.find([id])).at(0),
    warn: (text) => all.deps.warn(text),
  });
  await hearing.start();
  const outgoing: Outgoing = new Outgoing({
    ...all.deps,
    db: () => Promise.resolve(db),
    people: async (...of) =>
      (await all.deps.people(...of)).map(({ id, name }) => ({ id, name })),
    formerNames: () => Promise.resolve([]),
    botsIn: (serverId) => all.bots.namesIn(serverId),
    find: async (id) => (await all.deps.find([id])).at(0),
    talkBegunBy: (id) => hearing.talkBegunBy(id),
    post: ({ replyToId, ...message }) => {
      const replyTo = all.messages.find(({ id }) => id === replyToId);
      return all.deps.post({ ...message, replyTo } as never);
    },
    react: () => Promise.resolve(),
    provesPeople: () => true,
    events: () => ({
      batch: () => Promise.resolve(null),
      coming: () => Promise.resolve(() => Promise.resolve()),
    }),
    edit: () => Promise.resolve(),
    answersAt: () => "https://chat.example/answers",
    callsAt: () => null,
    linkTo: () => Promise.resolve(null),
    named: new Set([to.host]),
  });
  outgoing.start(all.keys);
  onTestFinished(async () => {
    await hearing.stop();
    await outgoing.stop();
    await heard.destroy();
    await store.destroy();
  });
  const words = new Map<string, string>();
  for (const [word, channelId] of [
    ["fleet", "general-id"],
    ["build", "general-id"],
    ["ops", "help-id"],
  ]) {
    const { id } = await outgoing.create(
      { serverId: "team", state: all.state(), actor: "ann", proved: true },
      {
        ...{ name: `The ${word}`, word, channelIds: [channelId] },
        ...{ address: to.address, who: "EVERYONE" },
      },
    );
    words.set(id, word);
  }
  const channels = ["general-id", "help-id"];
  for (const name of bots) {
    await all.make(
      { name, questionsPerPerson: 100 },
      channels.map((id) => [id, "MENTIONED", true]),
    );
  }

  // From here on, one name means one. The bots above are from before.
  /** How often it was asked who has a word. */
  let asked = 0;
  all.world.wordsIn = (...of) => {
    if (of[1]) asked++;
    return outgoing.words(...of);
  };

  /** As a post does it, and whom it reached: bots by name, services by word. */
  const say = async (
    content: string,
    {
      by = "cleo",
      replyTo,
      channel = "general-id",
    }: { by?: string; replyTo?: string; channel?: string } = {},
  ) => {
    all.pass(61_000);
    const before = { posts: all.posts.length, got: to.got.length };
    const message = all.write(channel, by, content, { replyTo });
    const conversation = all.conversations.get(message.serverId) ?? null;
    const state = conversation
      ? { ...all.state(), members: conversation.participants as never }
      : all.state();
    const said = { message, state, conversation, proved: true };
    (await hearing.note(said))?.stored(message);
    await hearing.settled();
    await Promise.all([all.bots.settled(), outgoing.settled()]);
    const orders = to.bodies().slice(before.got);
    const answers = all.posts
      .slice(before.posts)
      .filter(({ authorId }) => authorId.startsWith("bot:"));
    const reached = [
      ...answers.map(({ authorName }) => authorName).sort(),
      ...(await Promise.all(
        orders.map(async ({ text, conversation: root }) => {
          const row = await db
            .selectFrom("outgoing_talks")
            .select("webhook_id")
            .where("message_id", "=", message.id)
            .executeTakeFirstOrThrow();
          const talk = root === message.id ? "new" : "goes on";
          return `${words.get(row.webhook_id)}: ${text} (${talk})`;
        }),
      )),
    ];
    return { message, reached, order: orders.at(0) };
  };
  const answer = async (url: string, text: string) => {
    const { status } = await outgoing.answer(url.split("/answers/")[1], {
      raw: Buffer.from(text),
      headers: {},
      wait: false,
    });
    expect(status).toBe(200);
    return all.messages.at(-1)!.id;
  };
  const listen = (word: string) =>
    outgoing.create(
      { serverId: "team", state: all.state(), actor: "ann", proved: true },
      {
        ...{ name: `The ${word}`, word, channelIds: ["general-id"] },
        ...{ address: to.address, who: "EVERYONE" },
      },
    );
  const pause = (word: string) => {
    const [id] = [...words].find(([, one]) => one === word)!;
    const by = { serverId: "team", state: all.state(), actor: "ann" };
    return outgoing.update({ ...by, proved: true }, id, { paused: true });
  };
  return { all, to, say, answer, listen, pause, askedForWords: () => asked };
}

it("is for whom the table says", async () => {
  const { all, to, say, answer } = await team();
  const order = await say("@fleet fix the login test");
  const answered = await answer(order.order!.answerUrl, "Which one?");
  const more = await say("The first", { replyTo: answered });
  const again = await answer(more.order!.answerUrl, "Done.");
  const lunch = await say("Lunch?", { by: "dan" });
  const question = await say("@Fred what is new?");
  const said = all.posts.findLast(({ authorName }) => authorName === "Fred")!;
  to.answers.push(404);
  const lost = await say("@fleet this gets lost");
  const note = all.messages.at(-1)!;
  expect(note.content).toMatch(/^This didn't arrive/);
  const alert = all.write("general-id", "webhook:grafana", "The disk is full");
  const reply = (replyTo: string) => ({ replyTo });

  const table: Array<
    [why: string, said: Parameters<typeof say>, reached: string[]]
  > = [
    // 1. The word at the start.
    ["its word", ["@fleet do it"], ["fleet: do it (new)"]],
    ["in capitals", ["@FLEET do it"], ["fleet: do it (new)"]],
    ["on a line of its own", ["@fleet\ndo it"], ["fleet: do it (new)"]],
    ["the word alone", ["@fleet"], []],
    ["with a comma", ["@fleet, do it"], []],
    ["a longer word", ["@fleets do it"], []],
    ["later in the text", ["Thanks to @fleet for this"], []],
    [
      "later in a reply",
      ["Thanks to @fleet for this", reply(lunch.message.id)],
      [],
    ],
    ["quoted", ["> @fleet do it"], []],
    ["as code", ["`@fleet do it`"], []],
    ["two words", ["@fleet @build do it"], ["fleet: @build do it (new)"]],
    ["where it doesn't listen", ["@ops do it"], []],
    [
      "where another one listens",
      ["@ops do it", { channel: "help-id" }],
      ["ops: do it (new)"],
    ],
    ["everyone", ["@everyone look"], []],
    // Also inside another one's talk.
    [
      "another one's word in a talk",
      ["@build do it", reply(answered)],
      ["build: do it (new)"],
    ],
    [
      "its own word in its talk",
      ["@fleet do it", reply(answered)],
      ["fleet: do it (goes on)"],
    ],
    // 2. Replies.
    [
      "a reply to the first message",
      ["and quickly", reply(order.message.id)],
      ["fleet: and quickly (goes on)"],
    ],
    [
      "a reply to an answer",
      ["yes", reply(answered)],
      ["fleet: yes (goes on)"],
    ],
    [
      "a reply to a later answer, by somebody else",
      ["thanks", { ...reply(again), by: "dan" }],
      ["fleet: thanks (goes on)"],
    ],
    [
      "a reply to a person in a talk",
      ["Good idea", reply(more.message.id)],
      [],
    ],
    ["a reply to a person", ["Yes", reply(lunch.message.id)], []],
    ["a reply to a note", ["Oh no", reply(note.id)], []],
    [
      "a reply to what didn't arrive",
      ["once more", reply(lost.message.id)],
      ["fleet: once more (goes on)"],
    ],
    ["a reply to an alert", ["I'm on it", reply(alert.id)], []],
    [
      "the word in a reply to a person",
      ["@fleet do that", reply(lunch.message.id)],
      ["fleet: do that (new)"],
    ],
    // 3. AI bots.
    ["a bot's name", ["What do you think, @Fred?"], ["Fred"]],
    ["two names", ["@Fred @Frida hello"], ["Fred", "Frida"]],
    ["what begins two names", ["@Fr hello"], []],
    ["a name without the @", ["Fred is great"], []],
    ["a reply to a bot", ["And then?", reply(said.id)], ["Fred"]],
    ["a reply to a question", ["Me too", reply(question.message.id)], []],
    // Both kinds.
    [
      "a bot's name in an order",
      ["@fleet ask @Fred"],
      ["Fred", "fleet: ask @Fred (new)"],
    ],
    ["a word behind a bot's name", ["@Fred ask @fleet"], ["Fred"]],
    [
      "a bot's name in a talk",
      ["@Fred, is that so?", reply(answered)],
      ["Fred", "fleet: @Fred, is that so? (goes on)"],
    ],
    [
      "a word in a reply to a bot",
      ["@fleet do that", reply(said.id)],
      ["Fred", "fleet: do that (new)"],
    ],
    // Nobody who isn't a person.
    ["a bot", ["@fleet @Frida go", { by: said.authorId }], []],
    ["a webhook", ["@fleet @Fred go", { by: "webhook:grafana" }], []],
  ];
  const found: typeof table = [];
  for (const [why, what] of table) {
    found.push([why, what, (await say(...what)).reached]);
  }
  expect(found).toEqual(table);
});

it("is for the bot alone in a conversation with it", async () => {
  const { all, say } = await team(["Fred"]);
  const { id } = all.state().members.find(({ name }) => name === "Fred")!;
  const talk = all.talk("cleo", id.slice("bot:".length));
  const { reached } = await say("@fleet do it", { channel: talk });
  expect(reached).toEqual(["Fred"]);
});

/** As they were before one name meant one: see 1.3 of the plan. */
it("is for the service when a bot has the name that its word means", async () => {
  const { all, say, askedForWords } = await team(["Fleet", "Builder", "Fred"]);
  const table = [
    ["@fleet do it", ["fleet: do it (new)"]],
    ["Thanks to @fleet", []],
    ["Thanks to @Fleet.", []],
    ["@build do it", ["build: do it (new)"]],
    // All else counts as always.
    ["@Builder do it", ["Builder"]],
    ["@bui do it", ["Builder"]],
    ["@fleet ask @Fred", ["Fred", "fleet: ask @Fred (new)"]],
  ] as const;
  const found: unknown[] = [];
  for (const [text] of table) found.push([text, (await say(text)).reached]);
  expect(found).toEqual(table);

  // Where the service doesn't listen, its word is the bot's name.
  const id = all.state().members.find(({ name }) => name === "Fleet")!.id;
  const botId = id.slice("bot:".length);
  await all.bots.setChannel(
    all.by("ann"),
    botId,
    "help-id",
    "MENTIONED",
    false,
  );
  const inHelp = await say("@fleet do it", { channel: "help-id" });
  expect(inHelp.reached).toEqual(["Fleet"]);
  // An answer to what the bot said is for the bot, and an order for both.
  const { id: said } = all.posts.at(-1)!;
  const more = { channel: "help-id", replyTo: said };
  expect((await say("Thanks to @fleet", more)).reached).toEqual(["Fleet"]);
  const talk = all.talk("cleo", botId);
  const direct = await say("@fleet do it", { channel: talk });
  expect(direct.reached).toEqual(["Fleet"]);

  // Only what would wake a bot has the words asked for.
  const before = askedForWords();
  await say("Lunch?");
  await say("Lunch, @Dan?");
  await say("@nobody lunch?");
  expect(askedForWords()).toBe(before);
});

it("is for a bot whose name is the word of a paused service", async () => {
  const { say, pause } = await team(["Fleet"]);
  await pause("fleet");
  expect((await say("Thanks to @fleet")).reached).toEqual(["Fleet"]);
});

it("doesn't let a bot take a name that a word means, nor a word the name of a bot", async () => {
  const { all, listen } = await team([]);
  const by = all.by("ann");
  const taken = { extensions: { code: "NAME_TAKEN" } };
  for (const name of ["Fleet", "fleet", "Fleet Two", "BUILDER", "Ops"]) {
    await expect(all.make({ name })).rejects.toMatchObject(taken);
  }
  const id = await all.make({ name: "Fred" });
  const settings = { ...SETTINGS, model: "maker/model" };
  await expect(
    all.bots.save(by, id, { ...settings, name: "Fleet" }),
  ).rejects.toMatchObject(taken);

  // One that was taken out of the chat can come back, and has its name still.
  const { removeMember } = ChatServer.actions;
  all.change([removeMember({ id: `bot:${id}` })]);
  expect(all.state().members.map(({ name }) => name)).not.toContain("Fred");
  for (const word of ["fred", "fre"]) {
    await expect(listen(word)).rejects.toMatchObject({
      extensions: { code: "WORD_TAKEN" },
    });
  }
  await listen("freddy");
});

it("lets a bot that has such a name from before change all else", async () => {
  const { all } = await team(["Fleet"]);
  const id = all.state().members.find(({ name }) => name === "Fleet")!.id;
  const settings = { ...SETTINGS, name: "Fleet", model: "maker/model" };
  await all.bots.save(all.by("ann"), id.slice("bot:".length), {
    ...{ ...settings, purpose: "Knows ships" },
  });
});
