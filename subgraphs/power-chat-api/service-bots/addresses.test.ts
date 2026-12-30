/** A bot's own address: what comes in there, where it goes, and who decides. */
import { describe, expect, it, vi } from "vitest";
import { ChatServer } from "../../../document-models/chat-server/index.js";
import { EVENTS_NAMESPACE, type EventsDB } from "../events/event-store.js";
import { GATHER_MS } from "../events/gathering.js";
import { github, standInScope } from "../events/stand-in.js";
import type { TriggerBody } from "../outgoing-bodies.js";
import { EXAMPLES } from "../outgoing-examples.js";
import { ANN, BOB, CLEO, failure, GUEST } from "../outgoing-stand-in.js";
import { atEveryWrite } from "../stand-in-db.js";
import { PASSED_AN_HOUR } from "./passing.js";
import { Counted, withKey } from "./stand-in.js";

const { actions } = ChatServer;
const MINUTE = 60_000;
type Address = {
  channelId: string;
  url: string | null;
  passesOn: boolean;
  madeAt: string;
} | null;
type Shown = Record<string, unknown> & { ownAddress: Address };
type Event = { event: string; result: string; reason: string | null };
type Arrival = { result: string; reason: string | null; count: number };

async function office({
  places = 1,
  ...more
}: Record<string, unknown> & { places?: number } = {}) {
  // The clock of an earlier world in the same test stands still.
  vi.spyOn(Date, "now").mockRestore();
  const { scope, send, count } = standInScope();
  const world = await withKey({ via: "PUSH", ...more }, { hooks: scope });
  const { general, ask, id, to, messages, later } = world;
  if (places > 1) {
    await world.change(id, { channelIds: [general, `${general}-2`] });
    await world.post("A place for messages", { channelId: `${general}-2` });
  }
  await world.post("The channel has a place for messages now");
  const by = (who = ANN) => ({ serverId: "team", userId: who, webhookId: id });
  const call = async (name: string, args: object = {}, who = ANN) => {
    const shown = await ask<Shown>(name, who, { ...by(who), ...args });
    await world.settled();
    return shown;
  };
  const put = (channelId = general, isPrivate = false, who = ANN) =>
    call("powerChatPutOutgoingAddress", { channelId, isPrivate }, who);
  const pass = (on = true, isPrivate = false, who = ANN) =>
    call("powerChatPassOnOutgoingWebhook", { on, isPrivate }, who);
  const renew = (who = ANN) => call("powerChatRenewOutgoingAddress", {}, who);
  const shown = async (who = ANN) => {
    const { webhooks } = await ask<{ webhooks: Shown[] }>(
      "powerChatOutgoingWebhooks",
      who,
      { serverId: "team", userId: who },
    );
    return webhooks.find((one) => one.id === id)?.ownAddress ?? null;
  };
  const url = async () => (await shown())!.url!;
  /** Something is sent to its address, as Discord and Slack take it. */
  const comeIn = async (content: string, at?: string) =>
    send(at ?? (await url()), { content });
  /** After the half minute in which others may come that belong to it. */
  const gathered = () => later(GATHER_MS + 1000);
  const got = () =>
    (to.bodies() as unknown as TriggerBody[]).filter(
      ({ event }) => (event as string) === "trigger",
    );
  const texts = () => got().map((one) => one.messages.map(({ text }) => text));
  const arrived = () =>
    messages()
      .filter(({ id: one }) => one.startsWith("wh-"))
      .map(({ content }) => content);
  const notes = () =>
    messages()
      .filter(({ id: one, replyToId }) => one.startsWith("out-") && !replyToId)
      .map(({ content }) => content);
  const events = () => ask<Event[]>("powerChatOutgoingEvents", ANN, by());
  const arrivals = (who = ANN) =>
    ask<Arrival[]>("powerChatOutgoingArrivals", who, by(who));
  /** The bot is given to Bob, who accepts it. */
  const handOver = async () => {
    await call("powerChatHandOverOutgoingWebhook", { toId: BOB });
    await world.accept(BOB);
    await world.settled();
  };
  const listed = async (viewerId = CLEO) => {
    const { bots } = await ask<{ bots: Array<Record<string, unknown>> }>(
      "powerChatBotDirectory",
      viewerId === GUEST ? undefined : viewerId,
      { serverId: "team", viewerId },
    );
    return bots.find(({ handle }) => handle === "fleet");
  };
  return {
    ...{ ...world, put, pass, renew, shown, url, comeIn, gathered, got },
    ...{
      texts,
      arrived,
      notes,
      events,
      arrivals,
      handOver,
      listed,
      callAs: call,
    },
    ...{ send, count },
  };
}
type Office = Awaited<ReturnType<typeof office>>;

