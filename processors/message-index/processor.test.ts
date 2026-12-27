import type { IRelationalDb } from "@powerhousedao/shared/processors";
import {
  createTestRelationalDb,
  operationsWithContext,
  testOperation,
} from "@powerhousedao/shared/processors/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Conversation } from "../../document-models/conversation/index.js";
import { MessageBucket } from "../../document-models/message-bucket/index.js";
import { MessageIndex } from "./processor.js";
import type { DB } from "./schema.js";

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
  await processor.initAndUpgrade();
  return { processor, store, archived };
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
