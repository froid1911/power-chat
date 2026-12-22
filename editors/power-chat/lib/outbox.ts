/**
 * Messages on their way to Switchboard. They are kept in the browser until it
 * has them, so a lost connection, another channel or a reload loses nothing;
 * they go out in the order they were written. One place serves the whole app,
 * whichever channel is open.
 */
import type { ChatMessage } from "./api.js";
import { type Attempt, keepTrying } from "./retry.js";

/** A message that isn't delivered yet, as the chat shows it. */
export type Unsent = ChatMessage & {
  /** Couldn't be sent so far; it is tried again by itself. */
  waiting: boolean;
  /** Why the server refused it. */
  reason?: string;
};
type Entry = { message: ChatMessage; at: number; reason?: string };
type Post = (message: ChatMessage) => Promise<ChatMessage>;

const STORAGE_KEY = "power-chat:outbox";
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
const NONE: Unsent[] = [];

export function createOutbox(storage: Pick<Storage, "getItem" | "setItem">) {
  /** By writer: the Switchboard, chat server and person they are from. */
  let boxes: Record<string, Entry[]> = {};
  try {
    const raw = JSON.parse(storage.getItem(STORAGE_KEY) ?? "{}") as Record<
      string,
      Entry[]
    >;
    const oldest = Date.now() - KEEP_MS;
    for (const [writer, entries] of Object.entries(raw)) {
      const kept = entries.filter((entry) => entry.at > oldest);
      if (kept.length > 0) boxes[writer] = kept;
    }
  } catch {
    // Unreadable: start empty.
  }
  const waiting = new Set<string>();
  const listeners = new Set<() => void>();
  const lines = new Map<
    string,
    { pump: () => void; drop: (id: string) => void }
  >();
  let shown = new Map<string, Unsent[]>();

  const changed = () => {
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(boxes));
    } catch {
      // Storage is full or off: they still go out while the page is open.
    }
    shown = new Map();
    for (const listener of listeners) listener();
  };
  const set = (writer: string, entries: Entry[]) => {
    const { [writer]: _old, ...others } = boxes;
    boxes = entries.length > 0 ? { ...others, [writer]: entries } : others;
    changed();
  };
  const entriesOf = (writer: string) => boxes[writer] ?? [];
  const remove = (writer: string, id: string) => {
    waiting.delete(id);
    set(
      writer,
      entriesOf(writer).filter((entry) => entry.message.id !== id),
    );
  };
  const refuse = (writer: string, id: string, reason: string | undefined) => {
    waiting.delete(id);
    set(
      writer,
      entriesOf(writer).map((entry) =>
        entry.message.id === id ? { ...entry, reason } : entry,
      ),
    );
  };

  return {
    /** A writer's unsent messages, oldest first. The same array until it changes. */
    list(writer: string): Unsent[] {
      const entries = entriesOf(writer);
      if (entries.length === 0) return NONE;
      let list = shown.get(writer);
      if (!list) {
        list = entries.map(({ message, reason }) => ({
          ...message,
          pending: reason === undefined,
          failed: reason !== undefined,
          waiting: waiting.has(message.id),
          reason,
        }));
        shown.set(writer, list);
      }
      return list;
    },

    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    add(writer: string, message: ChatMessage): void {
      set(writer, [...entriesOf(writer), { message, at: Date.now() }]);
      lines.get(writer)?.pump();
    },

    /** Sends a refused message once more. */
    retry(writer: string, id: string): void {
      refuse(writer, id, undefined);
      lines.get(writer)?.pump();
    },

    discard(writer: string, id: string): void {
      lines.get(writer)?.drop(id);
      remove(writer, id);
      lines.get(writer)?.pump();
    },

    /**
     * Sends a writer's messages, now and as they are added. `onSent` gets
     * each as the server stored it, just before it leaves the outbox.
     */
    connect(
      writer: string,
      post: Post,
      onSent: (message: ChatMessage) => void,
    ): { wake: () => void; stop: () => void } {
      let stopped = false;
      let current: { id: string; attempt: Attempt<ChatMessage> } | null = null;

      const pump = () => {
        if (stopped || current) return;
        const next = entriesOf(writer).find((e) => e.reason === undefined);
        if (!next) return;
        const { id } = next.message;
        const attempt = keepTrying(
          () => post(next.message),
          () => {
            if (stopped || waiting.has(id)) return;
            waiting.add(id);
            changed();
          },
        );
        const mine = { id, attempt };
        current = mine;
        attempt.done
          .then((message) => {
            if (current !== mine) return;
            onSent(message);
            remove(writer, id);
          })
          .catch((error: Error) => {
            if (current === mine) refuse(writer, id, error.message);
          })
          .finally(() => {
            if (current !== mine) return;
            current = null;
            pump();
          });
      };
      const line = {
        pump,
        drop: (id: string) => {
          if (current?.id !== id) return;
          current.attempt.stop();
          current = null;
        },
      };
      lines.set(writer, line);
      pump();
      return {
        wake: () => current?.attempt.wake(),
        stop: () => {
          stopped = true;
          current?.attempt.stop();
          current = null;
          if (lines.get(writer) === line) lines.delete(writer);
        },
      };
    },
  };
}
