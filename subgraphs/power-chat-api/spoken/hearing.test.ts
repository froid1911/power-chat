/**
 * The table of hearing.ts: what becomes of a note, whatever happens to its
 * message, its server and whoever is to hear of it.
 */
import { describe, expect, it, onTestFinished } from "vitest";
import type { ReadMessage } from "../bots/message.js";
import { testDb } from "../stand-in-db.js";
import { Hearing, type HearingDeps } from "./hearing.js";
import {
  setUpSpoken,
  SPOKEN_NAMESPACE,
  type SpokenDB,
  spokenOf,
} from "./spoken-store.js";
import type { Carried, Hearer, Order, Said } from "./todo.js";

const AT = Date.parse("2026-12-27T10:00:00.000Z");
const A_MINUTE = 60_000;

/** One bot and one service that do as the test says, and a clock. */
async function table() {
  const { store, close } = await testDb();
  const db = await store.createNamespace<SpokenDB>(SPOKEN_NAMESPACE);
  await setUpSpoken(db);
  let clock = AT;
  const messages = new Map<string, ReadMessage>();
  const did: string[] = [];
  const world = {
    meant: true,
    took: false,
    then: [] as Array<Carried | Error>,
    /** The service is meant too, and can't be reached yet. */
    orders: false,
    /** How often the database was asked for. */
    asked: 0,
  };
  const hearer = (who: string): Hearer => ({
    meant: () =>
      Promise.resolve(
        world.meant ? [{ who, todo: { do: "QUESTION", in: "CHAT" } }] : [],
      ),
    took: () => Promise.resolve(world.took),
    carryOut: (order: Order) => {
      did.push(`${order.who} ${order.isAgain ? "again" : "at once"}`);
      const next = world.then.shift() ?? "DONE";
      if (next instanceof Error) return Promise.reject(next);
      return Promise.resolve(next);
    },
    end: (order, why) => {
      did.push(`${order.who} ${why}`);
      return Promise.resolve();
    },
  });
  const deps: HearingDeps = {
    db: () => {
      world.asked++;
      return Promise.resolve(db);
    },
    now: () => clock,
    bots: () => hearer("bot:fred"),
    services: () => ({
      ...hearer("webhook:fleet"),
      meant: ({ message: { id } }) =>
        Promise.resolve(
          world.orders
            ? [
                {
                  who: "webhook:fleet",
                  todo: { do: "ORDER", from: 0, rootId: id, reason: "mention" },
                },
              ]
            : [],
        ),
      carryOut: () => Promise.resolve("LATER"),
    }),
    find: (id) => Promise.resolve(messages.get(id)),
    warn: () => undefined,
  };
  let hearing = new Hearing(deps);
  await hearing.start();
  onTestFinished(async () => {
    await hearing.stop();
    await close();
  });
  const message = (id = "message-1", content = "@Fred hi"): ReadMessage => ({
    ...{ id, serverId: "team", channelId: "general", bucketId: "bucket" },
    ...{ authorId: "cleo", authorName: "Cleo", content, deleted: false },
    createdAt: new Date(clock).toISOString(),
    ...{ replyToId: null, reply: null, attachments: [] },
  });
  const said = (one: ReadMessage): Said => ({
    message: one,
    state: {} as never,
    conversation: null,
    proved: true,
  });
  const note = (one: ReadMessage) => hearing.note(said(one));
  const restart = async () => {
    await hearing.stop();
    clock += 1;
    hearing = new Hearing(deps);
    await hearing.start();
    await hearing.settled();
  };
  const later = async (ms: number) => {
    clock += ms;
    await hearing.look();
    await hearing.settled();
  };
  const state = async (id = "message-1") =>
    (await spokenOf(db, id))?.to.map((row) => row.state);
  return {
    ...{ world, did, messages, message, note, restart, later, state, db },
    hearing: () => hearing,
    pass: (ms: number) => void (clock += ms),
  };
}