/** With an address whose messages go to the service, too. */
async function passing(more?: Parameters<typeof office>[0]) {
  const world = await office(more);
  await world.put();
  await world.pass();
  return world;
}

describe("its address", () => {
  it("is made by its owner, and what comes in there is a message of the bot", async () => {
    const world = await office();
    expect(await world.shown()).toBeNull();
    const { ownAddress } = await world.put();
    expect(ownAddress).toMatchObject({
      ...{ channelId: world.general, passesOn: false },
    });
    expect(ownAddress?.url).toMatch(/^https:\/\/chat\.example\/webhooks\//);
    expect((await world.comeIn("The disk is full")).status).toBeLessThan(300);
    const [message] = world
      .messages()
      .filter(({ content }) => content === "The disk is full");
    expect(message).toMatchObject({
      ...{ authorId: `webhook:${world.id}`, authorName: "The fleet" },
    });
  });

  it("takes what GitHub sends, and the same delivery only once", async () => {
    const world = await office();
    await world.put();
    const push = github("delivery-1", "It broke");
    await world.send(await world.url(), ...push);
    await world.send(await world.url(), ...push);
    expect(world.arrived()).toHaveLength(1);
    expect(world.arrived()[0]).toContain("It broke");
    expect((await world.arrivals()).map(({ result }) => result).sort()).toEqual(
      ["IGNORED", "TAKEN"],
    );
  });

  it("only shows in the channel while the other switch is off", async () => {
    const world = await office();
    await world.put();
    await world.comeIn("The disk is full");
    // Nothing is even noted down for it.
    const noted = await world.store.createNamespace<EventsDB>(EVENTS_NAMESPACE);
    expect(await noted.selectFrom("events").selectAll().execute()).toEqual([]);
    await world.gathered();
    expect(world.arrived()).toEqual(["The disk is full"]);
    expect(world.to.got).toEqual([]);
    expect(await world.events()).toEqual([]);
    expect(world.notes()).toEqual([]);
  });

  it("is seen by nobody but its owner, once they signed in", async () => {
    const world = await office();
    await world.put();
    expect(await world.shown(BOB)).toMatchObject({
      ...{ url: null, channelId: world.general },
    });
    expect(JSON.stringify(await world.listed())).not.toContain("webhooks/");
    expect(await failure(world.arrivals(CLEO))).not.toBeNull();
    for (const task of [
      () => world.put(`${world.general}-2`, false, BOB),
      () => world.renew(BOB),
      () => world.pass(true, false, BOB),
      () => world.callAs("powerChatDeleteOutgoingAddress", {}, BOB),
    ]) {
      expect(await failure(task())).toBe("NOT_YOURS");
    }
  });

  it("is another one after renewing, and the old one is dead at once", async () => {
    const world = await office();
    await world.put();
    const old = await world.url();
    await world.renew();
    expect(await world.url()).not.toBe(old);
    expect((await world.comeIn("Late", old)).status).toBe(404);
    expect((await world.comeIn("New")).status).toBeLessThan(300);
    expect(world.arrived()).toEqual(["New"]);
    // Switchboard has forgotten the old one, too.
    expect(world.count()).toBe(1);
  });

  it("stays the same in another channel, and is dead once it is taken away", async () => {
    const world = await office({ places: 2 });
    const other = `${world.general}-2`;
    await world.put();
    const url = await world.url();
    await world.put(other);
    expect(await world.shown()).toMatchObject({ url, channelId: other });
    await world.comeIn("Here");
    const places = [...world.documents.values()].filter((one) =>
      JSON.stringify(one.state).includes('"Here"'),
    );
    expect(places).toMatchObject([{ state: { global: { channelId: other } } }]);
    await world.callAs("powerChatDeleteOutgoingAddress");
    expect(await world.shown()).toBeNull();
    expect((await world.comeIn("Gone", url)).status).toBe(404);
    expect(world.count()).toBe(0);
  });

  it("ends when somebody else gets the bot, who makes one of their own", async () => {
    const world = await office();
    await world.put();
    const old = await world.url();
    await world.handOver();
    expect(await world.shown(BOB)).toBeNull();
    expect((await world.comeIn("From before", old)).status).toBe(404);
    const { ownAddress } = await world.put(world.general, false, BOB);
    expect(ownAddress?.url).not.toBe(old);
    expect(world.arrived()).toEqual([]);
  });

  it("is dead for good, also when its first owner gets the bot back", async () => {
    const world = await office();
    await world.put();
    const old = await world.url();
    await world.handOver();
    await world.callAs("powerChatHandOverOutgoingWebhook", { toId: ANN }, BOB);
    await world.accept(ANN);
    expect(await world.shown()).toBeNull();
    expect((await world.comeIn("From before", old)).status).toBe(404);
  });

  it("ends when somebody takes over a bot whose owner is gone", async () => {
    const world = await passing();
    const old = await world.url();
    world.inChat(actions.unassignRole({ memberId: ANN, roleId: "admin" }));
    await world.callAs("powerChatTakeOverOutgoingWebhook", {}, BOB);
    const db = await world.db();
    const left = db.selectFrom("service_addresses").selectAll().execute();
    expect(await left).toEqual([]);
    expect((await world.comeIn("From before", old)).status).toBe(404);
  });

  it.each([
    ["it is paused", (w: Office) => w.change(w.id, { paused: true })],
    [
      "it was told to be quiet",
      (w: Office) =>
        w.callAs(
          "powerChatQuietOutgoingWebhook",
          { channelId: w.general, quiet: true },
          CLEO,
        ),
    ],
    [
      "the channel became private",
      (w: Office) =>
        w.inChat(
          actions.setChannelPrivacy({ channelId: w.general, private: true }),
        ),
    ],
    [
      "its owner is no administrator any more",
      (w: Office) =>
        w.inChat(actions.unassignRole({ memberId: ANN, roleId: "admin" })),
    ],
  ])("takes nothing while %s", async (_, change) => {
    const world = await office();
    await world.put();
    const url = await world.url();
    await Promise.resolve(change(world));
    expect((await world.comeIn("The disk is full", url)).status).toBe(403);
    expect(world.arrived()).toEqual([]);
  });

  it.each([
    ["was private before there were keys", null],
    ["became private since", "[]"],
  ])(
    "works in a channel that %s, once its owner chose it",
    async (_, given) => {
      const world = await office();
      const { general, id } = world;
      const { db } = world;
      world.inChat(
        actions.setChannelPrivacy({ channelId: general, private: true }),
      );
      const tables = await db();
      await tables
        .updateTable("outgoing_webhooks")
        .set({ private_given: given })
        .where("id", "=", id)
        .execute();
      expect(await failure(world.put(general, false))).toBe("CHANGED_SINCE");
      await world.put(general, true);
      expect((await world.comeIn("The disk is full")).status).toBe(204);
      expect(world.arrived()).toEqual(["The disk is full"]);
    },
  );

  it("isn't said to take anything where it was closed since", async () => {
    const world = await office();
    await world.put();
    expect((await world.listed(BOB))?.arrivesIn).toEqual([world.general]);
    world.inChat(
      actions.setChannelPrivacy({ channelId: world.general, private: true }),
    );
    expect((await world.listed(BOB))?.arrivesIn).toEqual([]);
  });

  it("can't be had where nobody signs in, or in a channel that isn't its own", async () => {
    const world = await office();
    expect(await failure(world.put(`${world.general}-2`))).toBe("CHANNEL_GONE");
    expect(await failure(world.put(world.general, true))).toBe("CHANGED_SINCE");
    const { api } = world.current;
    await world.put();
    Object.assign(api.authorizationService.config, { policy: "OPEN" });
    expect(await failure(world.renew())).toBe("NEEDS_SIGN_IN");
    await expect(world.renew()).rejects.toThrow(
      "so no bot can have an address of its own here",
    );
  });

  it("mentions nobody, whatever its owner allows the service", async () => {
    const world = await office({
      scopes: ["messages:write", "messages:mention"],
    });
    await world.put();
    await world.comeIn("@Cleo wake up");
    // Something without a width stands behind the @.
    expect(world.arrived()).toEqual(["@\u200bCleo wake up"]);
  });

  it("isn't changed by the service, which didn't write what came in", async () => {
    const world = await office();
    await world.put();
    await world.comeIn("The disk is full");
    const { id } = world.messages().find((one) => one.id.startsWith("wh-"))!;
    const reply = await world.call(["PATCH", `messages/${id}`], {
      text: "All is well",
    });
    expect(reply.status).toBe(404);
    expect(world.arrived()).toEqual(["The disk is full"]);
  });

  it("goes with the bot", async () => {
    const world = await passing();
    await world.comeIn("The disk is full");
    await world.callAs("powerChatDeleteOutgoingWebhook");
    const db = await world.db();
    for (const table of [
      "service_addresses",
      "service_arrivals",
      "service_passing",
    ] as const) {
      expect(await db.selectFrom(table).selectAll().execute()).toEqual([]);
    }
    expect(world.count()).toBe(0);
  });
});

describe("what goes on to the service", () => {
  it("is what the example says, and no order", async () => {
    const world = await passing();
    await world.comeIn("The disk is full");
    await world.comeIn("It still is");
    await world.gathered();
    const [body] = world.got();
    expect(world.got()).toHaveLength(1);
    expect(Object.keys(body).sort()).toEqual(
      Object.keys(EXAMPLES.trigger).sort(),
    );
    expect(Object.keys(body.messages[0]).sort()).toEqual(
      Object.keys(EXAMPLES.trigger.messages[0]).sort(),
    );
    expect(body).toMatchObject({
      ...{ event: "trigger", leftOut: 0 },
      messages: [
        { text: "The disk is full", saidBy: "stranger", author: null },
        { text: "It still is", saidBy: "stranger", author: null },
      ],
    });
    expect(world.to.got).toHaveLength(1);
    const db = await world.db();
    expect(await db.selectFrom("outgoing_talks").selectAll().execute()).toEqual(
      [],
    );
    expect(await world.events()).toMatchObject([
      { event: "trigger", result: "SENT", messageId: null },
    ]);
  });

  it("is fetched by a program, too", async () => {
    const world = await passing({
      ...{ via: "PULL", address: null, secret: null },
    });
    await world.comeIn("The disk is full");
    await world.gathered();
    const [lent] = await world.take();
    expect(lent.body).toMatchObject({
      event: "trigger",
      messages: [{ text: "The disk is full", saidBy: "stranger" }],
    });
    await world.ack([lent]);
    expect(await world.take()).toEqual([]);
  });

  it("is told in the channel, before and after", async () => {
    const world = await office();
    await world.put();
    await world.pass();
    expect(world.notes()).toEqual([
      `The fleet has an address of its own, and what others send there appears in this channel. From now on it also goes to ${world.to.host}, which Ann runs. What came before doesn't.`,
    ]);
    expect((await world.shown())?.passesOn).toBe(true);
    await world.pass(false);
    expect(world.notes()[1]).toBe(
      "What arrives at the address of The fleet no longer goes to its service: whoever runs it switched that off.",
    );
  });

  it("isn't what came before it was switched on", async () => {
    const world = await office();
    await world.put();
    await world.comeIn("Before");
    await world.pass();
    await world.comeIn("After");
    await world.gathered();
    expect(world.texts()).toEqual([["After"]]);
  });

  /** What waits when each of these happens is never sent, also not later. */
  it.each([
    [
      "switched off and on again",
      async (w: Office) => {
        await w.pass(false);
        await w.pass();
      },
    ],
    [
      "renewed",
      async (w: Office) => {
        await w.renew();
        await w.pass();
      },
    ],
    [
      "handed over",
      async (w: Office) => {
        await w.handOver();
        await w.put(w.general, false, BOB);
        await w.pass(true, false, BOB);
      },
    ],
    ["taken away", (w: Office) => w.callAs("powerChatDeleteOutgoingAddress")],
    ["moved to another channel", (w: Office) => w.put(`${w.general}-2`)],
    ["paused", (w: Office) => w.change(w.id, { paused: true })],
    [
      "sent elsewhere",
      (w: Office) => w.change(w.id, { address: `${w.to.address}-2` }),
    ],
  ])("isn't what waited when it was %s", async (name, change) => {
    const world = await passing({ places: 2 });
    await world.comeIn("Waits");
    await change(world);
    await world.gathered();
    await world.gathered();
    // The same server, only another path there: nothing about it was untrue.
    expect(world.texts()).toEqual(name === "sent elsewhere" ? [["Waits"]] : []);
  });

  it("isn't what waits in the line either, once it is renewed or off", async () => {
    for (const end of ["renew", "off", "handed"] as const) {
      const world = await passing({
        ...{ via: "PULL", address: null, secret: null },
      });
      await world.comeIn("Waits");
      await world.gathered();
      if (end === "renew") await world.renew();
      else if (end === "off") await world.pass(false);
      else await world.handOver();
      const db = await world.db();
      const rows = await db.selectFrom("service_events").selectAll().execute();
      expect(rows.map(({ result }) => result)).toEqual(["FAILED"]);
    }
  });

  it.each(["renewed", "taken away", "switched off", "about to be told of"])(
    "isn't what was put in the line in the very moment it was %s",
    async (what) => {
      const world = await passing({
        ...{ via: "PULL", address: null, secret: null },
      });
      await world.comeIn("Waits");
      await world.gathered();
      if (what === "renewed") {
        await world.renew();
        await world.pass();
      } else if (what === "switched off") await world.pass(false);
      else if (what === "taken away") {
        await world.callAs("powerChatDeleteOutgoingAddress");
      }
      const db = await world.db();
      if (what === "about to be told of") {
        // Another server ended it, and hasn't written the note yet.
        const ends = { state: "STOPPING" } as const;
        await db.updateTable("service_passing").set(ends).execute();
      }
      // As if it had been noted right after what waits was ended.
      const again = { result: "WAITING", reason: null } as const;
      await db.updateTable("service_events").set(again).execute();
      expect(await world.take()).toEqual([]);
    },
  );

  it("isn't sent when the bot has another owner than the address, whatever the tables say", async () => {
    const world = await passing();
    await world.comeIn("Waits");
    const db = await world.db();
    const url = await world.url();
    await db.updateTable("outgoing_webhooks").set({ made_by: BOB }).execute();
    await world.gathered();
    expect(world.to.got).toEqual([]);
    expect((await world.comeIn("More", url)).status).toBe(403);
    expect(await world.shown(BOB)).toBeNull();
  });

  it("is forgotten when it is switched off, and not only held back", async () => {
    const world = await passing();
    await world.comeIn("Waits");
    await world.pass(false);
    await world.gathered();
    expect(await world.events()).toEqual([]);
    const { gathering } = world.current.api;
    vi.spyOn(gathering, "batch").mockRejectedValue(new Error("nothing is"));
    await world.gathered();
    expect(world.to.got).toEqual([]);
  });

  it.each([
    [
      "became private",
      (w: Office) =>
        actions.setChannelPrivacy({ channelId: w.general, private: true }),
    ],
    [
      "lost the administrator who runs it",
      () => actions.unassignRole({ memberId: ANN, roleId: "admin" }),
    ],
  ])("isn't sent once the chat %s, whoever was told of that", async (_, of) => {
    const world = await passing();
    await world.comeIn("Waits");
    // The server hears of it only when it looks.
    world.inChat(of(world));
    vi.spyOn(world.current.api.outgoing.passing, "look").mockResolvedValue();
    await world.gathered();
    expect(world.to.got).toEqual([]);
  });

  it("is late 15 minutes after it was gathered, whenever the server is back", async () => {
    const world = await passing();
    await world.comeIn("The disk is full");
    const stops = vi
      .spyOn(world.current.api.outgoing.passing, "follow")
      .mockResolvedValue("LATER");
    await world.gathered();
    stops.mockRestore();
    await world.later(16 * MINUTE);
    expect(world.to.got).toEqual([]);
    expect(await world.events()).toMatchObject([{ result: "FAILED" }]);
  });

  it("stays switched on for a pause, and goes on after it by itself", async () => {
    const world = await passing();
    const url = await world.url();
    await world.change(world.id, { paused: true });
    await world.change(world.id, { paused: false });
    await world.settled();
    await world.comeIn("After", url);
    await world.gathered();
    expect(world.texts()).toEqual([["After"]]);
  });

  it("ends for another channel, whose members were told nothing", async () => {
    const world = await passing({ places: 2 });
    await world.put(`${world.general}-2`);
    expect((await world.shown())?.passesOn).toBe(false);
    await world.comeIn("Elsewhere");
    await world.gathered();
    expect(world.got()).toEqual([]);
    expect(world.notes().at(-1)).toContain("no such address here any more");
  });

  it("isn't said to be deleted when its address went to another channel", async () => {
    const world = await passing({ places: 2 });
    await world.comeIn("Waits");
    await world.put(`${world.general}-2`);
    await world.pass();
    await world.gathered();
    expect(world.got()).toEqual([]);
    expect(await world.events()).toMatchObject([
      {
        result: "FAILED",
        reason: "What arrives doesn't go to the service any more.",
      },
    ]);
  });

  it(`is at most ${PASSED_AN_HOUR} an hour, also after a restart`, async () => {
    const world = await passing();
    for (let i = 0; i < PASSED_AN_HOUR; i++) {
      await world.comeIn(`Alert ${i}`);
      await world.gathered();
    }
    expect(world.got()).toHaveLength(PASSED_AN_HOUR);
    await world.restart();
    await world.comeIn("One more");
    await world.gathered();
    expect(world.got()).toHaveLength(PASSED_AN_HOUR);
    // It isn't lost, and only waits for its turn.
    await world.later(58 * MINUTE);
    expect(world.texts().at(-1)).toEqual(["One more"]);
  });

  it("isn't what was deleted meanwhile, or anything that is late", async () => {
    const world = await passing();
    await world.comeIn("Wrong");
    await world.comeIn("Right");
    const { id } = world.messages().find(({ content }) => content === "Wrong")!;
    await world.ask("powerChatDelete", ANN, {
      ...{ serverId: "team", messageId: id, actorId: ANN },
    });
    await world.gathered();
    expect(world.texts()).toEqual([["Right"]]);
    await world.comeIn("Waited for two hours");
    await world.later(120 * MINUTE);
    expect(world.got()).toHaveLength(1);
  });

  it("is over after 15 minutes that nobody fetched it", async () => {
    const world = await passing({
      ...{ via: "PULL", address: null, secret: null },
    });
    await world.comeIn("The disk is full");
    await world.gathered();
    await world.later(16 * MINUTE);
    expect(await world.take()).toEqual([]);
    expect(await world.events()).toMatchObject([{ result: "FAILED" }]);
  });

  it("isn't what reading along gives away, nor the other way round", async () => {
    const world = await office();
    await world.put();
    await world.callAs("powerChatReadAlongOutgoingWebhook", {
      ...{ channelId: world.general, on: true, isPrivate: false },
    });
    await world.comeIn("From a stranger");
    const { id } = world.messages().find((one) => one.id.startsWith("wh-"))!;
    await world.post("Who sent this?", { as: CLEO, replyToId: id });
    await world.gathered();
    const all = JSON.stringify(world.to.bodies());
    expect(all).toContain("Who sent this?");
    // Nor does a reply to it become an order.
    expect(world.to.bodies().map(({ event }) => event as string)).toEqual([
      "channel_message",
    ]);
    expect(all).not.toContain("From a stranger");
  });

  it("goes on when reading along ends in the same channel", async () => {
    const world = await passing({
      ...{ via: "PULL", address: null, secret: null },
    });
    const along = { channelId: world.general, isPrivate: false };
    const name = "powerChatReadAlongOutgoingWebhook";
    await world.callAs(name, { ...along, on: true });
    await world.comeIn("Waits");
    await world.gathered();
    await world.post("Hello", { as: CLEO });
    await world.callAs(name, { ...along, on: false });
    const taken = await world.take();
    expect(taken.map(({ body }) => body.event as string)).toEqual(["trigger"]);
  });

  it("is marked as a stranger's where an order answers it", async () => {
    const world = await office({ who: "EVERYONE" });
    await world.put();
    await world.comeIn("The disk is full");
    const { id } = world.messages().find((one) => one.id.startsWith("wh-"))!;
    await world.order("look at this", { replyToId: id });
    expect(world.to.bodies().at(-1)?.inReplyTo).toMatchObject({
      ...{ text: "The disk is full", saidBy: "stranger" },
    });
  });
});

describe("who can see it", () => {
  it("is everybody in the channel, and nobody elsewhere", async () => {
    const world = await office();
    const other = `${world.general}-2`;
    expect(await world.listed()).toMatchObject({
      ...{ arrivesIn: [], passesOnIn: [] },
    });
    await world.put();
    expect(await world.listed()).toMatchObject({
      ...{ arrivesIn: [world.general], passesOnIn: [] },
    });
    await world.pass();
    expect(await world.listed(GUEST)).toMatchObject({
      ...{ arrivesIn: [world.general], passesOnIn: [world.general] },
    });
    const here = (channelId: string) =>
      world.ask<Array<{ passesOn: boolean }>>("powerChatOutgoingHere", CLEO, {
        serverId: "team",
        channelId,
        userId: CLEO,
      });
    expect(await here(world.general)).toMatchObject([{ passesOn: true }]);
    expect(await here(other)).toEqual([]);
    const { body } = await world.call(["GET", "me"]);
    expect(JSON.stringify(body)).toContain('"passesOn":true');
  });

  it("isn't told of a private channel to those who can't see it", async () => {
    const world = await office();
    const ops = `${world.general}-ops`;
    await world.change(world.id, { channelIds: [ops], privateIds: [ops] });
    await world.put(ops, true);
    await world.pass(true, true);
    expect((await world.shown())?.passesOn).toBe(true);
    expect((await world.listed())?.arrivesIn ?? []).toEqual([]);
    expect((await world.listed(BOB))?.arrivesIn).toEqual([ops]);
  });
});

describe("a server that stops", () => {
  it("has each message once, and sends it once at most, at every write", async () => {
    const writes = await atEveryWrite(1, async (power, where) => {
      const world = await passing();
      const url = await world.url();
      await world.restart(power);
      const alert = github("delivery-1", "The disk is full");
      await world.send(url, ...alert).catch(() => undefined);
      await world.gathered().catch(() => undefined);
      await world.restart();
      // Its sender sends it again when it wasn't told that it is there.
      await world.send(url, ...alert);
      await world.gathered();
      await world.gathered();
      expect(world.arrived(), where).toHaveLength(1);
      // As anything in this line: tried once, and never twice.
      expect(world.got().length, where).toBeLessThanOrEqual(1);
      if (!power.wasCut) expect(world.got()).toHaveLength(1);
      vi.spyOn(Date, "now").mockRestore();
    });
    expect(writes).toBeGreaterThan(3);
  }, 120_000);

  it.each(["renew", "off", "handOver"] as const)(
    "never sends what came before: %s, at every write",
    async (what) => {
      await atEveryWrite(1, async (power, where) => {
        const world = await passing();
        await world.comeIn("Waits");
        const old = await world.url();
        const change = () =>
          what === "renew"
            ? world.renew()
            : what === "off"
              ? world.pass(false)
              : world.handOver();
        await world.during(power, change);
        const isDone =
          what === "off"
            ? !(await world.shown())?.passesOn
            : (await world.shown())?.url !== old;
        await world.gathered();
        // It either never happened, and all goes on, or it is over for good.
        expect(world.texts(), where).toEqual(isDone ? [] : [["Waits"]]);
        if (what !== "off" && isDone) {
          expect((await world.comeIn("Old", old)).status, where).toBe(404);
        }
      });
    },
    120_000,
  );

  it("isn't needed: another one on the same database sends it, and only one does", async () => {
    const world = await passing();
    const { api } = world.current;
    const second = await world.start();
    await world.comeIn("The disk is full");
    const soon = Date.now() + GATHER_MS + 1000;
    vi.spyOn(Date, "now").mockReturnValue(soon);
    await Promise.all([api.gathering.look(), second.gathering.look()]);
    await Promise.all([api.outgoing.sendDue(), second.outgoing.sendDue()]);
    await world.settled(api);
    await world.settled(second);
    expect(world.texts()).toEqual([["The disk is full"]]);
    // What one of them ends, the other doesn't send any more.
    await world.comeIn("Waits");
    await world.renew();
    vi.spyOn(Date, "now").mockReturnValue(soon + GATHER_MS + 1000);
    await second.gathering.look();
    await second.outgoing.sendDue();
    await world.settled(second);
    expect(world.texts()).toHaveLength(1);
  });
});

describe("a chat without such an address", () => {
  it("is asked nothing for it: not for a message, and not while nothing happens", async () => {
    const world = await office();
    const power = new Counted();
    await world.restart(power);
    await world.post("One");
    power.asked = [];
    await world.post("Two");
    const without = power.asked.length;
    await world.restart();
    await world.put();
    await world.pass();
    const again = new Counted();
    await world.restart(again);
    await world.post("One");
    again.asked = [];
    await world.post("Two");
    expect(again.asked.length).toBe(without);
    again.asked = [];
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 5000);
    await world.current.api.gathering.look();
    expect(again.asked).toEqual([]);
  });

  it("costs one question more in each list, and no second one", async () => {
    const world = await office();
    const asked = vi.spyOn(world.current.api.outgoing.passing, "readAgain");
    await world.shown();
    await world.listed();
    expect(asked).not.toHaveBeenCalled();
    await world.put();
    asked.mockClear();
    await world.listed();
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it("is looked at every minute without a question for it", async () => {
    const world = await office();
    const { passing: of, reading } = world.current.api.outgoing;
    const asked = vi.spyOn(of, "readAgain");
    const other = vi.spyOn(reading, "readAgain");
    await world.later(2 * MINUTE);
    await world.later(2 * MINUTE);
    expect(other).toHaveBeenCalled();
    expect(asked).not.toHaveBeenCalled();
  });
});
