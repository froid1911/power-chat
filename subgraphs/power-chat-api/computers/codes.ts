/**
 * The codes that link a computer: good once, for ten minutes. The first half
 * says which one is meant, the second has to be right within a few tries. So
 * nobody can go through the second halves, and wrong codes keep nobody else's
 * from working.
 */
import { randomInt } from "node:crypto";
import { isSame } from "./secret.js";

export const CODE_MS = 10 * 60_000;
const MOST_TRIES = 5;
/** Without letters and digits that look like others. */
const SIGNS = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const HALF = 4;

const half = () =>
  Array.from({ length: HALF }, () => SIGNS[randomInt(SIGNS.length)]).join("");

type Kept<T> = { second: string; of: T; until: number; tries: number };

export class Codes<T> {
  private readonly kept = new Map<string, Kept<T>>();

  constructor(private readonly now: () => number) {}

  make(of: T): { code: string; until: number } {
    this.tidy();
    let first = half();
    while (this.kept.has(first)) first = half();
    const second = half();
    const until = this.now() + CODE_MS;
    this.kept.set(first, { second, of, until, tries: 0 });
    return { code: `${first}-${second}`, until };
  }

  /** What a code was made for. It is used up then. */
  take(given: string): T | null {
    this.tidy();
    const code = given.toUpperCase().replace(/[^A-Z\d]/g, "");
    if (code.length !== 2 * HALF) return null;
    const first = code.slice(0, HALF);
    const found = this.kept.get(first);
    if (!found) return null;
    if (!isSame(code.slice(HALF), found.second)) {
      found.tries += 1;
      if (found.tries >= MOST_TRIES) this.kept.delete(first);
      return null;
    }
    this.kept.delete(first);
    return found.of;
  }

  end(which: (of: T) => boolean): void {
    for (const [first, { of }] of this.kept) {
      if (which(of)) this.kept.delete(first);
    }
  }

  private tidy(): void {
    const now = this.now();
    for (const [first, { until }] of this.kept) {
      if (until <= now) this.kept.delete(first);
    }
  }
}
