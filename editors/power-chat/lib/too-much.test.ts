import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatApi, TooMuchAtOnce } from "./api.js";

vi.mock("@powerhousedao/reactor-browser", async (real) => ({
  ...(await real<object>()),
  ambientRenownTokenProvider: () => Promise.resolve(undefined),
}));
beforeEach(() => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
});
afterEach(() => vi.unstubAllGlobals());

const answer = (extensions: object) => {
  const errors = [{ message: "That was a lot at once.", extensions }];
  vi.stubGlobal("fetch", () =>
    Promise.resolve(Response.json({ errors, data: null })),
  );
  const post = { serverId: "s1", channelId: "c1", content: "Hi", id: "m1" };
  return new ChatApi("http://chat").post({
    ...{ ...post, authorId: "0x1", authorName: "Ann" },
  });
};

it("tells how long to wait where the server says it", async () => {
  const refused = answer({ code: "INTERNAL_SERVER_ERROR", retryAfterMs: 800 });
  await expect(refused).rejects.toBeInstanceOf(TooMuchAtOnce);
  await expect(refused).rejects.toMatchObject({
    ...{ message: "That was a lot at once.", waitMs: 800 },
  });
  // Nobody waits for hours because of one answer.
  await expect(answer({ retryAfterMs: 1e9 })).rejects.toMatchObject({
    waitMs: 60_000,
  });
});

it.each([undefined, 0, -5, "soon"])(
  "takes %s for no time to wait",
  async (retryAfterMs) => {
    const refused = answer({ code: "FORBIDDEN", retryAfterMs });
    await expect(refused).rejects.not.toBeInstanceOf(TooMuchAtOnce);
    await expect(refused).rejects.toMatchObject({ code: "FORBIDDEN" });
  },
);
