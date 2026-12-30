import { describe, expect, it, vi } from "vitest";
import type { ChatEvent, ChatMessage, Pin } from "./api.js";
import { createPinBook, isPinnable, mayPin, namesOf } from "./pins.js";
import type { ServerState } from "./server.js";

const message = (id: string, content = `text of ${id}`) =>
  ({ id, content, deleted: false }) as ChatMessage;
const pin = (messageId: string, minute = 0, whole = false): Pin => ({
  messageId,
  pinnedById: "ann",
  pinnedByName: "Ann",
  pinnedAt: `2026-12-25T10:${String(minute).padStart(2, "0")}:00.000Z`,
  message: whole ? message(messageId) : null,
});
const heard = (kind: ChatEvent["kind"], about?: ChatMessage) =>
  ({ kind, messageId: about?.id ?? "x", message: about ?? null }) as ChatEvent;

/** A server whose answers wait until they are let go. */
function setUp(...pins: Pin[]) {
  const server = { pins: pins as Pin[] | null, down: false };
  const waiting: Array<() => void> = [];
  const ask = vi.fn((withMessages: boolean) => {
    // What it says is from when it was asked.
    const { pins, down } = server;
    return new Promise<Pin[] | null>((resolve, reject) => {
      waiting.push(() => {
        if (down) reject(new Error("down"));
        else
          resolve(
            pins &&
              pins.map((p) => ({
                ...p,
                message: withMessages
                  ? (p.message ?? message(p.messageId))
                  : null,
              })),
          );
      });
    });
  });
  const book = createPinBook(ask);
  const settle = () => new Promise((done) => setTimeout(done, 0));
  const answer = async () => {
    waiting.shift()?.();
    await settle();
  };
  const ids = () => book.now().pins?.map((p) => p.messageId) ?? null;
  return { server, ask, book, answer, ids };
}

