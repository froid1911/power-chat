import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { up } from "../../processors/message-index/migrations.js";
import { MessageIndex } from "../../processors/message-index/processor.js";
import type { DB } from "../../processors/message-index/schema.js";
import { indexFailed } from "../../processors/message-index/trouble.js";
import { cache } from "./core/cache.js";
import type { MessageDto } from "./core/types.js";
import {
  CatchingUp,
  CATCHING_UP_NAMESPACE,
  type CatchingUpDB,
  GRACE_MS,
  KEEP_MS,
  setUpCatchingUp,
  STOPPED_MS,
} from "./catching-up.js";

const START = Date.parse("2026-12-23T13:00:00.000Z");

async function setUp({ withIndex = true } = {}) {
  const db = createTestRelationalDb();
  const store = await db.createNamespace<DB>(MessageIndex.getNamespace("x"));
  if (withIndex) await up(store);
  const own = await db.createNamespace<CatchingUpDB>(CATCHING_UP_NAMESPACE);
  await setUpCatchingUp(own);
  const clock = { now: START };
  /** Another process on the same tables, as after a restart. */
  const start = () =>
    new CatchingUp(
      () => MessageIndex.query("x", db),
      () => Promise.resolve(own),
      () => clock.now,
    );
  const index = (id: string, channelId = "c1") =>
    store
      .insertInto("messages")
      .values({
        message_id: id,
        document_id: "b1",
        server_id: "s1",
        channel_id: channelId,
        author_id: "0xann",
        author_name: "Ann",
        author_color: null,
        content: "hi",
        created_at: new Date(clock.now).toISOString(),
        edited_at: null,
        deleted: false,
        reply_to_id: null,
        attachments: null,
      })
      .execute();
  const indexConversation = (id: string) =>
    store
      .insertInto("conversations")
      .values({
        document_id: id,
        kind: "DIRECT",
        name: null,
        created_by: "0xann",
        created_at: new Date(clock.now).toISOString(),
      })
      .execute();
  /** The index took so much of a bucket, whatever it made of it. */
  const reach = (revision: number, documentId = "b1") =>
    store
      .insertInto("index_progress")
      .values({ document_id: documentId, index_version: 1, revision })
      .onConflict((oc) => oc.column("document_id").doUpdateSet({ revision }))
      .execute();
  const rows = () => own.selectFrom("late").selectAll().execute();
  const api = start();
  const wait = async (ms: number, of = api) => {
    clock.now += ms;
    await of.check();
  };
  return {
    api,
    start,
    index,
    indexConversation,
    reach,
    rows,
    wait,
    clock,
    own,
  };
}

const message = (id: string, channelId = "c1") => ({
  id,
  channelId,
  people: null,
});

afterEach(() => {
  vi.useRealTimers();
});

describe("catching up", () => {
  it("says nothing while a message is only a moment late", async () => {
    const { api, wait } = await setUp();
    api.stored(message("m1"));
    await wait(GRACE_MS - 1);
    expect(await api.inChannel("c1")).toBe(false);
  });

  it("gives what is stored until the index has it, also while it looks", async () => {
    const { api, index, wait } = await setUp();
    for (const id of ["m1", "m2"]) {
      cache().recent.set(id, { id } as MessageDto);
      api.stored(message(id));
    }
    const given = async () => (await api.unlisted()).map(({ id }) => id);
    expect(await given()).toEqual(["m1", "m2"]);
    await index("m1");
    const looking = wait(GRACE_MS);
    expect(await given()).toContain("m2");
    await looking;
    expect(await given()).toEqual(["m2"]);
    await index("m2");
    expect(await given()).toEqual([]);
    for (const id of ["m1", "m2"]) cache().recent.delete(id);
  });

  it("keeps nothing for a message the index took in time", async () => {
    const { api, index, rows, wait } = await setUp();
    api.stored(message("m1"));
    await index("m1");
    await wait(GRACE_MS);
    expect(await api.inChannel("c1")).toBe(false);
    expect(await rows()).toEqual([]);
  });

  it("says so for a stored message the index lacks, in its channel only, until it has it", async () => {
    const { api, index, rows, wait } = await setUp();
    api.stored(message("m1"));
    api.stored(message("m2"));
    await wait(GRACE_MS);
    expect(await api.inChannel("c1")).toBe(true);
    expect(await api.inChannel("c2")).toBe(false);

    await index("m1");
    expect(await api.inChannel("c1")).toBe(true);
    await index("m2");
    expect(await api.inChannel("c1")).toBe(false);
    expect(await rows()).toEqual([]);
  });

  it("still knows after a restart", async () => {
    const { api, start, index, wait } = await setUp();
    api.stored(message("m1"));
    await wait(GRACE_MS);
    const next = start();
    expect(await next.inChannel("c1")).toBe(true);
    await index("m1");
    expect(await next.inChannel("c1")).toBe(false);
  });

  it("tells a conversation's people alone, for a message and for the conversation", async () => {
    const { api, index, indexConversation, wait } = await setUp();
    api.stored({ id: "t1", channelId: "t1", people: ["0xAnn", "0xbob"] });
    api.stored({ id: "m1", channelId: "t1", people: ["0xAnn", "0xbob"] });
    api.stored(message("m2"));
    await wait(GRACE_MS);
    expect(await api.inConversationsOf("0xann")).toBe(true);
    expect(await api.inConversationsOf("0xcleo")).toBe(false);

    await indexConversation("t1");
    expect(await api.inConversationsOf("0xbob")).toBe(true);
    await index("m1", "t1");
    expect(await api.inConversationsOf("0xbob")).toBe(false);
  });

  it("gives up a message once the index went on for long without it", async () => {
    const { api, reach, rows, wait } = await setUp();
    await reach(1);
    api.stored(message("m1"));
    await wait(GRACE_MS);
    await reach(2);
    await wait(KEEP_MS + 1);
    expect(await api.inChannel("c1")).toBe(false);
    expect(await rows()).toEqual([]);
  });

  it("doesn't wait for a message that the index has left out", async () => {
    const { api, reach, rows, wait } = await setUp();
    const at = { documentId: "b1", position: 4 };
    api.stored({ ...message("m1"), at });
    api.stored({ ...message("m2"), at: { ...at, position: 5 } });
    await reach(4);
    await wait(GRACE_MS);
    expect((await rows()).map(({ id }) => id)).toEqual(["m1", "m2"]);
    await reach(5);
    expect(await api.inChannel("c1")).toBe(true);
    expect((await rows()).map(({ id }) => id)).toEqual(["m2"]);
    await reach(6);
    expect(await api.inChannel("c1")).toBe(false);
  });

  it("counts an index that isn't there yet as behind", async () => {
    const { api, wait } = await setUp({ withIndex: false });
    api.stored(message("m1"));
    await wait(GRACE_MS);
    expect(await api.inChannel("c1")).toBe(true);
  });

  it("says nothing when it can't tell", async () => {
    const broken = new CatchingUp(
      () => {
        throw new Error("down");
      },
      () => Promise.reject(new Error("down")),
      () => START,
    );
    broken.stored(message("m1"));
    await expect(broken.check()).resolves.toBeUndefined();
    expect(await broken.inChannel("c1")).toBe(false);
    expect(await broken.inConversationsOf("0xann")).toBe(false);
  });

  it("looks by itself, and stops when there is nothing left to look at", async () => {
    const { api, clock } = await setUp();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    api.stored(message("m1"));
    expect(vi.getTimerCount()).toBe(1);
    clock.now += GRACE_MS;
    await vi.advanceTimersByTimeAsync(GRACE_MS);
    vi.useRealTimers();
    await vi.waitFor(async () => expect(await api.inChannel("c1")).toBe(true));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    expect(vi.getTimerCount()).toBe(0);
    api.stop();
  });
});

