import { MessageBucket } from "../../../document-models/message-bucket/index.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CACHE_KEY } from "../core/cache.js";
import type { MessageDto } from "../core/types.js";
import { MessageChanges } from "./changing.js";
import { assertFits, MessageStore } from "./storing.js";

const at = "2026-12-27T10:00:00.000Z";
const LONG = "x".repeat(5000);

/** What the document model says of a text, or null. */
function modelSays(content: string): string | null {
  const { actions, reducer, utils } = MessageBucket;
  const given = { serverId: "s", channelId: "c", sequence: 0, capacity: 5 };
  const bucket = [
    actions.initBucket({ ...given, openedAt: at }),
    actions.postMessage({
      id: "message-1",
      authorId: "ann",
      authorName: "Ann",
      content,
      createdAt: at,
    }),
  ].reduce((doc, action) => reducer(doc, action), utils.createDocument());
  return bucket.operations.global.at(-1)?.error ?? null;
}

const refusal = (run: () => void): string | null => {
  try {
    run();
    return null;
  } catch (error) {
    return (error as Error).message;
  }
};

describe("a text that is too long, or none", () => {
  it.each(["", "  \n ", "x", "x".repeat(4000), ` ${"x".repeat(4000)} `, LONG])(
    "is refused in the words of the document model (%#)",
    (content) => {
      expect(refusal(() => assertFits(content, false, ", or files"))).toBe(
        modelSays(content),
      );
    },
  );

  it("is never stored", async () => {
    const reserveSlot = vi.fn();
    const store = new MessageStore({
      tables: { catchingUp: {} as never },
      buckets: { reserveSlot },
    });
    const given = {
      id: "message-1",
      serverId: "s",
      channelId: "c",
      channelName: "general",
      authorId: "ann",
      authorName: "Ann",
      authorColor: null,
      content: LONG,
    };
    await expect(
      store.storeMessage({} as never, given, null),
    ).rejects.toMatchObject({ extensions: { code: "OPERATION_REJECTED" } });
    expect(reserveSlot).not.toHaveBeenCalled();
  });
});

describe("the time of a message", () => {
  const store = (room = (_: string) => Promise.resolve()) => {
    const messages = new MessageStore({
      tables: { catchingUp: { stored: () => undefined } as never },
      buckets: {
        reserveSlot: async (_clients, _serverId, channelId) => {
          await room(channelId);
          return { bucketId: "b", sequence: 0, count: 1, capacity: 9 };
        },
      },
    });
    const job = { result: { outcome: { kind: "applied" } } };
    const clients = {
      read: { getJobStatus: () => Promise.resolve(job) },
      write: {
        execute: () =>
          Promise.resolve({ jobId: "j", written: Promise.resolve({ job }) }),
      },
    };
    return async (id: string, channelId: string) => {
      const { message } = await messages.storeMessage(
        clients as never,
        {
          ...{ id, serverId: "s", channelId, channelName: "general" },
          ...{ authorId: "ann", authorName: "Ann", authorColor: null },
          content: "Hi",
        },
        null,
      );
      return message.createdAt;
    };
  };

  beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date(at) }));
  afterEach(() => vi.useRealTimers());

  it("is after the one before it, or a reader of that one has read both", async () => {
    const post = store();
    expect(await post("1", "a")).toBe(at);
    expect(await post("2", "a")).toBe("2026-12-27T10:00:00.001Z");
    // The clock was set back.
    vi.setSystemTime("2026-12-27T09:59:58.000Z");
    expect(await post("3", "a")).toBe("2026-12-27T10:00:00.002Z");
    expect(await post("4", "b")).toBe("2026-12-27T09:59:58.000Z");
  });

  it("is when it is written, and not when it began to wait for room", async () => {
    let found = () => undefined as void;
    const waits = [new Promise<void>((resolve) => (found = resolve))];
    const post = store(() => waits.pop() ?? Promise.resolve());
    const slow = post("1", "a");
    expect(await post("2", "a")).toBe(at);
    // Someone reads the channel here, five seconds later.
    vi.setSystemTime("2026-12-27T10:00:07.000Z");
    found();
    expect(await slow).toBe("2026-12-27T10:00:07.000Z");
  });
});

