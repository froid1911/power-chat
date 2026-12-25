/**
 * The echo guard's rule, sample by sample block; it runs in the audio worklet.
 * Nothing but mic-worklet.ts may import this file: a bundler would else put
 * it into a chunk that needs a page, which the worklet can't load.
 *
 * A phone's loudspeaker plays the others into its own microphone. While they
 * sound, the microphone is turned down, unless what it hears is clearly
 * louder than their echo can be: then its owner is speaking.
 *
 * How loud that echo is, and how late, differs from phone to phone, so the
 * guard measures both: it compares how the loudness of both sides rises and
 * falls. An echo follows the others at a fixed distance, and is there
 * whenever they sound; a voice does neither. The same numbers are shown in
 * the voice settings, so that an echo someone complains of can be looked up
 * instead of guessed at.
 *
 * A phone's own canceller leaves an echo that is now loud and now quiet. Its
 * quiet part tells the echo from a voice, its loud part is what the others
 * hear: the guard goes by both.
 */

/** Others quieter than this don't count: it is the hiss of an open mic. */
export const OTHERS_ON_DB = -50;
/**
 * How long after a sound its echo may still arrive: speaker, room and mic.
 * Longer where the echo was measured to come later.
 */
export const ECHO_TAIL_S = 0.35;
const MAX_TAIL_S = 1.1;
/** How far the tail reaches past the echo's measured delay. */
const AFTER_ECHO_S = 0.25;
/**
 * A microphone that is on always hisses. This quiet, in power, it is off: that
 * says nothing about an echo, and what is known of it holds until it is on.
 */
const OFF = 1e-12;
/** At least; more for an echo that is louder than what was played. */
export const TURNED_DOWN_DB = -24;
const MOST_DOWN_DB = -60;
/** How far under what was played the echo that is still sent has to stay. */
const ECHO_LEFT_DB = -30;
/** How far above the loudest echo to expect one's own voice has to be. */
export const MARGIN_DB = 9;
/**
 * Echo in the mic, relative to what was played; learned from here on. It
 * starts high, for a phone at full volume whose browser cancels little. With
 * headphones there is none, and within seconds a quiet voice gets through.
 */
const START_ECHO_DB = -6;
const MIN_ECHO_DB = -40;
/**
 * Louder than this, what the microphone hears is taken for a voice, unless
 * an echo was measured to be louder: a loudspeaker a few centimetres from
 * the mic, whose volume control turns it up while its owner is silent, comes
 * back well above what was played. Without the measure, such an echo counted
 * as a voice, and went through as it was.
 */
const MAX_ECHO_DB = 3;
const MAX_FOUND_DB = 30;

/**
 * The loudness of both sides is compared in steps of about this length: of
 * as many blocks of sound as it takes, which is a little more.
 */
const FRAME_S = 0.01;
/** Over this many steps, */
const SPAN = 250;
/** for an echo up to this many steps late, */
const LAGS = 85;
/** every so many steps. */
const EVERY = 75;
/**
 * How many looks in a row have to agree before it is an echo. Two voices
 * may rise and fall alike for a moment; they don't keep their distance.
 */
const SURE_AFTER = 3;
/** Steps in which the others have to sound for it to say anything. */
const ENOUGH = 40;
/** How many steps beside the echo's distance still count as there. */
const NEAR = 2;
/** How alike both sides are for an echo; 1 is the same rise and fall. */
const ALIKE = 0.6;
const UNLIKE = 0.35;
/** The part of the steps that is under the loud end of an echo, */
const LOUD_END = 0.98;
/**
 * as the third quietest of this many looks has it: a word of the owner's in
 * three of them doesn't raise it, two looks at a quiet moment don't lower it.
 */
const LOUD_LOOKS = 6;
const LOUD_LOOK = 3;
/** Quieter than this against what was played, it is no echo to speak of. */
const NO_ECHO_DB = -35;
/** How many looks in a row find none before a known echo is forgotten. */
const GONE_AFTER = 5;
/**
 * And how many in which nothing in the microphone is like the others: half a
 * minute. Much longer than its owner speaks into their words at a stretch,
 * which looks the same for the while.
 */
const STALE_AFTER = 40;
const OTHERS_ON = 10 ** (OTHERS_ON_DB / 20);

