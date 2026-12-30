import { onTestFinished, describe, expect, it } from "vitest";
import type { ReadMessage } from "../bots/message.js";
import { testDb } from "../stand-in-db.js";
import {
  EVENTS_NAMESPACE,
  type EventsDB,
  eventsOf,
  setUpEvents,
} from "./event-store.js";
import {
  AN_HOUR_MS,
  type Batch,
  GATHER_MS,
  Gathering,
  type Takes,
} from "./gathering.js";

const START = Date.parse("2026-12-26T10:00:00.000Z");
const MINUTE = 60_000;

/** Somebody listens to every webhook, and it isn't a bot. */
async function setUp() {
  const { store, close } = await testDb();
  const db = await store.createNamespace<EventsDB>(EVENTS_NAMESPACE);
  await setUpEvents(db);
  const messages = new Map<string, ReadMessage>();
  const batches: Batch[] = [];
  const warnings: string[] = [];
  const world = {
    now: START,
    canPost: true,
    listeners: ["one"],
    takes: (): Takes => ({ now: "YES", anHour: 6 }),
    follow: (batch: Batch): "DONE" | "LATER" => {
      void batch;
      return "DONE";
    },
  };
  let count = 0;
  const open = () => {
    const gathering = new Gathering({
      db: () => Promise.resolve(db),
      now: () => world.now,
      followers: () => ({
        service: {
          listenersTo: () => Promise.resolve(world.listeners),
          takes: () => Promise.resolve(world.takes()),
          follow: (batch) => {
            batches.push(batch);
            return Promise.resolve(world.follow(batch));
          },
        },
      }),
      canPost: () => world.canPost,
      find: (ids) =>
        Promise.resolve(ids.flatMap((id) => messages.get(id) ?? [])),
      warn: (text) => void warnings.push(text),
    });
    gathering.start();
    return gathering;
  };
  let gathering = open();
  onTestFinished(async () => {
    await gathering.stop();
    await close();
  });
  const put = (id: string, more: Partial<ReadMessage> = {}) =>
    messages.set(id, {
      ...{ id, serverId: "team", channelId: "general", bucketId: "b" },
      ...{ authorId: "webhook:h", authorName: "Grafana", content: id },
      ...{ createdAt: new Date(world.now).toISOString(), deleted: false },
      ...{ replyToId: null, reply: null, attachments: [], ...more },
    });
  const coming = (id: string, mayBeThere = false) =>
    gathering.coming({
      ...{ id, serverId: "team", channelId: "general" },
      ...{ authorId: "webhook:h", mayBeThere },
    });
  /** One that is stored a second later. */
  const comeIn = async (id = `m${++count}`) => {
    const isStored = await coming(id);
    world.now += 1000;
    put(id);
    await isStored();
    return id;
  };
  const later = async (ms: number) => {
    world.now += ms;
    await gathering.look();
  };
  const said = () =>
    batches.map(({ messages: those }) => those.map(({ id }) => id));
  const rows = () => db.selectFrom("events").selectAll().execute();
  return {
    ...{ db, world, messages, batches, warnings, put, coming, comeIn, later },
    ...{ said, rows },
    look: () => gathering.look(),
    /** Another server on the same database. */
    second: open,
    restart: async () => {
      await gathering.stop();
      gathering = open();
      await gathering.settled();
    },
    get gathering() {
      return gathering;
    },
  };
}

