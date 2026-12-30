/** Who runs a bot, how it gets another owner, and who can make it be quiet. */
import { describe, expect, it } from "vitest";
import { ChatServer } from "../../../document-models/chat-server/index.js";
import { ANN, BOB, CLEO, DAN, failure, GUEST } from "../outgoing-stand-in.js";
import { withKey, type WithKey } from "./stand-in.js";

const { actions } = ChatServer;
type Shown = Record<string, unknown>;

const act = (
  world: WithKey,
  name: "HandOver" | "TakeOver",
  who: string,
  more = {},
) =>
  world.ask<Shown>(`powerChat${name}OutgoingWebhook`, who, {
    ...{ serverId: "team", userId: who, webhookId: world.id, ...more },
  });

const quiet = (
  world: WithKey,
  who: string,
  isQuiet: boolean,
  channelId = world.general,
) =>
  world.ask("powerChatQuietOutgoingWebhook", who === GUEST ? undefined : who, {
    ...{ serverId: "team", userId: who, webhookId: world.id },
    ...{ channelId, quiet: isQuiet },
  });

describe("handing over", () => {
  it("takes an offer and a yes, and the old keys go", async () => {
    const world = await withKey({ via: "PUSH" });
    for (const toId of [ANN, CLEO, DAN, "nobody"]) {
      expect(await failure(act(world, "HandOver", ANN, { toId }))).toBe(
        "INVALID_OWNER",
      );
    }
    expect(await act(world, "HandOver", ANN, { toId: BOB })).toMatchObject({
      ...{ offeredTo: BOB, offeredToName: "Bob", madeBy: ANN },
    });
    expect(await failure(world.accept(ANN))).toBe("NOT_OFFERED");
    const mine = await world.accept(BOB);
    expect(mine).toMatchObject({
      ...{ id: world.id, madeBy: BOB, madeByName: "Bob", isMine: true },
      ...{ offeredTo: null, keys: [], host: world.to.host, hasSecret: true },
    });
    expect(await world.call(["GET", "me"])).toMatchObject({ status: 401 });
    expect(await failure(world.change(world.id, { name: "Mine" }))).toBe(
      "NOT_YOURS",
    );
    expect(await failure(act(world, "HandOver", ANN, { toId: BOB }))).toBe(
      "NOT_YOURS",
    );
    // It goes on where it was.
    await world.order();
    expect(world.to.bodies()).toHaveLength(1);
    const { secret: key } = await world.makeKey(world.id, BOB);
    expect(await world.call(["GET", "me"], undefined, { key })).toMatchObject({
      status: 200,
    });
  });

  it("leaves whoever ran one that is pulled nothing to write with", async () => {
    const world = await withKey();
    const begun = await world.order();
    const [{ body }] = await world.take();
    const waits = await world.order("two");
    await act(world, "HandOver", ANN, { toId: BOB });
    await world.accept(BOB);
    expect(await world.answer(body.answerUrl!, "Still me")).toMatchObject({
      status: 404,
    });
    // Two programs would do the same: theirs, and the new owner's.
    const { secret: key } = await world.makeKey(world.id, BOB);
    expect(await world.take(0, { key })).toEqual([]);
    await world.later(1000);
    const notes = [begun, waits].map(({ id }) =>
      world.under(id).map(({ content }) => content),
    );
    expect(notes).toEqual([
      ["It isn't clear whether this arrived: somebody else runs this bot now."],
      ["This wasn't sent: somebody else runs it now."],
    ]);
    await world.order("three");
    expect(await world.take(0, { key })).toMatchObject([
      { body: { text: "three" } },
    ]);
  });

  it("ends when it is taken back, or when the bot is changed", async () => {
    const world = await withKey();
    const offer = () => act(world, "HandOver", ANN, { toId: BOB });
    await offer();
    await act(world, "HandOver", ANN);
    expect(await failure(world.accept(BOB))).toBe("NOT_OFFERED");
    await offer();
    await world.change(world.id, { via: "PUSH", address: world.to.address });
    expect(await failure(world.accept(BOB))).toBe("NOT_OFFERED");
    // Its color taken away is a change too.
    await offer();
    await world.change(world.id, { color: null });
    expect(await failure(world.accept(BOB))).toBe("NOT_OFFERED");
    // Whoever offered it has to be somebody who still could.
    await offer();
    world.inChat(actions.unassignRole({ memberId: ANN, roleId: "admin" }));
    expect(await failure(world.accept(BOB))).toBe("NOT_OFFERED");
  });

  it.each<[string, (world: WithKey) => object, string]>([
    [
      "another address",
      ({ to }) => ({ address: `http://${to.host}/elsewhere` }),
      "its messages go to 127",
    ],
    [
      "a program instead",
      () => ({ via: "PULL" }),
      "a program of its owner fetches",
    ],
    [
      "more channels",
      ({ general }) => ({ channelIds: [general, `${general}-2`] }),
      "changed since",
    ],
    ["other people", () => ({ who: "OWNER" }), "changed since"],
    ["fewer rights", () => ({ scopes: [] }), "changed since"],
  ])("is refused for %s than whoever accepts saw", async (_, more, why) => {
    const world = await withKey({ via: "PUSH" });
    const offer = () => act(world, "HandOver", ANN, { toId: BOB });
    const { mark: seen } = await offer();
    await world.change(world.id, { ...more(world) });
    await offer();
    await expect(world.accept(BOB, seen as string)).rejects.toMatchObject({
      message: expect.stringContaining(why) as string,
      extensions: { code: "CHANGED_SINCE" },
    });
    expect(await world.accept(BOB)).toMatchObject({ madeBy: BOB });
  });

  it("goes on when it only was paused or got another picture", async () => {
    const world = await withKey();
    const { mark: seen } = await act(world, "HandOver", ANN, { toId: BOB });
    await world.order();
    await world.change(world.id, { paused: true }, BOB);
    const accepted = await world.accept(BOB, seen as string);
    expect(accepted).toMatchObject({ madeBy: BOB, paused: true });
  });

  it("needs a sign-in on both sides", async () => {
    const world = await withKey();
    const args = { serverId: "team", webhookId: world.id };
    for (const [name, userId] of [
      ["powerChatHandOverOutgoingWebhook", ANN],
      ["powerChatAcceptOutgoingWebhook", BOB],
      ["powerChatTakeOverOutgoingWebhook", BOB],
    ] as const) {
      const more = { ...args, userId, toId: BOB };
      expect(await failure(world.ask(name, undefined, more))).not.toBeNull();
    }
  });
});

