import type { IProcessorHostModule } from "@powerhousedao/reactor-browser";
import type { PHDocumentHeader } from "document-model";
import {
  ARCHIVE_DRIVE_SLUG,
  BUCKET_TYPE,
  CONVERSATION_TYPE,
  DRIVE_TYPE,
} from "./config.js";
import { messageIndexFactoryBuilder } from "./factory.js";
import type { RecoveringMessageIndex } from "./recovery.js";
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import {
  createTestRelationalDb,
  operationsWithContext,
  testOperation,
} from "@powerhousedao/shared/processors/testing";
import { sql } from "kysely";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Conversation } from "../../document-models/conversation/index.js";
import { MessageBucket } from "../../document-models/message-bucket/index.js";
import { MessageIndex } from "./processor.js";
import type { DB } from "./schema.js";
import { indexTrouble } from "./trouble.js";

const driveId = "archive-drive";
const AT = "2026-12-21T10:00:00.000Z";
const LATER = "2026-12-21T10:05:00.000Z";
let db: IRelationalDb;

const { actions, reducer, utils } = MessageBucket;
type Doc = ReturnType<typeof utils.createDocument>;
type Action = Parameters<typeof reducer>[1];

async function createProcessor() {
  db = createTestRelationalDb();
  const namespace = MessageIndex.getNamespace(driveId);
  const store = await db.createNamespace<DB>(namespace);
  const processor = new MessageIndex(namespace, {}, store, driveId);
  const archived = new Set(["bucket-1", "talk-1"]);
  processor.isArchived = (id) => Promise.resolve(archived.has(id));
  // As the server's relationships say it: which drives hold a document.
  const holders = new Map([["server-1", ["drive-1"]]]);
  const gone = new Set<string>();
  processor.holdersOf = (id) =>
    Promise.resolve(
      (holders.get(id) ?? []).map((drive) => ({
        id: drive,
        isLive: !gone.has(drive),
      })),
    );
  await processor.initAndUpgrade();
  return { processor, store, archived, holders, gone };
}

// Created before any test's actions: operationsWithContext orders operations
// by their action's timestamp, and the bucket must open before posts arrive.
const OPEN = actions.initBucket({
  serverId: "server-1",
  channelId: "general",
  sequence: 0,
  capacity: 500,
  openedAt: AT,
});

function bucket(...list: Action[]): Doc {
  const document = utils.createDocument();
  document.header.id = "bucket-1";
  return [OPEN, ...list].reduce(
    (doc, action) => reducer(doc, action),
    document,
  );
}

function post(id: string, content = `hello ${id}`): Action {
  return actions.postMessage({
    id,
    authorId: "alice",
    authorName: "Alice",
    content,
    createdAt: AT,
  });
}

afterEach(async () => {
  await db.destroy();
});

