/**
 * Whom a call reached, in words for whoever called. The server finds out
 * (subgraphs/power-chat-api/calls.ts): a window that shows the call, a device
 * that took its notification, or neither. Without this, "No answer" looked
 * the same whether a phone rang for 45 seconds or nothing at all happened.
 */
import { useSyncExternalStore } from "react";

export type CallReach = {
  userId: string;
  /** FINDING until it is known; see Reach in the API's calls.ts. */
  state: "FINDING" | "RINGING" | "NOTIFIED" | "NOWHERE";
  /** They use an app that is out of date, and doesn't show the call. */
  unheard: boolean;
};

/**
 * Whether a call rings for someone where they can see and hear it: a window
 * of theirs shows it. A server from before it could tell isn't doubted.
 */
export const ringsAt = (
  call: { ringing: readonly string[]; reach?: readonly CallReach[] },
  userId: string,
): boolean =>
  call.ringing.includes(userId) &&
  (!call.reach ||
    call.reach.some((r) => r.userId === userId && r.state === "RINGING"));

/** How long a server is taken to lack this, once it said so. */
export const REACH_AGAIN_MS = 5 * 60_000;

const list = (names: string[]): string =>
  names.length < 3
    ? names.join(" and ")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

/**
 * What to tell the caller while it rings; nothing while all is well, which
 * the word "ringing" beside each of them says. `nameOf` gives null for
 * someone who is no longer in the conversation.
 */
export function reachLines(
  reach: readonly CallReach[] | undefined,
  nameOf: (userId: string) => string | null,
): string[] {
  const named = (reach ?? []).flatMap((r) => {
    const name = nameOf(r.userId);
    return name ? [{ ...r, name }] : [];
  });
  const of = (state: CallReach["state"], unheard: boolean) =>
    named
      .filter((r) => r.state === state && r.unheard === unheard)
      .map((r) => r.name);
  const lines: string[] = [];
  const say = (names: string[], one: string, several: string) => {
    if (names.length === 0) return;
    lines.push(
      (names.length === 1 ? one : several).replaceAll("{who}", list(names)),
    );
  };
  say(
    of("NOWHERE", true),
    "{who} has Power Chat open, but it is out of date there and shows no calls, and no device of theirs gets notifications. Write to them: reloading the app brings it up to date.",
    "{who} have Power Chat open, but it is out of date there and shows no calls, and their devices get no notifications. Write to them: reloading the app brings it up to date.",
  );
  say(
    of("NOTIFIED", true),
    "{who} has Power Chat open, but it is out of date there and shows no calls. Their devices were notified, and told to open it anew.",
    "{who} have Power Chat open, but it is out of date there and shows no calls. Their devices were notified, and told to open it anew.",
  );
  say(
    of("NOWHERE", false),
    "This call doesn't reach {who}: Power Chat isn't open on any device of theirs, and none gets notifications. They will find a missed call.",
    "This call doesn't reach {who}: Power Chat isn't open on any device of theirs, and none gets notifications. They will find a missed call.",
  );
  say(
    of("NOTIFIED", false),
    "{who} isn't in Power Chat right now. Their devices were notified.",
    "{who} aren't in Power Chat right now. Their devices were notified.",
  );
  return lines;
}

/** The same in a few words, for the line a call leaves when nobody took it. */
export function reachAfter(reach: CallReach | undefined): string | null {
  if (!reach || reach.state === "FINDING") return null;
  if (reach.unheard) {
    return reach.state === "NOTIFIED"
      ? "Their app is out of date and didn't show it. Their devices were notified."
      : "It didn't reach them: their app is out of date, and their devices get no notifications.";
  }
  if (reach.state === "RINGING") return "It rang on their device.";
  if (reach.state === "NOTIFIED") {
    return "They weren't in Power Chat. Their devices were notified.";
  }
  return "It didn't reach them: Power Chat was closed, and their devices get no notifications.";
}

const KEY = "power-chat:call-reach";
const KEPT = 30;

type Keep = Pick<Storage, "getItem" | "setItem">;

/**
 * Whom this person's own calls reached, by the id of the call, which is the
 * id of the line it leaves. The server forgets a call when it is over; the
 * window that made it remembers, also after a reload.
 */
export function createReachMemory(storage?: Keep) {
  let kept: Array<[string, CallReach[]]> = [];
  try {
    const stored: unknown = JSON.parse(storage?.getItem(KEY) ?? "[]");
    if (Array.isArray(stored)) kept = stored as typeof kept;
  } catch {
    // Without storage, or with a broken entry: it holds for this visit.
  }
  const listeners = new Set<() => void>();
  return {
    note(callId: string, reach: readonly CallReach[]): void {
      // What is still being found out says nothing yet.
      const known = reach.filter((r) => r.state !== "FINDING");
      const before = kept.find(([id]) => id === callId)?.[1];
      if (
        known.length === 0 ||
        JSON.stringify(before) === JSON.stringify(known)
      )
        return;
      kept = [
        ...kept.filter(([id]) => id !== callId),
        [callId, known] as [string, CallReach[]],
      ].slice(-KEPT);
      try {
        storage?.setItem(KEY, JSON.stringify(kept));
      } catch {
        // Then it holds for this visit.
      }
      for (const listener of listeners) listener();
    },
    of: (callId: string): CallReach[] | undefined =>
      kept.find(([id]) => id === callId)?.[1],
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

const storage = (() => {
  try {
    return globalThis.sessionStorage;
  } catch {
    return undefined;
  }
})();
export const reachMemory = createReachMemory(storage);

/** Whom a call of one's own reached, as far as this window saw. */
export function usePastReach(callId: string): CallReach[] | undefined {
  return useSyncExternalStore(
    (listener) => reachMemory.subscribe(listener),
    () => reachMemory.of(callId),
  );
}