/** The echo as measured. */
export type EchoFound = {
  /** Its loudness against what was played, in dB. */
  db: number;
  /** How long after it, in seconds. */
  delay: number;
};

export type EchoGuardState = {
  others: number;
  /** The loudest they were within the tail, in dB. */
  othersPeak: number;
  mic: number;
  micPeak: number;
  echo: number;
  loudFor: number;
  own: boolean;
  /** What the microphone is multiplied with now. */
  gain: number;
  /** See ECHO_TAIL_S. */
  tail: number;
  /** Null while none was found. */
  found: EchoFound | null;
  /** What may be one, and in how many looks it was seen. */
  maybe: (EchoFound & { looks: number }) | null;
  /**
   * How loud the echo gets, in dB against the loudest the others were within
   * the tail, look by look; the newest last.
   */
  loudLooks: number[];
  /** What to go by of that; null while it isn't known. */
  loudEnd: number | null;
  /** For how many seconds the others sounded while the microphone was on, */
  heard: number;
  /** and for how many of them the microphone was down. */
  down: number;
  /** The loudness of both sides, step by step; the newest last. */
  micSteps: Float32Array;
  othersSteps: Float32Array;
  /**
   * The microphone against the loudest the others were within the tail; -1
   * where they didn't sound, or it was off.
   */
  against: Float32Array;
  /** Room to sort in: the audio thread must not ask for memory. */
  shares: Float32Array;
  step: {
    mic: number;
    others: number;
    /** The microphone was off in a part of it. */
    off: boolean;
    for: number;
    count: number;
  };
  /** How long a step is, in seconds. */
  stepS: number;
  /** Looks in a row without an echo, and without anything like one. */
  gone: number;
  unlike: number;
};

export const startEchoGuard = (): EchoGuardState => ({
  others: 0,
  othersPeak: -100,
  mic: 0,
  micPeak: -100,
  echo: START_ECHO_DB,
  loudFor: 0,
  own: false,
  gain: 1,
  tail: ECHO_TAIL_S,
  found: null,
  maybe: null,
  loudLooks: [],
  loudEnd: null,
  heard: 0,
  down: 0,
  micSteps: new Float32Array(SPAN),
  othersSteps: new Float32Array(SPAN + LAGS),
  against: new Float32Array(SPAN).fill(-1),
  shares: new Float32Array(SPAN),
  step: { mic: 0, others: 0, off: false, for: 0, count: 0 },
  stepS: FRAME_S,
  gone: 0,
  unlike: 0,
});

const toDb = (power: number) => 10 * Math.log10(power + 1e-10);
const near = (from: number, to: number, dt: number, tau: number) =>
  from + (to - from) * (1 - Math.exp(-dt / tau));

/** What the given part of the first `count` shares is under, in dB. */
function partOf(s: EchoGuardState, count: number, part: number): number {
  const at = Math.min(count - 1, Math.floor(count * part));
  return 20 * Math.log10(s.shares.subarray(0, count).sort()[at] + 1e-10);
}

/**
 * How much of the others is in the microphone `lag` steps later, in dB; null
 * where they sounded too little to say. An echo is there in every step in
 * which they sounded, so the least that came back says it: someone who
 * speaks at the same time adds to some steps, and leaves others alone. And a
 * voice that only happened to rise and fall like theirs has gaps, in which
 * nearly nothing is left.
 */
function echoAt(s: EchoGuardState, lag: number): number | null {
  const { micSteps: mic, othersSteps: others, shares } = s;
  const from = LAGS - lag;
  let loudest = 0;
  for (let i = 0; i < SPAN; i++) loudest = Math.max(loudest, others[from + i]);
  let count = 0;
  for (let i = NEAR; i < SPAN - NEAR; i++) {
    const level = others[from + i];
    if (level <= OTHERS_ON || level <= loudest / 4) continue;
    // The distance is known to a step or two: the most around it counts,
    // or the end of every word would look like no echo.
    let back = 0;
    for (let k = i - NEAR; k <= i + NEAR; k++) back = Math.max(back, mic[k]);
    if (back > 0) shares[count++] = back / level;
  }
  return count < ENOUGH ? null : partOf(s, count, 0.1);
}

/**
 * Notes how loud the echo gets. Only from looks in which the microphone rises
 * and falls with the others: a voice in it is no echo.
 */
