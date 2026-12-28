/**
 * What comes back from a service: its answers to a message, at the address
 * that was made for it. Each is checked against the chat as it is then,
 * counts for the message of a person, and comes once however often it is sent.
 */
import type {
  IRelationalDb,
  WebhookReply,
} from "@powerhousedao/shared/processors";
import type { Keys } from "./bots/deps.js";
import type { ReadMessage } from "./bots/message.js";
import type { OutgoingDeps } from "./outgoing.js";
import {
  type AnswerTo,
  forAnswers,
  isGenuine,
  readToken,
} from "./outgoing-answers.js";
import { messageBy, offIn, writerOf } from "./outgoing-standing.js";
import {
  addToTalk,
  countAnswer,
  type OutgoingDB,
  outgoingById,
  type OutgoingRow,
  removeAnswer,
  talkOf,
  type TalkRow,
  uncountAnswer,
} from "./outgoing-store.js";
import { isMember } from "./permissions.js";
import { ChatLines } from "./service-bots/chat-lines.js";
import { mayMention } from "./service-bots/scopes.js";
import { Pace } from "./voice.js";
import { webhookAuthor } from "./webhook-author.js";
import { readDelivery } from "./webhook-formats.js";
import { asMessage } from "./webhook-mentions.js";
import {
  comeBack,
  json,
  MAX_BYTES,
  NOT_STORED,
  reasonOf,
  taken,
  tooMany,
} from "./webhook-intake.js";
import {
  type Asked,
  BAD_KEY,
  fingerprintOf,
  keyIn,
  WriteRequests,
  type Writing,
  type Written,
} from "./write-requests.js";

const A_MINUTE = 60_000;
/** Answers, what a service writes by itself, and its edits together. */
const MESSAGES_A_MINUTE = 60;
/** Answers to one message of a person. */
const MAX_ANSWERS = 30;

export type AnswerRequest = {
  raw: Buffer;
  headers: Record<string, string>;
  wait: boolean;
};

const GONE = "The message that this answers was deleted.";
const ASKER_GONE = "Whoever asked this isn't in the chat any more.";
const FULL = `A message can be answered ${MAX_ANSWERS} times, and it was.`;
const MAY_BE_FULL = `A message can be answered ${MAX_ANSWERS} times, and it isn't known yet whether it was. Send it again later.`;

export class Answering {
  private readonly pace = new Pace(MESSAGES_A_MINUTE, A_MINUTE);
  private readonly lines = new ChatLines();
  private readonly writes: WriteRequests;

  constructor(
    private readonly deps: OutgoingDeps,
    /** What opens the keys of the addresses; null while nothing is taken. */
    private readonly box: () => Keys | null,
  ) {
    this.writes = new WriteRequests({
      box,
      db: () => deps.db(),
      now: () => deps.now(),
      find: (id, bucketId) => deps.find(id, bucketId),
      warn: (text) => deps.warn(text),
    });
  }

  private at(): string {
    return new Date(this.deps.now()).toISOString();
  }

  /** Takes an answer to a message, or says why not. Never throws. */
  async answer(token: string, request: AnswerRequest): Promise<WebhookReply> {
    try {
      return await this.takeAnswer(token, request);
    } catch (error) {
      this.deps.warn(`a service's answer failed: ${reasonOf(error)}`);
      return json(503, { message: NOT_STORED }, comeBack());
    }
  }

  private async takeAnswer(
    token: string,
    { raw, headers, wait }: AnswerRequest,
  ): Promise<WebhookReply> {
    // A wrong address learns nothing, not even which part of it is wrong.
    const unknown = json(404, { message: "Unknown endpoint" });
    const to = readToken(token);
    const box = this.box();
    if (!to || !box) return unknown;
    const db = await this.deps.db();
    const row = await outgoingById(db, to.webhookId);
    if (!row) return unknown;
    const key = box.open(row.answers_sealed, forAnswers(row.id));
    if (!isGenuine(key, to)) return unknown;
    const no = (message: string, status = 403) => json(status, { message });
    if (this.deps.now() > to.until) {
      return no("This address was good for 7 days, and they are over.");
    }
    if (raw.byteLength > MAX_BYTES) {
      return no("The delivery is larger than 256 KB.", 413);
    }
    const reading = await readDelivery({ raw, headers });
    if (reading.is === "refused") return no(reading.reason, 400);
    if (reading.is === "ignored") {
      return { status: 200, body: reading.reason };
    }
    const sent = keyIn(headers);
    if (sent === undefined) return no(BAD_KEY, 400);
    const said = await this.deps.find(to.messageId);
    if (!said) return no(GONE);
    const { answers, text } = reading;
    const at = this.at();
    const by = { ...writerOf(row), channelName: "", mayBeThere: true };
    const asked: Asked = {
      writer: webhookAuthor(row.id),
      key: sent,
      fingerprint: fingerprintOf({
        ...{ route: "answers", text },
        ...{ channelId: said.channelId, replyToId: said.id },
      }),
      replyFor: (message: Written) =>
        taken(answers, wait, row.id, { ...by, ...message }, at),
    };
    return this.written(asked, row, async () => {
      const answer = await this.answerTo(to, text, reading.fallback);
      return typeof answer === "string" ? no(answer) : answer;
    });
  }

