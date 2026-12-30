/**
 * An in-process event bus for live chat events: new, edited and deleted
 * messages, reactions, typing and presence.
 *
 * Typing and presence never become operations: they are worth nothing a few
 * seconds later, and storing them would bloat history. The bus lives on
 * `globalThis`, so it survives Vetra reloading the subgraph's code. One
 * Switchboard process holds one bus; several replicas would need a shared
 * pub/sub such as Redis behind the same interface.
 */
import type { Task, Work } from "./bots/kinds.js";

export type ChatEventKind =
  | "MESSAGE_CREATED"
  | "MESSAGE_UPDATED"
  | "MESSAGE_DELETED"
  /** A preview on a message was closed, or put back. */
  | "PREVIEWS"
  /** A message was pinned, or its pin taken away. */
  | "PINS"
  | "TYPING"
  | "PRESENCE"
  | "CALL_REACTION"
  /** A recording in the channel started, moved on or went away. */
  | "RECORDING"
  | "CHANNEL_PICTURE"
  | "SERVER_UPDATED"
  /** Someone came, left, or renamed it; or it is new. */
  | "CONVERSATION_UPDATED"
  /** A call in a conversation started, was answered or declined, or is over. */
  | "CALL"
  /** A bot started on a question, went on, or is done with it. */
  | "BOT_WORK"
  /** The standing jobs of a channel are other ones now: ask for them again. */
  | "BOT_JOB"
  /** A change that a bot proposed in another app is further than it was. */
  | "BOT_CHANGE"
  /** Something changed about a bot's longer task, or in its room. */
  | "BOT_TASK"
  /** They read a channel up to `at`: for their other devices. */
  | "READ"
  /** A channel's message mentions them or answers them: they count anew. */
  | "MENTIONED"
  /** They are using the chat, in one of their windows. */
  | "IN_USE";

export type ChatEvent = {
  kind: ChatEventKind;
  serverId: string;
  channelId?: string | null;
  messageId?: string | null;
  message?: unknown;
  user?: unknown;
  emoji?: string;
  botWork?: Work;
  botTask?: Task;
  /** Which change it is; everybody gets to see it with their own eyes. */
  changeId?: string;
  botChange?: unknown;
  /** Who should hear of it though they are no longer in it; never sent out. */
  also?: string[];
  /** The one person it is for, on whichever devices; never sent out. */
  only?: string;
  at: string;
};

type Listener = {
  (event: ChatEvent): void;
  /** Whose own events it is for, whatever server they are about. */
  own?: string;
};

const BUS_KEY = Symbol.for("power-chat.bus");

function listeners(): Set<Listener> {
  const holder = globalThis as { [BUS_KEY]?: Set<Listener> };
  holder[BUS_KEY] ??= new Set<Listener>();
  return holder[BUS_KEY];
}

/** The people who have a page open that hears of what is for them alone. */
export const listening = (): Set<string | undefined> =>
  new Set([...listeners()].map(({ own }) => own));

export function publish(event: ChatEvent): void {
  for (const listener of listeners()) {
    try {
      listener(event);
    } catch {
      // A broken subscriber must not stop the others.
    }
  }
}

/**
 * The events of one server, or of all for null, as an async iterable that
 * ends when the client leaves. What is meant for someone other than the
 * viewer doesn't even wake them.
 */
export function subscribe(
  serverId: string | null,
  viewer: string,
): AsyncIterableIterator<ChatEvent> {
  const queue: ChatEvent[] = [];
  let wake: ((result: IteratorResult<ChatEvent>) => void) | undefined;
  let done = false;

  const listener: Listener = (event) => {
    if (serverId !== null && event.serverId !== serverId) return;
    if (event.only !== undefined && event.only !== viewer) return;
    if (wake) {
      const resolve = wake;
      wake = undefined;
      resolve({ value: event, done: false });
    } else if (queue.length < 1000) {
      queue.push(event);
    }
  };
  if (serverId === null) listener.own = viewer;
  listeners().add(listener);

  const finish = (): Promise<IteratorResult<ChatEvent>> => {
    done = true;
    listeners().delete(listener);
    queue.length = 0;
    if (wake) {
      wake({ value: undefined, done: true });
      wake = undefined;
    }
    return Promise.resolve({ value: undefined, done: true });
  };

  return {
    next(): Promise<IteratorResult<ChatEvent>> {
      if (done) return Promise.resolve({ value: undefined, done: true });
      const event = queue.shift();
      if (event) return Promise.resolve({ value: event, done: false });
      return new Promise((resolve) => {
        wake = resolve;
      });
    },
    return: finish,
    throw: finish,
    [Symbol.asyncIterator]() {
      return this;
    },
  };
}