function noteLoudEnd(s: EchoGuardState): void {
  let count = 0;
  for (const share of s.against) if (share >= 0) s.shares[count++] = share;
  if (count < ENOUGH) return;
  s.loudLooks = [...s.loudLooks, partOf(s, count, LOUD_END)].slice(-LOUD_LOOKS);
  if (s.loudLooks.length < LOUD_LOOK) return;
  s.loudEnd = [...s.loudLooks].sort((a, b) => a - b)[LOUD_LOOK - 1];
}

/**
 * Looks for the others in the microphone: at which distance its loudness
 * follows theirs best, and how much of theirs it is then.
 */
function findEcho(s: EchoGuardState): void {
  const { micSteps: mic, othersSteps: others } = s;
  let sounding = 0;
  for (let i = LAGS; i < others.length; i++) {
    if (others[i] > OTHERS_ON) sounding++;
  }
  // Nobody spoke: that says nothing about an echo.
  if (sounding < ENOUGH) return;
  // Steps in which the microphone was off are left out of all this.
  let on = 0;
  let micMean = 0;
  for (const level of mic) {
    if (level > 0) on++;
    micMean += level;
  }
  if (on < SPAN / 2) return;
  micMean /= on;
  let micSpread = 0;
  for (const level of mic) if (level > 0) micSpread += (level - micMean) ** 2;

  let alike = 0;
  let lag = 0;
  for (let l = 0; l <= LAGS; l++) {
    // The microphone's step i belongs to the others' step i, `l` earlier.
    const from = LAGS - l;
    let mean = 0;
    for (let i = 0; i < SPAN; i++) if (mic[i] > 0) mean += others[from + i];
    mean /= on;
    let spread = 0;
    let both = 0;
    for (let i = 0; i < SPAN; i++) {
      if (mic[i] === 0) continue;
      const level = others[from + i] - mean;
      spread += level * level;
      both += level * (mic[i] - micMean);
    }
    const so = both / Math.sqrt(spread * micSpread + 1e-30);
    if (so > alike) [alike, lag] = [so, l];
  }

  if (alike >= ALIKE) noteLoudEnd(s);
  const db = echoAt(s, lag);
  const seen =
    alike >= ALIKE && db !== null && db > NO_ECHO_DB
      ? { db, delay: lag * s.stepS }
      : null;
  const agree = (a: EchoFound, b: EchoFound) =>
    Math.abs(a.delay - b.delay) < 0.05 && Math.abs(a.db - b.db) < 6;
  const between = (a: EchoFound, b: EchoFound) => ({
    db: (a.db + b.db) / 2,
    delay: (a.delay + b.delay) / 2,
  });

  if (seen && s.found && agree(s.found, seen)) {
    s.found = between(s.found, seen);
    s.maybe = null;
    s.gone = s.unlike = 0;
  } else {
    if (seen) {
      s.maybe =
        s.maybe && agree(s.maybe, seen)
          ? { ...between(s.maybe, seen), looks: s.maybe.looks + 1 }
          : { ...seen, looks: 1 };
    } else {
      s.maybe = null;
    }
    if (s.maybe && s.maybe.looks >= SURE_AFTER) {
      s.found = { db: s.maybe.db, delay: s.maybe.delay };
      s.maybe = null;
      s.gone = s.unlike = 0;
    } else if (s.found) {
      // Less than what comes back now, at its distance, the echo can't be:
      // the volume was turned down, or headphones were put on.
      const still = echoAt(s, Math.round(s.found.delay / s.stepS));
      if (still !== null) {
        if (still < s.found.db - 3) s.found.db = (s.found.db + still) / 2;
        s.gone = still > NO_ECHO_DB ? 0 : s.gone + 1;
      }
      s.unlike = alike < UNLIKE ? s.unlike + 1 : 0;
      if (s.gone >= GONE_AFTER || s.unlike >= STALE_AFTER) {
        s.found = s.loudEnd = null;
        s.loudLooks = [];
      }
    }
  }
  s.tail = s.found
    ? Math.min(MAX_TAIL_S, Math.max(ECHO_TAIL_S, s.found.delay + AFTER_ECHO_S))
    : ECHO_TAIL_S;
}

