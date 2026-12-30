/**
 * What to do with a video of this size and rate: plain sums, apart from the
 * library that does it. Only what loads the library loads this.
 */
import type { About, Lowered, Measured, Size, TooLarge } from "./types.js";

export type VideoFacts = {
  bytes: number;
  /** Seconds. */
  duration: number;
  /** As it is shown, turned. */
  width: number;
  height: number;
  codec: string | null;
  /** Pictures a second, about. */
  fps: number;
  audio: { codec: string | null; rate: number; channels: number } | null;
};

/**
 * The most bits a second for a full frame at 30 pictures a second. The
 * encoder takes less where little happens: software encoders keep to a
 * quality below this, and what they really take is measured (video-look.ts).
 */
export const PRESETS = {
  hd: { short: 1080, long: 1920, video: 4_500_000, audio: 192_000, fps: 60 },
  small: { short: 720, long: 1280, video: 2_000_000, audio: 128_000, fps: 30 },
  smallest: { short: 480, long: 854, video: 900_000, audio: 96_000, fps: 30 },
} as const;
export type Preset = keyof typeof PRESETS;

/** To fit the server's limit, the rate may go down to this part of it. */
const LEAST = 0.45;
/** Before it goes that far, a screen recording gets fewer pictures. */
const LITTLE = 0.8;
/** Enough for speech: in stereo, in mono, and where it is that or nothing. */
const SPEECH = { stereo: 96_000, mono: 64_000, least: 48_000 };
/** In a few seconds an encoder gets by with less than in a long video. */
const LONGER = 1.25;
/** What the encoder may miss the limit by. */
const ROOM = 0.985;
/** Bytes that the file has besides, for each picture and piece of sound. */
const PER_PICTURE = 12;
const SOUND_OVERHEAD = 2_500;

/** One way to make it: how large, and how many pictures a second. */
export type Step = {
  /** The same for the same frame and pictures a second. */
  id: string;
  size: Preset;
  width: number;
  height: number;
  /** Only where the original has more. */
  fps?: number;
  /** Pictures a second that come of it. */
  pictures: number;
  /** The most bits a second. */
  rate: number;
  /** It is good enough with this part of what it would take. */
  least: number;
};

/** Null: the sound is taken as it is, or there is none. */
export type Sound = { rate: number; isMono: boolean } | null;

export type VideoPlan =
  /** Only written anew, without its place. */
  | { do: "repack" }
  | {
      do: "encode";
      step: Step;
      sound: Sound;
      /** Bytes that the pictures may take, and would take without a limit. */
      room: number;
      natural: number;
      /** What had to be lowered for the limit. */
      lowered: Lowered;
    }
  | ({ do: "no" } & TooLarge);

const even = (length: number) => Math.max(2, Math.round(length / 2) * 2);

/** Fits the frame, lying or standing, and is never larger than it was. */
export function frameFor(
  width: number,
  height: number,
  preset: { short: number; long: number },
) {
  const scale = Math.min(
    1,
    preset.short / Math.min(width, height),
    preset.long / Math.max(width, height),
  );
  return { width: even(width * scale), height: even(height * scale) };
}

const isMoreThan = (facts: VideoFacts, size: Preset) => {
  const { short, long } = PRESETS[size];
  return (
    Math.min(facts.width, facts.height) > short ||
    Math.max(facts.width, facts.height) > long
  );
};

/** What can be chosen: each only where it would be another than the next. */
export function sizesFor(facts: VideoFacts, canEncode: boolean): Size[] {
  if (!canEncode) return [];
  return [
    ...(isMoreThan(facts, "smallest") ? (["smallest"] as const) : []),
    "small",
    ...(isMoreThan(facts, "small") ? (["hd"] as const) : []),
    "original",
  ];
}

const allRate = ({ bytes, duration }: VideoFacts) => (bytes * 8) / duration;
const soundRate = (facts: VideoFacts) =>
  facts.audio ? Math.min(facts.audio.rate || 128_000, allRate(facts)) : 0;

