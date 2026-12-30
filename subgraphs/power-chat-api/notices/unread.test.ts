import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { afterEach, expect, it, vi } from "vitest";
import { ChatServer } from "../../../document-models/chat-server/index.js";
import { up } from "../../../processors/message-index/migrations.js";
import { MessageIndex } from "../../../processors/message-index/processor.js";
import type { DB } from "../../../processors/message-index/schema.js";
import { PUSH_NAMESPACE, type PushDB, setUpPush } from "../push-store.js";
import {
  firstSeen,
  READS_NAMESPACE,
  type ReadsDB,
  setUpReads,
} from "../reads.js";
import { Unread } from "./unread.js";

afterEach(() => vi.useRealTimers());

it("takes nobody's word that they have read what isn't written yet", async () => {
  const reads =
    await createTestRelationalDb().createNamespace<ReadsDB>(READS_NAMESPACE);
  await setUpReads(reads);
  const unread = new Unread({
    tables: { reads: () => Promise.resolve(reads) },
    callers: { actor: () => "ann" },
    access: {
      assertCanReadChannel: () => Promise.resolve(),
      assertCanUseServer: () => Promise.resolve(),
    },
  } as never);
  const readTo = async (channelId: string, at: string) => {
    await unread.markSeen({ clients: {} } as never, {
      serverId: "s",
      channelId,
      at,
    });
    const row = await reads
      .selectFrom("channel_reads")
      .select("last_read_at")
      .where("channel_id", "=", channelId)
      .executeTakeFirstOrThrow();
    return row.last_read_at;
  };
  const at = "2026-12-01T10:00:00.123Z";
  expect(await readTo("a", at)).toBe(at);
  // The same moment, written another way.
  expect(await readTo("b", "2026-12-01T12:00:00.123+02:00")).toBe(at);
  const now = new Date().toISOString();
  const ahead = await readTo("c", "2999-01-01T00:00:00.000Z");
  expect(ahead >= now && ahead <= new Date().toISOString()).toBe(true);
  expect((await readTo("d", "no time at all")) >= now).toBe(true);
});

it("doesn't take as read what was written while a mark waited", async () => {
  const reads =
    await createTestRelationalDb().createNamespace<ReadsDB>(READS_NAMESPACE);
  await setUpReads(reads);
  vi.useFakeTimers({ toFake: ["Date"], now: 1_000 });
  const unread = new Unread({
    tables: { reads: () => Promise.resolve(reads) },
    callers: { actor: () => "ann" },
    access: {
      assertCanReadChannel: () => Promise.resolve(),
      // The disk is busy.
      assertCanUseServer: async () => void vi.setSystemTime(8_000),
    },
  } as never);
  // As the app before this one says it, without a time.
  await unread.markSeen({ clients: {} } as never, {
    serverId: "s",
    channelId: "a",
  });
  const row = await reads
    .selectFrom("channel_reads")
    .select("last_read_at")
    .executeTakeFirstOrThrow();
  expect(row.last_read_at).toBe(new Date(1_000).toISOString());
});

it("counts @everyone and @here as mentions only from who may use them", async () => {
  const db = createTestRelationalDb();
  const store = await db.createNamespace<DB>(MessageIndex.getNamespace("x"));
  await up(store);
  const reads = await db.createNamespace<ReadsDB>(READS_NAMESPACE);
  await setUpReads(reads);
  const pushes = await db.createNamespace<PushDB>(PUSH_NAMESPACE);
  await setUpPush(pushes);
  const { actions, reducer, utils } = ChatServer;
  const joinedAt = "2026-12-01T10:00:00.000Z";
  const { global: state } = [
    actions.addChannel({ id: "general", name: "general", kind: "TEXT" }),
    actions.addRole({
      id: "callers",
      name: "Callers",
      color: "#fff",
      permissions: ["MENTION_EVERYONE"],
      hoist: false,
    }),
    actions.addMember({ id: "ann", name: "Ann", joinedAt }),
    actions.addMember({ id: "bob", name: "Bob", joinedAt }),
    actions.addMember({
      id: "cleo",
      name: "Cleo",
      joinedAt,
      roleIds: ["callers"],
    }),
  ].reduce((doc, action) => reducer(doc, action), utils.createDocument()).state;
  await firstSeen(reads, "ann", "s", joinedAt);
  const said = [
    ["bob", "@everyone look"],
    ["bob", "@here look"],
    ["bob", "@Ann and @everyone"],
    ["cleo", "@everyone look"],
    ["webhook:1", "@here it broke"],
  ];
  await store
    .insertInto("messages")
    .values(
      said.map(([author, content], i) => ({
        message_id: `m${i}`,
        document_id: "bucket",
        server_id: "s",
        channel_id: "general",
        author_id: author,
        author_name: author,
        author_color: null,
        content,
        created_at: `2026-12-01T10:0${i + 1}:00.000Z`,
        edited_at: null,
        reply_to_id: null,
        attachments: null,
      })),
    )
    .execute();
  const unread = new Unread({
    tables: {
      index: () => MessageIndex.query("x", db),
      catchingUp: { unlisted: () => Promise.resolve([]) },
      reads: () => Promise.resolve(reads),
      pushes: () => Promise.resolve(pushes),
    },
    access: {
      viewOf: () => Promise.resolve({ state, visible: new Set(["general"]) }),
    },
    names: { withFormerNames: () => Promise.resolve(state.members) },
  } as never);
  expect(await unread.unreadOf({} as never, "s", "ann")).toMatchObject({
    unread: 5,
    mentions: 3,
  });
});
