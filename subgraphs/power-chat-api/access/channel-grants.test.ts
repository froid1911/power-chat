import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MessageIndex } from "../../../processors/message-index/index.js";
import { up } from "../../../processors/message-index/migrations.js";
import type { DB } from "../../../processors/message-index/schema.js";
import { Buckets } from "../messages/buckets.js";
import { cache, CACHE_KEY, channelKey, withLock } from "../core/cache.js";
import {
  grantsDue,
  MODERATION_NAMESPACE,
  type ModerationDB,
  setUpModeration,
} from "../moderation.js";
import { ChannelGrants } from "./channel-grants.js";

const ANN = `0x${"a".repeat(40)}`;
const holder = globalThis as unknown as Record<symbol, unknown>;
beforeEach(() => {
  delete holder[CACHE_KEY];
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  delete holder[CACHE_KEY];
  vi.restoreAllMocks();
});

/** The chat "s1" with two private channels of a bucket each, both of Ann's. */
async function setUp() {
  const store = createTestRelationalDb();
  const moderation =
    await store.createNamespace<ModerationDB>(MODERATION_NAMESPACE);
  await setUpModeration(moderation);
  const index = await store.createNamespace<DB>(MessageIndex.getNamespace("x"));
  await up(index);
  const channels = ["a", "b"].map((id) => ({
    id,
    name: id,
    kind: "TEXT",
    private: true,
    access: [{ memberId: ANN, level: "READ" }],
  }));
  for (const { id } of channels) {
    await index
      .insertInto("buckets")
      .values({
        document_id: `bucket-${id}`,
        server_id: "s1",
        channel_id: id,
        sequence: 0,
        capacity: 500,
        opened_at: "2026-12-27T10:00:00.000Z",
      })
      .execute();
  }
  /** Which buckets she may read, and what the next questions meet. */
  const open = new Set<string>();
  const failures: string[] = [];
  const tables = {
    index: () => index,
    moderation: () => Promise.resolve(moderation),
  };
  const next = () =>
    new ChannelGrants({
      clientsOf: () => ({ read: {} }),
      documentPermissionService: {
        getDocumentPermissions: () => Promise.resolve([]),
        setDocumentProtection: () => Promise.resolve(),
        grantPermission: (id: string) => Promise.resolve(open.add(id)),
      },
      tables,
      servers: {
        isConversation: () => Promise.resolve(false),
        loadServer: () => {
          const failure = failures.shift();
          if (failure) return Promise.reject(new Error(failure));
          const members = [{ id: ANN, name: "Ann", roleIds: [] }];
          const state = { channels, members, roles: [] };
          return Promise.resolve({ state, conversation: null });
        },
      },
    } as never);
  return {
    tables,
    index,
    due: () => grantsDue(moderation),
    open,
    failures,
    next,
  };
}

const both = new Set(["a", "b"]);

it("sees to grants after a restart that came before they followed", async () => {
  const s = await setUp();
  await s.next().noteChange("s1", both);
  // The document was changed, and then the process ended.
  delete holder[CACHE_KEY];
  const again = s.next();
  await again.catchUp();
  await again.retryMirrors();
  expect([...s.open]).toEqual(["bucket-a", "bucket-b"]);
  expect(await s.due()).toEqual([]);
});

it("goes on with the other channels when one fails, and tries that again", async () => {
  const s = await setUp();
  const grants = s.next();
  await grants.noteChange("s1", both);
  s.failures.push("no database");
  await grants.followChange({} as never, "s1", both, "ann");
  expect([...s.open]).toEqual(["bucket-b"]);
  expect(await s.due()).toEqual([{ serverId: "s1", channelId: "a" }]);
  await grants.retryMirrors();
  expect([...s.open]).toEqual(["bucket-b", "bucket-a"]);
  expect(await s.due()).toEqual([]);
});

it("keeps grants due until the bucket index can be read", async () => {
  const s = await setUp();
  const grants = s.next();
  await grants.noteChange("s1", both);
  await s.index.schema.alterTable("buckets").renameTo("offline").execute();
  await grants.followChange({} as never, "s1", both, "ann");
  expect(await s.due()).toHaveLength(2);
  await s.index.schema.alterTable("offline").renameTo("buckets").execute();
  vi.spyOn(s.tables, "index").mockImplementationOnce(() => {
    throw new Error("busy");
  });
  await grants.retryMirrors();
  expect(await s.due()).toHaveLength(1);
  await grants.retryMirrors();
  expect(s.open).toEqual(new Set(["bucket-a", "bucket-b"]));
  expect(await s.due()).toEqual([]);
});

it("retries the startup lookup after a database failure", async () => {
  const s = await setUp();
  await s.next().noteChange("s1", both);
  vi.spyOn(s.tables, "moderation").mockRejectedValueOnce(new Error("busy"));
  const grants = s.next();
  await grants.catchUp();
  await grants.retryMirrors();
  expect(s.open.size).toBe(2);
  expect(await s.due()).toEqual([]);
});

it("forgets the new buckets of every channel that the index lists by now", async () => {
  const { tables, next } = await setUp();
  const buckets = new Buckets({ tables, grants: next() } as never);
  vi.spyOn(buckets, "createBucket").mockResolvedValue("new");
  cache().newBuckets = new Map([
    [channelKey("s1", "a"), new Set(["bucket-a", "waiting"])],
    [channelKey("s1", "b"), new Set(["bucket-b"])],
  ]);
  const clients = {
    read: {},
    write: { execute: () => Promise.resolve({ written: Promise.resolve() }) },
  };
  await buckets.reserveSlot(clients as never, "s1", "c", "C");
  expect(cache().newBuckets).toEqual(
    new Map([
      [channelKey("s1", "a"), new Set(["waiting"])],
      [channelKey("s1", "c"), new Set(["new"])],
    ]),
  );
});

it("leaves the note of a change alone that is about to be written", async () => {
  const s = await setUp();
  const grants = s.next();
  await grants.noteChange("s1", both);
  await grants.catchUp();
  let retried = Promise.resolve();
  await withLock("server:s1", async () => {
    retried = grants.retryMirrors();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await s.due()).toHaveLength(2);
  });
  await retried;
  expect(await s.due()).toEqual([]);
});
