import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { keepStream } from "./stream.js";

/** A server whose answers the test writes. */
function server() {
  const connections: Array<{
    say: (text: string) => void;
    end: () => void;
    signal: AbortSignal;
  }> = [];
  let up = true;
  const open = vi.fn((signal: AbortSignal) => {
    if (!up) return Promise.reject(new TypeError("Failed to fetch"));
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        const bytes = new TextEncoder();
        connections.push({
          say: (text) => controller.enqueue(bytes.encode(text)),
          end: () => controller.close(),
          signal,
        });
        signal.addEventListener("abort", () =>
          controller.error(new Error("aborted")),
        );
      },
    });
    return Promise.resolve(new Response(body));
  });
  return {
    open,
    connections,
    goDown: () => {
      up = false;
      connections.at(-1)?.end();
    },
    comeBack: () => {
      up = true;
    },
  };
}
const pageOf = () => ({
  window: new EventTarget(),
  document: Object.assign(new EventTarget(), { hidden: false }),
});

beforeEach(() => {
  vi.useFakeTimers({
    toFake: [
      "setTimeout",
      "clearTimeout",
      "setInterval",
      "clearInterval",
      "Date",
    ],
  });
});
afterEach(() => vi.useRealTimers());
/** Lets what was said arrive: streams take real turns, not timers. */
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};

it("hands over events, also those that arrive in pieces", async () => {
  const { open, connections } = server();
  const onData = vi.fn();
  const stop = keepStream(open, onData, () => {}, pageOf());
  await settle();
  connections[0].say(":\n\nevent: next\ndata: one\n\nda");
  await settle();
  connections[0].say("ta: two\n\n");
  await settle();
  expect(onData.mock.calls).toEqual([["one"], ["two"]]);
  stop();
  expect(connections[0].signal.aborted).toBe(true);
});

it("comes back after a restart, at once and then less and less often", async () => {
  const { open, goDown, comeBack } = server();
  const onStatus = vi.fn();
  const stop = keepStream(open, () => {}, onStatus, pageOf());
  await settle();
  vi.advanceTimersByTime(12_000);
  goDown();
  await settle();
  // Straight away, and that one failed too.
  expect(open).toHaveBeenCalledTimes(2);
  for (let i = 0; i < 60; i++) {
    vi.advanceTimersByTime(1_000);
    await settle();
  }
  expect(open.mock.calls.length).toBeGreaterThan(5);
  expect(open.mock.calls.length).toBeLessThan(14);
  comeBack();
  vi.advanceTimersByTime(15_000);
  await settle();
  expect(onStatus).toHaveBeenLastCalledWith(true);
  stop();
});

it("drops a connection that went silent", async () => {
  const { open, connections } = server();
  const stop = keepStream(
    open,
    () => {},
    () => {},
    pageOf(),
  );
  await settle();
  for (let i = 0; i < 6; i++) {
    vi.advanceTimersByTime(12_000);
    connections[0].say(":\n\n");
    await settle();
  }
  expect(open).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(36_000);
  await settle();
  expect(connections[0].signal.aborted).toBe(true);
  expect(open).toHaveBeenCalledTimes(2);
  stop();
});

it("doesn't make someone wait who comes back to the page", async () => {
  const { open, connections, goDown, comeBack } = server();
  const page = pageOf();
  const stop = keepStream(
    open,
    () => {},
    () => {},
    page,
  );
  await settle();
  vi.advanceTimersByTime(20_000);
  page.document.dispatchEvent(new Event("visibilitychange"));
  await settle();
  expect(connections[0].signal.aborted).toBe(true);
  expect(open).toHaveBeenCalledTimes(2);
  // One that was heard a moment ago stays.
  page.document.dispatchEvent(new Event("visibilitychange"));
  await settle();
  expect(open).toHaveBeenCalledTimes(2);
  // While it waits for the next try, that is made now.
  goDown();
  await settle();
  const before = open.mock.calls.length;
  comeBack();
  page.window.dispatchEvent(new Event("online"));
  await settle();
  expect(open).toHaveBeenCalledTimes(before + 1);
  stop();
});

it("says nothing more once it was stopped", async () => {
  const { open, connections } = server();
  const onStatus = vi.fn();
  const stop = keepStream(open, () => {}, onStatus, pageOf());
  await settle();
  stop();
  await settle();
  vi.advanceTimersByTime(60_000);
  await settle();
  expect(onStatus.mock.calls).toEqual([[true]]);
  expect(connections).toHaveLength(1);
});

it("hangs up when the browser puts the page to sleep, and is back when it wakes", async () => {
  const { open, connections } = server();
  const onStatus = vi.fn();
  const onData = vi.fn();
  const page = pageOf();
  const stop = keepStream(open, onData, onStatus, page);
  await settle();
  // Long enough that a break would be mended at once.
  await vi.advanceTimersByTimeAsync(20_000);
  page.document.hidden = true;
  page.document.dispatchEvent(new Event("visibilitychange"));
  page.document.dispatchEvent(new Event("freeze"));
  await settle();
  expect(connections[0].signal.aborted).toBe(true);
  expect(onStatus).toHaveBeenLastCalledWith(false);
  // A browser that still runs a little doesn't make it call again.
  await vi.advanceTimersByTimeAsync(120_000);
  await settle();
  expect(open).toHaveBeenCalledTimes(1);

  page.document.dispatchEvent(new Event("resume"));
  await settle();
  expect(open).toHaveBeenCalledTimes(2);
  connections[1].say("data: news\n\n");
  await settle();
  expect(onData).toHaveBeenCalledWith("news");
  expect(onStatus).toHaveBeenLastCalledWith(true);
  stop();
});