  /**
   * Writes something of a service once, when it is its turn. What it is to be
   * is asked for only then, as things are by then.
   */
  written(
    asked: Asked,
    service: Pick<OutgoingRow, "id" | "server_id">,
    make: () => Promise<Writing | WebhookReply>,
  ): Promise<WebhookReply> {
    return this.writes.once(asked, (write) =>
      this.inTurn(service, async () => {
        const made = await make();
        return "status" in made ? made : write(made);
      }),
    );
  }

  /** Does one thing for a service after the others of its chat, if it may. */
  async inTurn(
    { id, server_id }: Pick<OutgoingRow, "id" | "server_id">,
    task: () => Promise<WebhookReply>,
  ): Promise<WebhookReply> {
    if (!this.deps.canPost()) {
      return json(503, { message: NOT_STORED }, comeBack());
    }
    const line = this.lines.of(server_id);
    if (line.isFull) {
      return tooMany("Too many messages came at once. Send it again later.");
    }
    if (!this.pace.allows(id, this.deps.now())) {
      return tooMany(
        `This bot writes ${MESSAGES_A_MINUTE} messages a minute, and more came.`,
      );
    }
    return line.join(task);
  }

  /** An answer as it is to be written, or why there is to be none. */
  async answerTo(
    { webhookId, messageId }: Pick<AnswerTo, "webhookId" | "messageId">,
    text: string,
    fallback?: string,
  ): Promise<Writing | string> {
    // As it is by now, and not as it was when this began to wait.
    const db = await this.deps.db();
    const row = await outgoingById(db, webhookId);
    if (!row) return "This webhook was deleted.";
    const state = await this.deps.chat(row.server_id);
    if (!state) return "This chat was deleted.";
    if (!row.answers) return "Answers are switched off for this webhook.";
    const talk = await talkOf(db, messageId);
    // Another service's talk is none of its business, whatever it knows of it.
    if (!talk || talk.webhook_id !== row.id) return GONE;
    const answered = await this.deps.find(messageId);
    const said = answered && (await this.saidBefore(db, talk, answered));
    if (!said) return GONE;
    const asking = await this.deps.find(said.message_id);
    const root = await this.deps.find(talk.root_id);
    if (!asking || !root) return GONE;
    if (answered.deleted || asking.deleted || root.deleted) return GONE;
    // Somebody who is out is out: nothing is done for them any more.
    if (
      !isMember(state, asking.authorId) ||
      (await this.deps.isShutOut(row.server_id, asking.authorId))
    ) {
      return ASKER_GONE;
    }
    const { channelId } = answered;
    const off = await offIn(this.deps, row, state, channelId);
    if (off) return off.why;
    const people = await this.deps.people(row.server_id, state);
    const mayBeSoon =
      said.answers >= MAX_ANSWERS &&
      (await this.writes.freePlaces(
        { writer: webhookAuthor(row.id), counts_for: said.message_id },
        (trx) => uncountAnswer(trx, said),
      ));
    return {
      message: {
        ...messageBy(row, state, channelId),
        content: asMessage(text, people, mayMention(row), fallback),
      },
      countsFor: said.message_id,
      together: async (trx, id) => {
        if (!(await countAnswer(trx, said, MAX_ANSWERS))) {
          return mayBeSoon
            ? json(503, { message: MAY_BE_FULL }, comeBack())
            : json(403, { message: FULL });
        }
        // Before it is there: somebody may reply to it at once.
        await addToTalk(trx, {
          message_id: id,
          webhook_id: row.id,
          root_id: talk.root_id,
          kind: "ANSWER",
          answers: 0,
          at: this.at(),
          counts_for: said.message_id,
        });
        return null;
      },
      apart: (trx, id) => removeAnswer(trx, id, said),
      post: (message, into) =>
        this.deps.post({ ...message, replyToId: messageId }, into),
    };
  }

  /**
   * What a person said that an answer to this counts for: this itself, or
   * what the answer here was for. Older answers don't say, but they all reply
   * to it.
   */
  private async saidBefore(
    db: IRelationalDb<OutgoingDB>,
    talk: TalkRow,
    message: ReadMessage,
  ): Promise<TalkRow | undefined> {
    if (talk.kind === "SAID") return talk;
    const id = talk.counts_for ?? message.replyToId;
    const said = id ? await talkOf(db, id) : undefined;
    const isIts = said?.kind === "SAID" && said.webhook_id === talk.webhook_id;
    return isIts ? said : undefined;
  }
}