describe("a batch", () => {
  it("waits for half a minute, and takes what came by then", async () => {
    const { comeIn, later, said, batches } = await setUp();
    await comeIn();
    await comeIn();
    await later(GATHER_MS - 3000);
    expect(said()).toEqual([]);
    await comeIn();
    await later(1000);
    expect(said()).toEqual([["m1", "m2", "m3"]]);
    expect(batches[0]).toMatchObject({
      listener: "one",
      serverId: "team",
      leftOut: 0,
    });
    await later(10 * MINUTE);
    expect(said()).toHaveLength(1);
  });

  it("has ten at most; the others come in the next one", async () => {
    const { comeIn, later, said } = await setUp();
    for (let i = 0; i < 13; i++) await comeIn();
    await later(GATHER_MS);
    await later(0);
    expect(said().map((ids) => ids.length)).toEqual([10, 3]);
    expect(said().flat()).toEqual(
      Array.from({ length: 13 }, (_, i) => `m${i + 1}`),
    );
  });

  it("leaves out what waited for an hour, and says how many", async () => {
    const { comeIn, later, batches, world, coming, rows } = await setUp();
    world.takes = () => ({ now: "LATER" });
    await comeIn();
    await comeIn();
    // One that never became a message wasn't there for anybody.
    await coming("never");
    await later(AN_HOUR_MS);
    await comeIn("new");
    world.takes = () => ({ now: "YES", anHour: 6 });
    // The new one waits for its half minute, though older ones are there.
    await later(1000);
    expect(batches).toEqual([]);
    await later(GATHER_MS);
    expect(batches).toHaveLength(1);
    expect(batches[0]).toMatchObject({ leftOut: 2 });
    expect(batches[0].messages.map(({ id }) => id)).toEqual(["new"]);
    expect(await rows()).toHaveLength(1);
    await comeIn("last");
    await later(GATHER_MS);
    expect(batches[1]).toMatchObject({ leftOut: 0 });
  });

  it("comes only so often in an hour", async () => {
    const { comeIn, later, said, world } = await setUp();
    world.takes = () => ({ now: "YES", anHour: 2 });
    for (let i = 0; i < 3; i++) {
      await later(10 * MINUTE);
      await comeIn();
      await later(MINUTE);
    }
    expect(said()).toEqual([["m1"], ["m2"]]);
    await later(37 * MINUTE);
    expect(said()).toHaveLength(2);
    await later(3 * MINUTE);
    expect(said()).toEqual([["m1"], ["m2"], ["m3"]]);
  });

  it("is made for each who listens", async () => {
    const { comeIn, later, batches, world } = await setUp();
    world.listeners = ["one", "two"];
    await comeIn();
    await later(GATHER_MS);
    expect(batches.map(({ listener }) => listener).sort()).toEqual([
      "one",
      "two",
    ]);
    expect(batches[0].outcomeId).not.toBe(batches[1].outcomeId);
  });
});

it("is made by one of two servers that look at the same time", async () => {
  const { comeIn, later, batches, second, look, db } = await setUp();
  for (let i = 0; i < 3; i++) await comeIn();
  await later(GATHER_MS - 5000);
  const other = second();
  const both = later(5000);
  await Promise.all([both, other.look(), look()]);
  await other.look();
  const made = await db.selectFrom("event_batches").selectAll().execute();
  expect(made).toHaveLength(1);
  expect(new Set(batches.map(({ outcomeId }) => outcomeId)).size).toBe(1);
  await other.stop();
});

describe("an event", () => {
  it("counts once its message is there", async () => {
    const { coming, later, said, put, look } = await setUp();
    await coming("late");
    await later(GATHER_MS);
    expect(said()).toEqual([]);
    put("late");
    await look();
    expect(said()).toEqual([["late"]]);
  });

  it("is one, however often the same message is sent", async () => {
    const { comeIn, later, said } = await setUp();
    await comeIn("wh-1");
    await comeIn("wh-1");
    await later(GATHER_MS);
    await comeIn("wh-1");
    await later(GATHER_MS);
    expect(said()).toEqual([["wh-1"]]);
  });

  it("is none for a message that was there before", async () => {
    const { coming, later, said, put, world, rows } = await setUp();
    put("wh-1");
    world.now += MINUTE;
    await (
      await coming("wh-1", true)
    )();
    expect(await rows()).toEqual([]);
    await later(GATHER_MS);
    expect(said()).toEqual([]);
  });

  it.each<[string, Partial<ReadMessage>]>([
    ["somebody else's", { authorId: "0xeve" }],
    ["another webhook's", { authorId: "webhook:other" }],
    ["in another chat", { serverId: "others" }],
    ["in another channel", { channelId: "ops" }],
    ["deleted", { deleted: true }],
  ])("is none where the message is %s", async (_, more) => {
    const { coming, later, said, put, rows } = await setUp();
    await coming("m1");
    put("m1", more);
    await later(GATHER_MS);
    expect(said()).toEqual([]);
    expect(await rows()).toEqual([]);
  });

  it("isn't kept from its turn by many that never became a message", async () => {
    const { coming, comeIn, later, said } = await setUp();
    for (let i = 0; i < 20; i++) await coming(`never-${i}`);
    await comeIn();
    await later(GATHER_MS);
    expect(said()).toEqual([["m1"]]);
  });

  it("isn't kept from its turn by more of those than are looked at", async () => {
    const { coming, comeIn, later, said, world } = await setUp();
    for (let i = 0; i < 60; i++) await coming(`never-${i}`);
    world.now += 1000;
    await comeIn();
    await comeIn();
    await later(GATHER_MS);
    expect(said()).toEqual([["m1", "m2"]]);
  });

  it("counts from when it is sent again, once it had failed an hour ago", async () => {
    const { coming, later, said, put, world, batches } = await setUp();
    await coming("wh-1", true);
    await later(AN_HOUR_MS + MINUTE);
    const isStored = await coming("wh-1", true);
    world.now += 1000;
    put("wh-1");
    await isStored();
    await later(GATHER_MS);
    expect(said()).toEqual([["wh-1"]]);
    expect(batches[0]).toMatchObject({ leftOut: 0 });
  });

  it("still waits when its message is there and is sent again", async () => {
    const { coming, later, said, put, world } = await setUp();
    // It was stored, and the server stopped before it could say so.
    await coming("wh-1", true);
    world.now += 1000;
    put("wh-1");
    world.now += 10_000;
    await (
      await coming("wh-1", true)
    )();
    await later(GATHER_MS);
    expect(said()).toEqual([["wh-1"]]);
  });

  it("is let go of where whoever listens stands still", async () => {
    const { comeIn, later, said, world, rows } = await setUp();
    world.takes = () => ({ now: "NEVER" });
    await comeIn();
    await later(GATHER_MS);
    expect(await rows()).toEqual([]);
    world.takes = () => ({ now: "YES", anHour: 6 });
    await later(GATHER_MS);
    expect(said()).toEqual([]);
  });

  it("refuses its message where it can't be noted", async () => {
    const { gathering, world, coming } = await setUp();
    world.listeners = null as never;
    await expect(coming("m1")).rejects.toThrow();
    expect(gathering).toBeDefined();
  });
});