/**
 * The ways from the chosen size down, by what costs people least. Text on a
 * screen has to stay readable, so there fewer pictures a second come first;
 * what a camera films has to move well, so there the frame gets smaller first.
 */
export function stepsFor(
  facts: VideoFacts,
  size: Preset,
  isStill: boolean,
): Step[] {
  const has = Math.max(1, allRate(facts) - soundRate(facts));
  const ways: Array<[Preset, number, number]> = isStill
    ? [
        ["hd", 30, LITTLE],
        ["hd", 15, LEAST],
        ["small", 30, LITTLE],
        ["small", 15, LEAST],
        ["smallest", 15, LEAST],
        ["smallest", 10, LEAST],
      ]
    : [
        ["hd", 60, LEAST],
        ["small", 30, LEAST],
        ["smallest", 30, LEAST],
        ["smallest", 15, LEAST],
      ];
  const first = ways.findIndex(([way]) => way === size);
  const steps = ways.slice(first).map(([way, most, least]): Step => {
    const preset = PRESETS[way];
    const frame = frameFor(facts.width, facts.height, preset);
    const fps = facts.fps > most * 1.05 ? most : undefined;
    const pictures = fps ?? facts.fps;
    const area = (frame.width * frame.height) / (preset.short * preset.long);
    // Half the pixels need more than half the bits, twice the pictures less
    // than twice.
    const wanted =
      preset.video *
      (isStill ? 0.5 : 1) *
      Math.min(1, area) ** 0.75 *
      (Math.max(isStill ? 0 : 30, pictures) / 30) ** 0.5;
    const rate = Math.round(Math.min(wanted, has));
    return {
      id: `${frame.width}x${frame.height}@${Math.round(pictures)}`,
      size: way,
      ...frame,
      ...(fps ? { fps } : {}),
      pictures,
      rate,
      least,
    };
  });
  // A small video, or one with few pictures, has fewer ways: of those that are
  // alike the first stays, and may lower its rate as far as the last.
  const others: Step[] = [];
  for (const step of steps) {
    const before = others.at(-1);
    if (
      before?.width === step.width &&
      before.height === step.height &&
      before.pictures === step.pictures
    )
      before.least = Math.min(before.least, step.least);
    else others.push(step);
  }
  return others;
}

/** Ways to take the sound, the best first. */
function soundsFor(facts: VideoFacts, preset: Preset): Array<[Sound, number]> {
  const { audio } = facts;
  if (!audio) return [[null, 0]];
  const isMono = audio.channels < 2;
  const most = PRESETS[preset].audio / (isMono ? 2 : 1);
  const ways: Array<[Sound, number]> = [
    ...(isMono || most <= SPEECH.stereo ? [] : [most]),
    ...(isMono ? [most] : [SPEECH.stereo]),
  ].map((rate) => [{ rate, isMono }, rate]);
  for (const rate of [SPEECH.mono, SPEECH.least])
    ways.push([{ rate, isMono: true }, rate]);
  // AAC stays as it is, unless it is much larger.
  const isAac = audio.codec === "aac";
  return ways
    .map(([sound, rate]): [Sound, number] =>
      isAac && audio.rate <= rate * 1.3 ? [null, audio.rate] : [sound, rate],
    )
    .filter(([, rate], i, all) => i === 0 || rate < all[i - 1][1]);
}

/** Bytes of all but the pictures themselves. */
const besides = (facts: VideoFacts, step: Step, sound: number) =>
  ((sound + (sound ? SOUND_OVERHEAD : 0)) / 8 + PER_PICTURE * step.pictures) *
  facts.duration;

