import { sql } from "kysely";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { describe, expect, it } from "vitest";
import { up } from "../../processors/message-index/migrations.js";
import { MessageIndex } from "../../processors/message-index/processor.js";
import type { DB } from "../../processors/message-index/schema.js";
import {
  firstSeen,
  markRead,
  noteWriters,
  placesOf,
  READS_NAMESPACE,
  type ReadsDB,
  setUpReads,
  unreadFor,
  unreadInEach,
  visitsWith,
} from "./reads.js";
import type { MessageDto } from "./core/types.js";

const ME = "0xme";
const MY_NAME = "Frank Pfeift";
const at = (minute: number) =>
  `2026-12-21T10:${String(minute).padStart(2, "0")}:00.000Z`;

async function setUp() {
  const db = createTestRelationalDb();
  const store = await db.createNamespace<DB>(MessageIndex.getNamespace("x"));
  await up(store);
  const reads = await db.createNamespace<ReadsDB>(READS_NAMESPACE);
  await setUpReads(reads);
  const index = MessageIndex.query("x", db);

  let n = 0;
  const post = async (
    channelId: string,
    minute: number,
    content = "hello",
    more: {
      author?: string;
      replyTo?: string;
      deleted?: boolean;
      server?: string;
      id?: string;
    } = {},
  ) => {
    const id = more.id ?? `m${++n}`;
    await store
      .insertInto("messages")
      .values({
        message_id: id,
        document_id: "bucket-1",
        server_id: more.server ?? "s1",
        channel_id: channelId,
        author_id: more.author ?? "0xbob",
        author_name: more.author === ME ? MY_NAME : "Bob",
        author_color: null,
        content,
        created_at: at(minute),
        edited_at: null,
        deleted: more.deleted ?? false,
        reply_to_id: more.replyTo ?? null,
        attachments: null,
      })
      .execute();
    return id;
  };
  const unread = (
    now: number,
    channelIds = ["general", "random"],
    userId = ME,
  ) =>
    unreadFor(index, reads, {
      serverId: "s1",
      userId,
      who: { name: userId === ME ? MY_NAME : "Bob" },
      mentionsAll: () => true,
      channelIds,
      now: at(now),
    });
  const read = (channelId: string, minute: number, userId = ME) =>
    markRead(reads, { serverId: "s1", channelId, userId, at: at(minute) });
  return { store, index, reads, post, unread, read };
}

it("knows who has opened a server themselves", async () => {
  const { reads, unread } = await setUp();
  expect(await visitsWith(reads, ["s1"], [ME])).toEqual([]);
  await unread(10);
  await firstSeen(reads, "0xyou", "s1", at(11));
  await firstSeen(reads, "0xyou", "s2", at(12));
  await firstSeen(reads, "0xyou", "s3", at(13));
  const mine = { serverId: "s1", userId: ME, since: at(10) };
  const you = { serverId: "s1", userId: "0xyou", since: at(11) };
  const elsewhere = { serverId: "s2", userId: "0xyou", since: at(12) };
  // Where one of them has been, everyone counts who has.
  expect(await visitsWith(reads, ["none"], [ME])).toEqual([mine, you]);
  expect(await visitsWith(reads, ["s2"], [ME])).toEqual([mine, you, elsewhere]);
  expect(await visitsWith(reads, [], [])).toEqual([]);
  expect(await placesOf(reads, ME)).toEqual(new Set(["s1"]));
});

it("knows it of who wrote there as well, from their last message on", async () => {
  const { index, reads, post, unread } = await setUp();
  await unread(1);
  await post("general", 2, "one", { author: "0xbot" });
  await post("general", 4, "two", { author: "0xbot" });
  await post("general", 5, "mine", { author: ME });
  await noteWriters(index, reads, "s1");
  const since = Object.fromEntries(
    (await visitsWith(reads, ["s1"], [ME])).map((v) => [v.userId, v.since]),
  );
  expect(since).toEqual({ [ME]: at(1), "0xbot": at(4) });
});

