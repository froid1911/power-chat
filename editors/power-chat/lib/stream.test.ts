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
