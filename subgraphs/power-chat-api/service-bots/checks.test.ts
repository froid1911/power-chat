/**
 * Rights that were taken away count at the very next call, whatever a program
 * was given before: each change here is made behind the back of the bot's
 * server, and each call is tried after it.
 */
import { describe, expect, it } from "vitest";
import { ChatServer } from "../../../document-models/chat-server/index.js";
import { ANN, BOB, CLEO } from "../outgoing-stand-in.js";
import type { OutgoingRow } from "../outgoing-store.js";
import { callOn, withKey, type WithKey } from "./stand-in.js";

const { actions } = ChatServer;

const set = async ({ db, id }: WithKey, change: Partial<OutgoingRow>) =>
  void (await (
    await db()
  )
    .updateTable("outgoing_webhooks")
    .set(change)
    .where("id", "=", id)
    .execute());

const team = (world: WithKey) => ({ serverId: "team", webhookId: world.id });

/** What takes the rights away, and what a call is told then. */
type Change = readonly [
  change: (world: WithKey) => unknown,
  status: number,
  code: string,
];
const CHANGES: Record<string, Change> = {
  "its owner left": [
    ({ inChat }) => inChat(actions.removeMember({ id: ANN })),
    403,
    "MAKER_GONE",
  ],
  "its owner is no administrator any more": [
    ({ inChat }) =>
      inChat(actions.unassignRole({ memberId: ANN, roleId: "admin" })),
    403,
    "MAKER_GONE",
  ],
  "its owner was banned": [
    ({ world }) => world.banned.add(ANN),
    403,
    "MAKER_GONE",
  ],
  "the bot was paused": [
    (world) => set(world, { paused: true }),
    403,
    "PAUSED",
  ],
  "the chat was deleted": [
    ({ world }) => world.chats.delete("team"),
    403,
    "CHAT_GONE",
  ],
  "it has another owner": [
    (world) => set(world, { made_by: BOB }),
    401,
    "BAD_KEY",
  ],
  "its owner handed it over": [
    async (world) => {
      const { ask } = world;
      const by = { ...team(world), userId: ANN, toId: BOB };
      await ask("powerChatHandOverOutgoingWebhook", ANN, by);
      const to = { ...team(world), userId: BOB };
      await ask("powerChatAcceptOutgoingWebhook", BOB, to);
    },
    401,
    "BAD_KEY",
  ],
  "the bot was deleted": [
    async ({ db, id }) =>
      (await db())
        .deleteFrom("outgoing_webhooks")
        .where("id", "=", id)
        .execute(),
    401,
    "BAD_KEY",
  ],
  "the key was taken away": [
    async ({ db }) => (await db()).deleteFrom("service_keys").execute(),
    401,
    "BAD_KEY",
  ],
};

/** Only in the channel where it all happens. */
const IN_CHANNEL: Record<string, Change> = {
  "the channel became private": [
    ({ inChat, general }) =>
      inChat(actions.setChannelPrivacy({ channelId: general, private: true })),
    403,
    "TURNED_PRIVATE",
  ],
  "the channel was deleted": [
    ({ inChat, general }) => inChat(actions.removeChannel({ id: general })),
    403,
    "CHANNEL_GONE",
  ],
  "the bot isn't in the channel any more": [
    (world) =>
      set(world, { channel_ids: JSON.stringify([`${world.general}-2`]) }),
    403,
    "CHANNEL_GONE",
  ],
  "it was told to be quiet": [
    (world) => set(world, { quiet_in: JSON.stringify([world.general]) }),
    403,
    "QUIET",
  ],
};

/** A bot with work under way: one order lent, one that waits, and texts. */
async function atWork() {
  const world = await withKey();
  await world.change(world.id, {
    channelIds: [world.general, `${world.general}-2`],
  });
  const order = await world.order("one");
  const lent = await world.take();
  const waits = await world.order("two");
  const own = await world.say({ text: "by itself" });
  expect(own).toMatchObject({ status: 200 });
  const calls = {
    me: () => world.call(["GET", "me"]),
    write: () => world.say({ text: "more" }),
    answer: () => world.say({ text: "Done.", replyToId: order.id }),
    edit: () =>
      world.call(["PATCH", `messages/${own.body.id as string}`], { text: "x" }),
    take: () => world.call(["POST", "events/take"], { wait: 0 }),
    acknowledge: () => world.ack(lent),
  };
  return { ...world, calls, waits, lent };
}

describe("a call is refused and does nothing once", () => {
  it.each(Object.entries(CHANGES))(
    "%s",
    async (_what, [change, status, code]) => {
      const world = await atWork();
      await change(world);
      const before = [world.messages(), await world.rows()];
      for (const [name, call] of Object.entries(world.calls)) {
        const reply = await call();
        expect([name, reply.status, reply.body.code]).toEqual([
          ...[name, status, code],
        ]);
      }
      expect([world.messages(), await world.rows()]).toEqual(before);
    },
  );

  it.each(Object.entries(IN_CHANNEL))(
    "%s, but only there",
    async (_what, [change, status, code]) => {
      const world = await atWork();
      await change(world);
      const before = world.messages().length;
      for (const name of ["write", "answer", "edit"] as const) {
        const reply = await world.calls[name]();
        expect([name, reply.status, reply.body.code]).toEqual([
          ...[name, status, code],
        ]);
      }
      expect(world.messages()).toHaveLength(before);
      // The order from there ends, and isn't lent.
      expect(await world.take()).toEqual([]);
      await world.settled();
      expect((await world.rows()).at(-1)).toMatchObject({
        ...{ result: "FAILED", tries: 0, body_sealed: null },
      });
      const elsewhere = { channelId: `${world.general}-2`, text: "Hello" };
      const there = await world.say(elsewhere);
      expect(there).toMatchObject({ status: 200 });
    },
  );

  it("nobody is known here any more", async () => {
    const world = await atWork();
    const { authorizationService } = world.current.api as unknown as {
      authorizationService: { config: { policy: string } };
    };
    authorizationService.config.policy = "OPEN";
    for (const call of Object.values(world.calls)) {
      expect(await call()).toMatchObject({
        ...{ status: 403, body: { code: "NO_SIGN_IN" } },
      });
    }
  });
});

