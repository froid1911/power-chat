import { describe, expect, it } from "vitest";
import {
  ECHO_TAIL_S,
  guardEcho,
  startEchoGuard,
  TURNED_DOWN_DB,
} from "./echo-guard.js";

const DT = 128 / 48_000;
const power = (db: number) => 10 ** (db / 10);
const db = (gain: number) => 20 * Math.log10(gain);
/** Syllables, four a second, with a dip between them. */
const speech = (t: number) => -14 * Math.abs(Math.sin(Math.PI * 4 * t)) ** 6;

/** Runs `seconds`; each side's level in dB by time. */
function run(
  state: ReturnType<typeof startEchoGuard>,
  seconds: number,
  mic: (t: number) => number,
  others: (t: number) => number,
) {
  const gains: number[] = [];
  for (let t = 0; t < seconds; t += DT) {
    guardEcho(state, power(mic(t)), power(others(t)), DT);
    gains.push(state.gain);
  }
  const at = (t: number) => db(gains[Math.floor(t / DT)]);
  const part = (from: number, to: number) =>
    gains.slice(Math.floor(from / DT), Math.floor(to / DT)).map(db);
  return { at, part, last: db(gains.at(-1)!) };
}
const QUIET = () => -70;

describe("the echo guard", () => {
  it("leaves the mic alone while nobody else sounds", () => {
    const { part } = run(startEchoGuard(), 5, (t) => -22 + speech(t), QUIET);
    expect(Math.min(...part(0, 5))).toBe(0);
  });

  it("doesn't take the hiss of someone's open mic for sound", () => {
    const { last } = run(
      startEchoGuard(),
      2,
      () => -60,
      () => -56,
    );
    expect(last).toBe(0);
  });

  it("is down before the echo arrives, and stays down through gaps", () => {
    const others = (t: number) => -25 + speech(t);
    const echo = (t: number) => (t < 0.08 ? -65 : others(t - 0.08) - 15);
    const { at, part } = run(startEchoGuard(), 5, echo, others);
    expect(at(0.06)).toBeLessThan(TURNED_DOWN_DB + 1);
    expect(Math.max(...part(0.06, 5))).toBeLessThan(TURNED_DOWN_DB + 1);
  });

  it("holds against a loudspeaker at full volume, as loud as quiet speech", () => {
    const others = (t: number) => -25 + speech(t);
    for (const loss of [6, 2]) {
      const echo = (t: number) => (t < 0.15 ? -65 : others(t - 0.15) - loss);
      const { part } = run(startEchoGuard(), 8, echo, others);
      expect(Math.max(...part(0.06, 8))).toBeLessThan(TURNED_DOWN_DB + 1);
    }
  });

  it("still lets one speak up over such an echo", () => {
    const state = startEchoGuard();
    const others = (t: number) => -28 + speech(t);
    run(state, 5, (t) => others(t) - 6, others);
    const { part } = run(state, 2, (t) => -16 + speech(t + 0.1), others);
    const open = part(0.2, 2).filter((gain) => gain > -3).length;
    expect(open / part(0.2, 2).length).toBeGreaterThan(0.9);
  });

  it("learns that there are headphones: then a quiet voice is enough", () => {
    const state = startEchoGuard();
    const others = (t: number) => -25 + speech(t);
    run(state, 6, QUIET, others);
    const { part } = run(state, 2, (t) => -33 + speech(t + 0.1), others);
    const open = part(0.2, 2).filter((gain) => gain > -3).length;
    expect(open / part(0.2, 2).length).toBeGreaterThan(0.95);
  });

  it("covers the echo's tail, then opens at once", () => {
    const state = startEchoGuard();
    run(
      state,
      2,
      () => -45,
      () => -25,
    );
    const { at } = run(state, 1, QUIET, QUIET);
    expect(at(ECHO_TAIL_S - 0.05)).toBeLessThan(TURNED_DOWN_DB + 1);
    expect(at(ECHO_TAIL_S + 0.25)).toBeGreaterThan(-1);
  });

  it("lets a clearly louder own voice through, after the echo was learned", () => {
    const state = startEchoGuard();
    const others = (t: number) => -25 + speech(t);
    run(state, 4, (t) => others(t) - 20, others);
    const { at, part } = run(state, 3, (t) => -22 + speech(t + 0.1), others);
    expect(at(0.15)).toBeGreaterThan(-3);
    expect(Math.min(...part(0.2, 3))).toBeGreaterThan(-3);
  });

  it("doesn't cut someone off who was speaking already", () => {
    const state = startEchoGuard();
    run(state, 2, () => -20, QUIET);
    const { part } = run(
      state,
      1,
      () => -20,
      () => -25,
    );
    expect(Math.min(...part(0, 1))).toBeGreaterThan(-1);
  });

  it("learns that an echo louder than expected is no voice", () => {
    const state = startEchoGuard();
    const { last } = run(
      state,
      12,
      () => -23,
      () => -25,
    );
    expect(last).toBeLessThan(TURNED_DOWN_DB + 1);
  });

  it("turns down a noisy room when the others start", () => {
    const state = startEchoGuard();
    run(state, 3, () => -45, QUIET);
    const { at } = run(
      state,
      1,
      () => -45,
      () => -25,
    );
    expect(at(0.05)).toBeLessThan(TURNED_DOWN_DB + 2);
  });
});
