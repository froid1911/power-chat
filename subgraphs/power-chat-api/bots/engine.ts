/**
 * Has bots answer: takes a question from a message, waits its turn, asks the
 * AI and posts what came of it.
 *
 * Every question is a row first, and its answer's id is made of the question
 * and the bot: so a restart takes up what was under way, and nothing is ever
 * answered twice. While a bot works, open apps are told, and nothing of it is
 * stored. Neither rows nor the log ever say what was asked or answered.
 */
import { generateId } from "document-model";
import { createHash } from "node:crypto";
import type { AskResult, FailReason } from "../bot-ai/types.js";
import type { ConversationState } from "../conversations.js";
import { can, type ServerState, visibleChannelIds } from "../permissions.js";
import { Pace } from "../voice.js";
import { isWebhookAuthor } from "../webhook-author.js";
import { AppDoor } from "./apps.js";
import { botIdOf, botMember, isBotMember } from "./author.js";
import { askPrivately, shortName } from "./cites.js";
import { type BotDeps, type BotMessage, type Keys, reasonOf } from "./deps.js";
import type { Said } from "./input.js";
import type { Jobs } from "./jobs.js";
import type {
  LastTime,
  RunResult,
  StandingJob,
  Work,
  WorkState,
} from "./kinds.js";
import type { ReadMessage } from "./message.js";
import { answersIn, NOTHING, type Reach, reachOf } from "./reach.js";
import {
  AWAY,
  hasOwner,
  isInTrouble,
  limitReached,
  mayAsk,
  mayWriteTo,
} from "./standing.js";
import {
  addRun,
  appsOf,
  askedBy,
  botById,
  type BotRow,
  type BotRunRow,
  botsOf,
  changeBot,
  changeRun,
  channelsOf,
  endRun,
  inDollars,
  inMicro,
  type KeyTrouble,
  openRuns,
  runById,
  usageOf,
} from "./store.js";
import {
  isMereThanks,
  isStop,
  type Named,
  notifyingFew,
  speaksTo,
} from "./text.js";
import { Turn, type TurnDeps } from "./turn.js";
import { writtenAs } from "./written.js";

const MOST_AT_ONCE = 4;
/** All that waits here, in all chats together. */
const MOST_WAITING = 200;
const MOST_WAITING_EACH = 2;
const MOST_STEPS = 10;
const MOST_TIME_MS = 5 * 60_000;
/** An older question that nobody got to isn't answered any more. */
const TOO_LATE_MS = 60 * 60_000;
/** A question that ends the server each time isn't tried forever. */
const MOST_TRIES = 3;
const TELL_AGAIN_MS = 10_000;
const LOOK_AGAIN_MS = 2_000;
/** What one answer may cost at most: a quarter of a day's money, or this. */
const LEAST_CAP = inMicro(0.25);
/** The AI may go this far over what it is given for its last words. */
const OVER = 1.25;
/** Roughly what a picture costs, to know whether there is money for one. */
const PICTURE_COST = inMicro(0.05);
/** Its reaction to a question that it works on. */
export const SEEN = "👀";

const digest = (...parts: string[]) =>
  createHash("sha256").update(parts.join("\n")).digest("hex").slice(0, 40);
const runIdOf = (botId: string, questionId: string) =>
  digest("question", botId, questionId);
const jobRunIdOf = (botId: string, { id, plannedAt }: StandingJob) =>
  digest("job", botId, id, new Date(plannedAt).toISOString());
const answerIdOf = (runId: string) =>
  `${BOT_MESSAGE}${digest("answer", runId)}`;
const BOT_MESSAGE = "bot-";

/** Whether a message id is one that only bots' messages have. */
export const isBotMessageId = (id: string) => id.startsWith(BOT_MESSAGE);

/** What a bot says when it can't answer, each at most once a day in a channel. */
const NOTICES = {
  DAY: "I have reached my limit for today. Ask me again tomorrow.",
  MONTH:
    "I have reached my limit for this month, so I can't answer until the next one.",
  PERSON:
    "You have asked me as much as one person can in a day. Ask me again tomorrow.",
  WAITING: "I am still at your other questions. Ask me again when I'm done.",
  TROUBLE:
    "I can't answer right now. An administrator of this chat has to look at my settings.",
};
type Notice = keyof typeof NOTICES;

/** What it says when an answer didn't work out. */
const SORRY: Partial<Record<FailReason, string>> = {
  KEY_REFUSED: NOTICES.TROUBLE,
  NO_CREDIT: NOTICES.TROUBLE,
  KEY_LIMIT: NOTICES.TROUBLE,
  MODEL_GONE: NOTICES.TROUBLE,
  NOT_PRIVATE: NOTICES.TROUBLE,
  BUSY: "My AI has too much to do right now. Ask me again in a few minutes.",
  BLOCKED: "My AI won't answer that.",
  TOO_LONG: "That was too much to read at once. Ask me for something smaller.",
  TIMEOUT: "That took too long. Ask me for something smaller.",
  UNREACHABLE:
    "My AI can't be reached right now. Ask me again in a few minutes.",
};
const SORRY_AT_ALL = "That didn't work. Try asking me again.";
const CLOSED_MEANWHILE =
  "Something that I read for this isn't open here any more. Ask me again.";

const DOING: Record<string, string> = {
  read_messages: "reads older messages",
  search_messages: "searches the messages",
  open_file: "looks at a file",
  react: "reacts",
  make_file: "writes a file",
  make_chart: "draws a chart",
  make_picture: "makes a picture",
  propose_job: "prepares a job",
};

/** Why work ended before it was done. */
type End = { why: "STOPPED" | "TIMEOUT" | "CLOSING"; reason: string };

type Job = {
  row: BotRunRow;
  startedAt: string;
  state: WorkState;
  text: string | null;
  controller: AbortController;
  end: End | null;
  /** What it cost before it was started again. */
  before: number;
  /** What it may cost, of which this much is in its row already. */
  held: number;
  noted: number;
  /** There is money, but others have it in hand. */
  needsMoney: boolean;
  /** Its cost on the way into its row, one after another. */
  writing: Promise<void>;
};

/** A place where people ask: a channel, or a conversation with the bot. */
type Place = { conversation: ConversationState | null; channelId: string };

type Picture = NonNullable<TurnDeps["picture"]>;
/** Why it takes no question right now. */
type Refused = { reason: string; notice: Notice };

