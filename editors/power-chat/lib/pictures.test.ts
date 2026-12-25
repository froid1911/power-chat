import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Pictures, readPictures } from "./pictures.js";

const ANN = `0x${"a".repeat(40)}`;
const BOB = `0x${"b".repeat(40)}`;
const CLEO = `0x${"c".repeat(40)}`;
const MINUTE = 60_000;

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("asking Renown", () => {
  const RENOWN = "https://renown.example";
  /** Answers as Renown does; without an answer it can't be reached. */
  function renown(answer: (path: string, body: unknown) => unknown) {
    const asked = vi.fn((url: string, init?: RequestInit) => {
      const said = answer(
        new URL(url).pathname,
        init?.body ? JSON.parse(init.body as string) : null,
      );
      if (said === undefined) return Promise.reject(new TypeError("offline"));
      return Promise.resolve(
        said === null ? new Response("", { status: 404 }) : Response.json(said),
      );
    });
    vi.stubGlobal("fetch", asked);
    return asked;
  }

  it("is one question for everyone, and knows uploads and addresses", async () => {
    const asked = renown((path) =>
      path === "/api/switchboard"
        ? { endpoint: "https://sb.example/graphql" }
        : {
            data: {
              renownUsers: [
                {
                  documentId: "d1",
                  ethAddress: ANN.toUpperCase().replace("0X", "0x"),
                  avatar: `attachment://v1:${"c".repeat(64)}`,
                  userImage: "https://a.example/ann.png",
                },
                { ethAddress: BOB, userImage: "https://a.example/bob.png" },
                { ethAddress: `0x${"9".repeat(40)}`, userImage: "https://x.y" },
              ],
            },
          },
    );
    expect([...(await readPictures([ANN, BOB, CLEO], RENOWN))]).toEqual([
      [
        ANN,
        [
          "https://sb.example/api/@powerhousedao/renown-package/media/d1/avatar?v=cccccccccccc",
          "https://a.example/ann.png",
        ],
      ],
      [BOB, ["https://a.example/bob.png"]],
      [CLEO, []],
    ]);
    // At the very address that Renown names.
    expect(asked.mock.calls.map(([url]) => url)).toEqual([
      `${RENOWN}/api/switchboard`,
      "https://sb.example/graphql",
    ]);
  });

  it("falls back to the call that Connect makes, person by person", async () => {
    renown((path, body) =>
      path === "/api/profile"
        ? {
            profile:
              (body as { ethAddress: string }).ethAddress === ANN
                ? { userImage: "https://a.example/ann.png" }
                : null,
          }
        : null,
    );
    expect([...(await readPictures([ANN, BOB], RENOWN))]).toEqual([
      [ANN, ["https://a.example/ann.png"]],
      [BOB, []],
    ]);
  });

  it("fails when Renown is away, without asking again for each person", async () => {
    const asked = renown(() => undefined);
    await expect(readPictures([ANN, BOB, CLEO], RENOWN)).rejects.toThrow();
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it("takes nothing but an https address", async () => {
    for (const userImage of [
      "http://a.example/x.png",
      "javascript:alert(1)",
      "data:image/png;base64,AAAA",
      `https://a.example/${"x".repeat(2048)}`,
      " ",
    ]) {
      renown((path) =>
        path === "/api/profile" ? { profile: { userImage } } : null,
      );
      expect((await readPictures([ANN], RENOWN)).get(ANN)).toEqual([]);
    }
  });
});

describe("the pictures on the page", () => {
  /** What Renown says for each address; `null` while it is away. */
  function setUp(says: Record<string, string | string[]> | null) {
    const renown = { says };
    const read = vi.fn((addresses: string[]) =>
      renown.says
        ? Promise.resolve(
            new Map(addresses.map((a) => [a, [renown.says?.[a] ?? []].flat()])),
          )
        : Promise.reject(new Error("away")),
    );
    const load = vi.fn((_url: string): Promise<unknown> => Promise.resolve({}));
    return { renown, read, load, pictures: new Pictures(read, load) };
  }
  const soon = () => vi.advanceTimersByTimeAsync(50);

  it("are asked for once, together, for all avatars", async () => {
    const { pictures, read, load } = setUp({ [ANN]: "https://a/1" });
    const avatars = [vi.fn(), vi.fn()];
    for (const changed of avatars) pictures.watch(ANN, changed);
    pictures.watch(BOB, vi.fn());
    expect(pictures.of(ANN)).toBeUndefined();
    await soon();
    pictures.watch(ANN, vi.fn());
    await soon();
    expect(read.mock.calls).toEqual([[[ANN, BOB]]]);
    expect(load).toHaveBeenCalledTimes(1);
    for (const changed of avatars) expect(changed).toHaveBeenCalledTimes(1);
    expect([pictures.of(ANN), pictures.of(BOB)]).toEqual(["https://a/1", null]);
  });

  it("show once they have loaded; until then the one before stays", async () => {
    const { pictures, renown, load } = setUp({ [ANN]: "https://a/1" });
    pictures.watch(ANN, vi.fn());
    await soon();
    let arrives = (_: unknown) => {};
    load.mockReturnValueOnce(new Promise((ok) => (arrives = ok)));
    renown.says = { [ANN]: "https://a/2" };
    pictures.refresh(ANN);
    await soon();
    expect(pictures.of(ANN)).toBe("https://a/1");
    arrives({});
    await soon();
    expect(pictures.of(ANN)).toBe("https://a/2");
    renown.says = {};
    pictures.refresh(ANN);
    await soon();
    expect(pictures.of(ANN)).toBeNull();
  });

  it("are the second one there is while the first can't be loaded", async () => {
    const { pictures, load } = setUp({ [ANN]: ["https://a/1", "https://b/1"] });
    const changed = vi.fn();
    load.mockRejectedValueOnce(new Error("no picture there"));
    pictures.watch(ANN, changed);
    await soon();
    expect(pictures.of(ANN)).toBe("https://b/1");
    // Still so: the one that shows isn't loaded again.
    load.mockRejectedValueOnce(new Error("no picture there"));
    pictures.refresh(ANN);
    await soon();
    expect(pictures.of(ANN)).toBe("https://b/1");
    expect(changed).toHaveBeenCalledTimes(1);
    pictures.refresh(ANN);
    await soon();
    expect(pictures.of(ANN)).toBe("https://a/1");
    pictures.refresh(ANN);
    await soon();
    expect(load.mock.calls.flat()).toEqual([
      "https://a/1",
      "https://b/1",
      "https://a/1",
      "https://a/1",
    ]);
  });

  it("are looked at again after a few minutes, one's own at once", async () => {
    const { pictures, read } = setUp({ [ANN]: "https://a/1" });
    pictures.watch(ANN, vi.fn());
    pictures.watch(BOB, vi.fn());
    await soon();
    pictures.refresh();
    await soon();
    expect(read).toHaveBeenCalledTimes(1);
    pictures.refresh(ANN);
    await soon();
    expect(read.mock.calls[1]).toEqual([[ANN]]);
    await vi.advanceTimersByTimeAsync(6 * MINUTE);
    pictures.refresh();
    await soon();
    expect(read.mock.calls[2]).toEqual([[ANN, BOB]]);
  });

  it("are tried again after a failure, and not known until then", async () => {
    const { pictures, renown, read, load } = setUp(null);
    pictures.watch(ANN, vi.fn());
    await soon();
    pictures.refresh();
    await soon();
    expect(read).toHaveBeenCalledTimes(1);
    expect(pictures.of(ANN)).toBeUndefined();
    renown.says = { [ANN]: "https://a/1" };
    load.mockRejectedValueOnce(new Error("no picture there"));
    await vi.advanceTimersByTimeAsync(MINUTE);
    pictures.refresh();
    await soon();
    expect(pictures.of(ANN)).toBeUndefined();
    await vi.advanceTimersByTimeAsync(MINUTE);
    pictures.refresh();
    await soon();
    expect(pictures.of(ANN)).toBe("https://a/1");
  });

  it("stay while Renown is away", async () => {
    const { pictures, renown } = setUp({ [ANN]: "https://a/1" });
    pictures.watch(ANN, vi.fn());
    await soon();
    renown.says = null;
    pictures.refresh(ANN);
    await soon();
    expect(pictures.of(ANN)).toBe("https://a/1");
  });

  it("aren't asked for once nobody shows them", async () => {
    const { pictures, read } = setUp({});
    const stop = pictures.watch(ANN, vi.fn());
    await soon();
    stop();
    await vi.advanceTimersByTimeAsync(6 * MINUTE);
    pictures.refresh(ANN);
    await soon();
    expect(read).toHaveBeenCalledTimes(1);
  });
});
