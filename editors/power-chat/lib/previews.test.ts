import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatMessage, LinkPreview, MessageLinks } from "./api.js";
import {
  createPreviews,
  playerUrl,
  previewName,
  previewsFor,
  showsLinks,
  UNDO_MS,
  xPostHeight,
} from "./previews.js";

const A = "https://a.example";
const B = "https://b.example";
const C = "https://c.example";
const preview = (link: string, message: ChatMessage | null = null) =>
  ({ link, message }) as LinkPreview;
const answer = (
  messageId: string,
  links: string[],
  pending = false,
): MessageLinks => ({
  messageId,
  pending,
  previews: links.map((link) => preview(link)),
});

/** The server tells that a preview of message "1" was closed or put back. */
const CLOSED_SOMEWHERE = {
  kind: "PREVIEWS",
  messageId: "1",
  message: null,
} as const;
const edited = (message: ChatMessage) => ({
  kind: "MESSAGE_UPDATED" as const,
  messageId: message.id,
  message,
});

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const soon = () => vi.advanceTimersByTimeAsync(100);

describe("previews", () => {
  it("are asked for together, the newest message first, and once", async () => {
    const ask = vi.fn((ids: string[]) =>
      Promise.resolve(ids.map((id) => answer(id, [A]))),
    );
    const previews = createPreviews(ask);
    const listener = vi.fn();
    previews.subscribe(listener);
    for (const id of ["1", "2", "3", "2"]) previews.show(id, A);
    expect(previews.of("1")).toEqual([]);
    await soon();
    previews.show("1", A);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(ask.mock.calls).toEqual([[["3", "2", "1"]]]);
    expect(previews.of("1")).toEqual([preview(A)]);
    expect(previews.of("1")).toBe(previews.of("1"));
    expect(previews.of("other")).toBe(previews.of("another"));
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("that take longer show up later, as far as they are there", async () => {
    const answers = [
      [answer("1", [A], true)],
      [answer("1", [A], true)],
      [answer("1", [A, B])],
    ];
    const ask = vi.fn(() => Promise.resolve(answers.shift() ?? []));
    const previews = createPreviews(ask);
    previews.show("1", `${A} ${B}`);
    await soon();
    expect(previews.of("1")).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(previews.of("1")).toHaveLength(2);
    expect(ask).toHaveBeenCalledTimes(3);
  });

  it("aren't asked for without end", async () => {
    const ask = vi.fn(() => Promise.resolve([answer("1", [], true)]));
    const previews = createPreviews(ask);
    previews.show("1", A);
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(ask).toHaveBeenCalledTimes(5);
  });

  it("are asked for again after a failure, when they are next drawn", async () => {
    let down = true;
    const ask = vi.fn((ids: string[]) =>
      down
        ? Promise.reject(new Error("offline"))
        : Promise.resolve(ids.map((id) => answer(id, [A]))),
    );
    const previews = createPreviews(ask);
    const hide = previews.show("1", A);
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(ask).toHaveBeenCalledTimes(5);
    down = false;
    hide();
    previews.show("1", A);
    await soon();
    expect(previews.of("1")).toHaveLength(1);
  });

  it("stay away from a server that has none", async () => {
    const ask = vi.fn(() => Promise.resolve(null));
    const previews = createPreviews(ask);
    previews.show("1", A);
    await soon();
    previews.show("2", A);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["after a break", true],
    ["as a chat opens", false],
  ])(
    "are asked for anew %s: the server may be a newer one",
    async (_, afterBreak) => {
      let isOld = true;
      const ask = vi.fn((ids: string[]) =>
        Promise.resolve(isOld ? null : ids.map((id) => answer(id, [A]))),
      );
      const previews = createPreviews(ask);
      previews.show("1", A);
      await soon();
      // Drawn once it was known that the server has none.
      previews.show("2", A);
      await soon();
      expect(ask).toHaveBeenCalledTimes(1);
      isOld = false;
      previews.catchUp(afterBreak);
      await soon();
      expect(previews.of("1")).toEqual([preview(A)]);
      expect(previews.of("2")).toEqual([preview(A)]);
    },
  );

  it("follow an edit, and keep what it didn't touch", async () => {
    const slow: Array<(a: MessageLinks[]) => void> = [];
    const ask = vi.fn(
      () => new Promise<MessageLinks[]>((done) => slow.push(done)),
    );
    const previews = createPreviews(ask);
    previews.show("1", `${A} ${B}`);
    await soon();
    slow[0]([answer("1", [A, B])]);
    await vi.advanceTimersByTimeAsync(0);
    previews.show("1", `only ${B}`);
    expect(previews.of("1")).toEqual([preview(B)]);
    await soon();
    previews.show("1", "nothing");
    expect(previews.of("1")).toEqual([]);
    // What was asked before the second edit comes too late.
    slow[1]([answer("1", [B])]);
    await vi.advanceTimersByTimeAsync(0);
    expect(previews.of("1")).toEqual([]);
    // And it is asked for as it is now.
    await soon();
    expect(ask).toHaveBeenCalledTimes(3);
  });

  it("of messages change and go with them", async () => {
    const message = { id: "m", content: "first" } as ChatMessage;
    const previews = createPreviews(() =>
      Promise.resolve([
        { messageId: "1", pending: false, previews: [preview(A, message)] },
      ]),
    );
    previews.show("1", A);
    await soon();
    previews.hear(edited({ ...message, content: "second" }));
    expect(previews.of("1")[0].message?.content).toBe("second");
    previews.hear(edited({ ...message, id: "other", deleted: true }));
    expect(previews.of("1")).toHaveLength(1);
    previews.hear(edited({ ...message, deleted: true }));
    expect(previews.of("1")).toEqual([]);
  });

  it("show with the answer that is on its way when the live stream connects", async () => {
    const answers: Array<(links: MessageLinks[]) => void> = [];
    const ask = vi.fn(
      () => new Promise<MessageLinks[]>((done) => answers.push(done)),
    );
    const previews = createPreviews(ask);
    previews.show("1", `${A} ${B}`);
    await soon();
    previews.catchUp();
    answers[0]([answer("1", [A, B])]);
    await vi.advanceTimersByTimeAsync(0);
    expect(previews.of("1")).toHaveLength(2);
    // One may have been closed before the stream was up: asked once more.
    await soon();
    expect(ask).toHaveBeenCalledTimes(2);
    answers[1]([answer("1", [B])]);
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(previews.of("1").map(({ link }) => link)).toEqual([B]);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("stay kept while they are on screen, however many come after", async () => {
    const previews = createPreviews((ids) =>
      Promise.resolve(ids.map((id) => answer(id, [A]))),
    );
    previews.show("on screen", A);
    previews.show("scrolled away", A)();
    await soon();
    for (let i = 0; i < 3000; i++) previews.show(`later ${i}`, A)();
    await soon();
    expect(previews.of("on screen")).toHaveLength(1);
    expect(previews.of("scrolled away")).toHaveLength(0);
  });

  it("show only for a message that stands there with its links", () => {
    const message = { id: "1", content: `See ${A}`, deleted: false };
    expect(showsLinks(message)).toBe(true);
    expect(showsLinks({ ...message, deleted: true })).toBe(false);
    expect(showsLinks({ ...message, pending: true })).toBe(false);
    expect(showsLinks({ ...message, failed: true })).toBe(false);
    expect(showsLinks({ ...message, content: "See it" })).toBe(false);
    // What a bot links to may be made up.
    expect(showsLinks({ ...message, authorId: "bot:1" })).toBe(false);
  });

  it("have a name that can be read out", () => {
    const nameOf = (id: string, name: string) => (id === "f" ? "Frank" : name);
    const name = (some: Partial<LinkPreview>) =>
      previewName({ link: `${A}/?a=1&b=2`, ...some } as LinkPreview, nameOf);
    const message = { authorId: "f", authorName: "f…1" } as ChatMessage;
    expect(name({ message })).toBe("the message from Frank");
    expect(name({ title: "Hills", site: "A" })).toBe("Hills");
    expect(name({ author: "Ann (@ann)", site: "X" })).toBe(
      "the post from Ann (@ann)",
    );
    expect(name({ site: "a.example" })).toBe("a.example");
    expect(name({})).toBe(`${A}/?a=1&b=2`);
  });

  it("are one person's, on one Switchboard", () => {
    const ask = () => Promise.resolve([]);
    const change = () => Promise.resolve(true);
    const mine = previewsFor("here", "ann", ask, change);
    expect(previewsFor("here", "ann", ask, change)).toBe(mine);
    expect(previewsFor("here", "bob", ask, change)).not.toBe(mine);
    expect(previewsFor("there", "ann", ask, change)).not.toBe(mine);
  });
});

/**
 * A server that keeps what is closed, and a window that shows message "1"
 * with these links. `events` are what the server tells of changes; a window
 * hears them when the test hands them over.
 */
async function setUp(links: string[] = [A, B]) {
  const server = {
    closed: new Set<string>(),
    /** No request gets through. */
    offline: false,
    /** Changes arrive, but their answers get lost. */
    lossy: false,
    /** What it says instead of doing it. */
    refuses: null as { code?: string; message: string } | null,
    /** From before previews could be closed. */
    old: false,
    events: 0,
  };
  const ask = vi.fn((ids: string[]) =>
    server.offline
      ? Promise.reject(new Error("offline"))
      : Promise.resolve(
          ids.map((id) =>
            answer(
              id,
              links.filter((link) => !server.closed.has(link)),
            ),
          ),
        ),
  );
  const change = vi.fn<
    (id: string, link: string, closed: boolean) => Promise<boolean | null>
  >((_id, link, closed) => {
    if (server.offline) return Promise.reject(new Error("offline"));
    if (server.old) return Promise.resolve(null);
    if (server.refuses) {
      const { code, message } = server.refuses;
      return Promise.reject(Object.assign(new Error(message), { code }));
    }
    const changed = server.closed.has(link) !== closed;
    if (closed) server.closed.add(link);
    else server.closed.delete(link);
    if (changed) server.events++;
    return server.lossy
      ? Promise.reject(new Error("no answer"))
      : Promise.resolve(changed);
  });
  const can = { close: true };
  const previews = createPreviews(ask, change, can);
  const hide = previews.show("1", links.join(" "));
  await soon();
  return {
    server,
    ask,
    change,
    can,
    previews,
    /** Scrolls it away, or leaves its chat. */
    hide,
    shown: () => previews.of("1").map(({ link }) => link),
    note: (as: Partial<ChatMessage> = {}) =>
      previews.noteOf({
        id: "1",
        content: links.join(" "),
        ...as,
      } as ChatMessage),
  };
}

describe("closing a preview", () => {
  it("takes it away at once, and Undo puts it back at once, where it was", async () => {
    const { ask, change, previews, shown, note } = await setUp([A, B, C]);
    const told = vi.fn();
    previews.subscribe(told);
    previews.close("1", B);
    // Before the server has said a word.
    expect(shown()).toEqual([A, C]);
    expect(note()).toEqual({ link: B, state: "closed", offers: "undo" });
    expect(told).toHaveBeenCalledTimes(1);
    await soon();
    previews.follow("1");
    expect(shown()).toEqual([A, B, C]);
    expect(note()).toBeNull();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(change.mock.calls).toEqual([
      ["1", B, true],
      ["1", B, false],
    ]);
    // The server wasn't asked what is there, for any of it.
    expect(ask).toHaveBeenCalledTimes(1);
    expect(shown()).toEqual([A, B, C]);
  });

  it("puts the first and the last back in their places too", async () => {
    const { previews, shown } = await setUp([A, B, C]);
    for (const link of [A, C]) {
      previews.close("1", link);
      await soon();
      previews.follow("1");
      expect(shown()).toEqual([A, B, C]);
      await soon();
    }
  });

  it("offline, says that it didn't work and shows it again without the server", async () => {
    const { server, ask, previews, shown, note } = await setUp();
    server.offline = true;
    previews.close("1", A);
    expect(shown()).toEqual([B]);
    await vi.advanceTimersByTimeAsync(0);
    // At once: nothing was asked, and nothing could have been.
    expect(shown()).toEqual([A, B]);
    expect(note()).toEqual({ link: A, state: "failed", offers: "retry" });
    expect(ask).toHaveBeenCalledTimes(1);
    // Nor does the other one go, however long the connection is gone.
    previews.catchUp();
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(shown()).toEqual([A, B]);
    expect(ask).toHaveBeenCalledTimes(6);
    // Back online, it is asked for again.
    server.offline = false;
    previews.catchUp();
    await soon();
    expect(ask).toHaveBeenCalledTimes(7);
    expect(shown()).toEqual([A, B]);
  });

  it("closes it once more when the answer was lost, whether or not it arrived", async () => {
    const { server, change, previews, shown, note } = await setUp();
    server.lossy = true;
    previews.close("1", A);
    await vi.advanceTimersByTimeAsync(0);
    expect(shown()).toEqual([A, B]);
    expect(note()).toEqual({ link: A, state: "failed", offers: "retry" });
    expect(server.closed.has(A)).toBe(true);
    // It shows, so there is nothing to undo; trying again makes sure of it.
    server.lossy = false;
    previews.follow("1");
    await soon();
    expect(change).toHaveBeenLastCalledWith("1", A, true);
    expect(server.closed.has(A)).toBe(true);
    expect(shown()).toEqual([B]);
    expect(note()).toEqual({ link: A, state: "closed", offers: "undo" });
  });

  it("says so when a close that seemed to fail has arrived after all", async () => {
    const { server, previews, shown, note } = await setUp();
    server.lossy = true;
    previews.close("1", A);
    await vi.advanceTimersByTimeAsync(0);
    expect(note()?.state).toBe("failed");
    // Its event comes, and the server is asked what holds.
    previews.hear(CLOSED_SOMEWHERE);
    await soon();
    expect(shown()).toEqual([B]);
    expect(note()).toEqual({ link: A, state: "closed", offers: "undo" });
    server.lossy = false;
    previews.follow("1");
    expect(shown()).toEqual([A, B]);
    await soon();
    expect(server.closed.size).toBe(0);
  });

  it("closes it again when putting it back didn't work, and Undo can be tried again", async () => {
    const { server, previews, shown, note } = await setUp();
    previews.close("1", A);
    await soon();
    server.offline = true;
    previews.follow("1");
    expect(shown()).toEqual([A, B]);
    await vi.advanceTimersByTimeAsync(0);
    expect(shown()).toEqual([B]);
    expect(note()).toEqual({ link: A, state: "failed", offers: "undo" });
    server.offline = false;
    previews.follow("1");
    await soon();
    expect(shown()).toEqual([A, B]);
    expect(server.closed.size).toBe(0);
  });

  it("leaves a later close its Undo when an earlier one fails", async () => {
    const { server, change, previews, shown, note } = await setUp([A, B, C]);
    const fail: Array<() => void> = [];
    change.mockImplementationOnce(
      () =>
        new Promise((_done, reject) =>
          fail.push(() => reject(new Error("timeout"))),
        ),
    );
    previews.close("1", A);
    previews.close("1", B);
    expect(shown()).toEqual([C]);
    await vi.advanceTimersByTimeAsync(0);
    // The first comes to nothing only now.
    fail[0]();
    await soon();
    // It is back, and the note is still about the second, with its Undo.
    expect(shown()).toEqual([A, C]);
    expect(note()).toEqual({ link: B, state: "closed", offers: "undo" });
    expect(server.closed).toEqual(new Set([B]));
    previews.follow("1");
    await soon();
    expect(shown()).toEqual([A, B, C]);
    expect(server.closed.size).toBe(0);
  });

  it("shows it again when neither the close nor its quick Undo got through", async () => {
    const { server, previews, shown, note } = await setUp();
    server.offline = true;
    previews.close("1", A);
    previews.follow("1");
    await soon();
    expect(shown()).toEqual([A, B]);
    // It is as they wanted it: there is nothing to say.
    expect(note()).toBeNull();
    // Also when another one was closed since, which has the note then.
    previews.close("1", A);
    previews.follow("1");
    previews.close("1", B);
    await soon();
    expect(shown()).toEqual([A, B]);
    expect(note()).toEqual({ link: B, state: "failed", offers: "retry" });
  });

  it("asks what holds when a close and its quick Undo both seemed to fail", async () => {
    const { server, change, previews, shown, note } = await setUp();
    const lost = () => Promise.reject(new Error("no answer"));
    // The close arrives and only its answer is lost. The Undo never arrives.
    change.mockImplementationOnce((_id, link) => {
      server.closed.add(link);
      return lost();
    });
    change.mockImplementationOnce(lost);
    previews.close("1", A);
    previews.follow("1");
    await soon();
    expect(shown()).toEqual([B]);
    expect(note()).toEqual({ link: A, state: "closed", offers: "undo" });
    previews.follow("1");
    await soon();
    expect(shown()).toEqual([A, B]);
    expect(server.closed.size).toBe(0);
    expect(note()).toBeNull();
    // Neither arrives: it shows as they wanted it, with nothing to say.
    change.mockImplementationOnce(lost).mockImplementationOnce(lost);
    previews.close("1", A);
    previews.follow("1");
    await soon();
    expect(shown()).toEqual([A, B]);
    expect(note()).toBeNull();
    // Nor is there after a close that the server refused: it did nothing.
    server.refuses = { code: "TOO_MANY_PREVIEWS", message: "Too many." };
    previews.close("1", A);
    previews.follow("1");
    await vi.advanceTimersByTimeAsync(0);
    expect(shown()).toEqual([A, B]);
    expect(note()).toBeNull();
  });

  it("offers Undo once it turns out to be closed, however long that takes", async () => {
    const { server, ask, change, previews, shown, note } = await setUp();
    change.mockImplementationOnce((_id, link) => {
      server.closed.add(link);
      server.offline = true;
      return Promise.reject(new Error("no answer"));
    });
    previews.close("1", A);
    previews.follow("1");
    await vi.advanceTimersByTimeAsync(10 * UNDO_MS);
    expect(shown()).toEqual([A, B]);
    expect(note()).toBeNull();
    server.offline = false;
    // Not all of them are there yet, which says nothing about this one.
    ask.mockResolvedValueOnce([{ ...answer("1", [B]), pending: true }]);
    previews.catchUp();
    await soon();
    expect(note()).toBeNull();
    await vi.advanceTimersByTimeAsync(1500);
    await soon();
    expect(shown()).toEqual([B]);
    expect(note()).toEqual({ link: A, state: "closed", offers: "undo" });
    // An Undo that fails now leaves it closed, and can be tried again.
    server.offline = true;
    previews.follow("1");
    await soon();
    expect(shown()).toEqual([B]);
    expect(note()).toEqual({ link: A, state: "failed", offers: "undo" });
    server.offline = false;
    previews.follow("1");
    await soon();
    expect(shown()).toEqual([A, B]);
    expect(server.closed.size).toBe(0);
    expect(note()).toBeNull();
  });

  it("isn't said of a link that was edited away before the server was asked", async () => {
    const { server, previews, note } = await setUp();
    server.offline = true;
    previews.close("1", A);
    previews.follow("1");
    await soon();
    server.offline = false;
    server.closed.add(A);
    previews.show("1", B);
    await soon();
    expect(note({ content: B })).toBeNull();
  });

  it("is sent in the order of the clicks, a quick Undo after its close", async () => {
    const { server, change, previews, shown } = await setUp();
    previews.close("1", A);
    previews.follow("1");
    previews.close("1", B);
    await soon();
    expect(change.mock.calls.map(([, link, closed]) => [link, closed])).toEqual(
      [
        [A, true],
        [A, false],
        [B, true],
      ],
    );
    expect(shown()).toEqual([A]);
    expect(server.closed).toEqual(new Set([B]));
  });

  it("shows what the server says when it refuses", async () => {
    const { server, previews, shown, note } = await setUp();
    const many = "That's a lot of previews in a minute.";
    server.refuses = { code: "TOO_MANY_PREVIEWS", message: many };
    previews.close("1", A);
    await soon();
    // Nothing was closed, so there is nothing to undo.
    expect(shown()).toEqual([A, B]);
    expect(note()).toEqual({
      link: A,
      state: "refused",
      said: many,
      offers: null,
    });
    // What isn't written for people isn't shown to them.
    server.refuses = { message: "relation closed_previews does not exist" };
    previews.close("1", A);
    await soon();
    expect(note()).toEqual({ link: A, state: "failed", offers: "retry" });
    // Putting one back that was refused for now can be tried again.
    server.refuses = null;
    previews.close("1", B);
    await soon();
    server.refuses = { code: "TOO_MANY_PREVIEWS", message: many };
    previews.follow("1");
    await soon();
    expect(shown()).toEqual([A]);
    expect(note()).toMatchObject({
      state: "refused",
      said: many,
      offers: "undo",
    });
  });

  it("goes to the server only after the one before was answered", async () => {
    const { change, previews } = await setUp();
    let answered = (_: boolean) => undefined as void;
    change.mockImplementationOnce(
      () => new Promise((done) => (answered = done)),
    );
    previews.close("1", A);
    previews.follow("1");
    await soon();
    // Sent together, they could arrive the other way round.
    expect(change).toHaveBeenCalledTimes(1);
    answered(true);
    await soon();
    expect(change).toHaveBeenLastCalledWith("1", A, false);
  });

  it("says nothing more once its message is deleted, or the link edited away", async () => {
    const { previews, note } = await setUp();
    previews.close("1", A);
    expect(note()).not.toBeNull();
    expect(note({ deleted: true })).toBeNull();
    expect(note({ content: "no link any more" })).toBeNull();
  });

  it("says nothing more once the message that it led to is deleted", async () => {
    const message = { id: "m", content: "first" } as ChatMessage;
    const previews = createPreviews(
      () =>
        Promise.resolve([
          { messageId: "1", pending: false, previews: [preview(A, message)] },
        ]),
      () => Promise.resolve(true),
    );
    previews.show("1", A);
    await soon();
    previews.close("1", A);
    const here = { id: "1", content: A } as ChatMessage;
    expect(previews.noteOf(here)?.offers).toBe("undo");
    previews.hear(edited({ ...message, deleted: true }));
    expect(previews.noteOf(here)).toBeNull();
    previews.follow("1");
    expect(previews.of("1")).toEqual([]);
  });

  it("is no longer said once another window put it back", async () => {
    const { server, previews, shown, note } = await setUp();
    previews.close("1", A);
    await soon();
    previews.hear(CLOSED_SOMEWHERE); // This window's own.
    server.closed.clear();
    previews.hear(CLOSED_SOMEWHERE);
    await soon();
    expect(shown()).toEqual([A, B]);
    expect(note()).toBeNull();
  });

  it("can be tried anew after a break, when the Switchboard may be a newer one", async () => {
    const { server, previews, shown } = await setUp();
    server.old = true;
    previews.close("1", A);
    await soon();
    // Another chat opens: nothing says that anything changed.
    previews.catchUp();
    expect(previews.closable()).toBe(false);
    server.old = false;
    previews.catchUp(true);
    expect(previews.closable()).toBe(true);
    previews.close("1", A);
    await soon();
    expect(shown()).toEqual([B]);
  });

  it("can't be done on a Switchboard from before, which is found out once", async () => {
    const { server, change, can, previews, shown, note } = await setUp();
    server.old = true;
    expect(previews.closable()).toBe(true);
    previews.close("1", A);
    expect(shown()).toEqual([B]);
    await soon();
    // It is back, and there is nothing more to click.
    expect(shown()).toEqual([A, B]);
    expect(note()).toEqual({ link: A, state: "unable", offers: null });
    expect(previews.closable()).toBe(false);
    previews.close("1", B);
    await soon();
    expect(change).toHaveBeenCalledTimes(1);
    expect(shown()).toEqual([A, B]);
    // Nor for anyone else who looks at that Switchboard in this window.
    expect(
      createPreviews(() => Promise.resolve([]), change, can).closable(),
    ).toBe(false);
  });

  it("is remembered per Switchboard", async () => {
    const ask = (ids: string[]) =>
      Promise.resolve(ids.map((id) => answer(id, [A])));
    const old = previewsFor("old", "ann", ask, () => Promise.resolve(null));
    old.show("1", A);
    await soon();
    old.close("1", A);
    await soon();
    const able = () => Promise.resolve(true);
    expect(previewsFor("old", "bob", ask, able).closable()).toBe(false);
    expect(previewsFor("new", "bob", ask, able).closable()).toBe(true);
  });

  it("is said for a while, and for as long as someone is at the note", async () => {
    const { previews, note } = await setUp();
    previews.close("1", A);
    await vi.advanceTimersByTimeAsync(UNDO_MS - 1);
    expect(note()).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(note()).toBeNull();
    // Pointed at, or with the focus on Undo, it stays.
    previews.close("1", B);
    previews.hold("1", true);
    await vi.advanceTimersByTimeAsync(10 * UNDO_MS);
    expect(note()).toEqual({ link: B, state: "closed", offers: "undo" });
    previews.hold("1", false);
    await vi.advanceTimersByTimeAsync(UNDO_MS - 1);
    expect(note()).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(note()).toBeNull();
    // Then there is no way back.
    previews.follow("1");
    await soon();
    expect(previews.of("1")).toEqual([]);
  });
});

describe("what others close", () => {
  it("is asked for when the server tells of it, but not what this window closed itself", async () => {
    const { server, ask, previews, shown } = await setUp();
    previews.close("1", A);
    await soon();
    // Its own event comes back over the stream.
    expect(server.events).toBe(1);
    previews.hear(CLOSED_SOMEWHERE);
    await soon();
    expect(ask).toHaveBeenCalledTimes(1);
    // The author takes the other one away for everyone.
    server.closed.add(B);
    previews.hear(CLOSED_SOMEWHERE);
    await soon();
    expect(ask).toHaveBeenCalledTimes(2);
    expect(shown()).toEqual([]);
  });

  it("is asked for also when its event comes before the answer to one's own change", async () => {
    const { server, ask, change, previews, shown } = await setUp();
    const answers: Array<() => void> = [];
    change.mockImplementationOnce((_id, link) => {
      server.closed.add(link);
      return new Promise((done) => answers.push(() => done(true)));
    });
    previews.close("1", A);
    await soon();
    // One event is this window's own. The second is someone else's.
    previews.hear(CLOSED_SOMEWHERE);
    server.closed.add(B);
    previews.hear(CLOSED_SOMEWHERE);
    await soon();
    expect(ask).toHaveBeenCalledTimes(2);
    answers[0]();
    await soon();
    expect(shown()).toEqual([]);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("isn't asked for when a close's event comes after its answer, with Undo under way", async () => {
    const { server, ask, change, previews, shown } = await setUp();
    previews.close("1", A);
    await soon();
    expect(server.events).toBe(1);
    // The answer to the close came first. Undo reaches the server before
    // the close's event reaches this window.
    const answers: Array<() => void> = [];
    change.mockImplementationOnce((_id, link) => {
      server.closed.delete(link);
      return new Promise((done) => answers.push(() => done(true)));
    });
    previews.follow("1");
    await soon();
    expect(change).toHaveBeenCalledTimes(2);
    previews.hear(CLOSED_SOMEWHERE);
    await soon();
    // And Undo's own event, before its answer or after it.
    previews.hear(CLOSED_SOMEWHERE);
    await soon();
    answers[0]();
    await soon();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(shown()).toEqual([A, B]);
    // Both were this window's own. The next one is someone else's.
    server.closed.add(B);
    previews.hear(CLOSED_SOMEWHERE);
    await soon();
    expect(ask).toHaveBeenCalledTimes(2);
    expect(shown()).toEqual([A]);
  });

  it("takes an event for someone else's once its own have all come", async () => {
    const { server, ask, change, previews, shown } = await setUp();
    previews.close("1", A);
    await soon();
    const answers: Array<() => void> = [];
    change.mockImplementationOnce((_id, link) => {
      server.closed.delete(link);
      return new Promise((done) => answers.push(() => done(true)));
    });
    previews.follow("1");
    await soon();
    previews.hear(CLOSED_SOMEWHERE);
    previews.hear(CLOSED_SOMEWHERE);
    // A third, while Undo's answer is still under way: two were its own.
    server.closed.add(B);
    previews.hear(CLOSED_SOMEWHERE);
    await soon();
    expect(ask).toHaveBeenCalledTimes(2);
    answers[0]();
    await soon();
    expect(shown()).toEqual([A]);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("isn't taken for one's own when one's own changed nothing", async () => {
    const { server, ask, change, previews, shown } = await setUp();
    // Closed on another device a moment ago: this window doesn't know yet.
    server.closed.add(A);
    server.closed.add(B);
    const answers: Array<() => void> = [];
    change.mockImplementationOnce(
      () => new Promise((done) => answers.push(() => done(false))),
    );
    previews.close("1", A);
    await soon();
    // It could be this window's own, so nothing is asked yet.
    previews.hear(CLOSED_SOMEWHERE);
    await soon();
    expect(ask).toHaveBeenCalledTimes(1);
    // The server says that the close changed nothing: the event was news.
    answers[0]();
    await soon();
    expect(ask).toHaveBeenCalledTimes(2);
    expect(shown()).toEqual([]);
  });

  it("is asked for when one's own event never came, as for a guest", async () => {
    const { server, ask, previews, shown } = await setUp();
    previews.close("1", A);
    await vi.advanceTimersByTimeAsync(3000);
    server.closed.add(B);
    previews.hear(CLOSED_SOMEWHERE);
    await soon();
    expect(ask).toHaveBeenCalledTimes(2);
    expect(shown()).toEqual([]);
  });

  it("is never overwritten by an answer from before it", async () => {
    const waiting: Array<(links: string[]) => void> = [];
    const ask = vi.fn(
      (ids: string[]) =>
        new Promise<MessageLinks[]>((done) =>
          waiting.push((links) => done(ids.map((id) => answer(id, links)))),
        ),
    );
    const previews = createPreviews(ask);
    const shown = () => previews.of("1").map(({ link }) => link);
    previews.show("1", `${A} ${B}`);
    await soon();
    waiting.shift()!([A, B]);
    await soon();
    // Asked once more, and while that is under way someone closes A.
    previews.hear(CLOSED_SOMEWHERE);
    await soon();
    previews.hear(CLOSED_SOMEWHERE);
    await soon();
    // Not two requests at once: nobody could tell the newer answer.
    expect(waiting).toHaveLength(1);
    // The answer from before the close isn't shown, and is asked for anew.
    waiting.shift()!([A, B]);
    await soon();
    expect(waiting).toHaveLength(1);
    waiting.shift()!([B]);
    await soon();
    expect(shown()).toEqual([B]);
    expect(ask).toHaveBeenCalledTimes(3);
  });

  it("doesn't bring back what was closed here while an older answer was under way", async () => {
    const waiting: Array<(links: string[]) => void> = [];
    const ask = vi.fn(
      (ids: string[]) =>
        new Promise<MessageLinks[]>((done) =>
          waiting.push((links) => done(ids.map((id) => answer(id, links)))),
        ),
    );
    const previews = createPreviews(ask, () => Promise.resolve(true));
    const shown = () => previews.of("1").map(({ link }) => link);
    previews.show("1", `${A} ${B}`);
    await soon();
    waiting.shift()!([A, B]);
    await soon();
    // Someone else's change is being asked about, and A is closed here.
    previews.catchUp();
    await soon();
    previews.close("1", A);
    await soon();
    // The answer was sent before the server knew of the close.
    waiting.shift()!([A, B]);
    await soon();
    expect(shown()).toEqual([B]);
    // One that was asked afterwards is the server's word again.
    previews.catchUp();
    await soon();
    waiting.shift()!([B]);
    await soon();
    expect(shown()).toEqual([B]);
    previews.catchUp();
    await soon();
    waiting.shift()!([A, B]);
    await soon();
    expect(shown()).toEqual([A, B]);
  });

  it("is caught up with after the live stream was down: what is on screen, together, once", async () => {
    const closed = new Set<string>();
    const ask = vi.fn((ids: string[]) =>
      Promise.resolve(
        ids.map((id) =>
          answer(
            id,
            [A].filter(() => !closed.has(id)),
          ),
        ),
      ),
    );
    const previews = createPreviews(ask);
    const told = vi.fn();
    const hide = ["1", "2", "3"].map((id) => previews.show(id, A));
    await soon();
    // The third one is scrolled away, or in a chat that was left.
    hide[2]();
    previews.subscribe(told);
    // The stream is down, and their authors take two away for everyone.
    closed.add("2");
    closed.add("3");
    previews.catchUp();
    // Meanwhile what was there stays: nothing flickers.
    expect(previews.of("1")).toHaveLength(1);
    expect(previews.of("2")).toHaveLength(1);
    await soon();
    expect(ask.mock.calls.slice(1)).toEqual([[["2", "1"]]]);
    expect(previews.of("1")).toHaveLength(1);
    expect(previews.of("2")).toEqual([]);
    expect(told).toHaveBeenCalledTimes(1);
    // The one that wasn't on screen is asked for when it is shown again.
    expect(previews.of("3")).toHaveLength(1);
    previews.show("3", A);
    await soon();
    expect(ask.mock.calls.slice(2)).toEqual([[["3"]]]);
    expect(previews.of("3")).toEqual([]);
    // And nothing is asked without a reason.
    previews.show("1", A);
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(ask).toHaveBeenCalledTimes(3);
  });

  it("is made up for when its event came while the message wasn't on screen", async () => {
    const { server, ask, previews, shown, hide } = await setUp();
    hide();
    server.closed.add(A);
    previews.hear(CLOSED_SOMEWHERE);
    await vi.advanceTimersByTimeAsync(3_600_000);
    // Shown by nobody, it costs no request.
    expect(ask).toHaveBeenCalledTimes(1);
    expect(shown()).toEqual([A, B]);
    // Drawn again with the same text, it is asked for.
    previews.show("1", `${A} ${B}`);
    await soon();
    expect(ask).toHaveBeenCalledTimes(2);
    expect(shown()).toEqual([B]);
  });
});

describe("players", () => {
  const player = (kind: "YOUTUBE" | "VIMEO" | "LOOM" | "FILE", id: string) =>
    playerUrl({ kind, id, start: null, tall: false });

  it("are the sites' own", () => {
    expect(
      playerUrl({ kind: "YOUTUBE", id: "abc", start: 65, tall: false }),
    ).toBe(
      "https://www.youtube-nocookie.com/embed/abc?autoplay=1&rel=0&start=65",
    );
    expect(player("VIMEO", "12/ab")).toBe(
      "https://player.vimeo.com/video/12?autoplay=1&dnt=1&h=ab",
    );
    expect(player("LOOM", "a?b")).toBe(
      "https://www.loom.com/embed/a%3Fb?autoplay=1",
    );
    expect(player("FILE", "https://a.example/x.mp4")).toBeNull();
  });

  it("of X say how high a post is", () => {
    const said = (method: string, height: unknown) => ({
      "twttr.embed": { method, params: [{ width: 432, height }] },
    });
    expect(xPostHeight(said("twttr.private.resize", 533.4))).toBe(534);
    expect(xPostHeight(said("twttr.private.rendered", 5))).toBeNull();
    expect(xPostHeight(said("twttr.private.resize", 0))).toBeNull();
    expect(xPostHeight(said("twttr.private.resize", 1e9))).toBeNull();
    for (const odd of [null, "x", 1, {}, { "twttr.embed": null }]) {
      expect(xPostHeight(odd)).toBeNull();
    }
  });
});
