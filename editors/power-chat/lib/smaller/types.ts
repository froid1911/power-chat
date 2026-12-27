/** What the page and the worker say to each other. Types only: it is no code. */

/** For a picture, "small" and "original". */
export type Size = "small" | "hd" | "original";

export type Job = {
  file: File;
  size: Size;
  /** The most bytes that this Switchboard takes. */
  limit: number;
  /** Endings that nobody may send here. */
  blocked: string[];
  /** Another try failed: only take out the place, and say this. */
  note?: string;
};

export type Outcome =
  /** It is no picture and no video: it goes as it is. */
  | { as: "other" }
  | {
      as: "ready";
      file: File;
      /** What else it can be made, with what it is now. None: there is no choice. */
      sizes: Size[];
      /** Why it isn't what was asked for. */
      note?: string;
    }
  /** Its place can't be taken out: whoever sends it decides. */
  | { as: "asks" }
  /** It can't be sent like this, and why. */
  | { as: "no"; why: string; sizes: Size[] };

export type Said =
  | "ready"
  | { id: number; progress: number }
  | { id: number; outcome: Outcome };