describe("what follows", () => {
  it("is asked for again, with the same id, until it has begun", async () => {
    const { comeIn, later, batches, world } = await setUp();
    let isReady = false;
    world.follow = () => (isReady ? "DONE" : "LATER");
    await comeIn();
    await later(GATHER_MS);
    await comeIn();
    await later(GATHER_MS);
    // Nothing overtakes it.
    expect(batches.map(({ messages }) => messages.length)).toEqual([1, 1]);
    isReady = true;
    await later(0);
    expect(new Set(batches.map(({ outcomeId }) => outcomeId)).size).toBe(2);
    expect(batches.slice(0, 3).map(({ id }) => id)).toEqual(
      Array(3).fill(batches[0].id),
    );
    await later(0);
    expect(batches).toHaveLength(4);
  });

  it("goes on after a restart, also where it failed", async () => {
    const { comeIn, later, batches, world, restart, warnings } = await setUp();
    world.follow = () => {
      throw new Error("no power");
    };
    await comeIn();
    await later(GATHER_MS);
    expect(warnings).toEqual(["an event waits: no power"]);
    world.follow = () => "DONE";
    await restart();
    await restart();
    expect(batches).toHaveLength(2);
    expect(batches[1]).toEqual(batches[0]);
  });

  it("sees messages as they are now, without those that are gone", async () => {
    const { comeIn, later, batches, world, put, messages } = await setUp();
    world.follow = () => "LATER";
    await comeIn();
    await comeIn();
    await later(GATHER_MS);
    put("m1", { content: "It is fine again" });
    messages.delete("m2");
    await later(0);
    expect(batches.at(-1)?.messages.map(({ content }) => content)).toEqual([
      "It is fine again",
    ]);
  });

  it("waits until something can be written", async () => {
    const { comeIn, later, said, world } = await setUp();
    world.canPost = false;
    await comeIn();
    await later(GATHER_MS);
    expect(said()).toEqual([]);
    world.canPost = true;
    await later(0);
    expect(said()).toHaveLength(1);
  });
});

it("tells only the follower whose batch it is", async () => {
  const { comeIn, later, batches, gathering, world } = await setUp();
  await comeIn();
  await later(GATHER_MS);
  const [{ id, outcomeId }] = batches;
  expect(await gathering.batch("service", id)).toMatchObject({ outcomeId });
  expect(await gathering.batch("trigger", id)).toBeNull();
  expect(await gathering.listenerOf("service", id)).toBe("one");
  expect(await gathering.listenerOf("trigger", id)).toBeNull();
  const lately = await gathering.lately("service", "one", world.now - MINUTE);
  expect(lately.map((one) => one.outcomeId)).toEqual([outcomeId]);
  expect(await gathering.lately("trigger", "one", 0)).toEqual([]);
});

it("forgets who is gone, and what is long over", async () => {
  const { comeIn, later, batches, gathering, world, rows, db } = await setUp();
  world.listeners = ["one", "two"];
  await comeIn();
  await later(GATHER_MS);
  await gathering.forget("service", "one");
  expect((await rows()).map(({ listener }) => listener)).toEqual([
    "service:two",
  ]);
  await comeIn();
  world.now += 25 * AN_HOUR_MS;
  await gathering.tidy();
  // What nobody took goes, and what became of the other stays to be told.
  expect(await rows()).toHaveLength(1);
  world.now += 91 * 24 * AN_HOUR_MS;
  await gathering.tidy();
  expect(await rows()).toEqual([]);
  expect(await eventsOf(db, batches[0].id)).toEqual([]);
  expect(await db.selectFrom("event_batches").selectAll().execute()).toEqual(
    [],
  );
});