describe("taking over", () => {
  it("is for one whose owner is gone, and wipes what led to them", async () => {
    const world = await withKey({ via: "PUSH" });
    const order = await world.order();
    const { answerUrl } = world.to.bodies()[0];
    world.to.answers.push(503);
    const waits = await world.order("two");
    expect(await failure(act(world, "TakeOver", BOB))).toBe("HAS_OWNER");
    world.inChat(actions.unassignRole({ memberId: ANN, roleId: "admin" }));
    expect(await failure(act(world, "TakeOver", CLEO))).toBe("FORBIDDEN");
    const before = await world.deliveries(world.id).catch(() => []);
    expect(before).toEqual([]);
    expect(await act(world, "TakeOver", BOB)).toMatchObject({
      ...{ id: world.id, madeBy: BOB, isMine: true, hasOwner: true },
      ...{ host: "", hasSecret: false, keys: [], scopes: [], paused: true },
    });
    const [row] = await (
      await world.db()
    )
      .selectFrom("outgoing_webhooks")
      .selectAll()
      .execute();
    expect(row).toMatchObject({ address_sealed: "", secret_sealed: null });
    expect(await world.call(["GET", "me"])).toMatchObject({ status: 401 });
    // Nor is what the old one was given to answer at.
    expect(await world.answer(answerUrl, "Me again")).toMatchObject({
      status: 404,
    });
    await world.later(1000);
    expect(world.under(waits.id).map(({ content }) => content)).toEqual([
      "This didn't arrive: somebody else runs it now.",
    ]);
    // Its history stays, and it works again once it leads somewhere.
    expect((await world.rows()).map((one) => one.message_id)).toEqual([
      ...[order.id, waits.id],
    ]);
    expect(await failure(world.change(world.id, { paused: false }, BOB))).toBe(
      "INVALID_ADDRESS",
    );
    const { address } = world.to;
    await world.change(world.id, { paused: false, address }, BOB);
    await world.order("three");
    expect(world.to.bodies().at(-1)).toMatchObject({ text: "three" });
  });

  it("leaves one that is sent to a pushed one, also with what 1.18 left", async () => {
    const world = await withKey({ via: "PUSH" });
    const db = await world.db();
    await db.updateTable("outgoing_webhooks").set({ via: "PULL" }).execute();
    world.inChat(actions.unassignRole({ memberId: ANN, roleId: "admin" }));
    expect(await act(world, "TakeOver", BOB)).toMatchObject({
      ...{ madeBy: BOB, via: "PUSH", host: "" },
    });
  });

  it.each([
    ["left", (w: WithKey) => w.inChat(actions.removeMember({ id: ANN }))],
    ["was banned", (w: WithKey) => w.world.banned.add(ANN)],
  ])("is possible when the owner %s", async (_what, go) => {
    const world = await withKey();
    go(world);
    expect(await act(world, "TakeOver", BOB)).toMatchObject({
      ...{ madeBy: BOB, via: "PULL" },
    });
  });
});

