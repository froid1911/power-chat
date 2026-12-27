import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MessageIndex } from "../../../processors/message-index/index.js";
import { up } from "../../../processors/message-index/migrations.js";
import type { DB } from "../../../processors/message-index/schema.js";
import { CACHE_KEY } from "../core/cache.js";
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
  const next = () =>
    new ChannelGrants({
      clientsOf: () => ({ read: {} }),
      documentPermissionService: {
        getDocumentPermissions: () => Promise.resolve([]),
        setDocumentProtection: () => Promise.resolve(),
        grantPermission: (id: string) => Promise.resolve(open.add(id)),
      },
      tables: {
        index: () => index,
        moderation: () => Promise.resolve(moderation),
      },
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
  return { due: () => grantsDue(moderation), open, failures, next };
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
