import { describe, expect, it } from "vitest";
import { MessageBucketV1 } from "../../index.js";

const { actions, reducer, utils } = MessageBucketV1;

type Doc = ReturnType<typeof utils.createDocument>;
type Action = Parameters<typeof reducer>[1];

const AT = "2026-12-21T10:00:00.000Z";
const LATER = "2026-12-21T10:05:00.000Z";

function apply(document: Doc, ...list: Action[]): Doc {
  return list.reduce((doc, action) => reducer(doc, action), document);
}

function lastError(document: Doc): string | undefined {
  return document.operations.global.at(-1)?.error;
}

function open(capacity = 3): Doc {
  return apply(
    utils.createDocument(),
    actions.initBucket({
      serverId: "server-1",
      channelId: "general",
      sequence: 0,
      capacity,
      openedAt: AT,
    }),
  );
}

function post(id: string, content = `hello ${id}`, replyToId?: string): Action {
  return actions.postMessage({
    id,
    authorId: "alice",
    authorName: "Alice",
    authorColor: "#7c5cff",
    content,
    createdAt: AT,
    replyToId,
  });
}

describe("Message Bucket v1 opening", () => {
  it("opens the bucket for a channel", () => {
    const state = open(500).state.global;
    expect(state).toMatchObject({
      serverId: "server-1",
      channelId: "general",
      sequence: 0,
      capacity: 500,
      openedAt: AT,
    });
  });

  it("refuses to open twice or with an invalid capacity", () => {
    let document = apply(
      open(),
      actions.initBucket({
        serverId: "s",
        channelId: "other",
        sequence: 1,
        capacity: 10,
        openedAt: AT,
      }),
    );
    expect(lastError(document)).toBe("The bucket belongs to channel general.");
    for (const capacity of [0, 10_001, 1.5]) {
      document = apply(
        utils.createDocument(),
        actions.initBucket({
          serverId: "s",
          channelId: "c",
          sequence: 0,
          capacity,
          openedAt: AT,
        }),
      );
      expect(lastError(document)).toBe(
        `Capacity ${capacity} is outside 1 to 10000.`,
      );
    }
  });
});

describe("Message Bucket v1 posting", () => {
  it("posts messages with trimmed text and an optional reply", () => {
    const document = apply(
      open(),
      post("m1", "  first  "),
      post("m2", "second", "m1"),
    );
    expect(document.state.global.messages).toStrictEqual([
      {
        id: "m1",
        authorId: "alice",
        authorName: "Alice",
        authorColor: "#7c5cff",
        content: "first",
        createdAt: AT,
        editedAt: null,
        deleted: false,
        replyToId: null,
        reactions: [],
        attachments: [],
      },
      {
        id: "m2",
        authorId: "alice",
        authorName: "Alice",
        authorColor: "#7c5cff",
        content: "second",
        createdAt: AT,
        editedAt: null,
        deleted: false,
        replyToId: "m1",
        reactions: [],
        attachments: [],
      },
    ]);
  });

  it("stores a missing author color as null", () => {
    const document = apply(
      open(),
      actions.postMessage({
        id: "m1",
        authorId: "bob",
        authorName: "Bob",
        content: "yo",
        createdAt: AT,
      }),
    );
    expect(document.state.global.messages[0].authorColor).toBeNull();
  });

  it("refuses a post before opening, after sealing, when full or duplicate", () => {
    let document = apply(utils.createDocument(), post("m1"));
    expect(lastError(document)).toBe("Open the bucket first.");

    document = apply(open(2), post("m1"), post("m1"));
    expect(lastError(document)).toBe("Message m1 exists.");

    document = apply(document, post("m2"), post("m3"));
    expect(lastError(document)).toBe("The bucket holds 2 messages.");

    document = apply(
      open(),
      actions.sealBucket({ sealedAt: LATER }),
      post("m1"),
    );
    expect(lastError(document)).toBe("The bucket is sealed.");
  });

  it("refuses empty and overlong messages", () => {
    let document = apply(open(), post("m1", "   "));
    expect(lastError(document)).toBe(
      "A message has 1 to 4000 characters, or files.",
    );
    document = apply(document, post("m2", "x".repeat(4001)));
    expect(lastError(document)).toBe(
      "A message has 1 to 4000 characters, or files.",
    );
    expect(document.state.global.messages).toStrictEqual([]);
  });
});

