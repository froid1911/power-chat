/**
 * What is noted of a message for each bot and service it is for, before it is
 * stored. It says all that was decided: whoever carries it out, now or after
 * the next start, never decides again. Kept as JSON, so what is in here can
 * only gain fields.
 */
import type { ConversationState } from "../conversations.js";
import type { ReadMessage } from "../bots/message.js";
import type { Reason } from "../outgoing-bodies.js";
import type { ServerState } from "../permissions.js";

/** Whether a bot was spoken to in a chat's channel or in a conversation. */
export type Where = "CHAT" | "TALK";

export type BotTodo =
  | { do: "QUESTION"; in: Where }
  /** A reply to a task's card: the answer to what it asks, or an addition. */
  | { do: "TASK"; in: Where; taskId: string; askId: string | null }
  /** Ends the questions and tasks that were open then, and no later ones. */
  | { do: "STOP"; in: Where; runs: string[] };

export type OrderTodo = {
  do: "ORDER";
  /** Where in the text the order begins, after the service's word. */
  from: number;
  /** The first message of the talk. */
  rootId: string;
  reason: Reason;
  /** The talk's first message, where its talk wasn't written down yet. */
  after?: string;
};

export type Todo = BotTodo | OrderTodo;

/** Whom a message is for, by their id as an author, and what they are to do. */
export type Meant<T extends Todo = Todo> = { who: string; todo: T };

/** A message as it is about to be stored: its text trimmed, its id final. */
export type Said = {
  message: ReadMessage;
  state: ServerState;
  conversation: ConversationState | null;
  /** Whether the request said who writes by a sign-in, and not only by an id. */
  proved: boolean;
};

/** Something that one of them is to do. */
export type Order<T extends Todo = Todo> = Meant<T> & {
  message: ReadMessage;
  proved: boolean;
  /** Not for the first time: it may have been done already, or half of it. */
  isAgain: boolean;
  /** As the post read it; undefined for whoever has to read it. */
  conversation?: ConversationState | null;
};

/** Why something ends without having been done. */
export type Why = "LATE" | "CHANGED";

/** LATER: it can't be done right now, and is tried again. */
export type Carried = "DONE" | "LATER" | { ended: string };

/** Those who hear of messages: the AI bots, and the services. */
export type Hearer<T extends Todo = Todo> = {
  /** Decides whom of them a message is for, and changes nothing. */
  meant(said: Said): Promise<Array<Meant<T>>>;
  /** Whether it was done already, by this server or the one before it. */
  took(order: Order<T>): Promise<boolean>;
  /** Does it, if it is allowed as things are now. */
  carryOut(order: Order<T>): Promise<Carried>;
  /** Says under the message, once, that it wasn't done. */
  end(order: Order<T>, why: Why): Promise<void>;
};