describe("MessageIndex", () => {
  it("indexes a bucket and its messages", async () => {
    const { processor, store } = await createProcessor();
    await processor.onOperations(
      operationsWithContext(bucket(post("m1", " first "), post("m2"))),
    );

    const buckets = await store.selectFrom("buckets").selectAll().execute();
    expect(buckets).toEqual([
      expect.objectContaining({
        document_id: "bucket-1",
        server_id: "server-1",
        channel_id: "general",
        sequence: 0,
        capacity: 500,
        message_count: 2,
        sealed: false,
      }),
    ]);
    const messages = await store
      .selectFrom("messages")
      .select(["message_id", "channel_id", "content", "author_name"])
      .orderBy("message_id")
      .execute();
    expect(messages).toEqual([
      {
        message_id: "m1",
        channel_id: "general",
        content: "first",
        author_name: "Alice",
      },
      {
        message_id: "m2",
        channel_id: "general",
        content: "hello m2",
        author_name: "Alice",
      },
    ]);
  });

  it("indexes a message's files and forgets them when it is deleted", async () => {
    const { processor, store } = await createProcessor();
    const ref = `attachment://v1:${"cd".repeat(32)}` as const;
    const withFile = actions.postMessage({
      id: "m1",
      authorId: "alice",
      authorName: "Alice",
      content: "",
      createdAt: AT,
      attachments: [
        {
          id: "f1",
          file: ref,
          fileName: "plan.pdf",
          mimeType: "application/PDF",
          sizeBytes: 1234,
        },
      ],
    });
    await processor.onOperations(operationsWithContext(bucket(withFile)));
    const row = await store
      .selectFrom("messages")
      .select(["content", "attachments"])
      .executeTakeFirstOrThrow();
    expect(row.content).toBe("");
    expect(JSON.parse(row.attachments ?? "null")).toEqual([
      {
        id: "f1",
        ref,
        fileName: "plan.pdf",
        mimeType: "application/pdf",
        sizeBytes: 1234,
        width: null,
        height: null,
      },
    ]);
    await processor.onOperations(
      operationsWithContext(
        bucket(withFile, actions.deleteMessage({ id: "m1", deletedAt: LATER })),
      ),
    );
    const deleted = await store
      .selectFrom("messages")
      .select("attachments")
      .executeTakeFirstOrThrow();
    expect(deleted.attachments).toBeNull();
  });

  it("runs its migration again without harm", async () => {
    const { processor, store } = await createProcessor();
    await processor.initAndUpgrade();
    await processor.onOperations(operationsWithContext(bucket(post("m1"))));
    const row = await store
      .selectFrom("messages")
      .select("attachments")
      .executeTakeFirstOrThrow();
    expect(row.attachments).toBeNull();
  });

  it("changes nothing when an operation arrives twice", async () => {
    const { processor, store } = await createProcessor();
    const ops = operationsWithContext(bucket(post("m1"), post("m2")));
    await processor.onOperations(ops);
    await processor.onOperations(ops);
    const { count } = await store
      .selectFrom("messages")
      .select((eb) => eb.fn.countAll<number>().as("count"))
      .executeTakeFirstOrThrow();
    expect(Number(count)).toBe(2);
    const row = await store
      .selectFrom("buckets")
      .select("message_count")
      .executeTakeFirstOrThrow();
    expect(row.message_count).toBe(2);
  });

  it("applies edits, reactions, deletions and the seal", async () => {
    const { processor, store } = await createProcessor();
    await processor.onOperations(
      operationsWithContext(
        bucket(
          post("m1"),
          post("m2"),
          actions.editMessage({ id: "m1", content: "edited", editedAt: LATER }),
          actions.addReaction({ messageId: "m1", emoji: "🔥", userId: "bob" }),
          actions.addReaction({ messageId: "m1", emoji: "🚀", userId: "bob" }),
          actions.removeReaction({
            messageId: "m1",
            emoji: "🚀",
            userId: "bob",
          }),
          actions.addReaction({ messageId: "m2", emoji: "👀", userId: "bob" }),
          actions.deleteMessage({ id: "m2", deletedAt: LATER }),
          actions.sealBucket({ sealedAt: LATER }),
        ),
      ),
    );
    const messages = await store
      .selectFrom("messages")
      .select(["message_id", "content", "edited_at", "deleted"])
      .orderBy("message_id")
      .execute();
    expect(messages).toEqual([
      { message_id: "m1", content: "edited", edited_at: LATER, deleted: false },
      { message_id: "m2", content: "", edited_at: LATER, deleted: true },
    ]);
    const reactions = await store.selectFrom("reactions").selectAll().execute();
    expect(reactions).toEqual([
      {
        message_id: "m1",
        emoji: "🔥",
        user_id: "bob",
        document_id: "bucket-1",
      },
    ]);
    const sealed = await store
      .selectFrom("buckets")
      .select(["sealed", "sealed_at"])
      .executeTakeFirstOrThrow();
    expect(sealed).toEqual({ sealed: true, sealed_at: LATER });
  });

  it("skips rejected operations", async () => {
    const { processor, store } = await createProcessor();
    await processor.onOperations(
      operationsWithContext(bucket(post("m1"), post("m1"), post("m2", "   "))),
    );
    const rows = await store
      .selectFrom("messages")
      .select("message_id")
      .execute();
    expect(rows).toEqual([{ message_id: "m1" }]);
  });

  it("finds a bucket opened in an earlier batch after a restart", async () => {
    const first = await createProcessor();
    await first.processor.onOperations(operationsWithContext(bucket()));
    const namespace = MessageIndex.getNamespace(driveId);
    const store = await db.createNamespace<DB>(namespace);
    const restarted = new MessageIndex(namespace, {}, store, driveId);
    await restarted.onOperations([
      testOperation({
        documentId: "bucket-1",
        documentType: "powerchat/message-bucket",
        type: "POST_MESSAGE",
        scope: "global",
        input: {
          id: "m9",
          authorId: "carol",
          authorName: "Carol",
          content: "after restart",
          createdAt: AT,
        },
      }),
    ]);
    const row = await store
      .selectFrom("messages")
      .select(["message_id", "channel_id"])
      .executeTakeFirstOrThrow();
    expect(row).toEqual({ message_id: "m9", channel_id: "general" });
  });

  it("skips posts to a bucket it never saw opened", async () => {
    const { processor, store } = await createProcessor();
    await processor.onOperations([
      testOperation({
        documentId: "unknown",
        documentType: "powerchat/message-bucket",
        type: "POST_MESSAGE",
        scope: "global",
        input: {
          id: "m1",
          authorId: "a",
          authorName: "A",
          content: "x",
          createdAt: AT,
        },
      }),
    ]);
    const rows = await store.selectFrom("messages").selectAll().execute();
    expect(rows).toEqual([]);
  });

  it("leaves out what doesn't fit, and keeps going", async () => {
    const { processor, store } = await createProcessor();
    const error = vi.spyOn(console, "error").mockReturnValue(undefined);
    const react = (emoji: string) =>
      actions.addReaction({ messageId: "m1", emoji, userId: "bob" });
    await processor.onOperations(
      operationsWithContext(
        bucket(
          post("m1"),
          react("👍"),
          react("x".repeat(100)),
          react("🔥"),
          post("m2"),
          actions.postMessage({
            id: "m3",
            authorId: "bob",
            authorName: "B".repeat(300),
            authorColor: "c".repeat(60),
            content: "a long name",
            createdAt: AT,
          }),
        ),
      ),
    );
    const messages = await store
      .selectFrom("messages")
      .select(["message_id", "author_name"])
      .orderBy("message_id")
      .execute();
    expect(messages.map((m) => m.message_id)).toEqual(["m1", "m2", "m3"]);
    expect(messages[2]?.author_name).toHaveLength(255);
    const reactions = await store
      .selectFrom("reactions")
      .select("emoji")
      .execute();
    expect(reactions.map((r) => r.emoji).sort()).toEqual(["👍", "🔥"].sort());
    expect(error).toHaveBeenCalledOnce();
    error.mockRestore();
  });

  it("lets a bucket change its own messages only", async () => {
    const { processor, store, archived } = await createProcessor();
    await processor.onOperations(
      operationsWithContext(
        bucket(
          post("m1", "mine"),
          actions.addReaction({ messageId: "m1", emoji: "👍", userId: "bob" }),
        ),
      ),
    );
    // Someone else's document, with a message of the same id.
    const theirs = bucket(
      post("m1", "theirs"),
      actions.addReaction({ messageId: "m1", emoji: "🔥", userId: "eve" }),
      actions.removeReaction({ messageId: "m1", emoji: "👍", userId: "bob" }),
      actions.editMessage({ id: "m1", content: "changed", editedAt: LATER }),
      actions.deleteMessage({ id: "m1", deletedAt: LATER }),
    );
    theirs.header.id = "bucket-2";
    for (const known of [false, true]) {
      if (known) archived.add("bucket-2");
      await processor.onOperations(operationsWithContext(theirs));
    }
    expect(
      await store
        .selectFrom("messages")
        .select(["document_id", "content", "deleted", "edited_at"])
        .execute(),
    ).toEqual([
      {
        document_id: "bucket-1",
        content: "mine",
        deleted: false,
        edited_at: null,
      },
    ]);
    expect(
      await store
        .selectFrom("reactions")
        .select(["emoji", "user_id"])
        .execute(),
    ).toEqual([{ emoji: "👍", user_id: "bob" }]);
  });

  it("deletes a deleted bucket's rows", async () => {
    const { processor, store } = await createProcessor();
    await processor.onOperations(operationsWithContext(bucket(post("m1"))));
    await processor.onOperations([
      testOperation({
        documentId: "bucket-1",
        documentType: "powerchat/message-bucket",
        type: "DELETE_DOCUMENT",
        scope: "document",
        input: { documentId: "bucket-1" },
      }),
    ]);
    expect(await store.selectFrom("messages").selectAll().execute()).toEqual(
      [],
    );
    expect(await store.selectFrom("buckets").selectAll().execute()).toEqual([]);
  });

  it("indexes large batches in chunks", async () => {
    const { processor, store } = await createProcessor();
    const posts = Array.from({ length: 450 }, (_, i) => post(`m${i}`));
    await processor.onOperations(operationsWithContext(bucket(...posts)));
    const row = await store
      .selectFrom("buckets")
      .select("message_count")
      .executeTakeFirstOrThrow();
    expect(row.message_count).toBe(450);
  });

  it("says which message it leaves out for want of a bucket", async () => {
    const { processor, store } = await createProcessor();
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    const [, stray] = operationsWithContext(bucket(post("m1")));
    await processor.onOperations([stray]);
    expect(await store.selectFrom("messages").selectAll().execute()).toEqual(
      [],
    );
    expect(String(said.mock.calls[0]?.[0])).toMatch(/message m1, for/);
    said.mockRestore();
  });

  it("says which document of a deleted chat is still there", async () => {
    const { processor } = await createProcessor();
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    await processor.onOperations(operationsWithContext(bucket(post("m1"))));
    const gone = async (failure: string) => {
      processor.deleteDocument = () => Promise.reject(new Error(failure));
      await (
        processor as unknown as { tryDelete(id: string): Promise<void> }
      ).tryDelete("bucket-1");
      return said.mock.calls.length;
    };
    expect(await gone("Document not found: bucket-1")).toBe(0);
    expect(await gone("the database is starting up")).toBe(1);
    said.mockRestore();
  });

  it("deletes a drive's chat server and its history with the drive", async () => {
    const { processor, store } = await createProcessor();
    const deleted: string[] = [];
    processor.deleteDocument = vi.fn((id: string) => {
      deleted.push(id);
      return Promise.resolve();
    });
    await processor.onOperations(operationsWithContext(bucket(post("m1"))));
    await processor.onOperations([
      testOperation({
        documentId: "drive-1",
        documentType: "powerhouse/document-drive",
        type: "ADD_FILE",
        scope: "global",
        input: {
          id: "server-1",
          name: "HQ",
          documentType: "powerchat/chat-server",
        },
      }),
      testOperation({
        documentId: "drive-1",
        documentType: "powerhouse/document-drive",
        type: "ADD_FILE",
        scope: "global",
        input: { id: "notes", name: "Notes", documentType: "acme/notes" },
      }),
    ]);
    expect(await store.selectFrom("servers").selectAll().execute()).toEqual([
      { document_id: "server-1", drive_id: "drive-1" },
    ]);

    await processor.onOperations([
      testOperation({
        documentId: "drive-1",
        documentType: "powerhouse/document-drive",
        type: "DELETE_DOCUMENT",
        scope: "document",
        input: { documentId: "drive-1" },
      }),
    ]);
    expect(deleted).toEqual(["bucket-1", "server-1"]);
    expect(await store.selectFrom("messages").selectAll().execute()).toEqual(
      [],
    );
    expect(await store.selectFrom("buckets").selectAll().execute()).toEqual([]);
    expect(await store.selectFrom("servers").selectAll().execute()).toEqual([]);
  });

  describe("the drive a chat is in", () => {
    const onDrive = (
      documentId: string,
      type: string,
      input: object,
      scope: "global" | "document" = "document",
    ) =>
      testOperation({
        documentId,
        documentType: DRIVE_TYPE,
        type,
        scope,
        input,
      });
    const lists = (drive: string, id = "server-1") =>
      onDrive(
        drive,
        "ADD_FILE",
        { id, name: "HQ", documentType: "powerchat/chat-server" },
        "global",
      );
    const relates = (drive: string, type = "ADD_RELATIONSHIP") =>
      onDrive(drive, type, {
        sourceId: drive,
        targetId: "server-1",
        relationshipType: "child",
      });
    const goes = (drive: string) =>
      onDrive(drive, "DELETE_DOCUMENT", { documentId: drive });

    async function chat() {
      const made = await createProcessor();
      const deleted: string[] = [];
      made.processor.deleteDocument = (id) => {
        deleted.push(id);
        return Promise.resolve();
      };
      await made.processor.onOperations(
        operationsWithContext(bucket(post("m1"))),
      );
      const drives = async () =>
        (await made.store.selectFrom("servers").selectAll().execute()).map(
          (row) => `${row.document_id} in ${row.drive_id}`,
        );
      const messages = async () =>
        (await made.store.selectFrom("messages").selectAll().execute()).length;
      return { ...made, deleted, drives, messages };
    }

    it("is the one that holds it, whoever else lists it", async () => {
      const { processor, deleted, drives, messages } = await chat();
      await processor.onOperations([lists("drive-1"), lists("other")]);
      expect(await drives()).toEqual(["server-1 in drive-1"]);
      await processor.onOperations([goes("other")]);
      expect(deleted).toEqual([]);
      expect(await messages()).toBe(1);
      await processor.onOperations([goes("drive-1")]);
      expect(deleted).toEqual(["bucket-1", "server-1"]);
      expect(await messages()).toBe(0);
    });

    it("is no other one, also when that lists it first or alone", async () => {
      const { processor, deleted, drives } = await chat();
      await processor.onOperations([lists("other"), goes("other")]);
      expect(await drives()).toEqual([]);
      await processor.onOperations([lists("other"), lists("drive-1")]);
      expect(await drives()).toEqual(["server-1 in drive-1"]);
      expect(deleted).toEqual([]);
    });

    it("is put right after an older version believed a list", async () => {
      const { processor, store, deleted, drives, messages } = await chat();
      const believe = () =>
        store
          .insertInto("servers")
          .values({ document_id: "server-1", drive_id: "other" })
          .execute();
      await believe();
      await processor.initAndUpgrade();
      expect(await drives()).toEqual(["server-1 in drive-1"]);
      // Or the other drive goes before anything looked.
      await store.deleteFrom("servers").execute();
      await believe();
      await processor.onOperations([goes("other")]);
      expect(await drives()).toEqual(["server-1 in drive-1"]);
      expect(deleted).toEqual([]);
      expect(await messages()).toBe(1);
    });

    it("is known once the relationship comes after the list", async () => {
      const { processor, holders, deleted, drives } = await chat();
      holders.clear();
      await processor.onOperations([lists("other"), lists("drive-1")]);
      holders.set("server-1", ["drive-1"]);
      await processor.onOperations([relates("drive-1")]);
      expect(await drives()).toEqual(["server-1 in drive-1"]);
      await processor.onOperations([goes("drive-1")]);
      expect(deleted).toEqual(["bucket-1", "server-1"]);
    });

    it("follows a chat that is moved, whatever comes first", async () => {
      for (const listsFirst of [true, false]) {
        const { processor, holders, deleted, drives } = await chat();
        await processor.onOperations([lists("drive-1")]);
        if (listsFirst) await processor.onOperations([lists("drive-2")]);
        holders.set("server-1", ["drive-2"]);
        await processor.onOperations([
          relates("drive-1", "REMOVE_RELATIONSHIP"),
          relates("drive-2"),
        ]);
        expect(await drives()).toEqual(["server-1 in drive-2"]);
        await processor.onOperations([goes("drive-1")]);
        expect(deleted).toEqual([]);
        await processor.onOperations([goes("drive-2")]);
        expect(deleted).toEqual(["bucket-1", "server-1"]);
        if (listsFirst) await db.destroy();
      }
    });

    it("may be one of two, and the last of them takes it along", async () => {
      const { processor, holders, gone, deleted, drives } = await chat();
      holders.set("server-1", ["drive-1", "drive-2"]);
      await processor.onOperations([lists("drive-1"), lists("drive-2")]);
      gone.add("drive-1");
      await processor.onOperations([goes("drive-1")]);
      expect(await drives()).toEqual(["server-1 in drive-2"]);
      expect(deleted).toEqual([]);
      gone.add("drive-2");
      await processor.onOperations([goes("drive-2")]);
      expect(deleted).toEqual(["bucket-1", "server-1"]);
    });
  });

  it("deletes a deleted chat server's buckets, ignoring ones already gone", async () => {
    const { processor, store } = await createProcessor();
    const deleted: string[] = [];
    processor.deleteDocument = vi.fn((id: string) => {
      deleted.push(id);
      return Promise.reject(new Error("already deleted"));
    });
    await processor.onOperations(operationsWithContext(bucket(post("m1"))));
    await processor.onOperations([
      testOperation({
        documentId: "server-1",
        documentType: "powerchat/chat-server",
        type: "DELETE_DOCUMENT",
        scope: "document",
        input: { documentId: "server-1" },
      }),
    ]);
    expect(deleted).toEqual(["bucket-1"]);
    expect(await store.selectFrom("messages").selectAll().execute()).toEqual(
      [],
    );
  });

  it("deletes a deleted conversation's buckets", async () => {
    const { processor, store } = await createProcessor();
    const deleted: string[] = [];
    processor.deleteDocument = (id) => Promise.resolve(deleted.push(id));
    const started = Conversation.utils.createDocument();
    started.header.id = "talk-1";
    await processor.onOperations(
      operationsWithContext(
        Conversation.reducer(
          started,
          Conversation.actions.startConversation({
            kind: "DIRECT",
            createdBy: "ann",
            participants: ["ann", "bob"].map((id) => ({
              id,
              name: id,
              joinedAt: AT,
            })),
          }),
        ),
      ),
    );
    const messages = utils.createDocument();
    messages.header.id = "bucket-1";
    const open = actions.initBucket({
      serverId: "talk-1",
      channelId: "talk-1",
      sequence: 0,
      capacity: 500,
      openedAt: AT,
    });
    await processor.onOperations(
      operationsWithContext(reducer(messages, open)),
    );
    await processor.onOperations([
      testOperation({
        documentId: "talk-1",
        documentType: CONVERSATION_TYPE,
        type: "DELETE_DOCUMENT",
        scope: "document",
        input: { documentId: "talk-1" },
      }),
    ]);
    expect(deleted).toEqual(["bucket-1"]);
    for (const table of ["buckets", "conversations", "participants"] as const)
      expect(await store.selectFrom(table).selectAll().execute()).toEqual([]);
  });

  it("ignores a chat server's own operations", async () => {
    const { processor, store } = await createProcessor();
    await processor.onOperations([
      testOperation({
        documentId: "server-1",
        documentType: "powerchat/chat-server",
        type: "ADD_CHANNEL",
        scope: "global",
        input: { id: "c", name: "general", kind: "TEXT" },
      }),
    ]);
    expect(await store.selectFrom("buckets").selectAll().execute()).toEqual([]);
  });
});

