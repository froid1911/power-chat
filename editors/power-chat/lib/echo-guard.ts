/**
 * The echo guard's rule, sample by sample block; it runs in the audio worklet.
 * Nothing but mic-worklet.ts may import this file: a bundler would else put
 * it into a chunk that needs a page, which the worklet can't load.
 *
 * A phone's loudspeaker plays the others into its own microphone. While they
 * sound, the microphone is turned down, unless what it hears is clearly
 * louder than their echo can be: then its owner is speaking.
 */

/** Others quieter than this don't count: it is the hiss of an open mic. */
export const OTHERS_ON_DB = -50;
/** How long after a sound its echo may still arrive: speaker, room and mic. */
export const ECHO_TAIL_S = 0.35;
export const TURNED_DOWN_DB = -24;
/** How far above the loudest echo to expect one's own voice has to be. */
export const MARGIN_DB = 9;
/**
 * Echo in the mic, relative to what was played; learned from here on. It
 * starts high, for a phone at full volume whose browser cancels little. With
 * headphones there is none, and within seconds a quiet voice gets through.
 */
const START_ECHO_DB = -6;
const MIN_ECHO_DB = -40;
const MAX_ECHO_DB = 3;

export type EchoGuardState = {
  others: number;
  othersPeak: number;
  othersAge: number;
  mic: number;
  micPeak: number;
  echo: number;
  loudFor: number;
  own: boolean;
  /** What the microphone is multiplied with now. */
  gain: number;
};

export const startEchoGuard = (): EchoGuardState => ({
  others: 0,
  othersPeak: -100,
  othersAge: Infinity,
  mic: 0,
  micPeak: -100,
  echo: START_ECHO_DB,
  loudFor: 0,
  own: false,
  gain: 1,
});

const toDb = (power: number) => 10 * Math.log10(power + 1e-10);
const near = (from: number, to: number, dt: number, tau: number) =>
  from + (to - from) * (1 - Math.exp(-dt / tau));
const TURNED_DOWN = 10 ** (TURNED_DOWN_DB / 20);

/** Goes on by `dt` seconds, given the mean square of both sides. */
export function guardEcho(
  s: EchoGuardState,
  mic: number,
  others: number,
  dt: number,
): EchoGuardState {
  s.others = near(s.others, others, dt, 0.005);
  const othersDb = toDb(s.others);
  s.othersAge += dt;
  if (othersDb >= s.othersPeak) {
    s.othersPeak = othersDb;
    s.othersAge = 0;
  } else if (s.othersAge > ECHO_TAIL_S) {
    s.othersPeak = Math.max(othersDb, s.othersPeak - 200 * dt);
  }
  const sounding = s.othersPeak > OTHERS_ON_DB;

  s.mic = near(s.mic, mic, dt, 0.015);
  const micDb = toDb(s.mic);
  // Falls slowly enough to hold through the gaps between syllables.
  s.micPeak = Math.max(micDb, s.micPeak - 40 * dt);

  const needed = Math.max(s.othersPeak, OTHERS_ON_DB) + s.echo + MARGIN_DB;
  s.loudFor = micDb > needed ? s.loudFor + dt : 0;
  s.own = s.own ? s.micPeak > needed : s.loudFor >= 0.03;

  if (sounding) {
    // One's own voice says little about the echo, but a loud one that was
    // taken for a voice must not stay so for good.
    const up = s.own ? 1 : 8;
    const change = s.micPeak - s.othersPeak - s.echo;
    s.echo += Math.max(-4 * dt, Math.min(up * dt, change));
    s.echo = Math.max(MIN_ECHO_DB, Math.min(MAX_ECHO_DB, s.echo));
  }

  const down = sounding && !s.own;
  s.gain = near(s.gain, down ? TURNED_DOWN : 1, dt, down ? 0.004 : 0.02);
  return s;
}
