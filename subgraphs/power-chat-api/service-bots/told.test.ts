/**
 * What people are told of a bot: that it takes nothing in a channel, what
 * became of an order, and what was done with its keys.
 */
import { describe, expect, it, vi } from "vitest";
import { ChatServer } from "../../../document-models/chat-server/index.js";
import {
  ANN,
  BOB,
  CLEO,
  DAN,
  failure,
  GUEST,
  setUp,
} from "../outgoing-stand-in.js";
import { Counted, withKey, type WithKey } from "./stand-in.js";

const { actions } = ChatServer;

const ask = <T>(world: WithKey, name: string, who: string, more = {}) =>
  world.ask<T>(name, who, {
    ...{ serverId: "team", userId: who, webhookId: world.id, ...more },
  });
const quiet = (world: WithKey, channelId = world.general) =>
  ask(world, "powerChatQuietOutgoingWebhook", CLEO, { channelId, quiet: true });
const close = (world: WithKey, channelId = world.general) =>
  world.inChat(actions.setChannelPrivacy({ channelId, private: true }));
const listed = async (world: WithKey, viewerId = CLEO) => {
  const { bots } = await world.ask<{ bots: Array<Record<string, unknown>> }>(
    "powerChatBotDirectory",
    viewerId === GUEST ? undefined : viewerId,
    { serverId: "team", viewerId },
  );
  return bots.find(({ handle }) => handle === "fleet");
};
type Use = {
  messageId: string;
  hint: string;
  writtenAt: string | null;
  changedAt: string | null;
};
const uses = (world: WithKey) =>
  ask<Use[]>(world, "powerChatOutgoingKeyUses", ANN);

describe("an order in a channel that is closed to the bot", () => {
  it.each([
    ["was told to be quiet there", quiet, /told to be quiet in this channel/],
    ["may not hear it since it is private", close, /has to allow it here/],
  ])("says so once a minute where it %s", async (_what, shut, why) => {
    const world = await withKey();
    shut(world);
    const first = await world.order("one", { as: ANN });
    expect(world.under(first.id)).toMatchObject([
      { content: expect.stringMatching(why) as string },
    ]);
    const second = await world.order("two", { as: ANN });
    expect(world.under(second.id)).toEqual([]);
    expect(await world.rows()).toMatchObject([
      { message_id: first.id, result: "FAILED" },
    ]);
    await world.later(61_000);
    const third = await world.order("three", { as: ANN });
    expect(world.under(third.id)).toHaveLength(1);
  });

  it("says nothing to whoever may not ask it anyway", async () => {
    const world = await withKey({ who: "OWNER" });
    await quiet(world);
    const { id } = await world.order();
    expect(world.under(id)).toEqual([]);
  });

  it("goes out as always where its address gets it", async () => {
    const world = await withKey({ via: "PUSH" });
    close(world);
    await world.order("one", { as: ANN });
    expect(world.to.bodies()).toHaveLength(1);
  });
});

describe("the directory", () => {
  it("offers a bot only where it takes orders", async () => {
    const world = await withKey();
    const other = `${world.general}-2`;
    await world.change(world.id, { channelIds: [world.general, other] });
    expect(await listed(world)).toMatchObject({
      ...{ awake: true, mayAsk: true, isPulled: true, textsGoTo: "a program" },
      ...{ quietChannelIds: [], turnedPrivateIds: [] },
    });
    close(world);
    expect(await listed(world, ANN)).toMatchObject({
      ...{ awake: true, mayAsk: true, channelIds: [world.general, other] },
      turnedPrivateIds: [world.general],
    });
    await quiet(world, other);
    expect(await listed(world, ANN)).toMatchObject({
      ...{ awake: false, mayAsk: false, quietChannelIds: [other] },
      awayWhy: "It was told to be quiet.",
    });
    // Whoever doesn't see the private one isn't told of it.
    expect(await listed(world)).toMatchObject({
      ...{ awake: false, mayAsk: false, channelIds: [other] },
      turnedPrivateIds: [],
    });
  });

  it("says that a private channel waits for its owner", async () => {
    const world = await withKey();
    close(world);
    expect(await listed(world, BOB)).toMatchObject({
      ...{ awake: false, mayAsk: false },
      awayWhy: expect.stringMatching(/became private/) as string,
    });
  });

  it("opens only the private channels that their owner saw to be private", async () => {
    const world = await withKey();
    const other = `${world.general}-2`;
    const both = [world.general, other];
    await world.change(world.id, { channelIds: both });
    for (const channelId of both) close(world, channelId);
    const closed = async (privateIds?: string[]) => {
      await world.change(world.id, { channelIds: both, privateIds });
      return (await listed(world, ANN))?.turnedPrivateIds;
    };
    expect(await closed([])).toEqual(both);
    expect(await closed([other])).toEqual([world.general]);
    // As before, for an app that doesn't say it.
    expect(await closed()).toEqual([]);
  });

  it("knows no closed channel of one with an address", async () => {
    const world = await withKey({ via: "PUSH" });
    close(world);
    expect(await listed(world, ANN)).toMatchObject({
      ...{ awake: true, mayAsk: true, turnedPrivateIds: [] },
      textsGoTo: world.to.host,
    });
  });
});