type Outcome = {
  result: RunResult;
  reason: string | null;
  messageId?: string;
};

export type TrialResult = {
  text: string | null;
  reaction: string | null;
  files: Array<{ fileName: string; mimeType: string; dataUrl: string }>;
  silent: string | null;
  failed: string | null;
  read: number;
  /** Of other apps. */
  documents: number;
  costUsd: number;
  seconds: number;
};

export class Engine {
  private on = false;
  private readonly waiting: Job[] = [];
  private readonly running = new Map<string, Job>();
  /** What goes on beside the callers, for a clean end. */
  private readonly tasks = new Set<Promise<void>>();
  private readonly trying = new Set<string>();
  /** Notes of refused questions, so that a flood doesn't fill the list. */
  private readonly refusals = new Pace(30, 60 * 60_000);
  private readonly noticed = new Set<string>();
  private teller: ReturnType<typeof setInterval> | undefined;
  private looker: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly deps: BotDeps,
    private readonly keys: () => Keys | null,
    private readonly standing: () => Pick<
      Jobs,
      "known" | "mayRepeat" | "propose"
    >,
  ) {}

  start(): void {
    this.on = true;
    clearInterval(this.teller);
    this.teller = setInterval(() => {
      for (const job of this.jobs()) this.tell(job);
    }, TELL_AGAIN_MS);
    this.teller.unref();
    this.goOnWhenReady();
  }

  /** Ends all work, to be taken up at the next start. */
  async stop(): Promise<void> {
    this.on = false;
    clearInterval(this.teller);
    clearTimeout(this.looker);
    this.waiting.length = 0;
    for (const job of this.running.values()) {
      this.endJob(job, { why: "CLOSING", reason: "" });
    }
    await Promise.race([
      this.settled(),
      new Promise((resolve) => setTimeout(resolve, 5_000).unref()),
    ]);
  }

  /** When nothing goes on any more. */
  async settled(): Promise<void> {
    while (this.tasks.size > 0) await Promise.allSettled([...this.tasks]);
  }

  private jobs(): Job[] {
    return [...this.running.values(), ...this.waiting];
  }

  /** Does something that nobody waits for. */
  private aside(what: string, task: () => Promise<void>): void {
    const run: Promise<void> = task()
      .catch((error: unknown) =>
        this.deps.warn(`${what} failed: ${reasonOf(error)}`),
      )
      .finally(() => this.tasks.delete(run));
    this.tasks.add(run);
  }

  // ── after a restart ─────────────────────────────────────────────────────

  private goOnWhenReady(): void {
    if (!this.on) return;
    if (this.deps.canPost()) {
      this.aside("going on with a bot's work", () => this.goOn());
      return;
    }
    clearTimeout(this.looker);
    this.looker = setTimeout(() => this.goOnWhenReady(), LOOK_AGAIN_MS);
    this.looker.unref();
  }

  private async goOn(): Promise<void> {
    const db = await this.deps.db();
    for (const row of await openRuns(db)) {
      if (this.jobs().some((job) => job.row.id === row.id)) continue;
      const age = this.deps.now() - Date.parse(row.at);
      const answer = (await this.deps.find([answerIdOf(row.id)])).at(0);
      if (answer) {
        await this.close(row, {
          result: "ANSWERED",
          reason: null,
          messageId: answer.id,
        });
      } else if (row.trial || age > TOO_LATE_MS || row.tries >= MOST_TRIES) {
        await this.close(row, {
          result: "FAILED",
          reason: "The server was restarted meanwhile.",
        });
      } else {
        this.waiting.push(this.jobOf(row));
      }
    }
    for (const job of this.waiting) this.tell(job);
    this.next();
  }

  // ── hearing ─────────────────────────────────────────────────────────────

  /**
   * A person posted this. Returns at once, and does nothing at all in a chat
   * without bots.
   */
  heard(
    message: ReadMessage,
    state: ServerState,
    conversation: ConversationState | null,
  ): void {
    if (!this.on || !state.members.some(({ id }) => isBotMember(id))) return;
    if (isBotMember(message.authorId) || isWebhookAuthor(message.authorId)) {
      return;
    }
    this.aside("hearing a question", () => this.take(message, conversation));
  }

  private async take(
    message: ReadMessage,
    conversation: ConversationState | null,
  ): Promise<void> {
    const db = await this.deps.db();
    const place: Place = { conversation, channelId: message.channelId };
    if (conversation) {
      if (conversation.kind !== "DIRECT") return;
      const other = conversation.participants.find(({ id }) => isBotMember(id));
      const row = await botById(db, botIdOf(other?.id ?? "") ?? "");
      if (!row) return;
      if (isStop(message.content)) return this.stopIn(row, message, null);
      return this.takeFor(row, message, place);
    }
    const rows = await botsOf(db, message.serverId);
    const state =
      rows.length > 0 ? await this.deps.chat(message.serverId) : null;
    if (!state) return;
    const people = await this.deps.people(message.serverId, state);
    for (const row of rows) {
      const memberId = botMember(row.id);
      const isReply = message.reply?.authorId === memberId;
      const bot = people.find(({ id }) => id === memberId);
      if (!bot) continue;
      if (!isReply && !speaksTo(message.content, bot, people)) continue;
      if (isStop(message.content)) await this.stopIn(row, message, state);
      else await this.takeFor(row, message, place);
    }
  }

  /** "Stop", written to the bot: as the button does it. */
  private async stopIn(
    { id }: BotRow,
    message: ReadMessage,
    state: ServerState | null,
  ): Promise<void> {
    for (const job of this.jobs()) {
      const { row } = job;
      if (row.bot_id !== id || row.channel_id !== message.channelId) continue;
      const by = message.authorId;
      if (await this.mayStop(row, by, state)) {
        await this.stopJob(job, `${message.authorName} stopped it.`);
      }
    }
  }

  private async takeFor(
    row: BotRow,
    message: ReadMessage,
    place: Place,
  ): Promise<void> {
    const db = await this.deps.db();
    const now = this.deps.now();
    const run = this.newRun(row, {
      id: runIdOf(row.id, message.id),
      place_id: message.serverId,
      channel_id: message.channelId,
      question_id: message.id,
      asker_id: message.authorId,
      asker_name: message.authorName,
    });
    const refuse = async (reason: string, notice?: Notice) => {
      if (this.refusals.allows(`${row.id}\n${run.asker_id}`, now)) {
        const at = run.at;
        await addRun(db, { ...run, result: "REFUSED", reason, ended_at: at });
      }
      if (notice) await this.notice(row, message, place, notice);
    };
    const why = await this.whyNot(row, run.asker_id, place);
    if (why) return refuse(why);
    if (!row.key_sealed || !row.model) return refuse(AWAY.NO_AI);
    if (isInTrouble(row, now)) {
      return refuse("Its key didn't work a short while ago.", "TROUBLE");
    }
    const refused = await this.takeUp(row, run);
    if (refused) return refuse(refused.reason, refused.notice);
    this.next();
  }

  private newRun(
    row: BotRow,
    of: Pick<
      BotRunRow,
      | "id"
      | "place_id"
      | "channel_id"
      | "question_id"
      | "asker_id"
      | "asker_name"
    >,
  ): BotRunRow {
    return {
      ...of,
      bot_id: row.id,
      server_id: row.server_id,
      at: new Date(this.deps.now()).toISOString(),
      ended_at: null,
      result: "WAITING",
      reason: null,
      tries: 0,
      steps: 0,
      messages_read: 0,
      files: 0,
      cost: 0,
      model: row.model,
      message_id: null,
      trial: false,
      documents: 0,
      apps: "[]",
      job_id: null,
      job: null,
    };
  }

  /**
   * Has something wait for its turn, once, if the limits allow it. One after
   * another, or many at once would all count as the first.
   */
  private takeUp(row: BotRow, run: BotRunRow): Promise<Refused | null> {
    return this.deps.lock(`bot:${row.id}`, async () => {
      const db = await this.deps.db();
      const limit = limitReached(row, await this.usage(row));
      if (limit) {
        const reason =
          limit === "DAY"
            ? "The money for the day is used up."
            : "The money for the month is used up.";
        return { reason, notice: limit };
      }
      const asked =
        run.job_id === null
          ? await askedBy(db, row.id, run.asker_id, this.deps.now())
          : { today: 0, waiting: 0 };
      if (asked.today >= row.questions_per_person) {
        return {
          reason: "They have asked as much as one person may in a day.",
          notice: "PERSON",
        };
      }
      if (
        asked.waiting >= MOST_WAITING_EACH ||
        this.waiting.length >= MOST_WAITING
      ) {
        return {
          reason: "Too many questions were waiting already.",
          notice: "WAITING",
        };
      }
      if (!(await addRun(db, run))) return null;
      const job = this.jobOf(run);
      if (this.on) {
        this.waiting.push(job);
        this.tell(job);
      }
      return null;
    });
  }

  // ── standing jobs ───────────────────────────────────────────────────────

  /**
   * Work that no message asked for. Never twice for the same job and time: a
   * second call gives the run that there is. What is refused here leaves no
   * trace, and `jobEnded` hears nothing of it.
   */
  async startJob(
    job: StandingJob,
  ): Promise<{ runId: string } | { refused: string }> {
    if (!this.on || !this.deps.canPost()) {
      return { refused: "The chat isn't ready yet." };
    }
    const db = await this.deps.db();
    const row = await botById(db, job.botId);
    if (row?.server_id !== job.serverId) {
      return { refused: "The bot was deleted." };
    }
    const runId = jobRunIdOf(row.id, job);
    if (await runById(db, runId)) return { runId };
    const { conversationId, channelId } = job;
    const conversation =
      conversationId === null
        ? null
        : await this.deps.conversation(conversationId);
    if (conversationId !== null && !conversation) {
      return { refused: "The conversation is gone." };
    }
    const place: Place = { conversation, channelId };
    const why = await this.whyNot(row, job.askerId, place);
    if (why) return { refused: why };
    if (!row.key_sealed || !row.model) return { refused: AWAY.NO_AI };
    if (isInTrouble(row, this.deps.now())) {
      return { refused: "Its key didn't work a short while ago." };
    }
    const { title, task, last = null } = job;
    const run: BotRunRow = {
      ...this.newRun(row, {
        id: runId,
        place_id: conversationId ?? row.server_id,
        channel_id: channelId,
        question_id: "",
        asker_id: job.askerId,
        asker_name: job.askerName,
      }),
      job_id: job.id,
      // It has no message to be read from again after a restart.
      job: JSON.stringify({ title, task, last }),
    };
    const refused = await this.takeUp(row, run);
    if (refused) return { refused: refused.reason };
    this.next();
    return { runId };
  }

  /**
   * Why a bot has no business here, or null: asked when a question comes,
   * when its turn comes, and once more before anything is posted.
   */
  private async whyNot(
    row: BotRow,
    askerId: string,
    { conversation, channelId }: Place,
  ): Promise<string | null> {
    const { server_id: serverId } = row;
    const state = await this.deps.chat(serverId);
    if (!state) return "The chat was deleted.";
    const memberId = botMember(row.id);
    const isIn = (id: string) => state.members.some((m) => m.id === id);
    if (row.paused || !isIn(memberId)) return AWAY.PAUSED;
    if (!hasOwner(state, row, await this.deps.isShutOut(serverId, row.owner))) {
      return AWAY.OWNER_GONE;
    }
    if (!isIn(askerId) || (await this.deps.isShutOut(serverId, askerId))) {
      return "Whoever asked isn't in the chat any more.";
    }
    if (conversation) {
      if (!(await this.mayWrite(row, askerId, state))) {
        return "They may not write to it directly.";
      }
      const { participants, kind } = conversation;
      const both = [askerId, memberId].every((id) =>
        participants.some((p) => p.id === id),
      );
      if (kind !== "DIRECT" || !both) return "It isn't in this conversation.";
      return (await this.deps.isBlocked(conversation, askerId))
        ? "Nothing gets through between them."
        : null;
    }
    if (!mayAsk(row, askerId)) return "They may not ask this bot.";
    const reach = await this.reachIn(row, state, { channelId });
    if (!reach.has(channelId)) return "It doesn't read this channel.";
    if (!visibleChannelIds(state, askerId).has(channelId)) {
      return "Whoever asked can't open the channel any more.";
    }
    const listed = await this.listed(row, channelId);
    if (listed?.quiet) return "It was told to be quiet in this channel.";
    return answersIn(state, memberId, listed)
      ? null
      : "It only reads this channel and answers nobody there.";
  }

  /** Whether someone may write to it directly, as of now. */
  private async mayWrite(row: BotRow, userId: string, state: ServerState) {
    const channels = await channelsOf(await this.deps.db(), [row.id]);
    return mayWriteTo(row, userId, state, channels);
  }

  private async listed({ id }: BotRow, channelId: string) {
    const listed = await channelsOf(await this.deps.db(), [id]);
    return listed.find((channel) => channel.channel_id === channelId);
  }

  private async reachIn(
    row: BotRow,
    state: ServerState,
    askedIn: { channelId: string } | { directlyBy: string },
  ): Promise<Reach> {
    const channels = await channelsOf(await this.deps.db(), [row.id]);
    const memberId = botMember(row.id);
    return reachOf({ state, memberId, owner: row.owner, channels, askedIn });
  }

  /** Says once a day in a channel why it doesn't answer. */
  private async notice(
    row: BotRow,
    question: ReadMessage,
    place: Place,
    what: Notice,
  ): Promise<void> {
    const day = new Date(this.deps.now()).toISOString().slice(0, 10);
    const id = `${BOT_MESSAGE}${digest("notice", row.id, place.channelId, day, what)}`;
    if (this.noticed.has(id)) return;
    if (this.noticed.size > 5_000) this.noticed.clear();
    this.noticed.add(id);
    if ((await this.deps.find([id])).length > 0) return;
    await this.deps.post(
      await this.messageOf(row, question, place, {
        id,
        serverId: question.serverId,
        content: NOTICES[what],
        files: [],
      }),
    );
  }

  private async messageOf(
    row: BotRow,
    replyTo: ReadMessage | null,
    { conversation, channelId }: Place,
    what: Pick<BotMessage, "id" | "serverId" | "content" | "files">,
  ): Promise<BotMessage> {
    const state = conversation ? null : await this.deps.chat(row.server_id);
    const channel = state?.channels.find((c) => c.id === channelId);
    return {
      ...what,
      channelId,
      channelName: channel?.name ?? "channel",
      authorId: botMember(row.id),
      authorName: row.name,
      authorColor: row.color,
      replyTo,
    };
  }

  // ── whose turn it is ────────────────────────────────────────────────────

  private jobOf(row: BotRunRow): Job {
    return {
      row,
      startedAt: new Date(this.deps.now()).toISOString(),
      state: "WAITING",
      text: null,
      controller: new AbortController(),
      end: null,
      before: row.cost,
      held: 0,
      noted: row.cost,
      needsMoney: false,
      writing: Promise.resolve(),
    };
  }

  /** Starts what can start: one for each bot in a place, and a few in all. */
  private next(): void {
    if (!this.on) return;
    const now = [...this.running.values()];
    for (const job of [...this.waiting]) {
      if (this.running.size >= MOST_AT_ONCE) return;
      const { bot_id, channel_id } = job.row;
      const others = now.filter(({ row }) => row.bot_id === bot_id);
      if (others.some(({ row }) => row.channel_id === channel_id)) continue;
      if (job.needsMoney && others.length > 0) continue;
      this.waiting.splice(this.waiting.indexOf(job), 1);
      this.running.set(job.row.id, job);
      now.push(job);
      this.aside("answering", async () => {
        let waits = false;
        try {
          waits = await this.work(job);
        } finally {
          this.running.delete(job.row.id);
          if (waits && this.on) this.waiting.unshift(job);
        }
        this.next();
      });
    }
  }

  /** What a bot has spent, with what is in the hands of its other questions. */
  private async usage(row: BotRow) {
    const now = this.deps.now();
    const usage = await usageOf(await this.deps.db(), [row.id], now);
    return usage.get(row.id) ?? { month: 0, day: 0, questions: 0 };
  }

  /**
   * Sets money aside for an answer, so that several at once can't spend the
   * last of it twice: null when there is none, 0 when others have it in hand.
   */
  private hold(row: BotRow, job: Job): Promise<number | null> {
    return this.deps.lock(`bot:${row.id}`, async () => {
      const usage = await this.usage(row);
      const left = Math.min(
        row.monthly_limit - usage.month,
        row.daily_limit - usage.day,
      );
      if (left <= 0) return null;
      let inHand = 0;
      for (const other of this.running.values()) {
        if (other === job || other.row.bot_id !== row.id) continue;
        inHand += Math.max(0, other.held - other.noted);
      }
      const cap = Math.max(LEAST_CAP, Math.floor(row.daily_limit / 4));
      const money = Math.min(left - inHand, cap - job.before);
      if (money <= 0) return inHand > 0 ? 0 : null;
      job.held = job.before + money;
      return money;
    });
  }

  // ── the work ────────────────────────────────────────────────────────────

  /** Answers one question. Whether it has to wait for money instead. */
  private async work(job: Job): Promise<boolean> {
    const { row: run } = job;
    const timer = setTimeout(() => {
      this.endJob(job, { why: "TIMEOUT", reason: "It took too long." });
    }, MOST_TIME_MS);
    timer.unref();
    let outcome: Outcome;
    try {
      const done = await this.answer(job);
      if (done === "WAIT") {
        job.needsMoney = true;
        return true;
      }
      outcome = done;
    } catch (error) {
      this.deps.warn(`a bot couldn't answer: ${reasonOf(error)}`);
      outcome = { result: "FAILED", reason: "Something went wrong here." };
    } finally {
      clearTimeout(timer);
    }
    // It stays as it is, for the next start.
    if (job.end?.why === "CLOSING" && outcome.result !== "ANSWERED") {
      return false;
    }
    await this.close(run, outcome);
    this.tell(job, "DONE");
    // Everyone sees that it won't answer any more.
    const row = await botById(await this.deps.db(), run.bot_id);
    if (row && run.cost > 0 && limitReached(row, await this.usage(row))) {
      this.deps.changed(row.server_id);
    }
    return false;
  }

  private async close(run: BotRunRow, outcome: Outcome): Promise<void> {
    const { result, reason, messageId = null } = outcome;
    const at = new Date(this.deps.now()).toISOString();
    const isFirst = await endRun(await this.deps.db(), run.id, {
      result,
      reason: reason?.slice(0, 300) ?? null,
      ended_at: at,
      job: null,
      steps: run.steps,
      messages_read: run.messages_read,
      files: run.files,
      cost: run.cost,
      model: run.model,
      documents: run.documents,
      apps: run.apps,
      ...(messageId ? { message_id: messageId } : {}),
    });
    const { id: runId, job_id: jobId } = run;
    if (!isFirst || jobId === null) return;
    try {
      this.deps.jobEnded({ jobId, runId, result, reason, messageId, at });
    } catch (error) {
      this.deps.warn(`a job's end wasn't noted: ${reasonOf(error)}`);
    }
  }

  private async answer(job: Job): Promise<Outcome | "WAIT"> {
    const { row: run } = job;
    const db = await this.deps.db();
    const row = await botById(db, run.bot_id);
    if (!row) return { result: "STOPPED", reason: "The bot was deleted." };
    const conversation =
      run.place_id === run.server_id
        ? null
        : await this.deps.conversation(run.place_id);
    if (!conversation && run.place_id !== run.server_id) {
      return { result: "STOPPED", reason: "The conversation is gone." };
    }
    const place: Place = { conversation, channelId: run.channel_id };
    const why = await this.whyNot(row, run.asker_id, place);
    if (why) return { result: "REFUSED", reason: why };
    const standing = jobIn(run);
    const question = standing
      ? null
      : ((await this.deps.find([run.question_id])).at(0) ?? null);
    if (!standing && (!question || question.deleted)) {
      return { result: "STOPPED", reason: "The question was deleted." };
    }
    if (!row.key_sealed || !row.model || !row.provider) {
      return { result: "REFUSED", reason: AWAY.NO_AI };
    }
    const money = await this.hold(row, job);
    if (money === null) {
      const limit = limitReached(row, await this.usage(row));
      if (limit && question) await this.notice(row, question, place, limit);
      return { result: "REFUSED", reason: "The money is used up." };
    }
    if (money === 0) return "WAIT";
    const at = new Date(this.deps.now()).toISOString();
    run.tries += 1;
    run.model = row.model;
    await changeRun(db, run.id, { result: "RUNNING", tries: run.tries });
    await changeBot(db, row.id, { last_at: at });
    this.tell(job, "THINKING");
    // Beside each other: the answer doesn't wait for the sign.
    const [{ turn, result }] = await Promise.all([
      this.ask(job, row, {
        place,
        question,
        text: standing?.task ?? "",
        before: [],
        money,
      }),
      run.tries > 1 || !question ? undefined : this.showSeen(row, question),
    ]);
    await this.noteTrouble(row, result);
    return this.finish(job, row, place, question, turn, result);
  }

  /** A reaction that stays: the bot has read it and is on it. */
  private async showSeen(row: BotRow, question: ReadMessage): Promise<void> {
    if (isMereThanks(question.content)) return;
    await this.deps
      .react(question, SEEN, botMember(row.id))
      .catch((error: unknown) =>
        this.deps.warn(`a bot couldn't react: ${reasonOf(error)}`),
      );
  }

  /** Has the AI work on it, with all that it costs noted as it comes. */
  private async ask(
    job: Job,
    row: BotRow,
    asked: {
      place: Place | null;
      question: ReadMessage | null;
      text: string;
      before: readonly Said[];
      money: number;
    },
  ): Promise<{ turn: Turn; result: AskResult }> {
    const { row: run } = job;
    const { signal } = job.controller;
    const { place, question, text, before } = asked;
    const { provider, model } = row;
    const box = this.keys();
    const state = await this.deps.chat(row.server_id);
    let key: string | null = null;
    try {
      key = box && row.key_sealed ? box.open(row.key_sealed, row.id) : null;
    } catch {
      // Sealed by a server with another master key.
    }
    let ofAi = 0;
    let ofPictures = 0;
    const spent = () => {
      run.cost = job.before + ofAi + ofPictures;
      job.writing = job.writing
        .then(async () => {
          const { cost } = run;
          await changeRun(await this.deps.db(), run.id, { cost });
          job.noted = cost;
        })
        .catch((error: unknown) =>
          this.deps.warn(`a bot's cost wasn't noted: ${reasonOf(error)}`),
        );
      return job.writing;
    };
    const alsoDirectly =
      state !== null && (await this.mayWrite(row, run.asker_id, state));
    const picture: Picture = async (prompt, stop) => {
      if (!key || asked.money - ofAi - ofPictures < PICTURE_COST) {
        throw new Error("There is no money left for a picture");
      }
      const { strict_privacy: strictPrivacy } = row;
      const made = await this.deps.ai.makePicture({
        key,
        prompt,
        strictPrivacy,
        signal: stop,
      });
      if (made.ok) ofPictures += inMicro(made.costUsd);
      await spent();
      return made;
    };
    const deps = this.turnDeps(job, row, place, picture, alsoDirectly);
    const turn = new Turn(deps, {
      bot: row,
      chatName: state?.name ?? "",
      now: this.deps.now(),
      asker: run.asker_name,
      place: place && {
        id: place.channelId,
        isConversation: place.conversation !== null,
      },
      question,
      text,
      job: jobIn(run),
    });
    const nothing = { costUsd: 0, costIsEstimate: false, steps: 0 };
    const none = { ...nothing, tokensIn: 0, tokensOut: 0 };
    if (!key || !provider || !model) {
      const message = "The key can't be read any more. Enter it again.";
      const reason = "KEY_REFUSED";
      return { turn, result: { ...none, ok: false, reason, message } };
    }
    await turn.door.begin();
    const { system, parts } = await turn.begin();
    const earlier = await turn.earlier(before.map(({ text: said }) => said));
    const result = await this.deps.ai.askBot({
      provider,
      key,
      model,
      system,
      turns: [
        ...before.map(({ mine }, at) => ({
          role: mine ? ("user" as const) : ("assistant" as const),
          parts: [{ type: "text" as const, text: earlier[at] }],
        })),
        { role: "user", parts },
      ],
      tools: turn.tools(),
      strictPrivacy: row.strict_privacy,
      maxSteps: MOST_STEPS,
      maxCostUsd: inDollars(asked.money) / OVER,
      signal,
      onStep: ({ number, tool }) => {
        run.steps = number;
        noteReading(run, turn);
        const doing = tool ? (DOING[tool] ?? null) : null;
        this.tell(job, doing ? "WORKING" : "THINKING", doing);
      },
      onCost: (total) => {
        ofAi = Math.max(ofAi, inMicro(total));
        void spent();
      },
    });
    ofAi = Math.max(ofAi, inMicro(result.costUsd));
    run.steps = result.steps;
    noteReading(run, turn);
    run.files = turn.files.length;
    await spent();
    return { turn, result };
  }

  /** The reach of a question, asked anew each time, and what goes with it. */
  private turnDeps(
    job: Job,
    row: BotRow,
    place: Place | null,
    picture: Picture,
    /** Whether whoever asks may write to it directly. */
    alsoDirectly: boolean,
  ): TurnDeps {
    const { deps } = this;
    const { asker_id: askerId } = job.row;
    /** The chat, and the bot if it may still read anything for this. */
    const standing = async () => {
      const state = await deps.chat(row.server_id);
      if (!state) throw new Error("The chat is gone");
      const now = await botById(await deps.db(), row.id);
      const out = [row.owner, askerId].map((id) =>
        deps.isShutOut(row.server_id, id),
      );
      const mayRead =
        now &&
        !now.paused &&
        now.owner === row.owner &&
        !(await Promise.all(out)).some(Boolean) &&
        hasOwner(state, now, false);
      return { state, now: mayRead ? now : null };
    };
    const reach = async () => {
      const { state, now } = await standing();
      if (!now) return { state, reach: NOTHING };
      const askedIn =
        place && !place.conversation
          ? { channelId: place.channelId }
          : { directlyBy: askerId };
      return { state, reach: await this.reachIn(now, state, askedIn) };
    };
    const door = new AppDoor({
      apps: deps.apps,
      now: () => deps.now(),
      owner: row.owner,
      lines: async () => {
        const { now } = await standing();
        return now ? appsOf(await deps.db(), [now.id]) : [];
      },
      audience: () => this.audienceOf(row, place, askerId),
      place: place && !place.conversation ? "CHANNEL" : "DIRECT",
      alsoDirectly,
      doing: (text) => this.tell(job, "WORKING", shortName(text, 80)),
      warn: (text) => deps.warn(text),
    });
    return {
      door,
      apps: deps.apps,
      reach,
      find: (ids) => deps.find(ids),
      page: (of) => deps.page(of),
      search: (what) => deps.search(what),
      bytesOf: (message, file) => deps.bytesOf(message, file),
      react:
        place &&
        (async (message, emoji) => {
          if (job.end) throw new Error("It was stopped");
          const now = await botById(await deps.db(), row.id);
          const why = now ? await this.whyNot(now, askerId, place) : "";
          if (why !== null) throw new Error("You can't react here any more");
          await deps.react(message, emoji, botMember(row.id));
        }),
      jobs: place && {
        known: () =>
          this.standing().known(row.id, job.row.place_id, place.channelId),
        mayRepeat: () => this.standing().mayRepeat(row, askerId),
        idOf: (of) => digest("standing job", job.row.id, of),
      },
      picture:
        row.makes_pictures && row.provider === "OPENROUTER" ? picture : null,
    };
  }

  /** Remembers when a key stopped working, and when it works again. */
  private async noteTrouble(row: BotRow, result: AskResult): Promise<void> {
    let trouble: KeyTrouble | null = row.key_trouble;
    if (result.ok) trouble = null;
    else if (result.reason === "KEY_REFUSED") trouble = "KEY_REFUSED";
    else if (result.reason === "NO_CREDIT" || result.reason === "KEY_LIMIT") {
      trouble = "NO_CREDIT";
    } else return;
    if (trouble === null && row.key_trouble === null) return;
    await this.deps.lock(`bots:${row.server_id}`, async () => {
      const db = await this.deps.db();
      const now = await botById(db, row.id);
      // Another key was entered meanwhile: this says nothing of that one.
      if (now?.key_sealed !== row.key_sealed) return;
      const at = trouble && new Date(this.deps.now()).toISOString();
      await changeBot(db, row.id, { key_trouble: trouble, key_trouble_at: at });
    });
    this.deps.changed(row.server_id);
  }

  // ── what comes of it ────────────────────────────────────────────────────

  private async finish(
    job: Job,
    row: BotRow,
    place: Place,
    question: ReadMessage | null,
    turn: Turn,
    result: AskResult,
  ): Promise<Outcome> {
    /** To whoever waits for an answer. Of a standing job, nobody does. */
    const sorry = async (text: string): Promise<Partial<Outcome>> =>
      question
        ? this.say(job, row, place, question, { content: text, files: [] })
        : {};
    if (job.end && job.end.why !== "TIMEOUT") {
      return { result: "STOPPED", reason: job.end.reason };
    }
    if (job.end || !result.ok) {
      const why = job.end || result.ok ? "TIMEOUT" : result.reason;
      const reason =
        job.end?.reason ?? (result.ok ? "It took too long." : result.message);
      const said = await sorry(SORRY[why] ?? SORRY_AT_ALL);
      return { result: "FAILED", reason, messageId: said.messageId };
    }
    if (turn.silent !== null) {
      return turn.reactions.length > 0
        ? { result: "REACTED", reason: null }
        : { result: "SILENT", reason: "There was nothing to say." };
    }
    const { proposals } = turn.jobs;
    const made = turn.files.length + turn.charts.length + proposals.length;
    if (!result.text.trim() && made === 0) {
      if (turn.reactions.length > 0) return { result: "REACTED", reason: null };
      const said = await sorry(SORRY_AT_ALL);
      const reason = "The AI gave no answer.";
      return { result: "FAILED", reason, messageId: said.messageId };
    }
    const { content, files } = await this.written(
      job.row,
      row,
      place,
      question,
      turn,
      result.text,
    );
    const stored = [];
    for (const file of files) {
      stored.push(await this.deps.store(job.row.place_id, file));
    }
    job.row.files = files.length;
    if (question) {
      // Before the message with their cards, which asks for them at once.
      await this.standing().propose(proposals, {
        bot: row,
        placeId: job.row.place_id,
        channelId: place.channelId,
        messageId: answerIdOf(job.row.id),
        asker: { id: question.authorId, name: question.authorName },
      });
    }
    const said = await this.say(
      job,
      row,
      place,
      question,
      { content, files: stored },
      turn,
    );
    if (said === "CLOSED") {
      const { messageId } = await sorry(CLOSED_MEANWHILE);
      return {
        result: "FAILED",
        reason: "Something it had read was closed before it answered.",
        messageId,
      };
    }
    return said;
  }

  /**
   * Posts for a bot, if it still may: the last look before anyone sees it.
   * With `turn`, everything the text may rest on is measured once more.
   */
  private say(
    job: Job,
    row: BotRow,
    place: Place,
    question: ReadMessage | null,
    what: Pick<BotMessage, "content" | "files">,
    turn: Turn,
  ): Promise<Outcome | "CLOSED">;
  private say(
    job: Job,
    row: BotRow,
    place: Place,
    question: ReadMessage | null,
    what: Pick<BotMessage, "content" | "files">,
  ): Promise<Outcome>;
  private async say(
    job: Job,
    row: BotRow,
    place: Place,
    question: ReadMessage | null,
    { content, files }: Pick<BotMessage, "content" | "files">,
    turn?: Turn,
  ): Promise<Outcome | "CLOSED"> {
    const { id: runId, place_id: serverId } = job.row;
    const id = answerIdOf(runId);
    const message = await this.messageOf(row, question, place, {
      id,
      serverId,
      content,
      files,
    });
    const now = await botById(await this.deps.db(), row.id);
    if (!now) return { result: "STOPPED", reason: "The bot was deleted." };
    const conversation =
      place.conversation && (await this.deps.conversation(serverId));
    if (place.conversation && !conversation) {
      return { result: "STOPPED", reason: "The conversation is gone." };
    }
    const why = await this.whyNot(now, job.row.asker_id, {
      ...place,
      conversation,
    });
    if (why) return { result: "STOPPED", reason: why };
    const asked = question && (await this.deps.find([question.id])).at(0);
    if (question && (!asked || asked.deleted)) {
      return { result: "STOPPED", reason: "The question was deleted." };
    }
    if (turn) {
      const state = await this.deps.chat(row.server_id);
      if (!state) return { result: "STOPPED", reason: "The chat was deleted." };
      const reach = await this.reachIn(
        now,
        state,
        place.conversation
          ? { directlyBy: job.row.asker_id }
          : { channelId: place.channelId },
      );
      // A message that was only deleted meanwhile was read rightly.
      const isOpen = (read: ReadMessage) =>
        turn.mayRead({ ...read, deleted: false }, reach);
      if (!turn.everythingRead.every(isOpen)) return "CLOSED";
      if (!(await turn.door.stillOpen())) return "CLOSED";
    }
    if (job.end && job.end.why !== "TIMEOUT") {
      return { result: "STOPPED", reason: job.end.reason };
    }
    await this.deps.post(message);
    return { result: "ANSWERED", reason: null, messageId: id };
  }

  /** The AI's text and files, as they are posted. */
  private async written(
    run: BotRunRow,
    row: BotRow,
    place: Place,
    question: ReadMessage | null,
    turn: Turn,
    said: string,
  ) {
    const { door } = turn;
    const { content, files, docs } = writtenAs({
      said,
      files: turn.files,
      charts: turn.charts,
      cited: (id) => {
        const message = turn.named(id);
        if (!message) return null;
        const search = new URLSearchParams({
          [message.serverId === row.server_id ? "channel" : "dm"]:
            message.channelId,
          message: message.id,
        });
        return `?${search.toString()}`;
      },
      named: door.hasApps ? (id) => door.named(id) : null,
      ends: [
        turn.jobs.links,
        door.keptBack && question && door.alsoDirectly
          ? askPrivately(botMember(row.id), question.id)
          : "",
      ]
        .filter(Boolean)
        .join("\n\n"),
    });
    // What it copied from an earlier answer has to be open now, too.
    door.cites(docs);
    noteReading(run, turn);
    const people = await this.peopleAt(row, place);
    return {
      content: notifyingFew(content, people.readers, people.all),
      files,
    };
  }

  /**
   * The people who will read an answer, as of now: nobody else may learn from
   * it what they can't open in another app themselves.
   */
  private async audienceOf(
    row: BotRow,
    place: Place | null,
    askerId: string,
  ): Promise<string[]> {
    const people = new Set([askerId]);
    if (place?.conversation) {
      const conversation = await this.deps.conversation(place.channelId);
      if (!conversation) return [];
      for (const one of conversation.participants) people.add(one.id);
    } else if (place) {
      const state = await this.deps.chat(row.server_id);
      const channel = state?.channels.find((c) => c.id === place.channelId);
      if (!state || !channel) return [];
      for (const { id } of readersOf(state, channel.id)) people.add(id);
    }
    return [...people].filter((id) => !isBotMember(id));
  }

  /** Who is known here, and who of them reads what is posted. */
  private async peopleAt(
    row: BotRow,
    { conversation, channelId }: Place,
  ): Promise<{ all: Named[]; readers: Named[] }> {
    if (conversation) {
      const all = conversation.participants;
      return { all, readers: all.filter(({ id }) => !isBotMember(id)) };
    }
    const state = await this.deps.chat(row.server_id);
    if (!state) return { all: [], readers: [] };
    const all = await this.deps.people(row.server_id, state);
    const readers = all.filter(
      ({ id }) =>
        !isBotMember(id) && visibleChannelIds(state, id).has(channelId),
    );
    return { all, readers };
  }

  // ── telling, and stopping ───────────────────────────────────────────────

  private tell(job: Job, state = job.state, text = job.text): void {
    if (job.row.trial) return;
    job.state = state;
    job.text = state === "WORKING" ? text : null;
    this.deps.tell(workOf(job));
  }

  /** What goes on in a chat's channels, or in a conversation. */
  works(placeId: string, visible: ReadonlySet<string>): Work[] {
    return this.jobs()
      .filter(
        ({ row }) =>
          !row.trial && row.place_id === placeId && visible.has(row.channel_id),
      )
      .map(workOf);
  }

  private endJob(job: Job, end: End): void {
    job.end ??= end;
    job.controller.abort(
      Object.assign(new Error(end.reason), {
        name: end.why === "TIMEOUT" ? "TimeoutError" : "AbortError",
      }),
    );
  }

  /** Ends a question for good, whether it has begun or not. */
  private async stopJob(job: Job, reason: string): Promise<void> {
    const at = this.waiting.indexOf(job);
    this.endJob(job, { why: "STOPPED", reason });
    if (at < 0) return;
    this.waiting.splice(at, 1);
    await this.close(job.row, { result: "STOPPED", reason });
    this.tell(job, "DONE");
  }

  /** Whoever asked, the bot's owner, and who may delete others' messages there. */
  private async mayStop(
    run: BotRunRow,
    userId: string,
    state: ServerState | null,
  ): Promise<boolean> {
    if (run.asker_id === userId) return true;
    const bot = await botById(await this.deps.db(), run.bot_id);
    if (bot?.owner === userId) return true;
    return (
      state !== null &&
      run.place_id === run.server_id &&
      can(state, userId, "MANAGE_MESSAGES") &&
      visibleChannelIds(state, userId).has(run.channel_id)
    );
  }

  /**
   * Stops a question for someone: true, or false when it is over already or
   * was never there. Null when it isn't theirs to stop.
   */
  async stopRun(
    placeId: string,
    state: ServerState,
    userId: string,
    runId: string,
  ): Promise<boolean | null> {
    const job = this.jobs().find(
      ({ row }) =>
        row.id === runId &&
        (row.place_id === placeId || row.server_id === placeId),
    );
    if (!job || job.row.trial) return false;
    if (!(await this.mayStop(job.row, userId, state))) return null;
    const name = state.members.find(({ id }) => id === userId)?.name;
    await this.stopJob(job, `${name ?? "Someone"} stopped it.`);
    return true;
  }

  /** Stops what a bot does, all of it or in one channel. */
  async stopAll(
    botId: string,
    reason: string,
    channelId?: string,
  ): Promise<void> {
    for (const job of this.jobs()) {
      if (job.row.bot_id !== botId) continue;
      if (channelId && job.row.channel_id !== channelId) continue;
      await this.stopJob(job, reason);
    }
  }

  // ── trying it out ───────────────────────────────────────────────────────

  /** Asks a bot as its administrators do in the settings: nothing is posted. */
  async tryOut(
    row: BotRow,
    asker: { id: string; name: string },
    text: string,
    before: readonly Said[],
  ): Promise<TrialResult> {
    const started = this.deps.now();
    const none = {
      text: null,
      reaction: null,
      files: [],
      silent: null,
      failed: null,
      read: 0,
      documents: 0,
      costUsd: 0,
      seconds: 0,
    };
    if (this.trying.has(asker.id)) {
      return { ...none, failed: "It is still at your last question." };
    }
    if (this.running.size >= MOST_AT_ONCE) {
      return { ...none, failed: "The bots here are busy. Try again shortly." };
    }
    const id = digest("trial", generateId());
    const run: BotRunRow = {
      ...this.newRun(row, {
        id,
        place_id: row.server_id,
        // A place of its own, so that it keeps no one waiting.
        channel_id: `trial:${id}`,
        question_id: id,
        asker_id: asker.id,
        asker_name: asker.name,
      }),
      result: "RUNNING",
      tries: 1,
      trial: true,
    };
    const job = this.jobOf(run);
    this.trying.add(asker.id);
    this.running.set(id, job);
    const timer = setTimeout(() => {
      this.endJob(job, { why: "TIMEOUT", reason: "It took too long." });
    }, MOST_TIME_MS);
    timer.unref();
    try {
      const money = await this.hold(row, job);
      if (!money) return { ...none, failed: AWAY.LIMIT_REACHED };
      await addRun(await this.deps.db(), run);
      const { turn, result } = await this.ask(job, row, {
        place: null,
        question: null,
        text,
        before,
        money,
      });
      await this.noteTrouble(row, result);
      const sum = {
        ...none,
        reaction: turn.reactions[0] ?? null,
        read: turn.read,
        documents: turn.door.documents,
        costUsd: inDollars(run.cost),
        seconds: Math.round((this.deps.now() - started) / 1000),
      };
      if (!result.ok) {
        await this.close(run, { result: "FAILED", reason: null });
        return { ...sum, failed: job.end?.reason ?? result.message };
      }
      const { content, files } = await this.written(
        run,
        row,
        { conversation: null, channelId: run.channel_id },
        null,
        turn,
        result.text,
      );
      if (!(await turn.door.stillOpen())) {
        const reason = "Something it had read was closed before it answered.";
        await this.close(run, { result: "FAILED", reason });
        return { ...sum, failed: CLOSED_MEANWHILE };
      }
      await this.close(run, { result: "ANSWERED", reason: null });
      return {
        ...sum,
        text: turn.silent === null ? content || null : null,
        silent: turn.silent === null ? null : turn.silent || "Nothing to say.",
        files: files.map(({ fileName, mimeType, bytes }) => ({
          fileName,
          mimeType,
          dataUrl: `data:${mimeType};base64,${Buffer.from(bytes).toString("base64")}`,
        })),
      };
    } catch (error) {
      this.deps.warn(`trying a bot failed: ${reasonOf(error)}`);
      await this.close(run, { result: "FAILED", reason: null });
      return { ...none, failed: SORRY_AT_ALL };
    } finally {
      clearTimeout(timer);
      this.trying.delete(asker.id);
      this.running.delete(id);
      this.next();
    }
  }
}

/** The people who can open a channel. */
export const readersOf = (state: ServerState, channelId: string) =>
  state.members.filter(
    ({ id }) =>
      !isBotMember(id) &&
      !isWebhookAuthor(id) &&
      visibleChannelIds(state, id).has(channelId),
  );

/** What a standing job is to do; null for a question. */
function jobIn(
  run: BotRunRow,
): { title: string; task: string; last: LastTime | null } | null {
  if (run.job_id === null) return null;
  const { title, task, last } = JSON.parse(
    run.job ?? "{}",
  ) as Partial<StandingJob>;
  return { title: title ?? "", task: task ?? "", last: last ?? null };
}

/** What was read for a question, for the activity. */
function noteReading(run: BotRunRow, { read, door }: Turn): void {
  run.messages_read = read;
  run.documents = door.documents;
  run.apps = JSON.stringify(door.asked);
}

const workOf = ({ row, state, text, startedAt }: Job): Work => ({
  runId: row.id,
  botId: botMember(row.bot_id),
  serverId: row.place_id,
  channelId: row.channel_id,
  questionId: row.question_id,
  askerId: row.asker_id,
  state,
  text,
  startedAt,
});