describe("documents that aren't the archive's", () => {
  // Anyone may create a bucket elsewhere and have it claim to be a channel's.
  const inChannel = (
    store: Awaited<ReturnType<typeof createProcessor>>["store"],
  ) =>
    store
      .selectFrom("messages")
      .select("message_id")
      .where("channel_id", "=", "general")
      .execute();
  const latest = (
    store: Awaited<ReturnType<typeof createProcessor>>["store"],
  ) =>
    store
      .selectFrom("buckets")
      .select("document_id")
      .where("channel_id", "=", "general")
      .execute();
  it("show no message and take none", async () => {
    const { processor, store, archived } = await createProcessor();
    archived.clear();
    await processor.onOperations(operationsWithContext(bucket(post("m1"))));
    expect(await inChannel(store)).toEqual([]);
    expect(await latest(store)).toEqual([]);
  });

  it("don't keep the archive's messages out by coming first", async () => {
    const { processor, store } = await createProcessor();
    const theirs = bucket(
      post("m1", "theirs"),
      actions.addReaction({ messageId: "m1", emoji: "🔥", userId: "eve" }),
    );
    theirs.header.id = "bucket-2";
    const mine = bucket(
      post("m1", "mine"),
      actions.addReaction({ messageId: "m1", emoji: "👍", userId: "bob" }),
      post("m2"),
    );
    for (const document of [theirs, mine, theirs, mine]) {
      await processor.onOperations(operationsWithContext(document));
    }
    const messages = store.selectFrom("messages").orderBy("message_id");
    expect(
      await messages.select(["document_id", "server_id", "content"]).execute(),
    ).toEqual(
      ["mine", "hello m2"].map((content) => ({
        document_id: "bucket-1",
        server_id: "server-1",
        content,
      })),
    );
    expect(
      await store.selectFrom("reactions").select("user_id").execute(),
    ).toEqual([{ user_id: "bob" }]);
  });

  it("show once the archive has them, should that come later", async () => {
    const { processor, store, archived } = await createProcessor();
    archived.clear();
    await processor.onOperations(operationsWithContext(bucket(post("m1"))));
    archived.add("bucket-1");
    await processor.verify();
    expect(await inChannel(store)).toEqual([{ message_id: "m1" }]);
    expect(await latest(store)).toHaveLength(1);
  });

  it("are hidden when an older version indexed them", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { processor, store, archived } = await createProcessor();
    await processor.onOperations(operationsWithContext(bucket(post("m1"))));
    await store.updateTable("buckets").set({ verified: false }).execute();
    await processor.verify();
    expect(await inChannel(store)).toHaveLength(1);
    await store.updateTable("buckets").set({ verified: false }).execute();
    archived.clear();
    await processor.verify();
    expect(await inChannel(store)).toEqual([]);
    expect(await latest(store)).toEqual([]);
  });

  it("put nobody into a conversation", async () => {
    const { processor, store, archived } = await createProcessor();
    const start = Conversation.actions.startConversation({
      kind: "DIRECT",
      createdBy: "ann",
      participants: ["ann", "bob"].map((id) => ({
        id,
        name: id,
        joinedAt: AT,
      })),
    });
    const document = Conversation.utils.createDocument();
    document.header.id = "talk-1";
    const operations = operationsWithContext(
      Conversation.reducer(document, start),
    );
    archived.clear();
    await processor.onOperations(operations);
    const mine = () =>
      store
        .selectFrom("participants")
        .select("document_id")
        .where("user_id", "=", "ann")
        .execute();
    expect(await mine()).toEqual([]);
    archived.add("talk-1");
    await processor.verify();
    expect(await mine()).toHaveLength(1);
  });
});

