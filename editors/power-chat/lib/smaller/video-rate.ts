/**
 * How many bits a video gets, second by second: what samples say about all of
 * it, and how a limit is kept to while it is made. Plain sums.
 */

/** Seconds that are planned as one: enough of them to make up for a mistake. */
export const spanFor = (duration: number) =>
  Math.min(10, Math.max(1, duration / 30));

/** Bits a second below which there is no use in asking. */
export const LOWEST = 10_000;

/** What a few seconds took, in one way to make it. */
export type Clip = {
  seconds: number;
  /** Bytes that these seconds have in the original. */
  was: number;
  /** Bytes that they took, without the picture they begin with. */
  bytes: number;
  /** Bytes of that first, whole picture. */
  key: number;
};

const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);

/**
 * Bytes that all of it takes, from its samples. Where much happens, the
 * original has more bytes, too; half goes by that, and half by time alone.
 */
export function wholeOf(
  clips: Clip[],
  duration: number,
  was: number,
  keyEvery: number,
): number {
  const seconds = sum(clips.map((clip) => clip.seconds));
  if (seconds === 0) return 0;
  const bytes = sum(clips.map((clip) => clip.bytes));
  const byTime = (bytes / seconds) * duration;
  const sampled = sum(clips.map((clip) => clip.was));
  const byWeight = sampled > 0 ? (bytes / sampled) * was : byTime;
  const keys = Math.ceil(duration / keyEvery);
  const key = sum(clips.map((clip) => clip.key)) / clips.length;
  return (byTime + byWeight) / 2 + keys * key;
}

/** The most that each may have, so that all of them keep to `room`. */
export function levelFor(wants: number[], room: number): number {
  let left = room;
  const sorted = [...wants].sort((a, b) => a - b);
  for (const [i, want] of sorted.entries()) {
    const each = left / (sorted.length - i);
    if (want >= each) return Math.max(0, each);
    left -= want;
  }
  return Infinity;
}

/**
 * Tells the encoder's rate for each span, so that quiet parts keep what they
 * need, busy ones get less, and all of it keeps to the room there is.
 */
export function createBudget(
  /** Bytes of each span in the original. */
  was: number[],
  {
    room,
    natural,
    most,
    span,
  }: { room: number; natural: number; most: number; span: number },
) {
  const all = sum(was) || 1;
  const wants = was.map(
    (bytes) => (natural * (bytes / all + 1 / was.length)) / 2,
  );
  let used = 0;
  let asked = Infinity;
  let isHeld = false;
  let isIgnored = false;
  /** An encoder may take more than it is given, or less. */
  let over = 1;
  return {
    /** The encoder took much more than it was asked to in the last span. */
    get isIgnored() {
      return isIgnored;
    },
    /** Bits a second for this span, after `bytes` for all before it. */
    rateFor(index: number, bytes: number): number {
      const took = bytes - used;
      used = bytes;
      isIgnored = isHeld && took > asked * 1.4;
      if (isHeld && asked > 0 && took > 0)
        over = Math.min(3, Math.max(0.7, (over + took / asked) / 2));
      const level = levelFor(wants.slice(index), room - bytes);
      asked = level;
      isHeld = level < (wants[index] ?? 0);
      const rate = isHeld ? ((level / over) * 8) / span : most;
      return Math.round(Math.min(most, Math.max(LOWEST, rate)));
    },
  };
}