describe("what is pinned", () => {
  it("is unknown until the server has said, and on one without pins", async () => {
    const { server, book, answer, ids } = setUp(pin("a"));
    void book.refresh();
    expect(ids()).toBeNull();
    await answer();
    expect(ids()).toEqual(["a"]);
    expect(book.now().byMessage.get("a")?.pinnedByName).toBe("Ann");
    server.pins = null;
    void book.refresh();
    await answer();
    expect(ids()).toBeNull();
    // Nor does it get any there.
    book.put(pin("b"));
    expect(ids()).toBeNull();
  });

  it("comes with the messages only while a list shows them", async () => {
    const { ask, book, answer } = setUp(pin("a"));
    void book.refresh();
    await answer();
    const close = book.list();
    await answer();
    expect(book.now().pins?.[0].message?.content).toBe("text of a");
    close();
    void book.refresh();
    await answer();
    expect(ask.mock.calls).toEqual([[false], [true], [false]]);
    // Known already, it stays for the next time.
    expect(book.now().pins?.[0].message?.content).toBe("text of a");
  });

  it("redraws nothing that didn't change", async () => {
    const { server, book, answer } = setUp(pin("a"), pin("b"));
    void book.refresh();
    await answer();
    const redrawn = vi.fn();
    book.subscribe(redrawn);
    const { pins } = book.now();
    void book.refresh();
    await answer();
    expect(redrawn).not.toHaveBeenCalled();
    server.pins = [pin("c"), pin("a"), pin("b")];
    book.hear(heard("PINS"));
    await answer();
    expect(redrawn).toHaveBeenCalledTimes(1);
    expect(book.now().pins?.slice(1)).toEqual(pins);
    expect(book.now().pins?.[1]).toBe(pins?.[0]);
  });

  it("is asked for once more when something happened meanwhile", async () => {
    const { server, ask, book, answer, ids } = setUp(pin("a"));
    void book.refresh();
    server.pins = [pin("b"), pin("a")];
    book.hear(heard("PINS"));
    book.hear(heard("PINS"));
    await answer();
    // That answer is from before, and isn't shown.
    expect(ids()).toBeNull();
    await answer();
    expect(ids()).toEqual(["b", "a"]);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("follows its messages: a new text, and gone when one is deleted", async () => {
    const { book, answer, ids } = setUp(pin("a"), pin("b"));
    void book.refresh();
    await answer();
    book.list();
    await answer();
    book.hear(heard("MESSAGE_UPDATED", message("a", "new")));
    expect(book.now().pins?.[0].message?.content).toBe("new");
    const before = book.now();
    book.hear(heard("MESSAGE_UPDATED", message("other")));
    book.hear(heard("TYPING"));
    expect(book.now()).toBe(before);
    // Deleted while the list is asked for: the answer is from before.
    void book.refresh();
    book.hear(heard("MESSAGE_DELETED", { ...message("a"), deleted: true }));
    expect(ids()).toEqual(["b"]);
  });

  it("doesn't bring back what was deleted or edited while it asked", async () => {
    const { server, ask, book, answer, ids } = setUp(pin("a"), pin("b"));
    void book.refresh();
    server.pins = [pin("b")];
    book.hear(heard("MESSAGE_DELETED", { ...message("a"), deleted: true }));
    await answer();
    await answer();
    expect(ids()).toEqual(["b"]);
    // The list opens, and its first answer is from before the edit.
    book.list();
    server.pins = [{ ...pin("b"), message: message("b", "new") }];
    book.hear(heard("MESSAGE_UPDATED", message("b", "new")));
    await answer();
    expect(book.now().pins?.[0].message?.content).toBe("new");
    expect(ask).toHaveBeenCalledTimes(3);
  });

  it("shows the first answer, however often a pin is edited meanwhile", async () => {
    const { ask, book, answer } = setUp(pin("a"), pin("b"));
    void book.refresh();
    await answer();
    const texts = () => book.now().pins?.map((p) => p.message?.content);
    const close = book.list();
    book.hear(heard("MESSAGE_UPDATED", message("a", "new")));
    book.hear(heard("MESSAGE_UPDATED", message("a", "newer")));
    await answer();
    expect(texts()).toEqual(["newer", "text of b"]);
    expect(ask).toHaveBeenCalledTimes(2);
    // Also where the list closes before its answer is there.
    void book.refresh();
    close();
    book.hear(heard("MESSAGE_UPDATED", message("a", "newest")));
    await answer();
    expect(texts()).toEqual(["newest", "text of b"]);
    expect(ask).toHaveBeenCalledTimes(3);
  });

  it("shows the new text of a pin that it didn't know as it was edited", async () => {
    const { server, ask, book, answer } = setUp(pin("a"));
    book.list();
    await answer();
    server.pins = [pin("b"), pin("a")];
    book.hear(heard("PINS"));
    book.hear(heard("MESSAGE_UPDATED", message("b", "newer")));
    book.hear(heard("MESSAGE_UPDATED", message("b", "newest")));
    await answer();
    const texts = () => book.now().pins?.map((p) => p.message?.content);
    expect(texts()).toEqual(["newest", "text of a"]);
    expect(ask).toHaveBeenCalledTimes(2);
    // From then on the server knows best.
    server.pins = [{ ...pin("b"), message: message("b", "last") }];
    void book.refresh();
    await answer();
    expect(texts()).toEqual(["last"]);
  });

  it("shows a pin at once, in its place, and takes it back", async () => {
    const { book, answer, ids } = setUp(pin("c", 30), pin("a", 10));
    void book.refresh();
    await answer();
    book.put(pin("d", 40));
    book.put(pin("d", 41));
    expect(ids()).toEqual(["d", "c", "a"]);
    book.drop("c");
    book.drop("c");
    expect(ids()).toEqual(["d", "a"]);
    // Refused: back where it was.
    book.put(pin("c", 30));
    book.put(pin("z", 1));
    expect(ids()).toEqual(["d", "c", "a", "z"]);
  });

  it("stays while the server can't be reached, and says so", async () => {
    const { server, book, answer, ids } = setUp(pin("a"));
    void book.refresh();
    await answer();
    server.down = true;
    void book.refresh();
    await answer();
    expect([ids(), book.now().failed]).toEqual([["a"], true]);
    server.down = false;
    void book.refresh();
    await answer();
    expect([ids(), book.now().failed]).toEqual([["a"], false]);
  });
});

it("may be pinned by who manages messages, and by all in a conversation", () => {
  const role = (id: string, permissions: string[]) => ({ id, permissions });
  const member = (id: string, ...roleIds: string[]) => ({ id, roleIds });
  const state = {
    roles: [
      role("everyone", ["SEND_MESSAGES"]),
      role("mod", ["MANAGE_MESSAGES"]),
      role("builder", ["MANAGE_CHANNELS"]),
      role("admin", ["ADMINISTRATOR"]),
    ],
    members: [
      member("ann", "mod"),
      member("bob"),
      member("cat", "builder"),
      member("dan", "admin"),
    ],
  } as unknown as ServerState;
  const who = (isTalk: boolean) =>
    ["ann", "bob", "cat", "dan", "eve"].filter((id) =>
      mayPin(state, id, isTalk),
    );
  expect(who(false)).toEqual(["ann", "dan"]);
  expect(who(true)).toEqual(["ann", "bob", "cat", "dan"]);
});

it("can be any message that is there, but not what a call left", () => {
  expect(isPinnable(message("a"))).toBe(true);
  expect(isPinnable(message("call-1"))).toBe(false);
  expect(isPinnable({ ...message("a"), deleted: true })).toBe(false);
  expect(isPinnable({ ...message("a"), pending: true })).toBe(false);
  expect(isPinnable({ ...message("a"), failed: true })).toBe(false);
});

it("names a few files, and counts the rest", () => {
  const files = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ fileName: `${i}.pdf` }));
  expect(namesOf(files(1))).toBe("0.pdf");
  expect(namesOf(files(4))).toBe("0.pdf, 1.pdf, 2.pdf, 3.pdf");
  expect(namesOf(files(5))).toBe("0.pdf, 1.pdf, 2.pdf and 2 more");
});
