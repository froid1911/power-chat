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
/**
 * Someone else's voice, at its own pace: a voice that rose and fell exactly
 * like the others', only later, would be their echo.
 */
const voice = (t: number) => -14 * Math.abs(Math.sin(Math.PI * 3.1 * t)) ** 6;
/**
 * As people talk: sentences of two seconds whose syllables get quieter, and
 * a breath between them.
 */
const talk = (t: number) => {
  const at = t % 2.4;
  if (at > 2) return -70;
  const fade = 2.5 * Math.floor(at * 4);
  return -20 - fade - 16 * Math.abs(Math.sin(Math.PI * 4 * at)) ** 4;
};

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

/** By chance, but the same each time: from 0 to 1. */
function chances(seed: number) {
  let x = seed;
  return () => (x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}

/**
 * Someone talking, by chance but the same each time: syllables of differing
 * length and loudness, short gaps between words and long ones between
 * sentences. The level in dB, block by block.
 */
function talker(seed: number, seconds: number, loudest: number) {
  const chance = chances(seed);
  const levels = new Float32Array(Math.ceil(seconds / DT));
  let i = 0;
  while (i < levels.length) {
    const gap =
      chance() < 0.08
        ? 0.5 + chance() * 1.5
        : chance() < 0.3
          ? 0.1 + chance() * 0.25
          : 0.02 + chance() * 0.05;
    for (let n = Math.round(gap / DT); n > 0 && i < levels.length; n--) {
      levels[i++] = -70;
    }
    const length = Math.round((0.09 + chance() * 0.2) / DT);
    const level = loudest - chance() * 10;
    for (let n = 0; n < length && i < levels.length; n++) {
      levels[i++] = level - 12 * Math.abs((2 * n) / length - 1) ** 3;
    }
  }
  return (t: number) => levels[Math.min(levels.length - 1, Math.round(t / DT))];
}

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
    const { part } = run(state, 2, (t) => -16 + voice(t), others);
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
    const { at, part } = run(state, 3, (t) => -22 + voice(t), others);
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

  it("holds the echo of a sentence that fades, word by word", () => {
    // No syllable is as loud as the one before, and the echo of each comes
    // when the others are in the gap after it.
    for (const [delay, loss] of [
      [0.15, 2],
      [0.25, 2],
      [0.3, -6],
    ]) {
      const echo = (t: number) => (t < delay ? -70 : talk(t - delay) - loss);
      const state = startEchoGuard();
      const { part } = run(state, 30, echo, talk);
      const sent = part(6, 30).map((gain, i) => gain + echo(6 + i * DT) - -20);
      // Under the loudest syllable, whatever the loudspeaker made of it.
      expect(Math.max(...sent)).toBeLessThan(-27);
    }
  });

  it("holds an echo that comes back louder than it was sent", () => {
    // A loudspeaker at full volume beside the mic, and a volume control
    // that turns the mic up while its owner is silent.
    const others = (t: number) => talk(t) - 8;
    const echo = (t: number) => (t < 0.2 ? -70 : others(t - 0.2) + 14);
    const state = startEchoGuard();
    const { part } = run(state, 20, echo, others);
    // What is sent of it stays 30 dB under what was played.
    expect(Math.max(...part(8, 20)) + 14).toBeLessThan(-29);
    expect(state.found!.db).toBeGreaterThan(11);
    expect(state.found!.db).toBeLessThan(17);
  });

  it("waits for an echo that comes late", () => {
    // Slow sound hardware, or a wireless loudspeaker.
    const others = (t: number) => (t < 6 ? talk(t) : -70);
    const echo = (t: number) => (t < 0.6 ? -70 : others(t - 0.6) - 4);
    const state = startEchoGuard();
    const { at, part } = run(state, 9, echo, others);
    expect(Math.max(...part(5, 6.6))).toBeLessThan(TURNED_DOWN_DB + 1);
    expect(state.found!.delay).toBeGreaterThan(0.55);
    expect(state.found!.delay).toBeLessThan(0.65);
    // And opens after it.
    expect(at(8.5)).toBeGreaterThan(-1);
  });

  it("measures how loud the others come back, and how late", () => {
    const state = startEchoGuard();
    run(state, 7, (t) => (t < 0.12 ? -70 : talk(t - 0.12) - 9), talk);
    expect(state.found!.db).toBeGreaterThan(-11.5);
    expect(state.found!.db).toBeLessThan(-7);
    expect(state.found!.delay).toBeGreaterThan(0.09);
    expect(state.found!.delay).toBeLessThan(0.15);
    // The mic was down for nearly all the time in which the others sounded.
    expect(state.heard).toBeGreaterThan(5);
    expect(state.down / state.heard).toBeGreaterThan(0.95);
  });

  it("keeps what it measured while its owner speaks too", () => {
    const state = startEchoGuard();
    const echo = (t: number) => (t < 0.12 ? -70 : talk(t - 0.12) - 9);
    run(state, 7, echo, talk);
    const { part } = run(
      state,
      10,
      (t) => 10 * Math.log10(power(echo(t + 7)) + power(-14 + voice(t))),
      (t) => talk(t + 7),
    );
    expect(state.found!.db).toBeGreaterThan(-11.5);
    expect(state.found!.db).toBeLessThan(-7);
    // And the owner, clearly louder than the echo, is heard.
    const open = part(1, 10).filter((gain) => gain > -3).length;
    expect(open / part(1, 10).length).toBeGreaterThan(0.8);
  });

  it("finds no echo in headphones, nor in an answer", () => {
    const state = startEchoGuard();
    run(state, 8, QUIET, talk);
    expect(state.found).toBeNull();
    // Someone who speaks at their own pace, into the others' words.
    const { part } = run(state, 20, (t) => -20 + voice(t), talk);
    expect(state.found).toBeNull();
    expect(state.tail).toBe(ECHO_TAIL_S);
    const open = part(0.5, 20).filter((gain) => gain > -3).length;
    expect(open / part(0.5, 20).length).toBeGreaterThan(0.9);
  });

  it("forgets an echo when headphones are put on", () => {
    const state = startEchoGuard();
    run(state, 7, (t) => (t < 0.5 ? -70 : talk(t - 0.5) - 3), talk);
    expect(state.found).not.toBeNull();
    expect(state.tail).toBeGreaterThan(0.6);
    run(state, 8, QUIET, talk);
    expect(state.found).toBeNull();
    expect(state.tail).toBe(ECHO_TAIL_S);
    // And a quiet voice is enough again, soon.
    run(state, 6, QUIET, talk);
    const { part } = run(state, 2, (t) => -33 + voice(t), talk);
    const open = part(0.2, 2).filter((gain) => gain > -3).length;
    expect(open / part(0.2, 2).length).toBeGreaterThan(0.9);
  });

  it("holds what a conversation brings back, whatever the phone", () => {
    const others = talker(7, 90, -24);
    const mine = talker(5, 90, -18);
    for (const [delay, level] of [
      [0.06, -20],
      [0.12, -8],
      [0.25, 8],
      [0.35, 15],
      [0.5, -3],
      [0.7, 4],
    ]) {
      const echo = (t: number) => (t < delay ? -70 : others(t - delay) + level);
      // Its owner answers for ten seconds in every thirty.
      const answers = (t: number) => Math.floor(t / 10) % 3 === 2;
      const state = startEchoGuard();
      const { part } = run(
        state,
        90,
        (t) =>
          10 * Math.log10(power(echo(t)) + (answers(t) ? power(mine(t)) : 0)),
        others,
      );
      const sent = part(10, 90).map((gain, i) => {
        const t = 10 + i * DT;
        return answers(t) ? -100 : gain + echo(t) - -24;
      });
      const found = state.found!;
      expect([delay, level, Math.max(...sent) < -27]).toEqual([
        delay,
        level,
        true,
      ]);
      expect(Math.abs(found.db - level)).toBeLessThan(2);
      expect(Math.abs(found.delay - delay)).toBeLessThan(0.03);
    }
  });

  it("holds an echo whose loudness varies", () => {
    // What a phone's own canceller leaves over: now much of it, now little.
    // [how loud, varying by up to, every so many seconds, dB it must take
    // away]. Of these 1.16.0 took away 13, 7, 7, 12 and 16 dB, and a guard
    // that went by the quiet part of the echo alone 7, 2, 2, 8 and 26.
    const others = talker(7, 90, -24);
    for (const [level, varies, every, least] of [
      [0, 30, 0.06, 22],
      [0, 30, 0.2, 15],
      [6, 30, 0.2, 15],
      [-10, 20, 0.2, 22],
      [0, 6, 0.2, 25],
    ]) {
      const spared = chances(9);
      const parts = Array.from({ length: 90 / every }, () => spared() * varies);
      const echo = (t: number) =>
        t < 0.18
          ? -70
          : others(t - 0.18) +
            level -
            parts[Math.min(parts.length - 1, Math.floor(t / every))];
      const state = startEchoGuard();
      const { part } = run(state, 90, echo, others);
      let [came, sent] = [0, 0];
      part(10, 90).forEach((gain, i) => {
        const loud = echo(10 + i * DT);
        came += power(loud);
        sent += power(loud + gain);
      });
      const removed = db(Math.sqrt(came / sent));
      expect([level, varies, every, removed > least]).toEqual([
        level,
        varies,
        every,
        true,
      ]);
    }
  });

  it("lets a word through over a quiet echo", () => {
    // 20 dB under the others: nobody has to shout over that.
    const others = talker(7, 60, -24);
    const mine = talker(5, 60, -24);
    const echo = (t: number) => (t < 0.18 ? -70 : others(t - 0.18) - 20);
    // "Mhm", every six seconds.
    const speaks = (t: number) => t % 6 > 5.2;
    const { part } = run(
      startEchoGuard(),
      60,
      (t) => 10 * Math.log10(power(echo(t)) + (speaks(t) ? power(mine(t)) : 0)),
      others,
    );
    const words = part(10, 60).filter((_, i) => {
      const t = 10 + i * DT;
      return speaks(t) && mine(t) > -40;
    });
    const cut = words.filter((gain) => gain < -6).length / words.length;
    expect(cut).toBeLessThan(0.12);
  });

  it("knows the echo still when the mic comes on again", () => {
    // Nothing comes from a microphone that is off, not even its hiss. That
    // is no echo that went away.
    const others = talker(7, 60, -24);
    for (const level of [-10, -4, 6]) {
      const isOff = (t: number) => t > 20 && t < 40;
      const echo = (t: number) => (t < 0.18 ? -70 : others(t - 0.18) + level);
      const state = startEchoGuard();
      let sent = -100;
      let before = -100;
      let [found, heard] = [0, 0];
      for (let t = 0; t < 60; t += DT) {
        const mic = isOff(t) ? 0 : power(echo(t));
        guardEcho(state, mic, power(others(t)), DT);
        const loud = echo(t) + db(state.gain);
        if (t > 10 && t < 20) before = Math.max(before, loud);
        if (t > 40 && t < 50) sent = Math.max(sent, loud);
        if (isOff(t + 5) && isOff(t)) {
          expect(Math.abs(state.found!.db - found)).toBeLessThan(0.5);
          // Nor does it count as time in which the guard held something back.
          expect(state.heard).toBeCloseTo(heard, 1);
        }
        if (t < 20) [found, heard] = [state.found?.db ?? 0, state.heard];
      }
      expect(sent).toBeLessThan(before + 2);
    }
  });

  it("isn't taken in by two people who talk at once", () => {
    // Four minutes into each other's words, without any echo.
    const others = talker(7, 240, -22);
    const mine = talker(99, 240, -18);
    const state = startEchoGuard();
    let found = 0;
    for (let t = 0; t < 240; t += DT) {
      guardEcho(state, power(mine(t)), power(others(t)), DT);
      if (state.found) found++;
    }
    expect(found).toBe(0);
    expect(state.tail).toBe(ECHO_TAIL_S);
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
