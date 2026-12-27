/** What the page and the worker say to each other. Types only: it is no code. */

/** For a picture, "small" and "original". */
export type Size = "smallest" | "small" | "hd" | "original";

/** Bytes it would have in a size, as far as that was worked out; null: too large. */
export type About = Partial<Record<Size, number | null>>;

export type Job = {
  file: File;
  size: Size;
  /** The most bytes that this Switchboard takes. */
  limit: number;
  /** Endings that nobody may send here. */
  blocked: string[];
  /** Another try failed: only take out the place, and say this. */
  note?: string;
  /** What samples of it said, when it was made in another size. */
  measured?: Measured;
};

/** What a few seconds of a video say about all of it. */
export type Measured = {
  /** Little moves in it, as on a screen. */
  isStill: boolean;
  /** Bytes that its pictures take, by frame and pictures a second. */
  natural: Partial<Record<string, number>>;
  /** The same as small as the encoder can make them, for the last ways. */
  least: Partial<Record<string, number>>;
};

export type Outcome =
  /** It is no picture and no video: it goes as it is. */
  | { as: "other" }
  | {
      as: "ready";
      file: File;
      /** What else it can be made, with what it is now. None: there is no choice. */
      sizes: Size[];
      about?: About;
      measured?: Measured;
      /** Why it isn't what was asked for. */
      note?: string;
      /** What had to be lowered to send it, in words. */
      lowered?: string;
    }
  /** Its place can't be taken out: whoever sends it decides. */
  | { as: "asks" }
  /** It can't be sent like this, and why. */
  | {
      as: "no";
      why: string;
      help?: string;
      sizes: Size[];
      about?: About;
      measured?: Measured;
    };

/** How far a job is. */
export type Progress = {
  /** 0 to 1. */
  part: number;
  /** Before it is made: it waits for another, or tries how small it gets. */
  doing?: "waits" | "looks";
  /** Seconds that are left, once that is known. */
  left?: number;
  /** What it can be made, said once, so that nobody has to wait to choose. */
  sizes?: Size[];
  about?: About;
};

export type Said =
  | "ready"
  | { id: number; progress: Progress }
  /** "page": a worker may not load what this needs, but the page may. */
  | { id: number; outcome: Outcome | ForPage };

export type ForPage = { as: "page"; measured?: Measured };

/** How a job tells how far it is, and hears that nobody waits for it. */
export type Watch = {
  onProgress: (progress: Progress) => void;
  /** Only where the page does it itself: a worker is ended instead. */
  signal?: AbortSignal;
};

/** What the part for videos answers; worker.ts puts it into words. */
export type VideoOutcome =
  | ForPage
  | { as: "asks" }
  | {
      as: "ready";
      blob: Blob;
      /** It has become an MP4. */
      isMp4: boolean;
      sizes: Size[];
      about?: About;
      measured?: Measured;
      /** It should have become smaller, and didn't. */
      failed: boolean;
      lowered?: Lowered;
    }
  | ({
      as: "no";
      sizes: Size[];
      about?: About;
      measured?: Measured;
    } & TooLarge);

/** What had to be lowered for the limit. */
export type Lowered = {
  /** Pictures a second now. */
  pictures?: number;
  /** Lines of a picture now, such as 480. */
  lines?: number;
  /** One channel of sound instead of two. */
  mono?: boolean;
};

export type TooLarge = {
  /** Bytes it would have when it is smaller; none, if it can't be made so. */
  made?: number;
  /** That was only worked out. */
  guessed?: boolean;
  /** Seconds of it that would fit, and seconds that it has. */
  fits?: number;
  duration?: number;
  /** It isn't the size: this browser couldn't do it. */
  failed?: boolean;
};
