import { PGlite } from "@electric-sql/pglite";
import {
  createRelationalDb,
  type IRelationalDb,
} from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { CompiledQuery, Kysely, sql } from "kysely";
import { PGliteDialect } from "kysely-pglite-dialect";
import { expect, it, vi } from "vitest";
import {
  indexWords,
  up,
} from "../../../processors/message-index/migrations.js";
import type { MessageDto } from "../core/types.js";
import { MessageIndex } from "../../../processors/message-index/processor.js";
import type { DB } from "../../../processors/message-index/schema.js";
import {
  READS_NAMESPACE,
  type ReadsDB,
  setUpReads,
  unreadFor,
} from "../reads.js";
import { searchOf } from "../bots/reading.js";
import { History, type HistoryDeps } from "./history.js";

const request = { clients: {} } as Parameters<History["search"]>[0];

/** A server "s1" whose channel "general" may be seen, and "secret" may not. */
async function setUp(db: IRelationalDb = createTestRelationalDb()) {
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
  const visible = new Set(["general"]);
  const history = new History({
    tables: {
      index: () => store,
      catchingUp: () => Promise.resolve(false),
    },
    callers: { actor: () => "0xme" },
    access: {
      assertCanUseServer: () => Promise.resolve(),
      viewOf: () => Promise.resolve({ visible }),
    },
    finding: {
      toDtos: (rows: Array<{ message_id: string }>) =>
        Promise.resolve(rows.map((row) => ({ id: row.message_id }))),
    },
  } as unknown as HistoryDeps);
  return { db, store, messages, visible, post, history };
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

it("counts reactions and sealed buckets only in visible channels of this server", async () => {
  const { store, history, visible } = await setUp();
  for (const [serverId, channelId, times] of [
    ["s1", "general", 2],
    ["s1", "secret", 4],
    ["s2", "general", 3],
  ] as const) {
    await store
      .insertInto("buckets")
      .values({
        document_id: `bucket-${serverId}-${channelId}`,
        server_id: serverId,
        channel_id: channelId,
        sequence: 0,
        capacity: 500,
        message_count: 1,
        sealed: true,
        opened_at: "2026-12-21T10:00:00.000Z",
        sealed_at: null,
      })
      .execute();
    for (let n = 0; n < times; n++) {
      await store
        .insertInto("reactions")
        .values({
          message_id: `m-${serverId}-${channelId}`,
          emoji: "👍",
          user_id: `0x${n}`,
          document_id: `bucket-${serverId}-${channelId}`,
        })
        .execute();
    }
  }
  expect(await history.stats(request, { serverId: "s1" })).toMatchObject({
    reactions: 2,
    sealedBuckets: 1,
  });
  visible.clear();
  expect(await history.stats(request, { serverId: "s1" })).toMatchObject({
    reactions: 0,
    sealedBuckets: 0,
  });
});

it("takes a name after from: as it is written", async () => {
  const { store, messages, history } = await setUp();
  const names = ["b_b", "Bob", "100%", "1000", "a\\b", "ab"];
  for (const name of names)
    await sql`insert into ${sql.raw(messages)} (message_id, document_id, server_id, channel_id,
        author_id, author_name, content, created_at, deleted)
      values (${name}, 'bucket', 's1', 'general', ${name}, ${name}, 'hi', '1', false)`.execute(
      store,
    );
  const from = async (name: string) => {
    const given = { serverId: "s1", query: `from:${name}` };
    return (await history.search(request, given)).messages.map(({ id }) => id);
  };
  for (const name of ["b_b", "100%", "a\\b"])
    expect(await from(name), name).toEqual([name]);
  expect(await from("bo")).toEqual(["Bob"]);
});

it("lists the newest buckets of the channels someone sees, however many others there are", async () => {
  const { store, history, visible } = await setUp();
  const bucket = (channel_id: string, sequence: number, day: string) => ({
    document_id: `${channel_id}-${sequence}`,
    server_id: "s1",
    channel_id,
    sequence,
    capacity: 500,
    message_count: 1,
    sealed: true,
    opened_at: `2026-12-${day}T10:00:00.000Z`,
    sealed_at: null,
  });
  await store
    .insertInto("buckets")
    .values([
      bucket("general", 0, "20"),
      ...Array.from({ length: 160 }, (_, n) => bucket("secret", n, "21")),
    ])
    .execute();
  const recent = async () =>
    (await history.stats(request, { serverId: "s1" })).recentBuckets;
  expect((await recent()).map(({ id }) => id)).toEqual(["general-0"]);
  visible.clear();
  expect(await recent()).toEqual([]);
});

it("explains the unread joins and newest search results with their indexes", async () => {
  const { db, store, messages, post, visible, history } = await setUp();
  const reads = await db.createNamespace<ReadsDB>(READS_NAMESPACE);
  await setUpReads(reads);
  visible.add("random");
  // Most rows match the search, few are replies or name someone.
  await post("s1", "general", 1, 5000);
  await store
    .updateTable("messages")
    .set({ author_id: "0xme" })
    .where("message_id", "=", "general1")
    .execute();
  await store
    .updateTable("messages")
    .set({ content: "@Ann needle", reply_to_id: "general1" })
    .where("message_id", "=", "general5000")
    .execute();
  await sql`analyze ${sql.raw(messages)}`.execute(store);
  // Capture the actual statements, including the values table, parent join,
  // full-text predicate and limit. Keep the driver's parameter bindings.
  const queries = vi.spyOn(store.getExecutor(), "executeQuery");
  await unreadFor(store, reads, {
    serverId: "s1",
    userId: "0xme",
    who: { name: "Ann" },
    mentionsAll: () => true,
    channelIds: [...visible],
    now: "00000001",
  });
  await history.search(request, { serverId: "s1", query: "needle", limit: 40 });
  const statements = queries.mock.calls.map(([query]) => query);
  queries.mockRestore();
  await store.transaction().execute(async (trx) => {
    for (const [part, index] of [
      ["reply_to_id", "messages_replies"],
      ["like '%@%'", "messages_naming"],
      ["order by", "messages_server_time"],
    ]) {
      // For a prefix the test planner prefers a GIN scan and a sort.
      // Check that it can also serve the newest matches in index order.
      if (part === "order by")
        await sql`set local enable_sort = off`.execute(trx);
      const query = statements.find((q) => q.sql.includes(part));
      if (!query) throw new Error(`Missing query for ${index}`);
      const { rows } = await trx.executeQuery(
        CompiledQuery.raw("explain " + query.sql, [...query.parameters]),
      );
      expect(JSON.stringify(rows)).toContain(index);
    }
  });
});

/** A server with these messages, "m0" the oldest, and what a search finds. */
async function setUpWith(contents: string[], db?: IRelationalDb) {
  const { store, messages, history } = await setUp(db);
  for (const [n, content] of contents.entries()) {
    await sql`insert into ${sql.raw(messages)} (message_id, document_id, server_id,
        channel_id, author_id, author_name, content, created_at, deleted)
      values (${`m${n}`}, 'bucket-s1', 's1', 'general', '0xbob', 'Bob',
        ${content}, ${String(n)}, false)`.execute(store);
  }
  const found = async (query: string) => {
    const { messages } = await history.search(request, {
      serverId: "s1",
      query,
    });
    return messages.map((m) => m.id);
  };
  return { found, store, messages };
}

it("finds words with signs inside them, whole or as far as they are typed", async () => {
  const { found } = await setUpWith([
    "We say power-chat here.",
    "Please don't do that",
    "Version 1.19.15, at last",
    "Write to ann@example.com.",
    "Rock'n'roll at https://example.org/music/",
    "We are done to a turn (new)",
  ]);
  for (const query of ["power-chat", "Power-cha", "power-", "say power-chat"])
    expect(await found(query), query).toEqual(["m0"]);
  // Not "done to", whose words only begin with the same letters.
  for (const query of ["don't", "don’t", "please don't"])
    expect(await found(query), query).toEqual(["m1"]);
  for (const query of ["1.19.15", "1.19", "1.19.15,"])
    expect(await found(query), query).toEqual(["m2"]);
  expect(await found("ann@example.com")).toEqual(["m3"]);
  for (const query of ["rock'n'rol", "https://example.org/music/"])
    expect(await found(query), query).toEqual(["m4"]);
  for (const query of ["(new)", '"new"', "<new>", "new:*", "new &", "\\new'"])
    expect(await found(query), query).toEqual(["m5"]);
  for (const query of ["'", "\\", "& | !", "'\\' ' ("])
    expect(await found(query), query).toEqual([]);
  expect(await found("power-chat | don't")).toEqual([]);
});

it("finds a word with signs inside it also where it is written together", async () => {
  const { found } = await setUpWith([
    "Send me an email",
    "By e-mail, please",
    "The wifi is down and I dont know why",
    "Type help",
    "Call 5551234",
  ]);
  expect(await found("e-mail")).toEqual(["m1", "m0"]);
  expect(await found("an e-mail")).toEqual(["m0"]);
  for (const query of ["wi-fi", "Wi-Fi", "don't", "don’t know"])
    expect(await found(query), query).toEqual(["m2"]);
  expect(await found("/help")).toEqual(["m3"]);
  expect(await found("555-1234")).toEqual(["m4"]);
});

it("ends a word where one or two letters after an apostrophe end it", async () => {
  const { found } = await setUpWith([
    "We can take the train",
    "I do, I did, an idea",
    "it seems the cantor sings",
    "I can't, it's late and I'd rather sleep",
    "Ask O'Reilly",
  ]);
  for (const query of ["can't", "it's", "I'd", "can’t"])
    expect(await found(query), query).toEqual(["m3"]);
  expect(await found("o'rei")).toEqual(["m4"]);
});

/** A database made with the C locale, as many servers have. */
async function dbInC() {
  const made = new PGlite();
  await made.exec(
    "create database c template template0 encoding 'UTF8' locale 'C'",
  );
  const loadDataDir = await made.dumpDataDir("none");
  await made.close();
  const dialect = new PGliteDialect(new PGlite({ loadDataDir, database: "c" }));
  return createRelationalDb(new Kysely({ dialect }));
}

it("finds words beside typographic signs, whatever the database's locale", async () => {
  const contents = [
    "Please don’t forget lookb",
    "It is “quoted” here",
    "First this—that comes",
    "👍great, ❤️lovely",
    "Wait…what",
    "2ª 人々 naïve",
  ];
  for (const db of [await dbInC(), createTestRelationalDb()]) {
    const { found, store } = await setUpWith(contents, db);
    for (const query of ["don't lookb", "don’t lookb", "don’t", "don't"])
      expect(await found(query), query).toEqual(["m0"]);
    for (const query of ["quoted", "“quoted”", "quot"])
      expect(await found(query), query).toEqual(["m1"]);
    for (const query of ["that", "this", "this—that", "—that"])
      expect(await found(query), query).toEqual(["m2"]);
    for (const query of ["great", "👍great", "lovely"])
      expect(await found(query), query).toEqual(["m3"]);
    expect(await found("what")).toEqual(["m4"]);
    for (const query of ["2ª", "人々", "naïve"])
      expect(await found(query), query).toEqual(["m5"]);
    const byBot = await searchOf(store, {
      serverId: "s1",
      channels: new Map([["general", null]]),
      words: ["quoted"],
      from: null,
      limit: 5,
    });
    expect(byBot).toEqual(["m1"]);
  }
});

it("looks for words in their index, built after the messages came", async () => {
  const { store, post, messages, history } = await setUp();
  await post("s1", "general", 1, 3000);
  await store
    .updateTable("messages")
    .set({ content: "a “rare” one" })
    .where("message_id", "=", "general7")
    .execute();
  await indexWords(store);
  await indexWords(store);
  await sql`analyze ${sql.raw(messages)}`.execute(store);
  const queries = vi.spyOn(store.getExecutor(), "executeQuery");
  expect(
    await history.search(request, { serverId: "s1", query: "rare" }),
  ).toMatchObject({ messages: [{ id: "general7" }], total: 1 });
  const [{ sql: text, parameters }] = queries.mock.calls[0];
  queries.mockRestore();
  const { rows } = await store.executeQuery(
    CompiledQuery.raw("explain " + text, [...parameters]),
  );
  expect(JSON.stringify(rows)).toContain("messages_words");
});

/** A channel with two messages listed, and two that are only stored yet. */
async function setUpBehind() {
  const { store, post } = await setUp();
  await post("s1", "general", 1, 2);
  const said = (id: string, more: Partial<MessageDto> = {}) =>
    ({
      ...{ id, serverId: "s1", channelId: "general", createdAt: "00000003" },
      ...more,
    }) as MessageDto;
  const fresh = [
    said("new2", { createdAt: "00000004" }),
    said("new1"),
    said("general2", { createdAt: "00000002" }),
    // Another chat may have a channel of the same id.
    said("theirs", { serverId: "s2" }),
  ];
  const assertCanReadChannel = vi.fn(() => Promise.resolve());
  const inChannel = vi.fn(() => Promise.resolve(false));
  const history = new History({
    tables: {
      index: () => store,
      catchingUp: {
        inChannel,
        unlisted: () => Promise.resolve(fresh),
      },
    },
    callers: { actor: () => "0xme" },
    access: {
      assertCanUseServer: () => Promise.resolve(),
      assertCanReadChannel,
    },
    finding: {
      channelTotal: () => Promise.resolve(2),
      findMessages: (ids: string[]) =>
        Promise.resolve(ids.map((id) => fresh.find((m) => m.id === id))),
      toDtos: (rows: Array<{ message_id: string; created_at: string }>) =>
        Promise.resolve(
          rows.map((row) => ({
            id: row.message_id,
            createdAt: row.created_at,
          })),
        ),
    },
  } as unknown as HistoryDeps);
  return { history, post, assertCanReadChannel, inChannel };
}

it("gives a message that is stored, before the index has it", async () => {
  const { history } = await setUpBehind();
  const page = async (args: { before?: string; after?: string } = {}) => {
    const given = { serverId: "s1", channelId: "general", ...args };
    const { messages, totalInChannel } = await history.page(request, given);
    return { ids: messages.map(({ id }) => id), totalInChannel };
  };
  expect(await page()).toEqual({
    ids: ["general1", "general2", "new1", "new2"],
    totalInChannel: 4,
  });
  expect((await page({ after: "00000003|new1" })).ids).toEqual(["new2"]);
  // Older pages lack nothing.
  expect((await page({ before: "00000002|general2" })).ids).toEqual([
    "general1",
  ]);
});

it("gives it also where a link leads to it, or to one before it", async () => {
  const { history, post, inChannel } = await setUpBehind();
  const around = async (messageId: string, limit?: number) => {
    const given = { serverId: "s1", messageId, limit };
    const { messages, ...page } = await history.around(request, given);
    return { ids: messages.map(({ id }) => id), ...page };
  };
  const all = ["general1", "general2", "new1", "new2"];
  for (const id of ["general1", "new1", "new2"])
    expect(await around(id), id).toMatchObject({
      ...{ ids: all, hasNewer: false, totalInChannel: 4, catchingUp: false },
    });
  inChannel.mockResolvedValue(true);
  expect((await around("general2")).catchingUp).toBe(true);
  // Further up, what comes last isn't next.
  await post("s1", "general", 5, 7);
  expect(await around("general2", 1)).toMatchObject({
    ...{ ids: ["general1", "general2", "general5"], hasNewer: true },
    catchingUp: false,
  });
  expect((await around("new2", 1)).ids).toEqual([
    "general2",
    "new2",
    "general5",
  ]);
});

it.each(["page", "around"] as const)(
  "%s has what the index took just before it says that nothing is missing",
  async (how) => {
    const { history, post, inChannel } = await setUpBehind();
    inChannel.mockImplementation(async () => {
      await post("s1", "general", 3, 3);
      return false;
    });
    const { messages, catchingUp } = await (how === "page"
      ? history.page(request, { serverId: "s1", channelId: "general" })
      : history.around(request, { serverId: "s1", messageId: "general2" }));
    expect(catchingUp).toBe(false);
    expect(messages.map(({ id }) => id)).toContain("general3");
  },
);

it("gives what is only stored to nobody who may not read it", async () => {
  const { history, assertCanReadChannel } = await setUpBehind();
  await expect(
    history.around(request, { serverId: "s1", messageId: "theirs" }),
  ).rejects.toMatchObject({ extensions: { code: "MESSAGE_NOT_FOUND" } });
  assertCanReadChannel.mockRejectedValue(new Error("not for you"));
  await expect(
    history.around(request, { serverId: "s1", messageId: "new1" }),
  ).rejects.toThrow("not for you");
});
