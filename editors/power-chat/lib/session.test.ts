import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatApi } from "./api.js";
import { createSessionWatch, loginWatch, tryAgain } from "./session.js";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  loginWatch.accepted();
});

const store = () => {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  };
};

it("knows a session ended, but not while Connect is still starting", () => {
  const storage = store();
  const seen: boolean[] = [];
  const watch = createSessionWatch(storage, (ended) => seen.push(ended));
  watch.update("0xme", "authorized");
  watch.update(null, "checking");
  vi.advanceTimersByTime(60_000);
  expect(seen.at(-1)).toBe(false);
  watch.update(null, "initial");
  vi.advanceTimersByTime(1_000);
  expect(seen.at(-1)).toBe(false);
  vi.advanceTimersByTime(3_000);
  expect(seen.at(-1)).toBe(true);
  // Also after a reload.
  const later: boolean[] = [];
  const again = createSessionWatch(storage, (ended) => later.push(ended));
  again.update(null, "initial");
  vi.advanceTimersByTime(4_000);
  expect(later.at(-1)).toBe(true);
  again.update("0xme", "authorized");
  expect(later.at(-1)).toBe(false);
});

it("leaves guests alone, and whoever chose to go on as one", () => {
  const storage = store();
  const seen: boolean[] = [];
  const watch = createSessionWatch(storage, (ended) => seen.push(ended));
  watch.update(null, "initial");
  vi.advanceTimersByTime(10_000);
  expect(seen).not.toContain(true);
  watch.update("0xme", "authorized");
  watch.update(null, "initial");
  vi.advanceTimersByTime(4_000);
  expect(seen.at(-1)).toBe(true);
  watch.goOnAsGuest();
  expect(seen.at(-1)).toBe(false);
  watch.update(null, "initial");
  vi.advanceTimersByTime(10_000);
  expect(seen.at(-1)).toBe(false);
});

it("tells a rejected login from an unreachable Switchboard", async () => {
  vi.stubGlobal("fetch", () =>
    Promise.resolve(
      // As the Switchboard sends it: JSON, but not labelled so.
      new Response('{"error":"Verification failed"}', { status: 401 }),
    ),
  );
  const api = new ChatApi("http://sb/graphql", "0xme");
  const ask = () => api.unread("s1").catch((e: unknown) => e);
  expect(await ask()).toMatchObject({ code: "SIGNED_OUT" });
  // Once may be a hiccup of the server's; it takes several over some time.
  expect(loginWatch.isRejected()).toBe(false);
  await ask();
  vi.advanceTimersByTime(6_000);
  await ask();
  expect(loginWatch.isRejected()).toBe(true);
  vi.stubGlobal("fetch", () =>
    Promise.resolve(Response.json({ data: { powerChatUnread: {} } })),
  );
  await ask();
  expect(loginWatch.isRejected()).toBe(false);
});

it("tries a rejected login again, until the Switchboard takes it", async () => {
  let status = 401;
  const asked = vi.fn(() =>
    Promise.resolve(
      status === 401
        ? new Response('{"error":"Credentials no longer valid"}', { status })
        : Response.json({ data: { __typename: "Query" } }),
    ),
  );
  vi.stubGlobal("fetch", asked);
  const api = new ChatApi("http://sb/graphql", "0xme");
  const page = { window: new EventTarget(), document: new EventTarget() };
  for (let i = 0; i < 3; i++) {
    await api.greet().catch(() => undefined);
    await vi.advanceTimersByTimeAsync(3_000);
  }
  expect(loginWatch.isRejected()).toBe(true);
  asked.mockClear();

  const stop = tryAgain(() => api.greet(), page);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(asked).toHaveBeenCalledTimes(3);
  expect(loginWatch.isRejected()).toBe(true);
  // Renown answers again, and the person comes back to the page.
  status = 200;
  page.document.dispatchEvent(new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(0);
  expect(loginWatch.isRejected()).toBe(false);

  stop();
  asked.mockClear();
  page.window.dispatchEvent(new Event("online"));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(asked).not.toHaveBeenCalled();
});

it("has one question at a time under way, however slow the answer", async () => {
  const asked = vi.fn(() => new Promise<void>(() => undefined));
  const page = { window: new EventTarget(), document: new EventTarget() };
  const stop = tryAgain(asked, page);
  page.window.dispatchEvent(new Event("online"));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(asked).toHaveBeenCalledTimes(1);
  stop();
});
