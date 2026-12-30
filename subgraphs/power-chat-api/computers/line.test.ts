import { describe, expect, it } from "vitest";
import type { Failed } from "../bot-ai/failures.js";
import type { Piece } from "./asks.js";
import { Line, TIMES } from "./line.js";
import { offersIn } from "./offers.js";

const piece = (seq: number, more: Partial<Piece> = {}): Piece => ({
  seq,
  status: null,
  text: "",
  done: false,
  failed: null,
  ...more,
});
const reasonOf = (work: Promise<unknown>) =>
  work.then(
    () => null,
    (error: Failed) => error.reason,
  );

function setUp() {
  let now = 100_000;
  const line = new Line(0, { ...TIMES, hold: 20 }, () => now);
  const seen = () => line.see();
  line.offers = offersIn([
    { id: "chatgpt", kind: "CHATGPT", ready: true, models: [{ id: "m" }] },
  ]);
  seen();
  const stop = new AbortController();
  return {
    line,
    seen,
    stop,
    ask: (body: object = { a: 1 }, signal = stop.signal) =>
      line.ask("chatgpt", JSON.stringify(body), signal),
    call: (...working: string[]) => {
      seen();
      return line.call(working, undefined);
    },
    pass: (ms: number) => {
      now += ms;
      line.tick();
    },
  };
}
const idsIn = (orders: Awaited<ReturnType<Line["call"]>>) =>
  (orders ?? []).map(({ kind, id }) => `${kind} ${id}`);

