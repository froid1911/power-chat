/**
 * Messages on their way to Switchboard. They are kept in the browser until it
 * has them, so a lost connection, another channel or a reload loses nothing;
 * they go out in the order they were written. One place serves the whole app,
 * whichever channel is open, and every tab of the browser sees the same.
 */
import type { ChatMessage } from "./api.js";
import { plainError } from "./plain-error.js";
import { type Attempt, keepTrying } from "./retry.js";

/** A message that isn't delivered yet, as the chat shows it. */
export type Unsent = ChatMessage & {
  /** Couldn't be sent so far; it is tried again by itself. */
  waiting: boolean;
  /** Why the server refused it. */
  reason?: string;
};
type Entry = { message: ChatMessage; at: number; reason?: string };
type Boxes = Record<string, Entry[]>;
type Post = (message: ChatMessage) => Promise<ChatMessage>;
type Line = {
  pump: () => void;
  drop: (id: string) => void;
  wake: () => void;
  stop: () => void;
};

export const OUTBOX_KEY = "power-chat:outbox";
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
/** How long a tab has to send what was written in it, before others do. */
const OTHER_TAB_MS = 20_000;
const NONE: Unsent[] = [];

export function createOutbox(storage: Pick<Storage, "getItem" | "setItem">) {
  const read = (): Boxes | null => {
    try {
      const raw = JSON.parse(storage.getItem(OUTBOX_KEY) ?? "{}") as Boxes;
      const oldest = Date.now() - KEEP_MS;
      return Object.fromEntries(
        Object.entries(raw)
          .map(([writer, entries]) => [
            writer,
            entries.filter((entry) => entry.at > oldest),
          ])
          .filter(([, entries]) => entries.length > 0),
      ) as Boxes;
    } catch {
      return null;
    }
  };
  /** By writer: the Switchboard, chat server and person they are from. */
  let boxes = read() ?? {};
  /** Whether the browser kept them at the last try; if not, the page does. */
  let kept = true;
  /** Written here, or waiting when this page opened. */
  const mine = new Set(
    Object.values(boxes).flatMap((entries) => entries.map((e) => e.message.id)),
  );
  const waiting = new Set<string>();
  /** Writers with more than the server takes at once. */
  const held = new Set<string>();
  const listeners = new Set<() => void>();
  const lines = new Map<string, Line>();
  let shown = new Map<string, Unsent[]>();

  const tell = () => {
    shown = new Map();
    for (const listener of [...listeners]) listener();
  };
  /** What is stored by now, with this page's own, which had no room there. */
  const withMine = (stored: Boxes): Boxes => {
    const isMine = (e: Entry) => mine.has(e.message.id);
    const writers = new Set([...Object.keys(stored), ...Object.keys(boxes)]);
    return Object.fromEntries(
      [...writers].map((writer) => [
        writer,
        [
          ...(stored[writer] ?? []).filter((e) => !isMine(e)),
          ...entriesOf(writer).filter(isMine),
        ].sort((a, b) => a.at - b.at),
      ]),
    );
  };
  const change = (writer: string, update: (entries: Entry[]) => Entry[]) => {
    // Another tab may have changed them since.
    const stored = read();
    if (stored) boxes = kept ? stored : withMine(stored);
    const { [writer]: before = [], ...others } = boxes;
    const entries = update(before);
    boxes = entries.length > 0 ? { ...others, [writer]: entries } : others;
    try {
      storage.setItem(OUTBOX_KEY, JSON.stringify(boxes));
      kept = true;
    } catch {
      kept = false;
    }
    tell();
  };
  const entriesOf = (writer: string) => boxes[writer] ?? [];
  const remove = (writer: string, id: string) => {
    waiting.delete(id);
    change(writer, (entries) => entries.filter((e) => e.message.id !== id));
  };
  const refuse = (writer: string, id: string, reason: string | undefined) => {
    waiting.delete(id);
    change(writer, (entries) =>
      entries.map((entry) =>
        entry.message.id === id ? { ...entry, reason } : entry,
      ),
    );
  };

  /**
   * Sends a writer's messages, now and as they are added. `onSent` gets
   * each as the server stored it, just before it leaves the outbox.
   */
  const connect = (
    writer: string,
    post: Post,
    onSent: (message: ChatMessage) => void,
  ): Line => {
    let stopped = false;
    let current: { id: string; attempt: Attempt<ChatMessage> } | null = null;
    let later: ReturnType<typeof setTimeout> | undefined;
    /** How often the server had no room, since all was sent. */
    let holds = 0;

    const pump = () => {
      if (stopped || current) return;
      clearTimeout(later);
      const open = entriesOf(writer).filter((e) => e.reason === undefined);
      const others = (e: Entry) => e.at + OTHER_TAB_MS - Date.now();
      const next = open.find((e) => mine.has(e.message.id) || others(e) <= 0);
      if (!next) {
        holds = 0;
        if (held.delete(writer)) tell();
        if (open.length > 0) later = setTimeout(pump, others(open[0]));
        return;
      }
      const { id } = next.message;
      const attempt = keepTrying(
        () => post(next.message),
        () => {
          if (stopped || waiting.has(id)) return;
          waiting.add(id);
          tell();
        },
        () => {
          // The connection is there again. The first time is over in a second.
          const isBack = waiting.delete(id);
          const isNews = ++holds > 1 && !held.has(writer);
          if (stopped || (!isBack && !isNews)) return;
          if (isNews) held.add(writer);
          tell();
        },
      );
      const mineNow = { id, attempt };
      current = mineNow;
      attempt.done
        .then((message) => {
          if (current !== mineNow) return;
          onSent(message);
          remove(writer, id);
        })
        .catch((error: Error) => {
          if (current === mineNow)
            refuse(writer, id, plainError(error, "send your message"));
        })
        .finally(() => {
          if (current !== mineNow) return;
          current = null;
          pump();
        });
    };
    const line: Line = {
      pump,
      drop: (id) => {
        if (current?.id !== id) return;
        current.attempt.stop();
        current = null;
      },
      wake: () => current?.attempt.wake(),
      stop: () => {
        stopped = true;
        clearTimeout(later);
        held.delete(writer);
        current?.attempt.stop();
        current = null;
        if (lines.get(writer) === line) lines.delete(writer);
      },
    };
    lines.set(writer, line);
    pump();
    return line;
  };

  return {
    /** A writer's unsent messages, oldest first. The same array until it changes. */
    list(writer: string): Unsent[] {
      const entries = entriesOf(writer);
      if (entries.length === 0) return NONE;
      let list = shown.get(writer);
      if (!list) {
        // Said once in each channel, below what isn't sent there.
        const last = new Map<string, string>();
        for (const { message, reason } of held.has(writer) ? entries : []) {
          if (reason === undefined) last.set(message.channelId, message.id);
        }
        list = entries.map(({ message, reason }) => ({
          ...message,
          pending: reason === undefined,
          failed: reason !== undefined,
          waiting: waiting.has(message.id),
          held: last.get(message.channelId) === message.id,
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
      mine.add(message.id);
      change(writer, (entries) => [...entries, { message, at: Date.now() }]);
      lines.get(writer)?.pump();
    },

    /** Sends a refused message once more. */
    retry(writer: string, id: string): void {
      mine.add(id);
      refuse(writer, id, undefined);
      lines.get(writer)?.pump();
    },

    discard(writer: string, id: string): void {
      lines.get(writer)?.drop(id);
      remove(writer, id);
      lines.get(writer)?.pump();
    },

    /** Another tab sent, wrote or discarded something. */
    sync(): void {
      if (!kept) return;
      const before = boxes;
      boxes = read() ?? boxes;
      tell();
      for (const [writer, line] of lines) {
        const left = new Set(entriesOf(writer).map((e) => e.message.id));
        for (const { message } of before[writer] ?? []) {
          if (!left.has(message.id)) line.drop(message.id);
        }
        line.pump();
      }
    },

    /** Tries again now, such as when the connection is back. */
    wake(): void {
      for (const line of lines.values()) line.wake();
    },

    connect,

    /** Connects every writer that `theirs` names, now and as they write. */
    connectAll(
      theirs: (writer: string) => boolean,
      post: Post,
      onSent: (writer: string, message: ChatMessage) => void,
    ): () => void {
      const opened = new Map<string, Line>();
      const look = () => {
        for (const writer of Object.keys(boxes)) {
          if (!theirs(writer) || opened.has(writer)) continue;
          opened.set(
            writer,
            connect(writer, post, (message) => onSent(writer, message)),
          );
        }
      };
      listeners.add(look);
      look();
      return () => {
        listeners.delete(look);
        for (const line of opened.values()) line.stop();
      };
    },
  };
}
