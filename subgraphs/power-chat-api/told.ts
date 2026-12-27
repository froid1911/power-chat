/**
 * What told someone of a message on each of their devices: an open page
 * there, or a push. A page shows a message at once, and a push comes some
 * seconds later; whichever is first has told it there, and the other leaves
 * it. A page that is frozen, or lost its connection, says nothing, and so
 * holds back nothing.
 */

/** A push waits this long at most for someone to leave the chat. */
const KEEP_MS = 12 * 60 * 60 * 1000;
const MOST = 20_000;

type Told = {
  at: number;
  /** The devices whose page did, and those that a push went to. */
  pages: Set<string>;
  pushed: Set<string>;
};

export class ToldBook {
  /** By message and person, the oldest first. */
  private readonly told = new Map<string, Told>();
  /** Messages that nobody is to be notified of. */
  private readonly quiet = new Set<string>();

  /** Nobody is told of this one, such as the card of a bot's task. */
  hush(messageId: string): void {
    this.quiet.add(messageId);
    if (this.quiet.size > MOST) {
      for (const oldest of this.quiet) {
        this.quiet.delete(oldest);
        break;
      }
    }
  }

  isQuiet(messageId: string): boolean {
    return this.quiet.has(messageId);
  }

  /** A page wants to tell of it. False where that was done already. */
  byPage(
    userId: string,
    messageId: string,
    device: string,
    at: number,
  ): boolean {
    const { pages, pushed } = this.entry(userId, messageId, at);
    if (pages.has(device) || pushed.has(device)) return false;
    pages.add(device);
    return true;
  }

  /** A push tells of it there; or it was refused, and a page may again. */
  byPush(
    userId: string,
    messageId: string,
    device: string,
    at: number,
    isOn: boolean,
  ): void {
    const { pushed } = this.entry(userId, messageId, at);
    if (isOn) pushed.add(device);
    else pushed.delete(device);
  }

  /** Whether a page told of it, on this device or, without one, on any. */
  isTold(userId: string, messageId: string, device?: string): boolean {
    const pages = this.told.get(keyOf(userId, messageId))?.pages;
    if (!pages) return false;
    return device === undefined ? pages.size > 0 : pages.has(device);
  }

  private entry(userId: string, messageId: string, at: number): Told {
    const key = keyOf(userId, messageId);
    let told = this.told.get(key);
    if (!told) {
      this.forget(at);
      told = { at, pages: new Set(), pushed: new Set() };
      this.told.set(key, told);
    }
    return told;
  }

  private forget(now: number): void {
    for (const [key, { at }] of this.told) {
      if (this.told.size < MOST && now - at < KEEP_MS) return;
      this.told.delete(key);
    }
  }
}

const keyOf = (userId: string, messageId: string) => `${messageId}\n${userId}`;
