/**
 * What to ask someone about notifications on this device, if anything. They
 * are off until someone turns them on, and few find the bell by themselves; so
 * whoever hasn't decided is asked, once, and not again after an answer.
 */
import type { PushHere } from "./push.js";

export type Question =
  /** Never decided here. */
  | "turn-on"
  /** The same on an iPhone or iPad, where it takes the Home Screen first. */
  | "install"
  /** They were on here, and the browser no longer lets them through. */
  | "again"
  /** The same, and only the browser's own settings can change it. */
  | "blocked"
  /** They are on here, but nobody chose yet what they tell of. */
  | "what-about";

const STORAGE_KEY = "power-chat:push-asked";
/** Whoever left it on the screen in so many visits has answered as well. */
const VISITS = 3;

/** What someone chose for a chat, as the server last said it. */
type Heard = { level: string; chosen: boolean; mutedUntil: string | null };
type Asked = {
  address: string;
  /** How often each was shown, by question and chat. */
  visits: Record<string, number>;
  /** By chat. Older versions leave it out. */
  heard?: Record<string, Heard>;
};

/**
 * Remembers the answers of whoever is signed in here, and nobody else's. A
 * chat's `serverId` of null means every chat in this browser.
 */
export function createPushAsk(storage: Pick<Storage, "getItem" | "setItem">) {
  const load = (address: string): Asked => {
    try {
      const asked = JSON.parse(
        storage.getItem(STORAGE_KEY) ?? "null",
      ) as Asked | null;
      if (asked?.address === address) return asked;
    } catch {
      // Something else is in there.
    }
    return { address, visits: {} };
  };
  const visitsOf = (address: string) => load(address).visits;
  const keyOf = (question: Question, serverId: string | null) =>
    serverId === null ? question : `${question}|${serverId}`;
  const save = (asked: Asked) => {
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(asked));
    } catch {
      // The storage is full: then it is asked again another time.
    }
  };
  const note = (address: string, visits: Asked["visits"]) => {
    const asked = load(address);
    save({ ...asked, visits: { ...asked.visits, ...visits } });
  };
  /** The last choice of what to hear of, by wallet and chat. */
  const choices = new Map<string, object>();
  return {
    /** Kept for the next page, which knows it then without asking. */
    hear(address: string, serverId: string, now: Heard): void {
      const { level, chosen, mutedUntil } = now;
      const asked = load(address);
      const heard = {
        ...asked.heard,
        [serverId]: { level, chosen, mutedUntil },
      };
      save({ ...asked, heard });
    },
    heard(address: string, serverId: string): Heard | null {
      const last = load(address).heard?.[serverId];
      if (!last) return null;
      const isOver = new Date(last.mutedUntil ?? 0).getTime() <= Date.now();
      return isOver ? { ...last, mutedUntil: null } : last;
    },
    /** Someone chooses what to hear of. Tells whether that is still the last. */
    choosing(address: string, serverId: string): () => boolean {
      const key = `${address}|${serverId}`;
      const mine = {};
      choices.set(key, mine);
      return () => choices.get(key) === mine;
    },
    /** To be called once in a visit in which it shows. */
    shown(address: string, serverId: string, question: Question): void {
      const key = keyOf(question, serverId);
      note(address, { [key]: (visitsOf(address)[key] ?? 0) + 1 });
    },
    answered: (address: string, serverId: string | null, question: Question) =>
      note(address, { [keyOf(question, serverId)]: VISITS }),
    isAnswered: (
      address: string,
      serverId: string,
      question: Question,
    ): boolean =>
      [serverId, null].some(
        (chat) => (visitsOf(address)[keyOf(question, chat)] ?? 0) >= VISITS,
      ),
    /** What was in order again may break again. */
    forget(address: string, serverId: string, question: Question): void {
      const visits = visitsOf(address);
      const keys = [keyOf(question, serverId), keyOf(question, null)];
      if (!keys.some((key) => visits[key])) return;
      note(address, Object.fromEntries(keys.map((key) => [key, 0])));
    },
  };
}

export function questionFor(about: {
  support: "ready" | "install-first" | "denied" | "unsupported";
  here: PushHere;
  /** What they chose for this server; null while that isn't known. */
  settings: {
    level: string;
    chosen: boolean;
    mutedUntil: string | null;
  } | null;
  /** Nobody else is in the chat yet. */
  alone: boolean;
}): Question | null {
  const { support, here, settings, alone } = about;
  if (alone) return null;
  // Whoever wants to hear nothing isn't asked how.
  if (settings?.mutedUntil) return null;
  if (settings?.chosen && settings.level === "NOTHING") return null;
  if (support === "install-first") return "install";
  if (support === "denied" && here === "not-allowed") return "blocked";
  if (support !== "ready") return null;
  if (here === "off") return "turn-on";
  if (here === "not-allowed") return "again";
  return settings?.chosen ? null : "what-about";
}