describe("what was noted", () => {
  it("costs nothing for a message that is for nobody", async () => {
    const t = await table();
    t.world.meant = false;
    t.world.asked = 0;
    expect(await t.note(t.message())).toBeNull();
    expect(await t.hearing().talkBegunBy("message-1")).toBeUndefined();
    expect(t.world.asked).toBe(0);
  });

  it("is carried out at once when it is stored, and never again", async () => {
    const t = await table();
    const message = t.message();
    const noted = await t.note(message);
    expect(await t.state()).toEqual(["OPEN"]);
    expect(t.did).toEqual([]);
    t.messages.set(message.id, message);
    noted!.stored(message);
    await t.hearing().settled();
    await t.later(A_MINUTE * 2);
    await t.restart();
    expect(t.did).toEqual(["bot:fred at once"]);
    expect(await t.state()).toEqual(["DONE"]);
  });

  it("is carried out by the next server, without the app", async () => {
    const t = await table();
    const message = t.message();
    await t.note(message);
    t.messages.set(message.id, message);
    await t.restart();
    expect(t.did).toEqual(["bot:fred again"]);
    await t.restart();
    expect(t.did).toHaveLength(1);
  });

  it("isn't carried out when it was done before the server stopped", async () => {
    const t = await table();
    const message = t.message();
    await t.note(message);
    t.messages.set(message.id, message);
    t.world.took = true;
    await t.restart();
    expect(t.did).toEqual([]);
    expect(await t.state()).toEqual(["DONE"]);
  });

  it("waits for a message that isn't there, and counts from when it is", async () => {
    const t = await table();
    await t.note(t.message());
    await t.restart();
    await t.later(3 * 60 * A_MINUTE);
    expect(t.did).toEqual([]);
    expect(await t.state()).toEqual(["OPEN"]);
    // Hours later the app is online again.
    const message = t.message();
    const noted = await t.note(message);
    t.messages.set(message.id, message);
    noted!.stored(message);
    await t.hearing().settled();
    expect(t.did).toEqual(["bot:fred again"]);
  });

  it.each([
    ["was changed", 0, { content: "@Fred bye" }, ["bot:fred CHANGED"]],
    ["is too old", 16 * A_MINUTE, {}, ["bot:fred LATE"]],
    ["is almost too old", 14 * A_MINUTE, {}, ["bot:fred again"]],
    ["was deleted", 0, { content: "", deleted: true }, []],
    ["is from days ago", 25 * 60 * A_MINUTE, {}, []],
    ["is somebody else's", 0, { authorId: "dan" }, []],
    ["was there before the note", 0, { createdAt: "2026-12-27T09:59" }, []],
  ])("ends once when the message %s", async (_why, ms, change, did) => {
    const t = await table();
    const message = t.message();
    await t.note(message);
    t.messages.set(message.id, { ...message, ...change });
    t.pass(ms);
    await t.restart();
    await t.restart();
    expect(t.did).toEqual(did);
    expect(await t.state()).not.toContain("OPEN");
  });

  it("is tried again when it can't be done yet, or when that fails", async () => {
    const t = await table();
    const message = t.message();
    const noted = await t.note(message);
    t.messages.set(message.id, message);
    t.world.then = ["LATER", new Error("no database")];
    noted!.stored(message);
    await t.hearing().settled();
    await t.later(5_000);
    await t.later(A_MINUTE);
    await t.later(A_MINUTE);
    expect(t.did).toEqual([
      "bot:fred at once",
      "bot:fred again",
      "bot:fred again",
    ]);
  });

  it("stays as it is when the app sends the message again", async () => {
    const t = await table();
    await t.note(t.message());
    await t.restart();
    // It would be for nobody by now.
    t.world.meant = false;
    const again = await t.note(t.message());
    await again!.into.note("bucket-7");
    expect((await t.note(t.message()))!.into.bucketId).toBe("bucket-7");
    for (const other of [
      { content: "@Fred bye" },
      { channelId: "help" },
      { authorId: "dan" },
      { replyToId: "message-0" },
      { attachments: [{ id: "f", ref: "r" } as never] },
    ]) {
      await expect(t.note({ ...t.message(), ...other })).rejects.toThrow(
        "A message with this id exists.",
      );
    }
    expect(await t.state()).toEqual(["OPEN"]);
  });

  it("isn't ended twice when its app sends the message again", async () => {
    const t = await table();
    const message = t.message();
    await t.note(message);
    t.messages.set(message.id, message);
    t.pass(16 * A_MINUTE);
    await t.restart();
    (await t.note(message))!.stored(message);
    await t.hearing().settled();
    expect(t.did).toEqual(["bot:fred LATE"]);
  });

  it("is carried out once when the same post comes twice at once", async () => {
    const t = await table();
    t.world.orders = true;
    const message = t.message();
    t.messages.set(message.id, message);
    const both = [await t.note(message), await t.note(message)];
    for (const noted of both) noted!.stored(message);
    await t.hearing().settled();
    expect(t.did).toEqual(["bot:fred at once"]);
    expect(await t.state()).toEqual(["DONE", "OPEN"]);
    // What is still open for the service is known all the same.
    expect(await t.hearing().talkBegunBy(message.id)).toMatchObject({
      who: "webhook:fleet",
    });
  });

  it("is carried out once though the second of two such posts is stored first", async () => {
    const t = await table();
    const message = t.message();
    t.messages.set(message.id, message);
    const [first, second] = [await t.note(message), await t.note(message)];
    second!.stored(message);
    await t.hearing().settled();
    first!.stored(message);
    await t.hearing().settled();
    expect(t.did).toEqual(["bot:fred again"]);
  });

  it("is forgotten after the app gave up, and not before", async () => {
    const t = await table();
    await t.note(t.message());
    t.pass(7 * 24 * 60 * A_MINUTE);
    await t.hearing().tidy();
    expect(await t.state()).toEqual(["OPEN"]);
    t.pass(25 * 60 * A_MINUTE);
    await t.hearing().tidy();
    expect(await t.state()).toBeUndefined();
  });

  it("isn't kept in mind once it is forgotten", async () => {
    const t = await table();
    await t.note(t.message());
    const { open, noted } = t.hearing() as unknown as {
      open: Map<string, number>;
      noted: Set<string>;
    };
    expect([open.size, noted.size]).toEqual([1, 1]);
    t.pass(9 * 24 * 60 * A_MINUTE);
    await t.hearing().tidy();
    expect([open.size, noted.size]).toEqual([0, 0]);
  });
});