const REF = `attachment://v1:${"ab".repeat(32)}` as const;
function postFiles(id: string, content: string, count = 1): Action {
  return actions.postMessage({
    id,
    authorId: "alice",
    authorName: "Alice",
    content,
    createdAt: AT,
    attachments: Array.from({ length: count }, (_, i) => ({
      id: `${id}-f${i}`,
      file: REF,
      fileName: ` photo-${i}.png `,
      mimeType: "Image/PNG",
      sizeBytes: 2048,
      width: 640,
      height: 480,
    })),
  });
}

describe("Message Bucket v1 files", () => {
  it("posts files, with or without text, and keeps their details", () => {
    const document = apply(
      open(),
      postFiles("m1", "  "),
      postFiles("m2", "look", 2),
    );
    const [first, second] = document.state.global.messages;
    expect(first.content).toBe("");
    expect(first.attachments).toStrictEqual([
      {
        id: "m1-f0",
        file: REF,
        fileName: "photo-0.png",
        mimeType: "image/png",
        sizeBytes: 2048,
        width: 640,
        height: 480,
      },
    ]);
    expect(second.attachments).toHaveLength(2);
  });

  it("refuses too many files and files without a name, type or size", () => {
    let document = apply(open(), postFiles("m1", "x", 11));
    expect(lastError(document)).toBe("A message carries at most 10 files.");
    for (const bad of [
      { fileName: " " },
      { mimeType: "png" },
      { sizeBytes: -1 },
      { sizeBytes: 1.5 },
    ]) {
      document = apply(
        open(),
        actions.postMessage({
          id: "m2",
          authorId: "alice",
          authorName: "Alice",
          content: "x",
          createdAt: AT,
          attachments: [
            {
              id: "f",
              file: REF,
              fileName: "a.txt",
              mimeType: "text/plain",
              sizeBytes: 1,
              ...bad,
            },
          ],
        }),
      );
      expect(lastError(document)).toMatch(/needs a name/);
    }
  });

  it("lets a message with files lose its text, and drops the files on delete", () => {
    let document = apply(
      open(),
      postFiles("m1", "caption"),
      actions.editMessage({ id: "m1", content: " ", editedAt: LATER }),
    );
    expect(lastError(document)).toBeUndefined();
    expect(document.state.global.messages[0].content).toBe("");
    document = apply(
      document,
      actions.deleteMessage({ id: "m1", deletedAt: LATER }),
    );
    expect(document.state.global.messages[0].attachments).toStrictEqual([]);
  });
});