describe("revoking a key", () => {
  it.each([false, true])("ends the answer addresses: %s", async (ends) => {
    const world = await withKey();
    const asked = await world.order();
    const [{ body }] = await world.take();
    await world.ack([{ lease: "", lentUntil: "", body }]);
    const waits = await world.order("two");
    const gone = await ask(world, "powerChatRevokeOutgoingKey", ANN, {
      ...{ keyId: world.keyId, endAnswers: ends },
    });
    expect(gone).toBe(true);
    expect(await world.call(["GET", "me"])).toMatchObject({ status: 401 });
    const late = await world.answer(body.answerUrl!, "It was me");
    expect(late.status).toBe(ends ? 404 : 200);
    await world.later(1000);
    const notes = [waits, asked].map(({ id }) =>
      world.under(id).filter(({ id }) => id.startsWith("out-")),
    );
    expect(notes[0]).toHaveLength(ends ? 1 : 0);
    if (!ends) return;
    expect(notes[0][0].content).toMatch(
      /^This wasn't sent: its addresses for answers were ended/,
    );
    expect(notes[1][0].content).toMatch(/^It isn't clear whether this arrived/);
    // What comes after it can be answered.
    const { secret: key } = await world.makeKey();
    await world.order("three");
    const [next] = await world.take(0, { key });
    expect(await world.answer(next.body.answerUrl!)).toMatchObject({
      status: 200,
    });
  });
});

it("has no program that asks once its last key is revoked", async () => {
  const world = await withKey();
  await world.take();
  const isAsking = async () =>
    (
      await ask<{ webhooks: Array<{ isAsking: boolean }> }>(
        ...([world, "powerChatOutgoingWebhooks", ANN] as const),
      )
    ).webhooks[0].isAsking;
  expect(await isAsking()).toBe(true);
  await ask(world, "powerChatRevokeOutgoingKey", ANN, { keyId: world.keyId });
  expect(await isAsking()).toBe(false);
});

describe("deleting a bot", () => {
  it("says under each order that waits that it ended", async () => {
    const world = await withKey();
    const had = await world.order("one");
    await world.take();
    const waits = await world.order("two");
    await ask(world, "powerChatDeleteOutgoingWebhook", BOB);
    expect(world.under(waits.id)).toMatchObject([
      { content: "This wasn't sent: this bot was deleted." },
    ]);
    expect(world.under(had.id)).toMatchObject([
      {
        content:
          "It isn't clear whether this arrived: this bot was deleted meanwhile.",
      },
    ]);
    expect(await world.rows()).toEqual([]);
    expect(await world.call(["GET", "me"])).toMatchObject({ status: 401 });
  });
});

describe("an offer", () => {
  it("is declined by whom it is for, and by nobody else", async () => {
    const world = await withKey();
    const offer = (who: string, toId?: string) =>
      ask(world, "powerChatHandOverOutgoingWebhook", who, { toId });
    expect(await failure(offer(BOB))).toBe("NOT_YOURS");
    await offer(ANN, BOB);
    expect(await failure(offer(BOB, BOB))).toBe("NOT_YOURS");
    expect(await offer(BOB)).toMatchObject({ offeredTo: null, madeBy: ANN });
    expect(
      await failure(ask(world, "powerChatAcceptOutgoingWebhook", BOB)),
    ).toBe("NOT_OFFERED");
  });
});

describe("what was done with a key", () => {
  it("lists what was written and changed, without a text", async () => {
    const world = await withKey();
    const { body: one } = await world.say({ text: "a private word" });
    const { body: two } = await world.say({ text: "two" });
    await world.later(60_000);
    await world.call(["PATCH", `messages/${String(one.id)}`], { text: "new" });
    const list = await uses(world);
    expect(list).toMatchObject([
      { messageId: one.id, channelId: world.general },
      { messageId: two.id, changedAt: null },
    ]);
    const [{ writtenAt, changedAt, hint }] = list;
    expect(Date.parse(changedAt!)).toBeGreaterThan(Date.parse(writtenAt!));
    expect(world.secret.endsWith(hint.replace(/^\W+/, ""))).toBe(true);
    expect(JSON.stringify(list)).not.toMatch(/private word|"two"|new/);
  });

  it("has answers with the key, and none over an address", async () => {
    const world = await withKey();
    const { id: replyToId } = await world.order();
    const [{ body }] = await world.take();
    await world.answer(body.answerUrl!, "over the address");
    const { body: with_ } = await world.say({ text: "with it", replyToId });
    expect(await uses(world)).toMatchObject([{ messageId: with_.id }]);
  });

  it("lists what was sent twice once, as of the first time", async () => {
    const world = await withKey();
    const headers = { "idempotency-key": "k1" };
    await world.say({ text: "once" }, headers);
    const [before] = await uses(world);
    await world.later(60_000);
    await world.say({ text: "once" }, headers);
    expect(await uses(world)).toEqual([before]);
  });

  it("is there after a restart, and gone with the bot", async () => {
    const world = await withKey();
    await world.say({ text: "one" });
    await world.restart();
    expect(await uses(world)).toHaveLength(1);
    await ask(world, "powerChatDeleteOutgoingWebhook", ANN);
    const db = await world.db();
    expect(
      await db.selectFrom("service_key_uses").selectAll().execute(),
    ).toEqual([]);
  });

  it("is written down about a second later, before any stop", async () => {
    const world = await withKey();
    await world.say({ text: "one" });
    await world.say({ text: "two" });
    const db = await world.db();
    const rows = () => db.selectFrom("service_key_uses").selectAll().execute();
    // Nobody reads it, no round comes, and the server isn't told to stop.
    await vi.waitFor(async () => expect(await rows()).toHaveLength(2), 2_500);
  });

  it("costs no call a query, and all of them together one", async () => {
    const world = await withKey();
    const counted = new Counted();
    await world.restart(counted);
    for (const text of ["one", "two", "three"]) await world.say({ text });
    const db = await world.db();
    const rows = () => db.selectFrom("service_key_uses").selectAll().execute();
    expect(await rows()).toEqual([]);
    counted.asked = [];
    await world.current.api.outgoing.byKey.uses.save();
    expect(counted.asked).toEqual(["Insert"]);
    expect(await rows()).toHaveLength(3);
    await world.current.api.outgoing.byKey.uses.save();
    expect(counted.asked).toEqual(["Insert"]);
  });

  it("is listed also while it is being written down", async () => {
    const world = await withKey();
    const { uses: of } = world.current.api.outgoing.byKey;
    await world.say({ text: "one" });
    const open = await of["deps"].db();
    let goOn: () => void = () => undefined;
    const wait = new Promise<void>((done) => (goOn = done));
    const db = vi.spyOn(of["deps"], "db").mockImplementationOnce(async () => {
      await wait;
      return open;
    });
    const saving = of.save();
    await vi.waitFor(() => expect(db).toHaveBeenCalled());
    setTimeout(goOn, 100);
    expect(await uses(world)).toHaveLength(1);
    await saving;
  });

  it("isn't for members, nor for another chat", async () => {
    const world = await withKey();
    const name = "powerChatOutgoingKeyUses";
    expect(await failure(ask(world, name, CLEO))).toBeTruthy();
    expect(await failure(ask(world, name, DAN))).toBeTruthy();
    expect(await failure(ask(world, name, ANN, { webhookId: "x" }))).toBe(
      "WEBHOOK_NOT_FOUND",
    );
  });

  it("keeps the newest of each bot", async () => {
    const world = await setUp();
    const { id } = await world.make();
    const db = await world.db();
    const row = (n: number) => ({
      ...{ message_id: `m${n}`, webhook_id: id, channel_id: world.general },
      ...{ hint: "abcd", wrote_at: null, changed_at: null },
      at: new Date(Date.now() - n * 1000).toISOString(),
    });
    await db
      .insertInto("service_key_uses")
      .values([
        ...Array.from({ length: 60 }, (_, n) => row(n)),
        { ...row(70), webhook_id: "gone" },
      ])
      .execute();
    await world.current.api.outgoing.tidy();
    const kept = db.selectFrom("service_key_uses").select("message_id");
    const ids = (await kept.execute()).map(({ message_id }) => message_id);
    expect(ids).toHaveLength(50);
    expect(ids).not.toContain("m55");
    expect(ids).not.toContain("m70");
  });
});
