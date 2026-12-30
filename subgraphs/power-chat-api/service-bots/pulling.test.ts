/**
 * How orders get to a program that asks for them: the table in
 * pulling-store.ts row by row, what a waiting request costs, and a server
 * that stops before and after every write.
 */
import { describe, expect, it, vi } from "vitest";
import type { OutgoingDeps } from "../outgoing.js";
import { ANN, BOB, CLEO, failure, setUp } from "../outgoing-stand-in.js";
import { EXAMPLES } from "../outgoing-examples.js";
import { atEveryWrite } from "../stand-in-db.js";
import {
  callOn,
  Counted,
  type Lent,
  withKey,
  type WithKey,
} from "./stand-in.js";

const TAKE = ["POST", "events/take"] as const;
const LATE = 15 * 60_000;
const soon = (ms = 150) => new Promise((resolve) => setTimeout(resolve, ms));
const notes = ({ under }: WithKey, id: string) =>
  under(id).map(({ content }) => content);
const marks = ({ messages }: WithKey, id: string) =>
  messages()
    .filter((one) => one.id === id)
    .flatMap(({ reactions }) => reactions.map(({ emoji }) => emoji));

describe("an order", () => {
  it("waits until its program asks, and is sent nowhere", async () => {
    const world = await withKey();
    const { id } = await world.order("fix the test");
    expect(world.to.got).toEqual([]);
    expect(await world.rows()).toMatchObject([
      { result: "WAITING", tries: 0, next_at: null, lent_until: null },
    ]);
    const [{ body, lease, lentUntil }] = await world.take();
    // The same body as one that is sent, field by field.
    expect(Object.keys(body).sort()).toEqual(
      Object.keys(EXAMPLES.message).sort(),
    );
    expect(body).toMatchObject({
      ...{ event: "message", text: "fix the test", reason: "mention" },
      ...{ author: { id: CLEO }, message: { id }, conversation: id },
      bot: { id: world.id },
    });
    expect(lease.length).toBeGreaterThan(20);
    const lent = Date.parse(lentUntil) - Date.now();
    expect(lent).toBeGreaterThan(50_000);
    expect(lent).toBeLessThanOrEqual(60_000);
    // Somebody has it now.
    expect(await world.take()).toEqual([]);
    expect(marks(world, id)).toEqual([]);
  });

  it("is done once its lease comes back, and says yes to the same for a day", async () => {
    const world = await withKey();
    const { id } = await world.order();
    const lent = await world.take();
    const { delivery } = lent[0].body;
    const yes = { acknowledged: [delivery], refused: [] };
    expect(await world.ack(lent)).toMatchObject({ status: 200, body: yes });
    await world.settled();
    expect(marks(world, id)).toEqual(["📨"]);
    expect(await world.rows()).toMatchObject([
      { result: "SENT", body_sealed: null, next_at: null },
    ]);
    // Whatever else came since, and there was a lot.
    const db = await world.db();
    const [row] = await world.rows();
    for (let i = 0; i < 60; i++) {
      const at = new Date(Date.now() + 60_000 + i).toISOString();
      const other = { ...row, id: `x${i}`, at, acked_at: null };
      await db.insertInto("outgoing_deliveries").values(other).execute();
    }
    await world.later(LATE + 120_000);
    await world.order("another");
    expect(await world.ack(lent)).toMatchObject({ status: 200, body: yes });
    await world.later(24 * 60 * 60_000);
    expect(await world.ack(lent)).toMatchObject({ status: 409 });
  });

  it("comes again after a minute, as often as it takes, and an old lease is no good", async () => {
    const world = await withKey();
    const { id } = await world.order();
    const leases: Lent[][] = [];
    for (let i = 0; i < 8; i++) {
      leases.push(await world.take());
      expect(leases[i]).toHaveLength(1);
      expect(await world.take()).toEqual([]);
      await world.later(61_000);
      // The minute was over when it was said.
      expect(await world.ack(leases[i])).toMatchObject({
        ...{ status: 409, body: { code: "OLD_LEASE", acknowledged: [] } },
      });
    }
    const last = await world.take();
    const ids = [...leases.flat(), ...last].map(({ body }) => body.delivery);
    expect(new Set(ids).size).toBe(1);
    expect(new Set(leases.flat().map(({ lease }) => lease)).size).toBe(8);
    expect(await world.ack(leases[7])).toMatchObject({ status: 409 });
    expect(await world.ack(last)).toMatchObject({ status: 200 });
    expect(await world.ack(leases[7])).toMatchObject({
      ...{ status: 409, body: { refused: [ids[0]] } },
    });
    expect(notes(world, id)).toEqual([]);
  });

  it("is over after 15 minutes, also when nobody asks, and the chat says so once", async () => {
    const world = await withKey();
    const { id } = await world.order();
    await world.later(LATE - 60_000);
    expect(notes(world, id)).toEqual([]);
    await world.later(120_000);
    await world.later(60_000);
    expect(notes(world, id)).toEqual([
      "This wasn't sent: nobody picked it up within 15 minutes.",
    ]);
    expect(await world.take()).toEqual([]);
  });

  it("that was lent and never acknowledged ends with a note that says so", async () => {
    const world = await withKey();
    const { id } = await world.order();
    await world.later(LATE - 30_000);
    const lent = await world.take();
    expect(lent).toHaveLength(1);
    // Too late to be lent, but whoever has it may still say so.
    await world.later(45_000);
    expect(notes(world, id)).toEqual([]);
    await world.later(20_000);
    expect(notes(world, id)).toEqual([
      expect.stringMatching(/^It isn't clear whether this arrived: it was/),
    ]);
    expect(await world.ack(lent)).toMatchObject({ status: 409 });
  });

  it("that was lent is never said not to have arrived", async () => {
    const world = await withKey();
    const { id } = await world.order();
    const lent = await world.take();
    await world.later(61_000);
    expect(await world.ack(lent)).toMatchObject({ status: 409 });
    await world.ask("powerChatQuietOutgoingWebhook", CLEO, {
      ...{ serverId: "team", userId: CLEO, webhookId: world.id },
      ...{ channelId: world.general, quiet: true },
    });
    expect(await world.take()).toEqual([]);
    await world.settled();
    expect(notes(world, id)).toEqual([
      "It isn't clear whether this arrived: it was told to be quiet in this channel.",
    ]);
  });

  it.each([
    ["an address", { via: "PUSH" }],
    ["nothing", {}],
  ])("waits no longer once its way changes to %s", async (to, change) => {
    const world = await withKey();
    const untouched = await world.order("one");
    const lent = await world.take();
    const waits = await world.order("two");
    if (to === "nothing") {
      // Not a change of the way: all goes on.
      await world.change(world.id, { ...change, name: "Another name" });
      expect(await world.ack(lent)).toMatchObject({ status: 200 });
      return;
    }
    await world.change(world.id, { ...change, address: world.to.address });
    await world.later(1000);
    await world.later(61_000);
    expect(notes(world, untouched.id)).toEqual([
      expect.stringMatching(/^It isn't clear whether this arrived: where/),
    ]);
    expect(notes(world, waits.id)).toEqual([
      expect.stringMatching(/^This wasn't sent: where its messages go/),
    ]);
    expect(await world.call(TAKE, { wait: 0 })).toMatchObject({
      ...{ status: 409, body: { code: "NOT_PULLED" } },
    });
    expect(world.to.got).toEqual([]);
    await world.order("three");
    expect(world.to.bodies()).toMatchObject([{ text: "three" }]);
  });
});

describe("a push whose address changes", () => {
  it("ends, and the note says when nobody knows what became of it", async () => {
    const world = await withKey({ via: "PUSH" });
    world.to.answers.push(503);
    const waits = await world.order("one");
    let finish!: (status: number) => void;
    world.to.answers.push(new Promise((resolve) => (finish = resolve)));
    const posted = world.order("two");
    await vi.waitFor(() => expect(world.to.got).toHaveLength(2));
    // The same address once more is no change.
    await world.change(world.id, { address: world.to.address });
    expect(await world.rows()).toMatchObject([
      ...[{ result: "WAITING" }, { result: "WAITING" }],
    ]);
    await world.change(world.id, { address: `${world.to.address}-2` });
    finish(202);
    const underWay = await posted;
    await world.later(1000);
    await world.later(61_000);
    expect(notes(world, waits.id)).toEqual([
      expect.stringMatching(/^This didn't arrive: where its messages go/),
    ]);
    expect(notes(world, underWay.id)).toEqual([
      expect.stringMatching(/^It isn't clear whether this arrived/),
    ]);
    expect(world.to.got).toHaveLength(2);
  });

  it("doesn't go to the old one when it changes while it is made", async () => {
    const world = await withKey({ via: "PUSH" });
    const { outgoing } = world.current.api;
    const link = vi.spyOn(outgoing["deps"], "linkTo");
    link.mockImplementationOnce(async () => {
      await world.change(world.id, { via: "PULL" });
      return null;
    });
    await world.order();
    expect(world.to.got).toEqual([]);
    expect(await world.rows()).toEqual([]);
    await world.later(6000);
    expect(await world.take()).toHaveLength(1);
  });
});

describe("a request that waits", () => {
  it("is woken by an order, at once", async () => {
    const world = await withKey();
    const waiting = world.take(25);
    await soon();
    const from = Date.now();
    await world.order("wake up");
    expect(await waiting).toMatchObject([{ body: { text: "wake up" } }]);
    expect(Date.now() - from).toBeLessThan(5000);
  });

  it("costs no query, and one timer for its end", async () => {
    const world = await withKey();
    const power = new Counted();
    await world.restart(power);
    await world.take();
    power.asked = [];
    const timers = vi.spyOn(globalThis, "setTimeout");
    const waiting = world.take(1);
    await soon(300);
    // Who it is, what waits, and what it read along.
    expect(power.asked).toEqual(["Select", "Select", "Select"]);
    expect(timers.mock.calls.filter(([, ms]) => (ms ?? 0) > 500)).toHaveLength(
      1,
    );
    timers.mockRestore();
    power.asked = [];
    expect(await waiting).toEqual([]);
    expect(power.asked).toEqual([]);
  });

  it("gets what somebody else had once their minute is over", async () => {
    const world = await withKey();
    await world.order();
    await world.take();
    await (
      await world.db()
    )
      .updateTable("outgoing_deliveries")
      .set({ lent_until: new Date(Date.now() + 700).toISOString() })
      .execute();
    expect(await world.take(10)).toHaveLength(1);
  });

  it("ends when whoever asked is gone, and takes nothing", async () => {
    const world = await withKey();
    const gone = new AbortController();
    const waiting = world.call(TAKE, { wait: 25 }, { signal: gone.signal });
    await soon();
    gone.abort();
    expect(await waiting).toMatchObject({ status: 204 });
    await world.order();
    expect(await world.take()).toHaveLength(1);
  });

  it("is let go when the server stops, and the next one has the order", async () => {
    const world = await withKey();
    const waiting = world.take(25);
    await soon();
    await world.restart();
    expect(await waiting).toEqual([]);
    await world.order();
    expect(await world.take()).toHaveLength(1);
  });

  it("has room for 2 of a bot and 20 of a chat, and others aren't kept out", async () => {
    const world = await withKey();
    const { outgoing } = world.current.api;
    const pulls = outgoing["pulls"];
    const end = new AbortController();
    const { signal } = end;
    const waiting = [1, 2].map(() =>
      world.call(TAKE, { wait: 20 }, { signal }),
    );
    await soon();
    const third = await world.call(TAKE, { wait: 0 });
    expect(third).toMatchObject({ status: 429, body: { code: "TOO_MANY" } });
    expect(Number(third.headers.get("retry-after"))).toBeGreaterThan(0);
    const others = Array.from({ length: 18 }, (_, i) =>
      pulls.begin({ bot: `b${i}`, chat: "team" }, Date.now()),
    );
    expect(others.every(Boolean)).toBe(true);
    const more = { bot: "b99", chat: "team" };
    expect(pulls.begin(more, Date.now())).toBeUndefined();
    const elsewhere = { bot: "b99", chat: "others" };
    expect(pulls.begin(elsewhere, Date.now())).toBeDefined();
    end.abort();
    await Promise.all(waiting);
    expect(await world.call(TAKE, { wait: 0 })).toMatchObject({ status: 200 });
  });

  it("shares the orders among two, and gives none to both", async () => {
    const world = await withKey();
    for (let i = 0; i < 6; i++) {
      await world.order(`${i}`, { as: i % 2 ? CLEO : ANN });
    }
    const both = await Promise.all([world.take(), world.take()]);
    const ids = both.flat().map(({ body }) => body.delivery);
    expect(ids).toHaveLength(6);
    expect(new Set(ids).size).toBe(6);
  });
});

it("answers 240 calls of a bot a minute, and others go on", async () => {
  const world = await withKey();
  const { id: other } = await world.make({ word: "other", name: "Other" });
  const { secret: key } = await world.makeKey(other);
  for (let i = 0; i < 240; i++) {
    expect((await world.call(["GET", "me"])).status).toBe(200);
  }
  const more = await world.call(TAKE, { wait: 0 });
  expect(more).toMatchObject({ status: 429, body: { code: "TOO_MANY" } });
  expect(more.headers.get("retry-after")).toBe("10");
  const theirs = await world.call(["GET", "me"], undefined, { key });
  expect(theirs.status).toBe(200);
  await world.later(61_000);
  expect(await world.take()).toEqual([]);
});

it("refuses a call that isn't one", async () => {
  const world = await withKey();
  for (const wait of [-1, 26, "5", null]) {
    expect(await world.call(TAKE, { wait })).toMatchObject({ status: 400 });
  }
  const ack = ["POST", "events/ack"] as const;
  for (const events of [undefined, [], [{}], [{ delivery: "x" }], "x"]) {
    expect(await world.call(ack, { events })).toMatchObject({ status: 400 });
  }
  const unknown = { events: [{ delivery: "x", lease: "y" }] };
  expect(await world.call(ack, unknown)).toMatchObject({
    ...{ status: 409, body: { refused: ["x"] } },
  });
});

it("says who it is and where it may be", async () => {
  const world = await withKey();
  await world.change(world.id, {
    channelIds: [world.general, `${world.general}-2`],
  });
  const quiet = { channelId: world.general, quiet: true };
  await world.ask("powerChatQuietOutgoingWebhook", CLEO, {
    ...{ serverId: "team", userId: CLEO, webhookId: world.id, ...quiet },
  });
  expect(await world.call(["GET", "me"])).toMatchObject({
    status: 200,
    body: {
      ...{ id: world.id, name: "The fleet", word: "fleet", pulls: true },
      ...{ scopes: ["messages:write"], chat: { id: "team" } },
      channels: [
        { id: world.general, name: "general", open: false },
        { id: `${world.general}-2`, name: "other", open: true },
      ],
    },
  });
});

it("gets a test of its owner as it gets an order", async () => {
  const world = await withKey();
  const args = { serverId: "team", userId: ANN, webhookId: world.id };
  const test = await world.ask("powerChatTestOutgoingWebhook", ANN, args);
  expect(test).toMatchObject({ result: "WAITING", event: "test", tries: 0 });
  const lent = await world.take();
  expect(lent).toMatchObject([{ body: { event: "test", answerUrl: null } }]);
  expect(await world.ack(lent)).toMatchObject({ status: 200 });
  await world.settled();
  expect(await world.deliveries(world.id)).toMatchObject([
    { result: "SENT", acknowledgedAt: expect.any(String) as string },
  ]);
  expect(world.messages()).toEqual([]);
});

it("refuses a test in words when the way changes while it is made", async () => {
  const world = await withKey();
  const { outgoing } = world.current.api;
  const { address } = world.to;
  // Its webhook is read by then, and the test isn't written down yet.
  vi.spyOn(outgoing["all"], "allows").mockImplementationOnce(() => {
    vi.spyOn(outgoing["deps"], "isShutOut").mockImplementationOnce(async () => {
      await world.change(world.id, { via: "PUSH", address });
      return false;
    });
    return true;
  });
  const args = { serverId: "team", userId: ANN, webhookId: world.id };
  const test = world.ask("powerChatTestOutgoingWebhook", ANN, args);
  expect(await failure(test)).toBe("WAY_CHANGED");
  expect(await world.rows()).toEqual([]);
});

describe("the settings", () => {
  it("take no address for a program that asks, and need one for the rest", async () => {
    const world = await withKey();
    const { id, change, to } = world;
    const [row] = await (
      await world.db()
    )
      .selectFrom("outgoing_webhooks")
      .selectAll()
      .execute();
    expect(row).toMatchObject({ address_sealed: "", host: "", via: "PULL" });
    for (const input of [
      { address: to.address },
      { via: "PULL", address: to.address },
      { via: "PUSH" },
    ]) {
      expect(await failure(change(id, input))).toBe("INVALID_ADDRESS");
    }
    expect(await failure(world.make({ word: "x1", address: null }))).toBe(
      "INVALID_ADDRESS",
    );
    expect(await failure(change(id, { scopes: ["everything"] }))).toBe(
      "INVALID_SCOPE",
    );
    await change(id, { via: "PUSH", address: to.address });
    expect(await change(id, { via: "PULL" })).toMatchObject({
      ...{ host: "", hasSecret: false, via: "PULL" },
    });
  });

  it("offer none of it where nobody is known", async () => {
    const world = await setUp({ policy: "OPEN" });
    const pull = { via: "PULL", address: null, who: "EVERYONE" };
    expect(await failure(world.make(pull))).toBe("NEEDS_SIGN_IN");
    const { id } = await world.make({ who: "EVERYONE" });
    for (const input of [{ via: "PULL" }, { scopes: ["messages:write"] }]) {
      expect(await failure(world.change(id, input))).toBe("NEEDS_SIGN_IN");
    }
    const all = await world.ask("powerChatOutgoingWebhooks", ANN, {
      ...{ serverId: "team", userId: ANN },
    });
    expect(all).toMatchObject({ available: true, keysAvailable: false });
    expect(await callOn(world, null, ["GET", "me"])).toMatchObject({
      status: 401,
    });
  });
});

it("is a pushed one again once 1.18 gave it an address", async () => {
  const world = await withKey({ via: "PUSH" });
  // What 1.18 leaves: it knows no way, and writes only the address.
  await (
    await world.db()
  )
    .updateTable("outgoing_webhooks")
    .set({ via: "PULL" })
    .execute();
  await world.restart();
  await world.order("to the address");
  expect(world.to.bodies()).toMatchObject([{ text: "to the address" }]);
  expect(await world.call(TAKE, { wait: 0 })).toMatchObject({
    ...{ status: 409, body: { code: "NOT_PULLED" } },
  });
});

it("is over in time in a chat that can't be read, and holds up no other", async () => {
  const world = await withKey();
  for (const word of ["one", "two", "three"]) {
    const pulled = { via: "PULL", address: null, secret: null };
    await world.make({ word, name: word, who: "EVERYONE", ...pulled });
  }
  // As many as are looked at in a round.
  for (const word of ["fleet", "one", "two", "three"]) {
    for (const as of [ANN, ANN, BOB, BOB, CLEO]) {
      await world.post(`@${word} go`, { as });
    }
  }
  await world.make({ word: "sent", name: "Sent", who: "EVERYONE" });
  await world.later(13 * 60_000);
  world.to.answers.push(503);
  const { id } = await world.post("@sent go", { as: CLEO });
  const { deps } = world.current.api.outgoing as unknown as {
    deps: OutgoingDeps;
  };
  const find = deps.find.bind(deps);
  vi.spyOn(deps, "find").mockImplementation((one) =>
    one === id ? find(one) : Promise.reject(new Error("can't be read")),
  );
  await world.later(3 * 60_000);
  await world.later(60_000);
  await world.later(60_000);
  expect(world.to.bodies()).toHaveLength(2);
});

it("holds up no other order when its message can't be read", async () => {
  const world = await withKey();
  const { id } = await world.order("one");
  await world.order("two", { as: BOB });
  const { deps } = world.current.api.outgoing as unknown as {
    deps: OutgoingDeps;
  };
  const find = deps.find.bind(deps);
  const broken = vi
    .spyOn(deps, "find")
    .mockImplementation((one) =>
      one === id ? Promise.reject(new Error("can't be read")) : find(one),
    );
  const lent = await world.take();
  expect(lent.map(({ body }) => body.text)).toEqual(["two"]);
  await world.ack(lent);
  // With nothing to hand out, its program hears that something is wrong.
  expect(await world.call(TAKE, { wait: 0 })).toMatchObject({ status: 503 });
  broken.mockRestore();
  expect((await world.take()).map(({ body }) => body.text)).toEqual(["one"]);
});

it("tries only five of one service in a round, so that others go on", async () => {
  const world = await withKey({ via: "PUSH" });
  const { id: other } = await world.make({
    ...{ word: "other", name: "Other", who: "EVERYONE" },
  });
  world.to.answers.push(...Array.from({ length: 9 }, () => 503));
  for (let i = 0; i < 8; i++) {
    await world.order(`${i}`, { as: i % 2 ? CLEO : ANN });
  }
  await world.post("@other go", { as: CLEO });
  world.to.got.length = 0;
  await world.later(30_000);
  const by = world.to.bodies().map(({ bot }) => bot.id);
  expect(by.filter((id) => id === world.id)).toHaveLength(5);
  expect(by).toContain(other);
});

describe("a server that stops before or after any write", () => {
  /** What a program does that keeps what it has, and works once on each. */
  const program = (world: WithKey) => {
    const jobs = new Set<string>();
    const work = async (): Promise<void> => {
      for (const { lease, body } of await world.take()) {
        jobs.add(body.delivery);
        await world.ack([{ lease, body } as Lent]);
      }
    };
    return { jobs, work };
  };

  it("loses no order and has none done twice", async () => {
    const world = await withKey();
    const { jobs, work } = program(world);
    let orders = 0;
    const writes = await atEveryWrite(1, async (power, where) => {
      await world.later(61_000);
      const id = `order-${where.replaceAll(" ", "-")}`;
      const post = () => world.order(where, { id });
      await world.restart(power);
      const isSent = await post().then(
        () => true,
        () => false,
      );
      await work().catch(() => undefined);
      await world.settled().catch(() => undefined);
      await world.restart();
      if (!isSent && !world.messages().some((one) => one.id === id)) {
        await post();
      }
      orders++;
      for (let i = 0; i < 3; i++) {
        await work();
        await world.later(61_000);
      }
      const row = (await world.rows()).find((one) => one.message_id === id);
      expect([where, row?.result, jobs.size]).toEqual([where, "SENT", orders]);
      expect([where, marks(world, id), notes(world, id)]).toEqual([
        ...[where, ["📨"], []],
      ]);
    });
    expect(writes).toBeGreaterThan(8);
  }, 300_000);

  it("tells the chat once that nobody picked it up", async () => {
    const world = await withKey();
    const writes = await atEveryWrite(1, async (power, where) => {
      const { id } = await world.order(where);
      await world.restart(power);
      await world.later(LATE + 1000).catch(() => undefined);
      await world.restart();
      await world.later(61_000);
      await world.later(121_000);
      expect([where, notes(world, id)]).toEqual([
        ...[where, [expect.stringContaining("nobody picked it up")]],
      ]);
    });
    expect(writes).toBeGreaterThan(2);
  }, 300_000);

  it("ends what waits when the way changes, or changes nothing", async () => {
    const world = await withKey();
    const writes = await atEveryWrite(1, async (power, where) => {
      await world.change(world.id, { via: "PULL" });
      const { id } = await world.order(where);
      await world.restart(power);
      const { address } = world.to;
      await world
        .change(world.id, { via: "PUSH", address })
        .catch(() => undefined);
      await world.restart();
      const [row] = (await world.rows()).filter((one) => one.message_id === id);
      const [hook] = await (
        await world.db()
      )
        .selectFrom("outgoing_webhooks")
        .select("via")
        .execute();
      // Both or neither.
      const isDone = row.result === "FAILED";
      expect([where, hook.via]).toEqual([where, isDone ? "PUSH" : "PULL"]);
      await world.later(61_000);
      await world.later(LATE);
      await world.later(61_000);
      expect([where, notes(world, id).length]).toEqual([where, 1]);
    });
    expect(writes).toBeGreaterThan(1);
    expect(world.to.got).toEqual([]);
  }, 300_000);
});
