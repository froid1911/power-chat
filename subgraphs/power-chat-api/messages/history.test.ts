import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { sql } from "kysely";
import { expect, it } from "vitest";
import { up } from "../../../processors/message-index/migrations.js";
import { MessageIndex } from "../../../processors/message-index/processor.js";
import type { DB } from "../../../processors/message-index/schema.js";
import { History, type HistoryDeps } from "./history.js";

const request = { clients: {} } as Parameters<History["search"]>[0];

/** A server "s1" whose channel "general" may be seen, and "secret" may not. */
async function setUp() {
  const db = createTestRelationalDb();
  const store = await db.createNamespace<DB>(MessageIndex.getNamespace("x"));
  await up(store);
  // Plain SQL isn't sent to the namespace by itself.
  const { rows } = await sql<{ schema: string }>`select table_schema as schema
    from information_schema.tables where table_name = 'messages'`.execute(
    store,
  );
  const messages = `"${rows[0].schema}".messages`;
  const post = (
    serverId: string,
    channelId: string,
    from: number,
    to: number,
  ) =>
    sql`insert into ${sql.raw(messages)} (message_id, document_id, server_id, channel_id,
        author_id, author_name, content, created_at, deleted)
      select ${channelId} || n, ${`bucket-${serverId}`}, ${serverId},
        ${channelId}, '0xbob', 'Bob', 'needle', lpad(n::text, 8, '0'), false
      from generate_series(${sql.lit(from)}, ${sql.lit(to)}) n`.execute(store);
  const history = new History({
    tables: {
      index: () => MessageIndex.query("x", db),
      catchingUp: () => Promise.resolve(false),
    },
    callers: { actor: () => "0xme" },
    access: {
      assertCanUseServer: () => Promise.resolve(),
      viewOf: () => Promise.resolve({ visible: new Set(["general"]) }),
    },
    finding: {
      toDtos: (rows: Array<{ message_id: string }>) =>
        Promise.resolve(rows.map((row) => ({ id: row.message_id }))),
    },
  } as unknown as HistoryDeps);
  return { store, messages, post, history };
}

it("says how many messages were found, up to 10,000, and gives the newest", async () => {
  const { post, history } = await setUp();
  const search = () =>
    history.search(request, { serverId: "s1", query: "needle", limit: 2 });

  await post("s1", "secret", 1, 5);
  expect(await search()).toMatchObject({ messages: [], total: 0 });

  await post("s1", "general", 1, 10_000);
  expect(await search()).toMatchObject({
    messages: [{ id: "general10000" }, { id: "general9999" }],
    total: 10_000,
    totalCapped: false,
  });

  await post("s1", "general", 10_001, 10_001);
  expect(await search()).toMatchObject({ total: 10_000, totalCapped: true });
});

it("counts the reactions of its own server only", async () => {
  const { store, history } = await setUp();
  for (const [serverId, times] of [
    ["s1", 2],
    ["s2", 3],
  ] as const) {
    await store
      .insertInto("buckets")
      .values({
        document_id: `bucket-${serverId}`,
        server_id: serverId,
        channel_id: "general",
        sequence: 0,
        capacity: 500,
        message_count: 1,
        sealed: false,
        opened_at: "2026-12-21T10:00:00.000Z",
        sealed_at: null,
      })
      .execute();
    for (let n = 0; n < times; n++) {
      await store
        .insertInto("reactions")
        .values({
          message_id: `m-${serverId}`,
          emoji: "👍",
          user_id: `0x${n}`,
          document_id: `bucket-${serverId}`,
        })
        .execute();
    }
  }
  expect(await history.stats(request, { serverId: "s1" })).toMatchObject({
    reactions: 2,
  });
});

it("finds what waits for someone, and what is searched for, by an index", async () => {
  const { store, messages } = await setUp();
  const plan = (query: string) =>
    store.transaction().execute(async (trx) => {
      await sql`set local enable_seqscan = off`.execute(trx);
      await sql`set local enable_sort = off`.execute(trx);
      const { rows } = await sql`explain ${sql.raw(query)}`.execute(trx);
      return JSON.stringify(rows);
    });
  const newer = "channel_id = 'general' and created_at > '2026'";
  expect(
    await plan(
      `select 1 from ${messages} where ${newer} and reply_to_id is not null order by created_at`,
    ),
  ).toContain("messages_replies");
  expect(
    await plan(
      `select 1 from ${messages} where ${newer} and content like '%@%' order by created_at`,
    ),
  ).toContain("messages_naming");
  expect(
    await plan(
      `select 1 from ${messages} where server_id = 's1' order by created_at desc limit 40`,
    ),
  ).toContain("messages_server_time");
});
