import { expect, it } from "vitest";
import { thinned } from "./video-encode.js";
import { createBudget, levelFor, wholeOf } from "./video-rate.js";

it("works out the whole from samples, and counts the whole pictures", () => {
  const clip = { seconds: 4, was: 100, bytes: 40, key: 10 };
  // 100 seconds with 10 bytes a second, and 4 whole pictures.
  expect(wholeOf([clip, clip], 100, 2500, 30)).toBeCloseTo(1040);
  // More happens elsewhere than in the samples.
  expect(wholeOf([clip], 100, 5000, 30)).toBeCloseTo(1540);
  expect(wholeOf([], 100, 2500, 30)).toBe(0);
});

it("holds back only what wants much", () => {
  expect(levelFor([10, 10, 100], 200)).toBe(Infinity);
  expect(levelFor([10, 10, 100], 60)).toBe(40);
  expect(levelFor([50, 50], 60)).toBe(30);
  expect(levelFor([50], -5)).toBe(0);
});

it("leaves the encoder alone while there is room", () => {
  const budget = createBudget([1, 1, 1], {
    room: 90,
    natural: 60,
    most: 5e5,
    span: 10,
  });
  expect(budget.rateFor(0, 0)).toBe(500_000);
  expect(budget.rateFor(1, 20)).toBe(500_000);
});

it("keeps to the room with an encoder that takes more than it is given", () => {
  const spans = Array.from({ length: 60 }, (_, i) => (i % 7 === 0 ? 900 : 100));
  const natural = 10_000_000;
  const all = spans.reduce((a, b) => a + b, 0);
  for (const room of [9_000_000, 6_000_000, 4_600_000]) {
    const budget = createBudget(spans, {
      room,
      natural,
      most: 1_000_000,
      span: 10,
    });
    let bytes = 0;
    for (const [i, was] of spans.entries()) {
      const rate = budget.rateFor(i, bytes);
      // It wants a tenth more than samples said, and overshoots by a third.
      const wants = natural * 1.1 * ((was / all + 1 / 60) / 2);
      bytes += Math.min(wants, (rate / 8) * 10 * 1.33);
    }
    expect(bytes).toBeLessThan(room * 1.01);
    expect(bytes).toBeGreaterThan(room * 0.8);
  }
});

it("keeps the last picture of each slot, with its own time, and lets go of others", async () => {
  const open = new Set<number>();
  const at = (times: number[]) =>
    (async function* () {
      for (const timestamp of times) {
        await Promise.resolve();
        open.add(timestamp);
        yield { timestamp, close: () => void open.delete(timestamp) };
      }
    })();
  const take = async (times: number[], fps?: number) => {
    const taken: number[] = [];
    for await (const sample of thinned(at(times), fps)) {
      taken.push(sample.timestamp);
      sample.close();
    }
    return taken;
  };
  const steady = Array.from({ length: 60 }, (_, i) => i / 60);
  const thin = await take(steady, 15);
  expect(thin).toHaveLength(16);
  expect(thin.slice(0, 3)).toEqual([0, 3 / 60, 7 / 60]);
  // What changed just before a long pause isn't lost.
  expect(await take([0, 0.01, 0.02, 5], 15)).toEqual([0, 0.02, 5]);
  expect(await take(steady)).toEqual(steady);
  expect(open.size).toBe(0);
  for await (const sample of thinned(at(steady), 15)) {
    sample.close();
    if (sample.timestamp > 0.3) break;
  }
  expect(open.size).toBe(0);
});