describe("message index restarts", () => {
  async function setup() {
    const {
      store,
      processor: old,
      archived,
      holders,
    } = await createProcessor();
    const log = operationsWithContext(
      bucket(post("m1"), post("m2"), post("m3")),
      ["global"],
    ).sort((a, b) => a.operation.index - b.operation.index);
    let end = 2;
    const getOperations = vi.fn(
      async (
        _id: string,
        _view: unknown,
        { sinceRevision }: { sinceRevision?: number },
      ) => ({
        results: log.slice(sinceRevision, end).map((entry) => entry.operation),
      }),
    );
    const view = {
      findByType: async (type: string) => ({
        results:
          type === BUCKET_TYPE && end
            ? [{ header: { id: "bucket-1", revision: { global: end } } }]
            : [],
      }),
      exists: async (ids: string[]) => ids.map(() => end > 0),
    };
    const module = {
      relationalDb: db,
      read: { getOperations },
      getReadModel: (name: string) =>
        name === "document-view"
          ? view
          : {
              hasRelationship: async (_drive: string, id: string) =>
                archived.has(id),
              getIncoming: async (id: string) => ({
                results: (holders.get(id) ?? []).map((sourceId) => ({
                  sourceId,
                })),
              }),
            },
    } as unknown as IProcessorHostModule;
    const cursors = new Map<string, number>();
    const start = async (version: string) => {
      const factory = await messageIndexFactoryBuilder(module);
      const [record] = await factory({
        id: driveId,
        slug: ARCHIVE_DRIVE_SLUG,
      } as PHDocumentHeader);
      expect(record.replayState).toBe("operations");
      const key = `@froid1911/power-chat@${version}:${driveId}:0`;
      const from =
        cursors.get(key) ?? (record.startFrom === "current" ? end : 0);
      expect(from).toBe(end);
      cursors.set(key, end);
      return record.processor as RecoveringMessageIndex;
    };
    const messages = () =>
      store
        .selectFrom("messages")
        .select("message_id")
        .orderBy("message_id")
        .execute();
    return {
      start,
      old,
      store,
      log,
      archived,
      view,
      getOperations,
      messages,
      advance: (n: number) => {
        end = n;
      },
    };
  }

  it("builds the index for search when it starts, once the first messages are in", async () => {
    const { start, old, store, log, messages } = await setup();
    await old.onOperations(log.slice(0, 2));
    const processor = await start("2.0.0");
    await processor.recovery;
    await processor.onDisconnect();
    expect(await messages()).not.toEqual([]);
    const { rows } =
      await sql`select 1 from pg_indexes where indexname = 'messages_words'`.execute(
        store,
      );
    expect(rows).toHaveLength(1);
  });

  it("reuses the old rows across package versions, refills on an index version change and permits rollback", async () => {
    const { start, old, store, log, getOperations, messages, advance } =
      await setup();
    await old.onOperations(log.slice(0, 2));
    const first = await start("2.0.0");
    await first.recovery;
    expect(getOperations).toHaveBeenCalledTimes(1);
    advance(3);
    await first.onOperations([log[2]]);
    await first.onDisconnect();
    const second = await start("2.0.1");
    await second.recovery;
    expect(getOperations).toHaveBeenCalledTimes(1);
    await second.onDisconnect();
    await store
      .updateTable("index_progress")
      .set({ index_version: 0 })
      .execute();
    const changed = await start("2.1.0");
    await changed.recovery;
    expect(getOperations).toHaveBeenCalledTimes(2);
    expect(getOperations.mock.calls[1][2]).toEqual({ sinceRevision: 0 });
    await changed.onDisconnect();
    const rollback = new MessageIndex(old.namespace, {}, store, driveId);
    rollback.isArchived = old.isArchived;
    await rollback.initAndUpgrade();
    advance(4);
    await rollback.onOperations(log.slice(2));
    const again = await start("2.1.1");
    await again.recovery;
    expect(getOperations.mock.calls[2][2]).toEqual({ sinceRevision: 3 });
    expect(await messages()).toEqual(
      ["m1", "m2", "m3"].map((message_id) => ({ message_id })),
    );
    expect(
      (await store.selectFrom("buckets").selectAll().executeTakeFirstOrThrow())
        .message_count,
    ).toBe(3);
  });

  it("says why it failed for good, and takes what it missed at the next start", async () => {
    const { start, log, view, messages, advance } = await setup();
    const processor = await start("2");
    await processor.recovery;
    expect(indexTrouble()).toBeUndefined();
    advance(4);
    const { exists } = view;
    view.exists = () => Promise.reject(new Error("the disk is full"));
    const warn = vi.spyOn(console, "warn").mockReturnValue();
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      // It lacks the one before this, and can't look for it.
      const failed = expect(processor.onOperations([log[3]])).rejects.toThrow(
        "the disk is full",
      );
      for (let s = 0; s < 80; s++) await vi.advanceTimersByTimeAsync(10_000);
      await failed;
    } finally {
      vi.useRealTimers();
      warn.mockRestore();
    }
    expect(indexTrouble()).toContain("the disk is full");
    expect(await messages()).toHaveLength(1);
    await processor.onDisconnect();
    // Nothing comes from the host here: it looks for itself.
    view.exists = exists;
    const next = await start("2.0.1");
    await next.recovery;
    expect(await messages()).toHaveLength(3);
    await next.onDisconnect();
  });

  it("recovers both sides of an unstorable reaction without publishing a partial batch", async () => {
    const { start, log, advance, messages } = await setup();
    const bad = operationsWithContext(
      bucket(
        post("m1"),
        actions.addReaction({
          messageId: "m1",
          emoji: "x".repeat(100),
          userId: "bob",
        }),
        post("m3"),
      ),
      ["global"],
    ).sort((a, b) => a.operation.index - b.operation.index);
    expect(bad.map((entry) => entry.operation.index)).toEqual([0, 1, 2, 3]);
    log.splice(0, log.length, ...bad);
    advance(log.length);
    const warning = vi
      .spyOn(console, "warn")
      .mockImplementation((_, reason) => {
        throw reason instanceof AggregateError ? reason.errors[0] : reason;
      });
    const error = vi.spyOn(console, "error").mockReturnValue(undefined);
    try {
      const processor = await start("2");
      await processor.recovery;
      expect(error).toHaveBeenCalledOnce();
      expect(await messages()).toEqual([
        { message_id: "m1" },
        { message_id: "m3" },
      ]);
    } finally {
      warning.mockRestore();
      error.mockRestore();
    }
  });

  it("does not recover a denied post or dispatch a deletion from a missing server snapshot", async () => {
    const { start, store, view, log, messages } = await setup();
    Object.assign(log[1].operation, { deniedReason: "denied" });
    const first = await start("2");
    await first.recovery;
    expect(await messages()).toEqual([]);
    await first.onDisconnect();
    await store
      .insertInto("servers")
      .values({ document_id: "server-1", drive_id: "drive-1" })
      .execute();
    view.exists = async (ids) => ids.map((id) => id !== "server-1");
    const next = await start("3");
    const remove = vi.fn();
    next.deleteDocument = remove;
    await next.recovery;
    expect(remove).not.toHaveBeenCalled();
    expect(await store.selectFrom("buckets").selectAll().execute()).toEqual([]);
  });

  it("fills a gap before a live post, keeps untrusted messages hidden, refills after clear and catches a deletion", async () => {
    const {
      start,
      view,
      getOperations,
      archived,
      store,
      log,
      messages,
      advance,
    } = await setup();
    archived.clear();
    const gate = Promise.withResolvers<void>();
    const find = view.findByType;
    view.findByType = async (type) => {
      await gate.promise;
      return find(type);
    };
    const processor = await start("2");
    advance(3);
    await processor.onOperations([log[2]]);
    expect(await messages()).toHaveLength(2);
    gate.resolve();
    await processor.recovery;
    expect(getOperations).toHaveBeenCalledTimes(1);
    expect(
      await store
        .selectFrom("messages")
        .selectAll()
        .where("channel_id", "=", "general")
        .execute(),
    ).toEqual([]);
    await processor.clear();
    expect(await messages()).toHaveLength(2);
    await processor.onDisconnect();
    advance(0);
    await (
      await start("3")
    ).recovery;
    expect(await messages()).toEqual([]);
  });

  it("skips cleanup while document-view is behind, and forgets orphaned servers and drive progress once caught up", async () => {
    const { start, store, view, log, messages } = await setup();
    const first = await start("2");
    await first.recovery;
    await first.onOperations([
      testOperation({
        documentId: "drive-1",
        documentType: DRIVE_TYPE,
        type: "ADD_FILE",
        scope: "global",
        index: 0,
        input: {
          id: "server-1",
          name: "HQ",
          documentType: "powerchat/chat-server",
        },
      }),
    ]);
    await first.onDisconnect();

    // View is behind and falsely reports documents missing: cleanup must not run.
    Object.assign(view, {
      appliedThrough: 5,
      watermark: {
        refresh: async () => 10,
        status: () => ({ head: 10, settledThrough: 10, indexHead: 10 }),
      },
      exists: async (ids: string[]) => ids.map(() => false),
    });
    const behind = await start("3");
    await behind.recovery;
    expect(await messages()).toEqual([{ message_id: "m1" }]);
    expect(
      await store.selectFrom("servers").selectAll().execute(),
    ).toHaveLength(1);
    await behind.onDisconnect();

    // Once the view catches up, a missing drive cleans up its server, buckets, and index_progress.
    Object.assign(view, {
      appliedThrough: 10,
      exists: async (ids: string[]) => ids.map((id) => id !== "drive-1"),
    });
    const caughtUp = await start("4");
    await caughtUp.recovery;
    expect(await messages()).toEqual([]);
    expect(await store.selectFrom("servers").selectAll().execute()).toEqual([]);
    expect(
      await store.selectFrom("index_progress").selectAll().execute(),
    ).toEqual([]);
    await caughtUp.onDisconnect();

    // Bringing the bucket back on the next start recovers its messages because progress went with the rows.
    Object.assign(view, {
      exists: async (ids: string[]) => ids.map(() => true),
    });
    const restored = await start("5");
    await restored.recovery;
    expect(await messages()).toEqual([{ message_id: "m1" }]);
    expect(log).toHaveLength(4);
  });

  it("keeps a chat's messages on a start after a drive that only listed it is gone", async () => {
    const { start, store, view, messages } = await setup();
    const first = await start("2");
    await first.recovery;
    await first.onDisconnect();
    await store
      .insertInto("servers")
      .values({ document_id: "server-1", drive_id: "other" })
      .execute();
    view.exists = async (ids) => ids.map((id) => id !== "other");
    await (
      await start("3")
    ).recovery;
    expect(await messages()).toEqual([{ message_id: "m1" }]);
    expect(await store.selectFrom("servers").selectAll().execute()).toEqual([
      { document_id: "server-1", drive_id: "drive-1" },
    ]);
  });

  it("commits rows and index_progress in one transaction during recovery", async () => {
    const { start, store, messages } = await setup();
    const processor = await start("2");
    await processor.recovery;
    await store.deleteFrom("messages").execute();
    await store.deleteFrom("buckets").execute();
    await store.deleteFrom("index_progress").execute();

    const saveSpy = vi
      .spyOn(
        processor as unknown as { save: (...args: unknown[]) => Promise<void> },
        "save",
      )
      .mockRejectedValueOnce(new Error("simulated save failure"));
    try {
      await expect(
        (
          processor as unknown as {
            fill(
              id: string,
              type: string,
              since: number,
              through: number,
            ): Promise<void>;
          }
        ).fill("bucket-1", BUCKET_TYPE, 0, 2),
      ).rejects.toThrow("simulated save failure");
      expect(await messages()).toEqual([]);
      expect(
        await store.selectFrom("index_progress").selectAll().execute(),
      ).toEqual([]);
    } finally {
      saveSpy.mockRestore();
    }
  });

  it("does not leave index_progress behind when a live batch deletes a bucket or drive", async () => {
    const { start, store, log, messages } = await setup();
    const processor = await start("2");
    await processor.recovery;
    await processor.onOperations([
      log[2],
      testOperation({
        documentId: "bucket-1",
        documentType: BUCKET_TYPE,
        type: "DELETE_DOCUMENT",
        scope: "document",
        input: { documentId: "bucket-1" },
      }),
    ]);
    expect(await messages()).toEqual([]);
    expect(
      await store
        .selectFrom("index_progress")
        .selectAll()
        .where("document_id", "=", "bucket-1")
        .execute(),
    ).toEqual([]);

    await processor.onOperations([
      testOperation({
        documentId: "drive-1",
        documentType: DRIVE_TYPE,
        type: "ADD_FILE",
        scope: "global",
        index: 0,
        input: {
          id: "server-1",
          name: "HQ",
          documentType: "powerchat/chat-server",
        },
      }),
      testOperation({
        documentId: "drive-1",
        documentType: DRIVE_TYPE,
        type: "DELETE_DOCUMENT",
        scope: "document",
        input: { documentId: "drive-1" },
      }),
    ]);
    expect(await store.selectFrom("servers").selectAll().execute()).toEqual([]);
    expect(
      await store
        .selectFrom("index_progress")
        .selectAll()
        .where("document_id", "=", "drive-1")
        .execute(),
    ).toEqual([]);
  });

  it("ignores non-main branches and retries a live gap while document-view is behind", async () => {
    const { start, store, view, log, messages, advance } = await setup();
    const processor = await start("2");
    await processor.recovery;

    await processor.onOperations([
      {
        ...log[2],
        context: { ...log[2].context, branch: "draft" },
      },
    ]);
    expect(await messages()).toEqual([{ message_id: "m1" }]);
    expect(
      (
        await store
          .selectFrom("index_progress")
          .select("revision")
          .where("document_id", "=", "bucket-1")
          .executeTakeFirstOrThrow()
      ).revision,
    ).toBe(2);

    // Clear progress so log[3] creates a gap while document-view is momentarily behind.
    await store.deleteFrom("index_progress").execute();
    advance(4);
    let checks = 0;
    Object.assign(view, {
      appliedThrough: 5,
      watermark: {
        refresh: async () => 10,
        status: () => ({ head: 10, settledThrough: 10, indexHead: 10 }),
      },
      exists: async (ids: string[]) => {
        checks++;
        if (checks === 1) return ids.map(() => false);
        Object.assign(view, { appliedThrough: 10 });
        return ids.map(() => true);
      },
    });
    const warn = vi.spyOn(console, "warn").mockReturnValue(undefined);
    try {
      await processor.onOperations([log[3]]);
      expect(checks).toBeGreaterThanOrEqual(2);
      expect(await messages()).toEqual([
        { message_id: "m1" },
        { message_id: "m2" },
        { message_id: "m3" },
      ]);
    } finally {
      warn.mockRestore();
    }
  });

  it("replays a conversation from 0 over existing rows without restoring a removed participant", async () => {
    const { start, store, view, getOperations, archived } = await setup();
    const doc = [
      Conversation.actions.startConversation({
        kind: "GROUP",
        name: "Initial",
        createdBy: "ann",
        participants: ["ann", "bob", "eve"].map((id) => ({
          id,
          name: id,
          joinedAt: AT,
        })),
      }),
      Conversation.actions.removeParticipant({ id: "eve" }),
      Conversation.actions.renameConversation({ name: "Renamed" }),
    ].reduce(
      (d, action) => Conversation.reducer(d, action),
      (() => {
        const d = Conversation.utils.createDocument();
        d.header.id = "talk-1";
        return d;
      })(),
    );
    const talkLog = operationsWithContext(doc, ["global"]).sort(
      (a, b) => a.operation.index - b.operation.index,
    );
    archived.add("talk-1");
    view.findByType = async (type: string) => ({
      results:
        type === CONVERSATION_TYPE
          ? [
              {
                header: {
                  id: "talk-1",
                  revision: { global: talkLog.length },
                },
              },
            ]
          : [],
    });
    getOperations.mockImplementation(
      async (
        _id: string,
        _view: unknown,
        { sinceRevision }: { sinceRevision?: number },
      ) => ({
        results: talkLog.slice(sinceRevision).map((entry) => entry.operation),
      }),
    );

    const first = await start("2");
    await first.recovery;
    await first.onDisconnect();

    await store
      .updateTable("index_progress")
      .set({ index_version: 0 })
      .execute();
    const second = await start("3");
    await second.recovery;
    const people = await store
      .selectFrom("participants")
      .select("user_id")
      .orderBy("user_id")
      .execute();
    expect(people).toEqual([{ user_id: "ann" }, { user_id: "bob" }]);
    const conv = await store
      .selectFrom("conversations")
      .select("name")
      .executeTakeFirstOrThrow();
    expect(conv.name).toBe("Renamed");
  });
});