describe("being quiet in a channel", () => {
  it("is for whoever may write there, and only administrators undo it", async () => {
    const world = await withKey();
    expect(await failure(quiet(world, DAN, true))).not.toBeNull();
    expect(
      await failure(quiet(world, CLEO, true, `${world.general}-ops`)),
    ).toBe("FORBIDDEN");
    await quiet(world, CLEO, true);
    expect(await world.say({ text: "Alert" })).toMatchObject({
      ...{ status: 403, body: { code: "QUIET" } },
    });
    // It hears nothing there either, as a bot of an AI.
    await world.order();
    expect(await world.take()).toEqual([]);
    const { serverId, ...by } = { serverId: "team", viewerId: CLEO };
    const here = { serverId, ...by, channelId: world.general };
    expect(await world.ask("powerChatOutgoingHere", CLEO, here)).toEqual([]);
    expect(
      await world.ask("powerChatBotDirectory", CLEO, { serverId, ...by }),
    ).toMatchObject({
      bots: [{ quietChannelIds: [world.general], isPulled: true }],
    });
    expect(await failure(quiet(world, CLEO, false))).not.toBeNull();
    await quiet(world, BOB, false);
    expect(await world.say({ text: "Alert" })).toMatchObject({ status: 200 });
  });
});

it("asks its owner again when a channel became private", async () => {
  const world = await withKey();
  const { general: channelId, id, inChat } = world;
  inChat(actions.setChannelPrivacy({ channelId, private: true }));
  const list = () =>
    world.ask<{ webhooks: Shown[] }>("powerChatOutgoingWebhooks", ANN, {
      ...{ serverId: "team", userId: ANN },
    });
  expect((await list()).webhooks).toMatchObject([
    { turnedPrivateIds: [channelId] },
  ]);
  expect(await world.say({ text: "x" })).toMatchObject({ status: 403 });
  await world.change(id, { name: "Another" });
  expect(await world.say({ text: "x" })).toMatchObject({ status: 403 });
  await world.change(id, { channelIds: [channelId] });
  expect(await world.say({ text: "x" })).toMatchObject({ status: 200 });
  expect((await list()).webhooks).toMatchObject([{ turnedPrivateIds: [] }]);
});
