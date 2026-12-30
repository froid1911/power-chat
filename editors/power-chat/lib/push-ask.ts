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

/** How often each was shown, by question and chat. */
type Asked = { address: string; visits: Record<string, number> };

/**
 * Remembers the answers of whoever is signed in here, and nobody else's. A
 * chat's `serverId` of null means every chat in this browser.
 */
export function createPushAsk(storage: Pick<Storage, "getItem" | "setItem">) {
  const visitsOf = (address: string): Asked["visits"] => {
    try {
      const asked = JSON.parse(
        storage.getItem(STORAGE_KEY) ?? "null",
      ) as Asked | null;
      return asked?.address === address ? asked.visits : {};
    } catch {
      return {};
    }
  };
  const keyOf = (question: Question, serverId: string | null) =>
    serverId === null ? question : `${question}|${serverId}`;
  const note = (address: string, visits: Asked["visits"]) => {
    try {
      storage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          address,
          visits: { ...visitsOf(address), ...visits },
        } satisfies Asked),
      );
    } catch {
      // The storage is full: then it is asked again another time.
    }
  };
  /** The last choice of what to hear of, by wallet and chat. */
  const choices = new Map<string, object>();
  return {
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
