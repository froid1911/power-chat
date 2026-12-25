import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatMessage, LinkPreview, MessageLinks } from "./api.js";
import {
  createPreviews,
  playerUrl,
  previewsFor,
  xPostHeight,
} from "./previews.js";

const A = "https://a.example";
const B = "https://b.example";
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

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("previews", () => {
  it("are asked for together, the newest message first, and once", async () => {
    const ask = vi.fn((ids: string[]) =>
      Promise.resolve(ids.map((id) => answer(id, [A]))),
    );
    const previews = createPreviews(ask);
    const listener = vi.fn();
    previews.subscribe(listener);
    for (const id of ["1", "2", "3", "2"]) previews.want(id, A);
    expect(previews.of("1")).toEqual([]);
    await vi.advanceTimersByTimeAsync(100);
    previews.want("1", A);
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
    previews.want("1", `${A} ${B}`);
    await vi.advanceTimersByTimeAsync(100);
    expect(previews.of("1")).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(previews.of("1")).toHaveLength(2);
    expect(ask).toHaveBeenCalledTimes(3);
  });

  it("aren't asked for without end", async () => {
    const ask = vi.fn(() => Promise.resolve([answer("1", [], true)]));
    const previews = createPreviews(ask);
    previews.want("1", A);
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(ask).toHaveBeenCalledTimes(5);
  });

  it("are asked for again after a failure", async () => {
    let down = true;
    const ask = vi.fn((ids: string[]) =>
      down
        ? Promise.reject(new Error("offline"))
        : Promise.resolve(ids.map((id) => answer(id, [A]))),
    );
    const previews = createPreviews(ask);
    previews.want("1", A);
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(ask).toHaveBeenCalledTimes(5);
    down = false;
    previews.want("1", A);
    await vi.advanceTimersByTimeAsync(100);
    expect(previews.of("1")).toHaveLength(1);
  });

  it("stay away from a server that has none", async () => {
    const ask = vi.fn(() => Promise.resolve(null));
    const previews = createPreviews(ask);
    previews.want("1", A);
    await vi.advanceTimersByTimeAsync(100);
    previews.want("2", A);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("follow an edit, and keep what it didn't touch", async () => {
    const slow: Array<(a: MessageLinks[]) => void> = [];
    const ask = vi.fn(
      () => new Promise<MessageLinks[]>((done) => slow.push(done)),
    );
    const previews = createPreviews(ask);
    previews.want("1", `${A} ${B}`);
    await vi.advanceTimersByTimeAsync(100);
    slow[0]([answer("1", [A, B])]);
    await vi.advanceTimersByTimeAsync(0);
    previews.want("1", `only ${B}`);
    expect(previews.of("1")).toEqual([preview(B)]);
    await vi.advanceTimersByTimeAsync(100);
    previews.want("1", "nothing");
    expect(previews.of("1")).toEqual([]);
    // What was asked before the second edit comes too late.
    slow[1]([answer("1", [B])]);
    await vi.advanceTimersByTimeAsync(0);
    expect(previews.of("1")).toEqual([]);
  });

  it("of messages change and go with them", async () => {
    const message = { id: "m", content: "first" } as ChatMessage;
    const previews = createPreviews(() =>
      Promise.resolve([
        { messageId: "1", pending: false, previews: [preview(A, message)] },
      ]),
    );
    previews.want("1", A);
    await vi.advanceTimersByTimeAsync(100);
    previews.changed({ ...message, content: "second" });
    expect(previews.of("1")[0].message?.content).toBe("second");
    previews.changed({ ...message, id: "other", deleted: true });
    expect(previews.of("1")).toHaveLength(1);
    previews.changed({ ...message, deleted: true });
    expect(previews.of("1")).toEqual([]);
  });

  it("are one person's", () => {
    const ask = () => Promise.resolve([]);
    const mine = previewsFor("ann", ask);
    expect(previewsFor("ann", ask)).toBe(mine);
    expect(previewsFor("bob", ask)).not.toBe(mine);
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
