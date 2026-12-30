import { describe, expect, it } from "vitest";
import { ChatServerV2 } from "../../index.js";

const { actions, reducer, utils } = ChatServerV2;

type Doc = ReturnType<typeof utils.createDocument>;
type Action = Parameters<typeof reducer>[1];

function apply(document: Doc, ...list: Action[]): Doc {
  return list.reduce((doc, action) => reducer(doc, action), document);
}

function lastError(document: Doc): string | undefined {
  return document.operations.global.at(-1)?.error;
}

function withCategory(): Doc {
  return apply(
    utils.createDocument(),
    actions.addCategory({ id: "cat-1", name: " Text Channels " }),
  );
}

describe("Chat Server v1 categories", () => {
  it("adds, renames and removes a category", () => {
    let document = withCategory();
    expect(document.state.global.categories).toStrictEqual([
      { id: "cat-1", name: "Text Channels" },
    ]);
    document = apply(
      document,
      actions.renameCategory({ id: "cat-1", name: "Chat" }),
    );
    expect(document.state.global.categories[0].name).toBe("Chat");
    document = apply(
      document,
      actions.addChannel({
        id: "ch-1",
        name: "general",
        kind: "TEXT",
        categoryId: "cat-1",
      }),
      actions.removeCategory({ id: "cat-1" }),
    );
    expect(document.state.global.categories).toStrictEqual([]);
    expect(document.state.global.channels[0].categoryId).toBeNull();
  });

  it("refuses a duplicate id and a blank name", () => {
    let document = apply(
      withCategory(),
      actions.addCategory({ id: "cat-1", name: "Again" }),
    );
    expect(lastError(document)).toBe("Category cat-1 exists.");
    document = apply(document, actions.addCategory({ id: "cat-2", name: " " }));
    expect(lastError(document)).toBe(
      "A category needs a name of at most 100 characters.",
    );
    document = apply(
      document,
      actions.renameCategory({ id: "cat-1", name: "" }),
    );
    expect(lastError(document)).toBe(
      "A category needs a name of at most 100 characters.",
    );
  });

  it("refuses to rename or remove a missing category", () => {
    let document = apply(
      utils.createDocument(),
      actions.renameCategory({ id: "nope", name: "X" }),
    );
    expect(lastError(document)).toBe("No category has id nope.");
    document = apply(document, actions.removeCategory({ id: "nope" }));
    expect(lastError(document)).toBe("No category has id nope.");
  });
});

describe("Chat Server v1 channels", () => {
  it("adds text and voice channels in order", () => {
    const document = apply(
      withCategory(),
      actions.addChannel({
        id: "ch-1",
        name: " general ",
        kind: "TEXT",
        categoryId: "cat-1",
        topic: "  Say hi  ",
      }),
      actions.addChannel({ id: "ch-2", name: "Lounge", kind: "VOICE" }),
    );
    expect(document.state.global.channels).toStrictEqual([
      {
        id: "ch-1",
        name: "general",
        kind: "TEXT",
        categoryId: "cat-1",
        topic: "Say hi",
        private: false,
        access: [],
      },
      {
        id: "ch-2",
        name: "Lounge",
        kind: "VOICE",
        categoryId: null,
        topic: null,
        private: false,
        access: [],
      },
    ]);
  });

  it("refuses a duplicate id, a blank name and a missing category", () => {
    let document = apply(
      withCategory(),
      actions.addChannel({ id: "ch-1", name: "general", kind: "TEXT" }),
      actions.addChannel({ id: "ch-1", name: "again", kind: "TEXT" }),
    );
    expect(lastError(document)).toBe("Channel ch-1 exists.");
    document = apply(
      document,
      actions.addChannel({ id: "ch-2", name: " ", kind: "TEXT" }),
    );
    expect(lastError(document)).toBe(
      "A channel needs a name of at most 100 characters.",
    );
    document = apply(
      document,
      actions.addChannel({
        id: "ch-3",
        name: "x",
        kind: "TEXT",
        categoryId: "nope",
      }),
    );
    expect(lastError(document)).toBe("No category has id nope.");
    expect(document.state.global.channels).toHaveLength(1);
  });

  it("says how long a name may be", () => {
    const document = apply(
      utils.createDocument(),
      actions.addChannel({ id: "ch-1", name: "x".repeat(101), kind: "TEXT" }),
    );
    expect(lastError(document)).toMatch(/at most 100 characters/);
  });

  it("updates a channel's name, topic and category", () => {
    let document = apply(
      withCategory(),
      actions.addChannel({
        id: "ch-1",
        name: "general",
        kind: "TEXT",
        topic: "Old",
      }),
      actions.updateChannel({
        id: "ch-1",
        name: "lobby",
        topic: "New",
        categoryId: "cat-1",
      }),
    );
    expect(document.state.global.channels[0]).toMatchObject({
      name: "lobby",
      topic: "New",
      categoryId: "cat-1",
    });
    document = apply(
      document,
      actions.updateChannel({ id: "ch-1", topic: "  " }),
    );
    expect(document.state.global.channels[0].topic).toBeNull();
    expect(document.state.global.channels[0].name).toBe("lobby");
  });

  it("refuses to update a missing channel, with a blank name or a missing category", () => {
    let document = apply(
      withCategory(),
      actions.updateChannel({ id: "nope", name: "x" }),
    );
    expect(lastError(document)).toBe("No channel has id nope.");
    document = apply(
      document,
      actions.addChannel({ id: "ch-1", name: "general", kind: "TEXT" }),
      actions.updateChannel({ id: "ch-1", name: " " }),
    );
    expect(lastError(document)).toBe(
      "A channel needs a name of at most 100 characters.",
    );
    document = apply(
      document,
      actions.updateChannel({ id: "ch-1", categoryId: "nope" }),
    );
    expect(lastError(document)).toBe("No category has id nope.");
  });

  it("removes a channel and refuses a missing one", () => {
    let document = apply(
      utils.createDocument(),
      actions.addChannel({ id: "ch-1", name: "general", kind: "TEXT" }),
      actions.removeChannel({ id: "ch-1" }),
    );
    expect(document.state.global.channels).toStrictEqual([]);
    document = apply(document, actions.removeChannel({ id: "ch-1" }));
    expect(lastError(document)).toBe("No channel has id ch-1.");
  });
});