describe("Message Bucket v1 editing and deleting", () => {
  it("edits a message", () => {
    const document = apply(
      open(),
      post("m1"),
      actions.editMessage({ id: "m1", content: " edited ", editedAt: LATER }),
    );
    expect(document.state.global.messages[0]).toMatchObject({
      content: "edited",
      editedAt: LATER,
    });
  });

  it("refuses to edit a missing, deleted or emptied message", () => {
    let document = apply(
      open(),
      actions.editMessage({ id: "nope", content: "x", editedAt: LATER }),
    );
    expect(lastError(document)).toBe("No message has id nope.");
    document = apply(
      document,
      post("m1"),
      actions.editMessage({ id: "m1", content: " ", editedAt: LATER }),
    );
    expect(lastError(document)).toBe("A message has 1 to 4000 characters.");
    document = apply(
      document,
      actions.deleteMessage({ id: "m1", deletedAt: LATER }),
      actions.editMessage({ id: "m1", content: "back", editedAt: LATER }),
    );
    expect(lastError(document)).toBe("Message m1 was deleted.");
  });

  it("deletes a message, clearing its text and reactions", () => {
    let document = apply(
      open(),
      post("m1"),
      actions.addReaction({ messageId: "m1", emoji: "🔥", userId: "bob" }),
      actions.deleteMessage({ id: "m1", deletedAt: LATER }),
    );
    expect(document.state.global.messages[0]).toMatchObject({
      deleted: true,
      content: "",
      reactions: [],
      editedAt: LATER,
    });
    document = apply(
      document,
      actions.deleteMessage({ id: "nope", deletedAt: LATER }),
    );
    expect(lastError(document)).toBe("No message has id nope.");
  });

  it("still edits and deletes in a sealed bucket", () => {
    const document = apply(
      open(),
      post("m1"),
      post("m2"),
      actions.sealBucket({ sealedAt: LATER }),
      actions.editMessage({ id: "m1", content: "fixed", editedAt: LATER }),
      actions.deleteMessage({ id: "m2", deletedAt: LATER }),
    );
    expect(document.state.global.messages.map((m) => m.content)).toStrictEqual([
      "fixed",
      "",
    ]);
  });
});

describe("Message Bucket v1 reactions", () => {
  it("adds reactions once per user and removes them", () => {
    let document = apply(
      open(),
      post("m1"),
      actions.addReaction({ messageId: "m1", emoji: "🔥", userId: "bob" }),
      actions.addReaction({ messageId: "m1", emoji: "🔥", userId: "bob" }),
      actions.addReaction({ messageId: "m1", emoji: "🔥", userId: "carol" }),
      actions.addReaction({ messageId: "m1", emoji: "🚀", userId: "bob" }),
    );
    expect(document.state.global.messages[0].reactions).toStrictEqual([
      { emoji: "🔥", userIds: ["bob", "carol"] },
      { emoji: "🚀", userIds: ["bob"] },
    ]);
    document = apply(
      document,
      actions.removeReaction({ messageId: "m1", emoji: "🔥", userId: "bob" }),
      actions.removeReaction({ messageId: "m1", emoji: "🚀", userId: "bob" }),
      actions.removeReaction({ messageId: "m1", emoji: "👀", userId: "bob" }),
    );
    expect(document.state.global.messages[0].reactions).toStrictEqual([
      { emoji: "🔥", userIds: ["carol"] },
    ]);
  });

  it("refuses reactions on a missing or deleted message", () => {
    let document = apply(
      open(),
      actions.addReaction({ messageId: "nope", emoji: "🔥", userId: "bob" }),
    );
    expect(lastError(document)).toBe("No message has id nope.");
    document = apply(
      document,
      actions.removeReaction({ messageId: "nope", emoji: "🔥", userId: "bob" }),
    );
    expect(lastError(document)).toBe("No message has id nope.");
    document = apply(
      document,
      post("m1"),
      actions.deleteMessage({ id: "m1", deletedAt: LATER }),
      actions.addReaction({ messageId: "m1", emoji: "🔥", userId: "bob" }),
    );
    expect(lastError(document)).toBe("Message m1 was deleted.");
  });
});

describe("Message Bucket v1 sealing", () => {
  it("seals once and keeps the first seal time", () => {
    const document = apply(
      open(),
      actions.sealBucket({ sealedAt: AT }),
      actions.sealBucket({ sealedAt: LATER }),
    );
    expect(document.state.global).toMatchObject({ sealed: true, sealedAt: AT });
  });

  it("refuses to seal an unopened bucket", () => {
    const document = apply(
      utils.createDocument(),
      actions.sealBucket({ sealedAt: AT }),
    );
    expect(lastError(document)).toBe("Open the bucket first.");
  });
});