describe("the line to a computer", () => {
  it("puts pieces in their order, each once", async () => {
    const { line, ask, call } = setUp();
    const answer = ask();
    const [order] = (await call()) ?? [];
    line.answer(order.id, piece(1, { text: "b" }));
    line.answer(order.id, piece(0, { status: 429, text: "a" }));
    line.answer(order.id, piece(0, { text: "A" }));
    line.answer(order.id, piece(1, { text: "B" }));
    expect(line.answer(order.id, piece(2, { text: "c", done: true }))).toBe(
      true,
    );
    const response = await answer;
    expect(response.status).toBe(429);
    expect(await response.text()).toBe("abc");
    expect(line.isIdle).toBe(true);
    // Sent again as its answer got lost: nothing comes of it.
    expect(line.answer(order.id, piece(2, { done: true }))).toBe(true);
  });

  it("doesn't stop a computer that sends its last piece again", async () => {
    const { line, ask, call, pass } = setUp();
    const answer = ask();
    const [{ id }] = (await call()) ?? [];
    const last = piece(0, { text: "a", done: true });
    line.answer(id, last);
    expect(await (await answer).text()).toBe("a");
    expect(idsIn(await call(id))).toEqual([]);
    expect(line.answer(id, last)).toBe(true);
    // Only the last piece, and not for ever.
    expect(line.answer(id, piece(0, { text: "a" }))).toBe(false);
    pass(5 * 60_000);
    expect(idsIn(await call(id))).toEqual([`STOP ${id}`]);
    expect(line.answer(id, last)).toBe(false);
  });

  it("gives four at once, and refuses the twenty-first that waits", async () => {
    const { ask, call } = setUp();
    const all = Array.from({ length: 20 }, () => reasonOf(ask()));
    expect(() => void ask()).toThrow("BUSY");
    const orders = (await call()) ?? [];
    expect(orders).toHaveLength(4);
    expect(await call(...orders.map(({ id }) => id))).toEqual([]);
    void all;
  });

  it("refuses what is too big, both ways", async () => {
    const { line, ask, call } = setUp();
    const big = "x".repeat(1024 * 1024);
    expect(() => void ask({ text: big.repeat(16) })).toThrow("TOO_LONG");
    const answer = ask();
    const [order] = (await call()) ?? [];
    let goesOn = true;
    let count = 0;
    while (goesOn && count < 20) {
      goesOn = line.answer(order.id, piece(count, { text: big }));
      count += 1;
    }
    expect(count).toBe(9);
    expect(await reasonOf((await answer).text())).toBe("TOO_LONG");
  });

  it("hands over once more what never arrived, and only once", async () => {
    const { line, ask, call, pass } = setUp();
    const answer = reasonOf(ask());
    const first = await call();
    // It doesn't speak of it: the answer to its call got lost.
    expect(idsIn(await call())).toEqual(idsIn(first));
    expect(await call()).toEqual([]);
    pass(TIMES.lost + 1);
    expect(await answer).toBe("BROKEN_OFF");
    expect(line.isIdle).toBe(true);
  });

  it("never hands over again what had begun", async () => {
    const { line, ask, call, pass } = setUp();
    const answer = ask();
    const [{ id }] = (await call()) ?? [];
    line.answer(id, piece(0, { status: 200, text: "a" }));
    // Started anew, it knows nothing of it.
    expect(await call()).toEqual([]);
    pass(TIMES.lost + 1);
    expect(await reasonOf((await answer).text())).toBe("BROKEN_OFF");
  });

  it("never hands over again what it has a later piece of", async () => {
    const { line, ask, call, pass } = setUp();
    const answer = reasonOf(ask());
    const [{ id }] = (await call()) ?? [];
    // The first piece got lost, and the program was ended.
    line.answer(id, piece(1, { done: true }));
    expect(await call()).toEqual([]);
    pass(TIMES.lost + 1);
    expect(await answer).toBe("BROKEN_OFF");
  });

  it("keeps everything for the next call when one has hung up", async () => {
    const { line, ask, call, stop } = setUp();
    const hungUp = () => line.call([], AbortSignal.abort());
    const answer = reasonOf(ask());
    expect(await hungUp()).toEqual([]);
    expect(await hungUp()).toEqual([]);
    const [order] = (await call()) ?? [];
    expect(order.kind).toBe("ASK");
    stop.abort();
    expect(await answer).toBe("STOPPED");
    expect(await hungUp()).toEqual([]);
    expect(idsIn(await call())).toEqual([`STOP ${order.id}`]);
  });

  it("stops what is stopped, and what nobody knows of", async () => {
    const { ask, call, stop } = setUp();
    const answer = reasonOf(ask());
    const [{ id }] = (await call()) ?? [];
    const held = call(id);
    stop.abort();
    expect(await answer).toBe("STOPPED");
    expect(idsIn(await held)).toEqual([`STOP ${id}`]);
    expect(idsIn(await call("from-before-a-restart"))).toEqual([
      "STOP from-before-a-restart",
    ]);
  });

  it("doesn't hand over what was stopped before", async () => {
    const { ask, call, stop } = setUp();
    const answer = reasonOf(ask());
    stop.abort();
    expect(await answer).toBe("STOPPED");
    expect(await call()).toEqual([]);
  });

  it("ends a call when another one comes", async () => {
    const { line, ask, call } = setUp();
    const first = line.call([], undefined);
    const second = call();
    expect(await first).toEqual([]);
    void reasonOf(ask());
    expect(await second).toHaveLength(1);
  });

  it("is off after 40 seconds, and gives up after 60", async () => {
    const { line, ask, pass } = setUp();
    const answer = reasonOf(ask());
    pass(39_999);
    expect(line.isOn).toBe(true);
    pass(1);
    expect(line.isOn).toBe(false);
    expect(line.isAway).toBe(false);
    pass(20_000);
    expect(await answer).toBe("COMPUTER_OFF");
    expect(() => void ask()).toThrow("COMPUTER_OFF");
  });

  it("gives each question a minute while an AI is still being chosen", async () => {
    const { line, ask, call, pass } = setUp();
    const { offers } = line;
    const inQueue = ask();
    // Off for the night. It was started again, and offers nothing yet.
    pass(50_000);
    line.offers = [];
    expect(await call()).toEqual([]);
    pass(30_000);
    expect(await call()).toEqual([]);
    expect(line.isAway).toBe(false);
    pass(30_000);
    expect(await reasonOf(inQueue)).toBe("COMPUTER_OFF");
    expect(await call()).toEqual([]);
    // What nobody waits for doesn't begin now, but a question may.
    expect(line.isAway).toBe(true);
    const tooLate = reasonOf(ask());
    pass(30_000);
    expect(await call()).toEqual([]);
    const inTime = ask();
    pass(30_000);
    expect(await tooLate).toBe("COMPUTER_OFF");
    line.offers = offers;
    const [order] = (await call()) ?? [];
    line.answer(order.id, piece(0, { text: "a", done: true }));
    expect(await (await inTime).text()).toBe("a");
    expect(line.isAway).toBe(false);
  });

  it("is waited for after a start of the server", () => {
    let now = 0;
    const line = new Line(0, TIMES, () => now);
    expect([line.isOn, line.isAway]).toEqual([false, false]);
    now = TIMES.start;
    expect(line.isAway).toBe(true);
  });
});