describe("a pull that waits", () => {
  it.each(Object.entries(CHANGES))(
    "gets nothing when meanwhile %s",
    async (_what, [change, status, code]) => {
      const world = await withKey();
      // An order comes, but this pull hears of it only after the change.
      const { outgoing } = world.current.api;
      const waiting = world.call(["POST", "events/take"], { wait: 20 });
      await new Promise((resolve) => setTimeout(resolve, 200));
      const ring = outgoing["pulls"].ring.bind(outgoing["pulls"]);
      outgoing["pulls"].ring = () => undefined;
      await world.order();
      expect(await world.rows()).toMatchObject([{ result: "WAITING" }]);
      await change(world);
      outgoing["pulls"].ring = ring;
      ring({ bot: world.id });
      const reply = await waiting;
      expect([reply.status, reply.body.code]).toEqual([status, code]);
      expect((await world.rows()).filter(({ lease }) => lease)).toEqual([]);
    },
  );

  it("ends at once when its key is taken away", async () => {
    const world = await withKey();
    const waiting = world.call(["POST", "events/take"], { wait: 25 });
    await new Promise((resolve) => setTimeout(resolve, 100));
    const args = { ...team(world), userId: ANN, keyId: world.keyId };
    await world.ask("powerChatRevokeOutgoingKey", ANN, args);
    expect(await waiting).toMatchObject({ status: 401 });
  });
});

describe("an order that waits is ended, not lent, when meanwhile", () => {
  const { removeMember, setChannelPrivacy, setChannelAccess } = actions;
  const deleteIt = (world: WithKey, messageId: string, actorId: string) =>
    world.ask("powerChatDelete", actorId, {
      ...{ serverId: "team", messageId, actorId },
    });
  it.each<
    [
      what: string,
      change: (world: WithKey, id: string) => unknown,
      why: RegExp,
      isTold: boolean,
    ]
  >([
    [
      "whoever asked left",
      ({ inChat }) => inChat(removeMember({ id: CLEO })),
      ...([/author may not use/, true] as const),
    ],
    [
      "whoever asked was banned",
      ({ world }) => world.banned.add(CLEO),
      ...([/author may not use/, true] as const),
    ],
    [
      "whoever asked may not ask any more",
      (world) => set(world, { who: "OWNER" }),
      ...([/author may not use/, true] as const),
    ],
    [
      "whoever asked can't open the channel any more",
      async (world) => {
        const { general: channelId, inChat, change, id } = world;
        inChat(setChannelPrivacy({ channelId, private: true }));
        inChat(setChannelAccess({ channelId, memberId: BOB, level: "READ" }));
        await change(id, { channelIds: [channelId] });
      },
      ...([/author may not use/, true] as const),
    ],
    [
      "the message was deleted",
      (world, id) => deleteIt(world, id, CLEO),
      ...([/was deleted/, false] as const),
    ],
  ])("%s", async (_what, change, why, isTold) => {
    const world = await withKey();
    const { id } = await world.order();
    await change(world, id);
    expect(await world.take()).toEqual([]);
    await world.settled();
    expect(await world.rows()).toMatchObject([
      {
        result: "FAILED",
        reason: expect.stringMatching(why) as string,
        tries: 0,
      },
    ]);
    const notes = world.under(id).map(({ content }) => content);
    expect(notes).toEqual(isTold ? [expect.stringMatching(why)] : []);
    // It isn't tried again, and nothing more is said.
    await world.later(16 * 60_000);
    expect(world.under(id)).toHaveLength(notes.length);
  });

  it("what it replies to, or its talk's first message, was deleted", async () => {
    const world = await withKey();
    const other = await world.post("A secret", { as: BOB });
    await world.order("see this", { replyToId: other.id });
    const first = await world.order("first");
    const lent = await world.take();
    expect(lent).toHaveLength(2);
    await world.ack(lent);
    const answer = await world.say({ text: "Which?", replyToId: first.id });
    const replyToId = answer.body.id as string;
    await world.post("The red one", { as: CLEO, replyToId });
    await world.order("see it again", { replyToId: other.id });
    await deleteIt(world, first.id, CLEO);
    await deleteIt(world, other.id, BOB);
    expect(await world.take()).toEqual([]);
  });
});

it("knows nothing of another chat, whatever ids are the same", async () => {
  const world = await withKey();
  const others = `${world.general}-others`;
  expect(await world.say({ channelId: others, text: "Hi" })).toMatchObject({
    ...{ status: 403, body: { code: "CHANNEL_GONE" } },
  });
  const there = await world.post("Theirs", {
    ...{ serverId: "others", channelId: others },
  });
  for (const replyToId of [there.id, "no-such-message"]) {
    const reply = await world.say({ text: "Hi", replyToId });
    expect(reply).toMatchObject({ status: 403, body: { code: "REPLY_GONE" } });
  }
  expect(await callOn(world, null, ["GET", "me"])).toMatchObject({
    status: 401,
  });
});
