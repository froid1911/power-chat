/**
 * What is pinned in each channel and conversation, kept while the page is
 * open. Which messages those are is asked for once the channel shows, and
 * again when someone pins one; the messages themselves only for the list.
 */
import type { ChatEvent, ChatMessage, Pin } from "./api.js";
import { isCallNote } from "./call-note.js";
import { can, type ServerState } from "./server.js";

/** Asks for the pins, with their messages or without; null: it has none. */
type Ask = (withMessages: boolean) => Promise<Pin[] | null>;

export type PinsNow = {
  /** The newest first. Null until the server has said, or if it can't. */
  pins: readonly Pin[] | null;
  byMessage: ReadonlyMap<string, Pin>;
  /** Whether the last try to get them failed. */
  failed: boolean;
};

const NOTHING: PinsNow = { pins: null, byMessage: new Map(), failed: false };

const alike = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

export type PinBook = ReturnType<typeof createPinBook>;

/** The pins of one place. */
export function createPinBook(ask: Ask) {
  const listeners = new Set<() => void>();
  let now = NOTHING;
  /** How many lists show the messages. */
  let lists = 0;
  let flying = false;
  /** Something changed while asking: that answer may be from before. */
  let again = false;
  /** Edits heard while asking, by message: the answer may be from before. */
  const edits = new Map<string, ChatMessage>();

  const set = (pins: readonly Pin[] | null, failed = false) => {
    const byMessage = new Map(pins?.map((pin) => [pin.messageId, pin]));
    now = { pins, byMessage, failed };
    for (const listener of listeners) listener();
  };

  /** What is new, with the same objects for what isn't: those aren't redrawn. */
  const merged = (next: readonly Pin[]): readonly Pin[] => {
    const pins = next.map((pin) => {
      const old = now.byMessage.get(pin.messageId);
      const message =
        edits.get(pin.messageId) ?? pin.message ?? old?.message ?? null;
      const whole = { ...pin, message };
      return old && alike(old, whole) ? old : whole;
    });
    const same =
      pins.length === now.pins?.length &&
      pins.every((pin, i) => pin === now.pins?.[i]);
    return same && now.pins ? now.pins : pins;
  };

  const refresh = async (): Promise<void> => {
    if (flying) {
      again = true;
      return;
    }
    flying = true;
    let answer: Pin[] | null = null;
    let failed = false;
    try {
      do {
        again = false;
        edits.clear();
        answer = await ask(lists > 0);
      } while (again);
    } catch {
      failed = true;
    }
    flying = false;
    if (failed) {
      // What is known stays, and is asked for again when something happens.
      if (!now.failed) set(now.pins, true);
      return;
    }
    const pins = answer && merged(answer);
    if (pins !== now.pins || now.failed) set(pins);
  };

  const change = (pins: readonly Pin[]) => {
    if (flying) again = true;
    set(pins, now.failed);
  };

  const drop = (messageId: string): void => {
    if (now.pins && now.byMessage.has(messageId)) {
      change(now.pins.filter((pin) => pin.messageId !== messageId));
    }
  };

  return {
    now: () => now,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    refresh,

    /** A list shows the messages too, until the returned call. */
    list(): () => void {
      lists++;
      void refresh();
      return () => {
        lists--;
      };
    },

    /** Shows a pin, or no longer, before the server has answered. */
    put(pin: Pin): void {
      if (!now.pins || now.byMessage.has(pin.messageId)) return;
      const older = now.pins.findIndex((p) => p.pinnedAt <= pin.pinnedAt);
      change(now.pins.toSpliced(older < 0 ? now.pins.length : older, 0, pin));
    },
    drop,

    /** Something happened in this place. */
    hear({ kind, messageId, message }: ChatEvent): void {
      if (kind === "PINS") void refresh();
      if (!message || !messageId) return;
      // The answer under way may be from before, for a pin not known here too.
      // Only a deletion asks again: edits can come faster than the answers.
      if (flying && message.deleted) again = true;
      else if (flying) edits.set(messageId, message);
      const known = now.byMessage.get(messageId);
      if (!known) return;
      if (message.deleted) drop(messageId);
      else if (known.message || lists > 0) {
        set(
          (now.pins ?? []).map((pin) =>
            pin.messageId === messageId ? { ...pin, message } : pin,
          ),
          now.failed,
        );
      }
    },
  };
}

// ── who may pin what ──────────────────────────────────────────────────────

/**
 * In a channel whoever may manage messages, in a conversation everyone who
 * is in it.
 */
export const mayPin = (state: ServerState, userId: string, isTalk: boolean) =>
  isTalk
    ? state.members.some((member) => member.id === userId)
    : can(state, userId, "MANAGE_MESSAGES");

/** Not what a call left: nobody wrote it, and it tells nothing later. */
export const isPinnable = (message: ChatMessage) =>
  !message.deleted &&
  !message.pending &&
  !message.failed &&
  !isCallNote(message.id);

/** The names of files, the first few of them. */
export function namesOf(files: ReadonlyArray<{ fileName: string }>): string {
  const names = files.map((file) => file.fileName);
  // "And 1 more" is no shorter than its name.
  if (names.length <= 4) return names.join(", ");
  return `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`;
}