describe("unread messages and mentions", () => {
  it("counts mentions and replies past 5000 without starving another channel", async () => {
    const { store, post, unread } = await setUp();
    await unread(1);
    const parent = await post("general", 2, "here", { author: ME });
    await store
      .insertInto("messages")
      .columns([
        "message_id",
        "document_id",
        "server_id",
        "channel_id",
        "author_id",
        "author_name",
        "content",
        "created_at",
        "deleted",
        "reply_to_id",
      ])
      .expression(sql`select 'busy-' || n, 'bucket-1', 's1', 'general', '0xbob', 'Bob',
        case when n <= 5001 then '@Frank' else 'reply' end, ${at(3)}, false,
        case when n >= 5001 then ${parent} end from generate_series(1,10001) n`)
      .execute();
    await post("random", 4, "@Frank");
    expect(await unread(5)).toEqual([
      { channelId: "general", unread: 10001, mentions: 10001 },
      { channelId: "random", unread: 1, mentions: 1 },
    ]);
  });

  it("counts nothing from before the person was first seen in the server", async () => {
    const { post, unread } = await setUp();
    await post("general", 1, "@Frank are you there?");
    expect(await unread(2)).toEqual([
      { channelId: "general", unread: 0, mentions: 0 },
      { channelId: "random", unread: 0, mentions: 0 },
    ]);
    await post("general", 3);
    expect((await unread(4))[0]).toEqual({
      channelId: "general",
      unread: 1,
      mentions: 0,
    });
  });

  it("counts what came after each channel's read position, leaving out the person's own and deleted messages", async () => {
    const { post, unread, read } = await setUp();
    await unread(0);
    const first = 1;
    await post("general", first);
    await post("general", 2);
    await post("general", 3, "mine", { author: ME });
    await post("general", 4, "gone", { deleted: true });
    await post("random", 5);
    await read("general", first);
    expect(await unread(6)).toEqual([
      { channelId: "general", unread: 1, mentions: 0 },
      { channelId: "random", unread: 1, mentions: 0 },
    ]);
  });

  it("counts @mentions of the person, @everyone, @here and replies to them as mentions", async () => {
    const { post, unread } = await setUp();
    const mine = await post("general", 0, "my question", { author: ME });
    await unread(0);
    await post("general", 1, "@Frank look at this");
    await post("general", 2, "@everyone standup");
    await post("general", 3, "here you go", { replyTo: mine });
    await post("general", 4, "@Fred not you");
    await post("general", 5, "an email: me@frank.io");
    await post("general", 6, "@here standup");
    await post("general", 7, "npm i @here/pkg");
    expect((await unread(8))[0]).toEqual({
      channelId: "general",
      unread: 7,
      mentions: 4,
    });
  });

  it("counts the card of a bot's task as a message, but as no reply", async () => {
    const { post, unread } = await setUp();
    await unread(0);
    const mine = await post("general", 1, "@Fred compare", { author: ME });
    const id = "bot-card-1";
    await post("general", 2, "[Prices](<?task=1>)", { replyTo: mine, id });
    expect((await unread(3))[0]).toMatchObject({ unread: 1, mentions: 0 });
  });

  it("stops counting a channel's mentions once it is read", async () => {
    const { post, unread, read } = await setUp();
    await unread(0);
    await post("general", 1, "@Frank ping");
    await read("general", 1);
    expect((await unread(2))[0]).toEqual({
      channelId: "general",
      unread: 0,
      mentions: 0,
    });
  });

  it("never moves a read position back, even when an older time is sent", async () => {
    const { post, unread, read } = await setUp();
    await unread(0);
    await post("general", 2);
    await post("general", 4);
    await read("general", 4);
    await read("general", 2);
    expect((await unread(5))[0].unread).toBe(0);
  });

  it("counts only the channels asked for", async () => {
    const { post, unread } = await setUp();
    await unread(0);
    await post("secret", 1, "@Frank psst");
    expect(await unread(2, ["general"])).toEqual([
      { channelId: "general", unread: 0, mentions: 0 },
    ]);
  });

  it("keeps each person's read positions apart", async () => {
    const { post, unread, read } = await setUp();
    await unread(0);
    await unread(0, ["general"], "0xbob");
    await post("general", 1, "from carol", { author: "0xcarol" });
    await read("general", 1);
    expect((await unread(2, ["general"]))[0].unread).toBe(0);
    expect((await unread(2, ["general"], "0xbob"))[0].unread).toBe(1);
  });
});