/** Notes how loud both sides were, and looks for an echo now and then. */
function measureEcho(
  s: EchoGuardState,
  mic: number,
  others: number,
  dt: number,
): void {
  const { step } = s;
  if (mic < OFF) step.off = true;
  step.mic += mic * dt;
  step.others += others * dt;
  step.for += dt;
  if (step.for < FRAME_S) return;
  s.micSteps.copyWithin(0, 1);
  const level = step.off ? 0 : Math.sqrt(step.mic / step.for);
  s.micSteps[SPAN - 1] = level;
  s.against.copyWithin(0, 1);
  s.against[SPAN - 1] =
    level > 0 && s.othersPeak > OTHERS_ON_DB
      ? level / 10 ** (s.othersPeak / 20)
      : -1;
  s.othersSteps.copyWithin(0, 1);
  s.othersSteps[SPAN + LAGS - 1] = Math.sqrt(step.others / step.for);
  s.stepS = step.for;
  step.mic = step.others = step.for = 0;
  step.off = false;
  if (++step.count % EVERY === 0) findEcho(s);
}

/** Goes on by `dt` seconds, given the mean square of both sides. */
export function guardEcho(
  s: EchoGuardState,
  mic: number,
  others: number,
  dt: number,
): EchoGuardState {
  measureEcho(s, mic, others, dt);
  s.others = near(s.others, others, dt, 0.005);
  // The loudest the others were within the tail: louder than that, plus
  // what the room adds, no echo of them can be now. It once was their last
  // peak, held for the tail. But a sentence fades, each syllable a little
  // quieter than the one before: no new peak came, the old one ran out in
  // the gap between two words, and the echo of the last word went through.
  let loudest = 0;
  const steps = s.othersSteps;
  const from = Math.max(0, steps.length - Math.ceil(s.tail / s.stepS));
  for (let i = from; i < steps.length; i++) {
    if (steps[i] > loudest) loudest = steps[i];
  }
  s.othersPeak = Math.max(toDb(s.others), toDb(loudest * loudest));
  const sounding = s.othersPeak > OTHERS_ON_DB;
  const on = mic >= OFF;

  s.mic = near(s.mic, mic, dt, 0.015);
  const micDb = toDb(s.mic);
  // Falls slowly enough to hold through the gaps between syllables.
  s.micPeak = Math.max(micDb, s.micPeak - 40 * dt);

  const needed = Math.max(s.othersPeak, OTHERS_ON_DB) + s.echo + MARGIN_DB;
  s.loudFor = micDb > needed ? s.loudFor + dt : 0;
  s.own = s.own ? s.micPeak > needed : s.loudFor >= 0.03;

  if (sounding && on) {
    // One's own voice says little about the echo, but a loud one that was
    // taken for a voice must not stay so for good.
    // It sinks slower than it rises: with two who talk at once, each gap of
    // the owner's would else look like headphones.
    const up = s.own ? 1 : 8;
    const change = s.micPeak - s.othersPeak - s.echo;
    s.echo += Math.max(-3.25 * dt, Math.min(up * dt, change));
    // What was measured is known: the slower learning stays close to it. A
    // voice that is a little louder than the echo is then heard for good,
    // and an echo that is louder than a voice may be is held all the same.
    // Where the echo varies, that is from its quiet to its loud end, and near
    // the loud one: by the quiet one alone, each loud moment was a voice.
    let [least, most] = [MIN_ECHO_DB, MAX_ECHO_DB];
    if (s.found) {
      const { db } = s.found;
      const loud = Math.min(MAX_FOUND_DB, Math.max(db, s.loudEnd ?? db));
      least = Math.max(MIN_ECHO_DB, Math.min(MAX_FOUND_DB, db), loud - 1);
      most = Math.max(least, loud + 3);
    }
    s.echo = Math.max(least, Math.min(most, s.echo));
  }

  const down = sounding && !s.own;
  // Down far enough that a loud echo is as far away as a quiet one.
  const downDb = Math.max(
    MOST_DOWN_DB,
    Math.min(TURNED_DOWN_DB, ECHO_LEFT_DB - s.echo),
  );
  s.gain = near(
    s.gain,
    down ? 10 ** (downDb / 20) : 1,
    dt,
    down ? 0.004 : 0.02,
  );
  if (sounding && on) {
    s.heard += dt;
    if (s.gain < 0.5) s.down += dt;
  }
  return s;
}
