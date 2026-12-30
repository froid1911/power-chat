import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MessageBucket } from "../../../document-models/message-bucket/index.js";
import { up } from "../../../processors/message-index/migrations.js";
import { MessageIndex } from "../../../processors/message-index/processor.js";
import type { DB } from "../../../processors/message-index/schema.js";
import { CACHE_KEY } from "../core/cache.js";
import { testDb } from "../stand-in-db.js";
import { Buckets, type BucketsDeps } from "./buckets.js";

const at = "2026-12-27T10:00:00.000Z";
const holder = globalThis as unknown as Record<symbol, unknown>;
const { actions, reducer, utils } = MessageBucket;
let close: () => Promise<unknown>;

// As after a restart: no bucket is held in memory.
beforeEach(() => void delete holder[CACHE_KEY]);
afterEach(async () => {
  delete holder[CACHE_KEY];
  await close();
});

/** A channel whose newest bucket has room for two and holds `count`. */
async function setUp(count: number) {
  const db = await testDb();
  close = db.close;
  const index = await db.store.createNamespace<DB>(
    MessageIndex.getNamespace("x"),
  );
  await up(index);
  const place = { serverId: "s", channelId: "c", sequence: 3, capacity: 2 };
  let old = reducer(
    utils.createDocument(),
    actions.initBucket({ ...place, openedAt: at }),
  );
  for (let n = 0; n < count; n++) {
    const author = { authorId: "ann", authorName: "Ann" };
    const message = { id: `m-${n}`, content: "Hi", createdAt: at, ...author };
    old = reducer(old, actions.postMessage(message));
  }
  await index
    .insertInto("buckets")
    .values({
      ...{ document_id: "old", server_id: "s", channel_id: "c", sequence: 3 },
      ...{ capacity: 2, message_count: count, sealed: false },
      ...{ opened_at: at, sealed_at: null },
    })
    .execute();
  const buckets = new Buckets({
    tables: { index: () => index },
    servers: { isArchived: () => Promise.resolve(true) },
    archive: { archiveDriveId: () => Promise.resolve("archive") },
    grants: { mirrorChannel: () => Promise.resolve() },
  } as unknown as BucketsDeps);
  const execute = vi.fn((id: string, _branch: string, [action]: never[]) => {
    if (id === "old") old = reducer(old, action);
    return Promise.resolve({ written: Promise.resolve({}) });
  });
  const clients = {
    read: {
      get: () => Promise.resolve(old),
      newDocument: () => Promise.resolve(utils.createDocument()),
    },
    write: {
      execute,
      create: () =>
        Promise.resolve({ documentId: "new", written: Promise.resolve({}) }),
    },
  };
  const slot = await buckets.reserveSlot(clients as never, "s", "c", "general");
  return { slot, isSealed: old.state.global.sealed };
}

it("seals a bucket that was full when the server started again", async () => {
  const { slot, isSealed } = await setUp(2);
  expect(slot).toMatchObject({ bucketId: "new", sequence: 4, count: 1 });
  expect(isSealed).toBe(true);
});

it("goes on with one that has room", async () => {
  const { slot, isSealed } = await setUp(1);
  expect(slot).toMatchObject({ bucketId: "old", sequence: 3, count: 2 });
  expect(isSealed).toBe(false);
});