describe("an index that has stopped", () => {
  const quiet = () => {
    const error = vi.spyOn(console, "error").mockReturnValue();
    const warn = vi.spyOn(console, "warn").mockReturnValue();
    return { error, warn };
  };
  afterEach(() => vi.restoreAllMocks());

  it("is still behind the next day, and its messages are still given", async () => {
    quiet();
    const { api, reach, wait } = await setUp();
    await reach(1);
    cache().recent.set("m1", { id: "m1" } as MessageDto);
    api.stored(message("m1"));
    await wait(GRACE_MS);
    await wait(24 * 3_600_000);
    expect(await api.inChannel("c1")).toBe(true);
    expect((await api.unlisted()).map(({ id }) => id)).toEqual(["m1"]);
    cache().recent.delete("m1");
  });

  it("is known a quarter of an hour after anything moved in it, and until it does again", async () => {
    quiet();
    const { api, index, reach, wait } = await setUp();
    await reach(1);
    // Nobody writes: then nothing moves either.
    await wait(STOPPED_MS * 4);
    expect(await api.hasStopped()).toBe(false);
    api.stored(message("m1"));
    await wait(GRACE_MS);
    await wait(STOPPED_MS - GRACE_MS - 1);
    expect(await api.hasStopped()).toBe(false);
    // Slow, but it goes on.
    await reach(2);
    expect(await api.hasStopped()).toBe(false);
    await wait(STOPPED_MS - 1);
    expect(await api.hasStopped()).toBe(false);
    await wait(1);
    expect(await api.hasStopped()).toBe(true);
    await index("m1");
    expect(await api.hasStopped()).toBe(false);
    expect(await api.inChannel("c1")).toBe(false);
  });

  it("gets its time again after a restart", async () => {
    quiet();
    const { api, start, wait } = await setUp({ withIndex: false });
    api.stored(message("m1"));
    await wait(GRACE_MS);
    await wait(STOPPED_MS);
    expect(await api.hasStopped()).toBe(true);
    const next = start();
    expect(await next.hasStopped()).toBe(false);
    expect(await next.inChannel("c1")).toBe(true);
    await wait(STOPPED_MS, next);
    expect(await next.hasStopped()).toBe(true);
  });

  it("is in the log once, with the cause, and once more when it goes on", async () => {
    const { error, warn } = quiet();
    const { api, index, wait } = await setUp();
    indexFailed(new Error("the disk is full"));
    api.stored(message("m1"));
    await wait(GRACE_MS);
    await wait(STOPPED_MS);
    for (let asked = 0; asked < 5; asked++) await api.hasStopped();
    // Someone writes, and nobody asks.
    api.stored(message("m2"));
    await wait(GRACE_MS);
    expect(error).toHaveBeenCalledOnce();
    expect(error.mock.calls[0][0]).toContain("the disk is full");
    expect(warn).not.toHaveBeenCalled();
    for (const id of ["m1", "m2"]) await index(id);
    for (let asked = 0; asked < 5; asked++) await api.hasStopped();
    expect(warn).toHaveBeenCalledOnce();
  });

  it("isn't taken for one that goes on while the database doesn't answer", async () => {
    const { warn } = quiet();
    const { api, wait, own } = await setUp();
    api.stored(message("m1"));
    await wait(GRACE_MS);
    await wait(STOPPED_MS);
    expect(await api.hasStopped()).toBe(true);
    vi.spyOn(own, "selectFrom").mockImplementation(() => {
      throw new Error("down");
    });
    expect(await api.hasStopped()).toBe(true);
    expect(warn).not.toHaveBeenCalled();
  });
});