describe("a message that quotes another", () => {
  const post = (reply: { serverId: string; channelId: string }) => {
    const reserveSlot = vi.fn(() => Promise.reject(new Error("got that far")));
    const store = new MessageStore({
      tables: { catchingUp: {} as never },
      buckets: { reserveSlot },
    });
    const given = {
      ...{ id: "message-2", serverId: "s", channelId: "c" },
      ...{ channelName: "general", authorName: "Bot", authorColor: null },
      ...{ authorId: "bot:1", content: "Yes." },
      reply: { id: "message-1", ...reply } as MessageDto,
    };
    return store.storeMessage({} as never, given, null);
  };

  it.each([
    ["channel", { serverId: "s", channelId: "secret" }],
    // Whoever makes a chat chooses the ids of its channels.
    ["chat with the same channel id", { serverId: "other", channelId: "c" }],
  ])("of another %s is stored for nobody", async (_what, from) => {
    await expect(post(from)).rejects.toMatchObject({
      // By this name write-requests.ts knows that nothing was stored.
      name: "GraphQLError",
      message: "You can only reply to a message in the same channel.",
      extensions: { code: "REPLY_IN_OTHER_CHANNEL" },
    });
  });

  it("of the same channel is taken", async () => {
    await expect(post({ serverId: "s", channelId: "c" })).rejects.toThrow(
      "got that far",
    );
  });
});

describe("changing a message", () => {
  const message = {
    id: "message-1",
    serverId: "s",
    channelId: "c",
    authorId: "ann",
    reactions: [{ emoji: "old", count: 1, userIds: ["ann"] }],
    attachments: [],
  } as unknown as MessageDto;
  const setUp = () => {
    const applyToMessage = vi.fn(() => Promise.resolve(message));
    const changing = new MessageChanges({
      callers: { actor: () => "ann" },
      servers: { loadServer: () => Promise.resolve({ conversation: null }) },
      finding: { findMessageIn: () => Promise.resolve(message) },
      access: {
        assertCanUseServer: () => Promise.resolve(),
        assertCanReadChannel: () => Promise.resolve(),
        assertNotBlocked: () => Promise.resolve(),
        requireMember: () => Promise.resolve({}),
      },
      messages: { applyToMessage },
    } as never);
    return { applyToMessage, changing };
  };
  const request = { clients: { read: {} } } as never;
  const about = { serverId: "s", messageId: "message-1" };

  it("stores no text that is too long", async () => {
    const { applyToMessage, changing } = setUp();
    await expect(
      changing.edit(request, { ...about, content: LONG, actorId: "ann" }),
    ).rejects.toThrow("1 to 4000 characters");
    expect(applyToMessage).not.toHaveBeenCalled();
  });

  it("stores nothing for taking back what is no emoji and isn't there", async () => {
    const { applyToMessage, changing } = setUp();
    const back = (emoji: string) =>
      changing.react(request, { ...about, emoji, userId: "ann", add: false });
    expect(await back(LONG)).toBe(message);
    expect(applyToMessage).not.toHaveBeenCalled();
    // From before only emoji were taken: that one can still go.
    await back("old");
    await back("👍");
    expect(applyToMessage).toHaveBeenCalledTimes(2);
  });
});

it("keeps the quote of a changed reply whose original is in an earlier bucket", async () => {
  const holder = globalThis as unknown as Record<symbol, unknown>;
  // As after a restart: nothing is remembered.
  delete holder[CACHE_KEY];
  const { actions, reducer, utils } = MessageBucket;
  let bucket = [
    actions.initBucket({
      ...{ serverId: "s", channelId: "c", sequence: 1, capacity: 5 },
      openedAt: at,
    }),
    actions.postMessage({
      ...{ id: "answer", authorId: "ann", authorName: "Ann" },
      ...{ content: "Yes.", createdAt: at, replyToId: "question" },
    }),
  ].reduce((doc, action) => reducer(doc, action), utils.createDocument());
  const clients = {
    read: { get: () => Promise.resolve(bucket) },
    write: {
      execute: (_id: string, _branch: string, [action]: never[]) => {
        bucket = reducer(bucket, action);
        return Promise.resolve({ readable: Promise.resolve({ job: {} }) });
      },
    },
  };
  const store = new MessageStore({} as never);
  const reply = { id: "question", content: "Shall we?" };
  const changed = await store.applyToMessage(
    clients as never,
    { id: "answer", bucketId: "bucket-1", reply } as MessageDto,
    actions.addReaction({ messageId: "answer", emoji: "👍", userId: "bob" }),
    "MESSAGE_UPDATED",
  );
  delete holder[CACHE_KEY];
  expect(changed).toMatchObject({ reactions: [{ emoji: "👍" }], reply });
});