/** Whether nothing has to be measured: even the most bits would fit. */
export const surelyFits = (facts: VideoFacts, step: Step, limit: number) => {
  const [[, sound]] = soundsFor(facts, step.size);
  return (
    (step.rate / 8) * facts.duration + besides(facts, step, sound) <=
    limit * 0.93
  );
};

/** Bytes of the pictures in each step, as far as samples say them. */
type Samples = Readonly<Pick<Measured, "natural" | "least">>;
const NO_SAMPLES: Samples = { natural: {}, least: {} };

/** Bytes under which a step isn't good enough, or can't get. */
const leastOf = (step: Step, natural: number, { least }: Samples) =>
  Math.max(natural * step.least, (least[step.id] ?? 0) * LONGER);

/** The best of one step for this limit, if it is good enough. */
function within(
  facts: VideoFacts,
  step: Step,
  natural: number,
  samples: Samples,
  limit: number,
) {
  let last;
  for (const [sound, rate] of soundsFor(facts, step.size)) {
    const room = limit * ROOM - besides(facts, step, rate);
    last = { sound, room, total: natural + besides(facts, step, rate) };
    if (room >= natural) return last;
  }
  return last && last.room >= leastOf(step, natural, samples) ? last : null;
}

/** How large it gets in each size, where that was measured; null: too large. */
export function aboutSizes(
  facts: VideoFacts,
  isStill: boolean,
  samples: Samples,
  limit: number,
): About {
  const about: About = {};
  // Each from its own steps: of two sizes that come out alike, the steps from
  // the larger one have only that.
  for (const size of ["hd", "small", "smallest"] as const)
    for (const step of stepsFor(facts, size, isStill)) {
      const natural = samples.natural[step.id];
      if (step.size !== size || about[size] || natural === undefined) continue;
      const fit = within(facts, step, natural, samples, limit);
      about[size] = fit && Math.min(fit.total, limit * ROOM);
    }
  return about;
}

export function planVideo(
  facts: VideoFacts,
  size: Size,
  limit: number,
  canEncode: boolean,
  isStill = false,
  /** Bytes that the pictures take in each step; else the most is meant. */
  samples: Samples = NO_SAMPLES,
): VideoPlan {
  const { bytes, duration } = facts;
  const asIs: VideoPlan =
    bytes <= limit * 1.02 ? { do: "repack" } : { do: "no" };
  if (size === "original" || !canEncode || !(duration > 0)) return asIs;

  const naturalOf = (step: Step) =>
    samples.natural[step.id] ?? (step.rate / 8) * duration;
  const steps = stepsFor(facts, size, isStill);
  const [first] = steps;
  const has = Math.max(1, allRate(facts) - soundRate(facts));
  if (
    facts.codec === "avc" &&
    first.width >= facts.width - 1 &&
    !first.fps &&
    has <= first.rate * 1.25 &&
    bytes <= limit
  )
    return { do: "repack" };

  for (const step of steps) {
    const natural = naturalOf(step);
    const fit = within(facts, step, natural, samples, limit);
    if (!fit) continue;
    const { sound, room } = fit;
    const lowered: Lowered = {};
    if (step.pictures < Math.min(30, facts.fps) - 0.5)
      lowered.pictures = step.pictures;
    if (step.height !== first.height) lowered.lines = PRESETS[step.size].short;
    if (sound?.isMono && (facts.audio?.channels ?? 1) > 1) lowered.mono = true;
    return { do: "encode", step, sound, room, natural, lowered };
  }
  if (bytes <= limit) return { do: "repack" };
  const least = Math.min(
    ...steps.map((step) => {
      const [, sound] = soundsFor(facts, step.size).at(-1)!;
      return (
        leastOf(step, naturalOf(step), samples) + besides(facts, step, sound)
      );
    }),
  );
  if (least >= bytes) return { do: "no" };
  const part = Math.min(0.97, (limit * ROOM) / least);
  return {
    do: "no",
    made: Math.max(least, limit * 1.01),
    guessed: true,
    fits: part * duration,
  };
}
