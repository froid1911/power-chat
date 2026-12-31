/**
 * How much one person, or a program that is signed in as one, writes in a
 * while. Only what comes in through the calls of the app is counted: what
 * bots, jobs, webhooks and calls write goes to {@link MessageStore} itself,
 * and those that others drive from outside have a pace of their own there.
 *
 * Everyone may write a lot at once, and gets room for one more every moment.
 * So whoever had too much waits a second and not a whole minute, as they
 * would with a count per minute.
 */
import { GraphQLError } from "graphql";
import { cache } from "../core/cache.js";

/** So many are remembered. Whoever wrote longest ago has room again by then. */
const MOST_PEOPLE = 2_000;

export class Allowance {
  private readonly people = new Map<string, { room: number; at: number }>();

  constructor(
    /** So much at once, after a pause. */
    private readonly most: number,
    /** Room for one more comes back in this time. */
    private readonly everyMs: number,
  ) {}

  /** Takes room for one: 0, or how long it takes until there is some. */
  take(personId: string, now: number): number {
    const last = this.people.get(personId);
    const since = last ? Math.max(0, now - last.at) / this.everyMs : 0;
    const room = last ? Math.min(this.most, last.room + since) : this.most;
    const isFree = room >= 1;
    this.people.delete(personId);
    this.people.set(personId, { room: isFree ? room - 1 : room, at: now });
    if (this.people.size > MOST_PEOPLE) {
      for (const oldest of this.people.keys()) {
        this.people.delete(oldest);
        break;
      }
    }
    return isFree ? 0 : Math.ceil((1 - room) * this.everyMs);
  }
}

/**
 * Well above what people do. Who types fast sends a short message every two
 * or three seconds. The app sends one after the other, so what waited for the
 * connection, or was forwarded, comes as a quick row of ten or twenty; files
 * go ten to a message. Reactions are quicker: a tap each, five in a second.
 */
const LIMITS = {
  posts: { most: 60, everyMs: 1_000 },
  /** Editing and deleting. */
  changes: { most: 60, everyMs: 1_000 },
  reactions: { most: 100, everyMs: 500 },
};

/**
 * An app from before there was a limit sends a message again after this code
 * alone, however often, in order; any other marks it as failed. The app reads
 * `retryAfterMs`, and so can a program.
 */
const SENT_AGAIN = "INTERNAL_SERVER_ERROR";

/**
 * Counts one, or refuses it. To be called right before something is written:
 * what is refused for another reason, or was there already, takes no room.
 */
export function takeRoom(what: keyof typeof LIMITS, personId: string): void {
  const { most, everyMs } = LIMITS[what];
  const allowances = (cache().allowances ??= {});
  const allowance = (allowances[what] ??= new Allowance(most, everyMs));
  const retryAfterMs = allowance.take(personId, Date.now());
  if (retryAfterMs === 0) return;
  throw new GraphQLError("That was a lot at once. Try again in a moment.", {
    extensions: {
      code: what === "posts" ? SENT_AGAIN : "TOO_MUCH_AT_ONCE",
      retryAfterMs,
    },
  });
}