it("doesn't call again from a page that was put to sleep between two tries", async () => {
  const { open, goDown, comeBack } = server();
  const page = pageOf();
  const stop = keepStream(
    open,
    () => {},
    () => {},
    page,
  );
  await settle();
  goDown();
  await settle();
  comeBack();
  page.document.hidden = true;
  page.document.dispatchEvent(new Event("freeze"));
  await vi.advanceTimersByTimeAsync(120_000);
  await settle();
  expect(open).toHaveBeenCalledTimes(1);
  page.document.dispatchEvent(new Event("resume"));
  await settle();
  expect(open).toHaveBeenCalledTimes(2);
  stop();
});

it("is back when the page is seen again, should the browser not say that the sleep is over", async () => {
  const { open } = server();
  const page = pageOf();
  const stop = keepStream(
    open,
    () => {},
    () => {},
    page,
  );
  await settle();
  page.document.hidden = true;
  page.document.dispatchEvent(new Event("freeze"));
  await settle();
  expect(open).toHaveBeenCalledTimes(1);
  page.document.hidden = false;
  page.document.dispatchEvent(new Event("visibilitychange"));
  await settle();
  expect(open).toHaveBeenCalledTimes(2);
  stop();
});

it("stays where it is in a page that is only hidden", async () => {
  const { open, connections } = server();
  const page = pageOf();
  const stop = keepStream(
    open,
    () => {},
    () => {},
    page,
  );
  await settle();
  page.document.hidden = true;
  page.document.dispatchEvent(new Event("visibilitychange"));
  for (let i = 0; i < 10; i++) {
    await vi.advanceTimersByTimeAsync(12_000);
    connections[0].say(":\n\n");
    await settle();
  }
  expect(open).toHaveBeenCalledTimes(1);
  expect(connections[0].signal.aborted).toBe(false);
  stop();
});

/** Nothing ran in the page for so long: an iPhone stops an app that is left. */
const standStill = (ms: number) => vi.setSystemTime(Date.now() + ms);

it("doesn't trust a connection that may have died while the page stood still, however short that was", async () => {
  const { open, connections } = server();
  const page = pageOf();
  const stop = keepStream(
    open,
    () => {},
    () => {},
    page,
  );
  await settle();
  vi.advanceTimersByTime(4_000);
  connections[0].say(":\n\n");
  await settle();
  standStill(10_000);
  page.document.dispatchEvent(new Event("visibilitychange"));
  await settle();
  expect(connections[0].signal.aborted).toBe(true);
  expect(open).toHaveBeenCalledTimes(2);
  // The new one is fine.
  vi.advanceTimersByTime(5_000);
  page.document.dispatchEvent(new Event("visibilitychange"));
  await settle();
  expect(open).toHaveBeenCalledTimes(2);
  stop();
});

it("knows that the page stood still also when its clock goes on before it is seen", async () => {
  const { open } = server();
  const page = pageOf();
  const stop = keepStream(
    open,
    () => {},
    () => {},
    page,
  );
  await settle();
  standStill(10_000);
  vi.advanceTimersByTime(5_000);
  await settle();
  expect(open).toHaveBeenCalledTimes(1);
  page.window.dispatchEvent(new Event("pageshow"));
  await settle();
  expect(open).toHaveBeenCalledTimes(2);
  stop();
});

it("keeps the connection of a page that was out of sight for a moment and went on", async () => {
  const { open, connections } = server();
  const page = pageOf();
  const stop = keepStream(
    open,
    () => {},
    () => {},
    page,
  );
  await settle();
  page.document.hidden = true;
  page.document.dispatchEvent(new Event("visibilitychange"));
  for (let i = 0; i < 3; i++) {
    await vi.advanceTimersByTimeAsync(10_000);
    connections[0].say(":\n\n");
    await settle();
  }
  page.document.hidden = false;
  page.document.dispatchEvent(new Event("visibilitychange"));
  await settle();
  expect(open).toHaveBeenCalledTimes(1);
  stop();
});

it.each([
  { device: "phone", away: 12_000, opened: 2 },
  { device: "phone", away: 3_000, opened: 1 },
  { device: "computer", away: 12_000, opened: 1 },
])(
  "after $away ms away a $device has opened $opened connection(s)",
  async ({ device, away, opened }) => {
    vi.stubGlobal("matchMedia", () => ({ matches: device === "phone" }));
    const { open } = server();
    const page = pageOf();
    const stop = keepStream(
      open,
      () => {},
      () => {},
      page,
    );
    await settle();
    page.document.hidden = true;
    page.document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(away);
    page.document.hidden = false;
    page.document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    expect(open).toHaveBeenCalledTimes(opened);
    vi.unstubAllGlobals();
    stop();
  },
);