describe("two chats with a channel of the same id", () => {
  const ofBoth = async () => {
    const { index, reads, post } = await setUp();
    const unread = async (serverId: string, now: number) => {
      const [{ unread: n }] = await unreadFor(index, reads, {
        ...{ serverId, userId: ME, who: { name: MY_NAME } },
        ...{ mentionsAll: () => true, channelIds: ["general"], now: at(now) },
      });
      return n;
    };
    const read = (serverId: string, minute: number) =>
      markRead(reads, {
        ...{ serverId, channelId: "general", userId: ME, at: at(minute) },
      });
    for (const server of ["s1", "s2"]) {
      await unread(server, 0);
      await post("general", 1, "one", { server });
      await post("general", 3, "two", { server });
    }
    return { index, reads, post, unread, read };
  };

  it("are read each on its own, and never back", async () => {
    const { unread, read } = await ofBoth();
    await read("s1", 1);
    expect([await unread("s1", 4), await unread("s2", 4)]).toEqual([1, 2]);
    await read("s2", 3);
    expect([await unread("s1", 4), await unread("s2", 4)]).toEqual([1, 0]);
    await read("s2", 1);
    await read("s1", 3);
    expect([await unread("s1", 4), await unread("s2", 4)]).toEqual([0, 0]);
  });

  it("are so for a conversation as well", async () => {
    const { index, reads, post } = await setUp();
    await post("talk", 5, "hi", { server: "talk" });
    const talks = [{ id: "talk", joinedAt: at(1) }];
    const count = async () =>
      (await unreadInEach(index, reads, ME, talks)).get("talk") ?? 0;
    const mark = (serverId: string) =>
      markRead(reads, { serverId, channelId: "talk", userId: ME, at: at(6) });
    await mark("s1");
    expect(await count()).toBe(1);
    await mark("talk");
    expect(await count()).toBe(0);
  });

  it("leave what older versions wrote and read as it was", async () => {
    const { reads, unread, read } = await ofBoth();
    // As a version before this one stored it.
    await reads
      .insertInto("channel_reads")
      .values({
        ...{ user_id: ME, server_id: "s1", channel_id: "general" },
        last_read_at: at(1),
      })
      .execute();
    expect(await unread("s1", 4)).toBe(1);
    await read("s2", 3);
    await read("s1", 2);
    const rows = await reads.selectFrom("channel_reads").selectAll().execute();
    expect(rows).toMatchObject([{ server_id: "s1", last_read_at: at(2) }]);
  });
});

it("counts what waits in each conversation, from when they joined it", async () => {
  const { index, reads, post } = await setUp();
  const say = (talk: string, minute: number, more = {}) =>
    post(talk, minute, "hi", { server: talk, ...more });
  await say("talk-1", 1);
  await say("talk-1", 5);
  await say("talk-1", 6, { author: ME });
  await say("talk-1", 7, { deleted: true });
  await say("talk-2", 5);
  await say("talk-2", 8);
  await say("elsewhere", 9);
  // A conversation is a server of its own.
  const talk = { serverId: "talk-2", channelId: "talk-2" };
  await markRead(reads, { ...talk, userId: ME, at: at(5) });
  const talks = ["talk-1", "talk-2", "quiet"].map((id) => ({
    id,
    joinedAt: at(2),
  }));
  const count = () => unreadInEach(index, reads, ME, talks);
  const expected = { "talk-1": 1, "talk-2": 1 };
  expect(Object.fromEntries(await count())).toEqual(expected);
  // And the same once it is stored since when they are in it.
  expect(Object.fromEntries(await count())).toEqual(expected);
  expect(await unreadInEach(index, reads, ME, [])).toEqual(new Map());
});

it("counts a message that the index doesn't have yet, and once when it has", async () => {
  const { index, reads, post, read } = await setUp();
  const said = (id: string, minute: number, more: Partial<MessageDto> = {}) =>
    ({
      ...{ id, serverId: "s1", channelId: "general", createdAt: at(minute) },
      ...{ authorId: "0xbob", content: "hi", deleted: false, reply: null },
      ...more,
    }) as MessageDto;
  await firstSeen(reads, ME, "s1", at(1));
  await read("general", 5);
  await post("general", 6);
  const unlisted = [
    said("new", 7, { content: `@${MY_NAME} look` }),
    said("read", 4),
    said("gone", 7, { deleted: true }),
    said("mine", 7, { authorId: ME }),
    // Another chat's, and one that they may not read.
    said("theirs", 7, { serverId: "s2" }),
    said("secret", 7, { channelId: "private" }),
  ];
  const count = () =>
    unreadFor(index, reads, {
      ...{ serverId: "s1", userId: ME, who: { name: MY_NAME } },
      ...{ mentionsAll: () => true, channelIds: ["general"], now: at(9) },
      unlisted,
    });
  const expected = [{ channelId: "general", unread: 2, mentions: 1 }];
  expect(await count()).toEqual(expected);
  await post("general", 7, `@${MY_NAME} look`, { id: "new" });
  expect(await count()).toEqual(expected);
});

it("counts the same in a conversation", async () => {
  const { index, reads, post } = await setUp();
  const unlisted = ["new", "late"].map(
    (id) =>
      ({
        ...{ id, serverId: "talk", channelId: "talk", createdAt: at(5) },
        ...{ authorId: "0xbob", deleted: false },
      }) as MessageDto,
  );
  const talks = [{ id: "talk", joinedAt: at(2) }];
  const count = () => unreadInEach(index, reads, ME, talks, unlisted);
  expect(await count()).toEqual(new Map([["talk", 2]]));
  await post("talk", 5, "hi", { server: "talk", id: "new" });
  expect(await count()).toEqual(new Map([["talk", 2]]));
});
