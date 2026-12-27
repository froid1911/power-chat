/**
 * What a service writes with its key: answers in its talks, messages by
 * itself, and changes to either.
 */
import type { WebhookReply } from "@powerhousedao/shared/processors";
import { MAX_MESSAGE_LENGTH } from "../../../document-models/message-bucket/v1/modules/messages.js";
import type { OutgoingDeps } from "../outgoing.js";
import type { Answering } from "../outgoing-answering.js";
import { messageBy } from "../outgoing-standing.js";
import { type OutgoingRow, talkOf } from "../outgoing-store.js";
import type { ServerState } from "../permissions.js";
import { webhookAuthor } from "../webhook-author.js";
import { asMessage } from "../webhook-mentions.js";
import { json, within, WRITING_MS } from "../webhook-intake.js";
import { fingerprintOf, type Writing } from "../write-requests.js";
import { bucketOf } from "../write-requests-store.js";
import { hasArrived } from "./addresses.js";
import { isNo, mayAct, type No, no } from "./may-act.js";
import { mayMention } from "./scopes.js";

/** The service that a call is from, read anew each time it is asked for. */
export type Who = () => Promise<OutgoingRow | No>;

/** Takes note that a message was written or changed with the caller's key. */
export type Noting = (
  what: "WROTE" | "CHANGED",
  message: { id: string; channelId: string },
) => void;

export type NewText = {
  channelId: string;
  text: string;
  replyToId: string | null;
  /** The sender's own for this message; null for none. */
  key: string | null;
  note: Noting;
};

/** What the server itself says in its name, and what others sent it. */
const isOfOthers = (messageId: string) =>
  messageId.startsWith("out-") || hasArrived(messageId);

const GONE = "What this replies to isn't in this channel, or was deleted.";
export const NOT_ITS = no(404, "NOT_FOUND", "This bot has no such message.");
const CHANGE_IN_DOUBT =
  "It isn't known whether the message was changed. Send the same again.";

export const refusal = ({ status, ...why }: No, headers = {}): WebhookReply =>
  json(status, why, headers);

/** Null for a text that is none. */
export const badText = (text: string): No | null =>
  text.trim() && text.length <= MAX_MESSAGE_LENGTH
    ? null
    : no(
        400,
        "INVALID",
        `A text has 1 to ${MAX_MESSAGE_LENGTH.toLocaleString("en")} characters.`,
      );

export class ServiceWriting {
  constructor(
    private readonly deps: OutgoingDeps,
    private readonly answering: Answering,
  ) {}

  async post(who: Who, given: NewText): Promise<WebhookReply> {
    const { channelId, text, replyToId, key, note } = given;
    const row = await who();
    if (isNo(row)) return refusal(row);
    const talk = replyToId && (await talkOf(await this.deps.db(), replyToId));
    // By this way or by the answer's address: an answer is an answer.
    const isAnswer = !!talk && talk.webhook_id === row.id;
    const action = isAnswer ? "ANSWER" : "WRITE";
    const may = await mayAct(this.deps, row, channelId, action);
    if (isNo(may)) return refusal(may);
    const asked = {
      ...{ writer: webhookAuthor(row.id), key },
      fingerprint: fingerprintOf({
        ...{ route: "messages", channelId, replyToId, text },
      }),
      // Asked for once it is there, and not again for the same request.
      replyFor: (message: { id: string; content: string }) => {
        note("WROTE", { id: message.id, channelId });
        return shown({ ...message, channelId, replyToId });
      },
    };
    return this.answering.written(asked, row, async () => {
      // As it is by now, and not as it was when this began to wait.
      const now = await who();
      if (isNo(now)) return refusal(now);
      const still = await mayAct(this.deps, now, channelId, action);
      if (isNo(still)) return refusal(still);
      const writing = isAnswer
        ? await this.answer(now, channelId, replyToId, text)
        : await this.byItself(now, still.state, given);
      return "status" in writing ? refusal(writing) : writing;
    });
  }

  private async answer(
    row: OutgoingRow,
    channelId: string,
    messageId: string,
    text: string,
  ): Promise<Writing | No> {
    const to = { webhookId: row.id, messageId };
    const writing = await this.answering.answerTo(to, text);
    if (typeof writing === "string") return no(403, "NO_ANSWER", writing);
    return writing.message.channelId === channelId
      ? writing
      : no(403, "REPLY_GONE", GONE);
  }

  /** It begins no talk: a reply to it is no order. */
  private async byItself(
    row: OutgoingRow,
    state: ServerState,
    { channelId, text, replyToId }: NewText,
  ): Promise<Writing | No> {
    if (replyToId) {
      const quoted = await this.deps.find(replyToId);
      const isHere =
        quoted?.serverId === row.server_id && quoted.channelId === channelId;
      if (!isHere || quoted.deleted) return no(403, "REPLY_GONE", GONE);
    }
    return {
      message: {
        ...messageBy(row, state, channelId),
        content: await this.written(row, state, text),
      },
      countsFor: null,
      post: (message, into) => this.deps.post({ ...message, replyToId }, into),
    };
  }

  /** The text as it is stored: it mentions nobody, unless the owner said so. */
  private async written(row: OutgoingRow, state: ServerState, text: string) {
    const isFree = mayMention(row);
    const people = isFree ? [] : await this.deps.people(row.server_id, state);
    return asMessage(text, people, isFree);
  }

  /** Changes one of its own messages. The channel comes from the message. */
  async edit(
    who: Who,
    id: string,
    text: string,
    note: Noting,
  ): Promise<WebhookReply> {
    const first = await who();
    if (isNo(first)) return refusal(first);
    return this.answering.inTurn(first, async () => {
      const row = await who();
      if (isNo(row)) return refusal(row);
      const message = await this.itsOwn(row, id);
      if (!message) return refusal(NOT_ITS);
      const { channelId, replyToId } = message;
      const talk = await talkOf(await this.deps.db(), id);
      const action = talk?.kind === "ANSWER" ? "ANSWER" : "WRITE";
      const may = await mayAct(this.deps, row, channelId, action);
      if (isNo(may)) return refusal(may);
      const content = (await this.written(row, may.state, text)).trim();
      if (content !== message.content) {
        // Also where it isn't known whether that worked.
        note("CHANGED", { id, channelId });
        try {
          await within(WRITING_MS, this.deps.edit(id, content));
        } catch {
          const why = no(503, "TRY_AGAIN", CHANGE_IN_DOUBT);
          return refusal(why);
        }
      }
      return shown({ id, content, channelId, replyToId });
    });
  }

  /** Whoever asks for another one learns nothing, not even that it is there. */
  private async itsOwn(row: OutgoingRow, id: string) {
    if (isOfOthers(id)) return undefined;
    const writer = webhookAuthor(row.id);
    const message =
      (await this.deps.find(id)) ??
      // The index can be behind: where it was written to is noted.
      (await this.deps.find(
        id,
        await bucketOf(await this.deps.db(), writer, id),
      ));
    const isIts =
      message?.authorId === writer &&
      message.serverId === row.server_id &&
      !message.deleted;
    return isIts ? message : undefined;
  }
}

const shown = ({
  id,
  content,
  channelId,
  replyToId,
}: {
  id: string;
  content: string;
  channelId: string;
  replyToId: string | null;
}) => json(200, { id, channelId, replyToId, text: content });
