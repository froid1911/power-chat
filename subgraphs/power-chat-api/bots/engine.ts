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
import type {
  AskLimits,
  AskResult,
  BotTool,
  FailReason,
  ToolAnswer,
} from "../bot-ai/types.js";
import { isOff, wordsFor } from "../computers/words.js";
import type { Computers } from "../computers/index.js";
import { can, type ServerState, visibleChannelIds } from "../permissions.js";
import { Pace } from "../voice.js";
import { isWebhookAuthor } from "../webhook-author.js";
import { surelyFailed } from "../write-requests.js";
import { AppDoor } from "./apps.js";
import {
  BOT_HELD,
  botIdOf,
  botMember,
  isBotMember,
  isCardId,
  isHeldId,
} from "./author.js";
import {
  askPrivately,
  harmlessName,
  shortName,
  withMarksAtIds,
} from "./cites.js";
import {
  type BotDeps,
  type BotMessage,
  type Keys,
  reasonOf,
  type StoredFile,
} from "./deps.js";
import { addressesIn, heldAnswer } from "./held-answer.js";
import { HeldTurn, onlyIn } from "./held-turn.js";
import { listIn, type Said as SaidBefore } from "./input.js";
import {
  type End,
  type Held,
  type Job,
  jobOf,
  type Outcome,
  type Place,
  type Scene,
  isDirect,
} from "./job.js";
import type { Changes } from "./changes.js";
import type { Jobs } from "./jobs.js";
import type { EventWork, LastTime, StandingJob, Task, Work } from "./kinds.js";
import { LongWork, NOT_OPEN, take } from "./long-work.js";
import type { ReadMessage } from "./message.js";
import {
  answersIn,
  type AskedIn,
  NOTHING,
  type Reach,
  reachOf,
} from "./reach.js";
import {
  AWAY,
  hasAi,
  hasOwner,
  isInTrouble,
  limitReached,
  mayAsk,
  mayWriteTo,
  whyNotInGroup,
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
  openIn,
  openRuns,
  runById,
  runOfMessage,
  usageOf,
} from "./store.js";
import {
  isMereThanks,
  isStop,
  type Named,
  notifyingFew,
  speaksTo,
} from "./text.js";
import {
  type BotTaskRow,
  changeTask,
  dropTask,
  entriesById,
  isOpen,
  OPEN,
  taskById,
  type TaskEntryRow,
  type TaskFilter,
  taskOfCard,
  tasksWhere,
} from "./task-store.js";
import { remindOf, stepsIn, stoppedBy, workedMs } from "./task-words.js";
import { answerIn, digest, mayAnswer, type Person, Tasks } from "./tasks.js";
import { type Triggers, TRIGGERS } from "./triggers.js";
import { type MadeFile, MOST_FILES, Turn, type TurnDeps } from "./turn.js";
import { UNHEARD, unheardIdOf } from "./unheard.js";
import { writtenAs } from "./written.js";
import { mentionsIn } from "../../../editors/power-chat/lib/message-text.js";
import type {
  BotTodo,
  Carried,
  Meant,
  Order,
  Said,
  Where,
  Why,
} from "../spoken/todo.js";
import type { AttachmentDto } from "../attachments.js";

const MOST_AT_ONCE = 4;
/** Tasks have places of their own, so that quick questions don't wait. */
const MOST_TASKS = 3;
const MOST_TASKS_EACH = 2;
const MOST_TASK_STEPS = 60;
/** All that waits here, in all chats together. */
const MOST_WAITING = 200;
const MOST_WAITING_EACH = 2;
const MOST_STEPS = 10;
const MOST_TIME_MS = 5 * 60_000;
/** After so long, the AI hears once that a task may be better. */
const REMIND_MS = 20_000;
/** So long before a task's time is up it writes its answer. */
const SPARE_MS = 2 * 60_000;
const TEND_MS = 15_000;
/** An older question that nobody got to isn't answered any more. */
const TOO_LATE_MS = 60 * 60_000;
/** A task waits so long for its computer to be on again. */
const MOST_AWAY_MS = 24 * 60 * 60_000;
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
/** What a task holds back of the money, so that quick questions have some. */
const TASK_SLICE = LEAST_CAP;
/** Its reaction to a question that it works on. */
export const SEEN = "👀";

export const runIdOf = (botId: string, questionId: string) =>
  digest("question", botId, questionId);
const jobRunIdOf = (botId: string, { id, plannedAt }: StandingJob) =>
  digest("job", botId, id, new Date(plannedAt).toISOString());
const answerIdOf = (runId: string) =>
  `${BOT_MESSAGE}${digest("answer", runId)}`;
const heldIdOf = (runId: string) => `${BOT_HELD}${digest("answer", runId)}`;
/** So many replies to replies are followed to what began them. */
const MOST_LOOKED_BACK = 100;
export const BOT_MESSAGE = "bot-";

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

/** Whether work is over, has to wait for its turn, or for a person. */
type Then = "OVER" | "WAIT" | "ASLEEP";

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
  catch_up: "reads what was missed",
  search_messages: "searches the messages",
  open_file: "looks at a file",
  react: "reacts",
  make_file: "writes a file",
  page_guide: "designs a page",
  make_chart: "draws a chart",
  make_picture: "makes a picture",
  propose_job: "prepares a job",
  note: "writes down what it found",
};
const REMINDER =
  "This takes a while already. If there is still much to do, call start_task now, so that people see what you are at.";
const MORE_IN_THE_TASK = "What I found so far is in the task.";
const NO_MONEY = "The money is used up.";

type Picture = NonNullable<TurnDeps["picture"]>;
/** Tools after which people see, or it knows, at which step it is. */
const SAYS_ITS_STEP = new Set([
  "start_task",
  "next_step",
  "update_steps",
  "note",
]);
const MOST_UNSAID = 3;

/** Its message couldn't be posted in time, but may still arrive. */
class InDoubt extends Error {}

/** Why it takes no question right now. */
type Refused = { reason: string; notice: Notice };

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
  /** Whether there were bots here at all, on or stopped by now. */
  private hasBegun = false;
  /** Whether it has taken up what an earlier server left. */
  private hasGoneOn = false;
  private readonly waiting: Job[] = [];
  private readonly running = new Map<string, Job>();
  /** What goes on beside the callers, for a clean end. */
  private readonly asides = new Set<Promise<void>>();
  private readonly tasks: Tasks;
  private readonly long: LongWork;
  private readonly trying = new Set<string>();
  /** Notes of refused questions, so that a flood doesn't fill the list. */
  private readonly refusals = new Pace(30, 60 * 60_000);
  private readonly noticed = new Set<string>();
  private teller: ReturnType<typeof setInterval> | undefined;
  private looker: ReturnType<typeof setTimeout> | undefined;
  private tender: ReturnType<typeof setInterval> | undefined;

  constructor(
    private readonly deps: BotDeps,
    private readonly keys: () => Keys | null,
    private readonly standing: () => Pick<
      Jobs,
      "known" | "mayRepeat" | "propose" | "dropFor"
    >,
    private readonly changes: () => Pick<
      Changes,
      "propose" | "replace" | "goAhead" | "stands" | "dropFor"
    >,
    private readonly computers: Pick<
      Computers,
      "ask" | "lends" | "isAway" | "lentTo"
    >,
    private readonly events: () => Pick<Triggers, "ended" | "workOf">,
  ) {
    this.tasks = new Tasks(deps, {
      doing: (id) => {
        const job = this.running.get(id);
        return job ? (job.text ?? "thinks") : null;
      },
      wake: (task) => this.long.wake(task),
    });
    this.long = new LongWork(deps, this.tasks, {
      running: this.running,
      waiting: this.waiting,
      isOn: () => this.on,
      hasPlace: (botId) => this.hasPlace(botId),
      look: (job) => this.look(job),
      written: (job, said, files) => this.written(job, said, files, "BESIDE"),
      messageOf: ({ row, question, place }, what) =>
        this.messageOf(row, question, place, what),
      endJob: (job, end) => this.endJob(job, end),
      began: (job) => {
        this.time(job);
        this.next();
      },
      carded: (job) => {
        this.deps.tell({ ...workOf(job), state: "DONE", text: null });
      },
      close: (run, outcome) => this.closeRun(run, outcome),
      leave: (run, task, why) => this.leave(run, task, why),
      next: () => this.next(),
      aside: (what, work) => this.aside(what, work),
    });
  }

  start(): void {
    this.on = true;
    this.hasBegun = true;
    this.hasGoneOn = false;
    clearInterval(this.teller);
    this.teller = setInterval(() => {
      for (const job of this.jobs()) this.tell(job);
    }, TELL_AGAIN_MS);
    this.teller.unref();
    clearInterval(this.tender);
    this.tender = setInterval(
      () => this.aside("looking after tasks", () => this.tend()),
      TEND_MS,
    );
    this.tender.unref();
    this.goOnWhenReady();
  }

  /** Ends all work, to be taken up at the next start. */
  async stop(): Promise<void> {
    this.on = false;
    clearInterval(this.teller);
    clearTimeout(this.looker);
    clearInterval(this.tender);
    this.tasks.stop();
    for (const job of this.waiting.splice(0)) this.letGo(job);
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
    while (this.asides.size > 0) await Promise.allSettled([...this.asides]);
  }

  private jobs(): Job[] {
    return [...this.running.values(), ...this.waiting];
  }

  /** Does something that nobody waits for. */
  private aside(what: string, work: () => Promise<void>): void {
    const run: Promise<void> = work()
      .catch((error: unknown) =>
        this.deps.warn(`${what} failed: ${reasonOf(error)}`),
      )
      .finally(() => this.asides.delete(run));
    this.asides.add(run);
  }

  /** Leaves a task to the next server that has time for it. */
  private letGo(job: Job): void {
    if (job.isKept) this.aside("leaving a task", () => this.long.release(job));
  }

  /** Looks after the tasks: see long-work.ts. */
  async tend(): Promise<void> {
    if (!this.on || !this.deps.canPost()) return;
    await this.lookForComputers();
    await this.long.tend();
  }

  /** Tasks whose computer is back go on, or have waited long enough. */
  private async lookForComputers(): Promise<void> {
    const away = this.waiting.filter((job) => job.needsComputer);
    if (away.length === 0) return;
    const db = await this.deps.db();
    for (const job of away) {
      const row = await botById(db, job.row.bot_id);
      // With another AI it doesn't need the computer any more.
      const id = row?.computer_id;
      if (!id || this.computers.lends(id) || this.isTooLongAway(job)) {
        job.needsComputer = false;
      }
    }
    this.next();
  }

  private isTooLongAway({ awaySince }: Job): boolean {
    return awaySince !== null && this.deps.now() - awaySince > MOST_AWAY_MS;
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
    try {
      await this.takeUpAll();
    } finally {
      // What couldn't be taken up can be stopped all the same.
      this.hasGoneOn = true;
    }
    for (const job of this.waiting) this.tell(job);
    this.next();
    await this.tend();
  }

  /** What an earlier server was at, or what became of it. */
  private async takeUpAll(): Promise<void> {
    const db = await this.deps.db();
    const open = await openRuns(db);
    const ids = open.map(({ id }) => id);
    const tasks = new Map(
      (await tasksWhere(db, { ids })).map((task) => [task.id, task]),
    );
    for (const row of open) {
      const task = tasks.get(row.id);
      if (task) {
        // An open one has its own way to go on.
        if (!isOpen(task)) await this.closeRun(row, endOf(task));
        continue;
      }
      if (this.jobs().some((job) => job.row.id === row.id)) continue;
      const age = this.deps.now() - Date.parse(row.at);
      const answers = [answerIdOf(row.id), heldIdOf(row.id)];
      const answer = (await this.deps.find(answers)).at(0);
      if (answer) {
        await this.closeRun(row, {
          result: "ANSWERED",
          reason: null,
          messageId: answer.id,
        });
      } else if (row.trial || age > TOO_LATE_MS || row.tries >= MOST_TRIES) {
        if (!row.trial && row.question_id) await this.unanswered(row);
        await this.dropLeft(row);
        await this.closeRun(row, {
          result: "FAILED",
          reason: "The server was restarted meanwhile.",
        });
      } else if (!this.jobs().some((job) => job.row.id === row.id)) {
        this.waiting.push(jobOf(row, this.deps.now()));
      }
    }
  }

  /** What a server kept that ended before it posted the cards for it. */
  private async dropLeft(run: BotRunRow): Promise<void> {
    const messageId = answerIdOf(run.id);
    try {
      if ((await this.deps.find([messageId])).length > 0) return;
      await this.standing().dropFor(messageId);
      await this.changes().dropFor(messageId);
    } catch (error) {
      this.deps.warn(`a lost answer's cards are kept: ${reasonOf(error)}`);
    }
  }

  /** Whoever asked hears that no answer comes any more, if they still wait. */
  private async unanswered(run: BotRunRow): Promise<void> {
    if (this.deps.now() - Date.parse(run.at) > MOST_AWAY_MS) return;
    try {
      const row = await botById(await this.deps.db(), run.bot_id);
      const question = (await this.deps.find([run.question_id])).at(0);
      const isChat = run.place_id === run.server_id;
      const conversation = isChat
        ? null
        : await this.deps.conversation(run.place_id);
      if (!row || !question || question.deleted) return;
      if (!isChat && !conversation) return;
      const place = { conversation, channelId: run.channel_id };
      await this.sayUnheard(row, question, place, run.id, "UNANSWERED");
    } catch (error) {
      this.deps.warn(`nobody was told of a lost answer: ${reasonOf(error)}`);
    }
  }

  // ── hearing ─────────────────────────────────────────────────────────────

  /**
   * Which bots a message is for, and what each is to do, before it is stored.
   * Nothing is asked for one that can't be for any.
   */
  async meant({
    message,
    state,
    conversation,
  }: Pick<Said, "message" | "state" | "conversation">): Promise<
    Array<Meant<BotTodo>>
  > {
    // While it is stopped, too: whoever starts next carries it out.
    if (!this.hasBegun || !state.members.some(({ id }) => isBotMember(id))) {
      return [];
    }
    if (isBotMember(message.authorId) || isWebhookAuthor(message.authorId)) {
      return [];
    }
    const where = conversation ? "TALK" : "CHAT";
    const db = await this.deps.db();
    if (conversation?.kind === "DIRECT") {
      const other = conversation.participants.find(({ id }) => isBotMember(id));
      const row = await botById(db, botIdOf(other?.id ?? "") ?? "");
      return row ? [await this.meantFor(row, message, where)] : [];
    }
    const answers = message.reply?.authorId ?? "";
    if (!isBotMember(answers) && mentionsIn(message.content).length === 0) {
      return [];
    }
    let rows: BotRow[];
    let people: readonly Named[];
    if (conversation) {
      people = conversation.participants;
      const ids = people.map(({ id }) => botIdOf(id) ?? "").filter(Boolean);
      const found = await Promise.all(ids.map((id) => botById(db, id)));
      rows = found.filter((row) => row !== undefined);
    } else {
      rows = await botsOf(db, message.serverId);
      if (rows.length === 0) return [];
      people = await this.deps.people(message.serverId, state);
    }
    // Where several people read along, it is for whom it mentions or answers.
    const { content, serverId, channelId } = message;
    const meant: Array<Meant<BotTodo>> = [];
    let taken: readonly string[] | undefined;
    for (const row of rows) {
      const memberId = botMember(row.id);
      const bot = people.find(({ id }) => id === memberId);
      if (!bot) continue;
      if (answers !== memberId) {
        if (!speaksTo(content, bot, people)) continue;
        // Asked for only now, when it matters. Services hear chats alone.
        taken ??= conversation
          ? []
          : await this.deps.wordsIn(serverId, { channelId, state });
        if (!speaksTo(content, bot, people, taken)) continue;
      }
      meant.push(await this.meantFor(row, message, where));
    }
    return meant;
  }

  /** What one of them is to do with a message that is for it. */
  private async meantFor(
    row: BotRow,
    { content, replyToId, channelId }: ReadMessage,
    where: Where,
  ): Promise<Meant<BotTodo>> {
    const who = botMember(row.id);
    const db = await this.deps.db();
    const isCard = replyToId !== null && isCardId(replyToId);
    const card = isCard ? await taskOfCard(db, replyToId) : undefined;
    const task = card?.bot_id === row.id && isOpen(card) ? card : null;
    if (isStop(content)) {
      const runs = task
        ? [task.id]
        : await openIn(db, { botId: row.id, channelId });
      return { who, todo: { do: "STOP", in: where, runs } };
    }
    if (task && content.trim()) {
      const askId = task.state === "ASKING" ? task.ask_id : null;
      const todo = { do: "TASK", in: where, taskId: task.id, askId } as const;
      return { who, todo };
    }
    return { who, todo: { do: "QUESTION", in: where } };
  }

  // ── carrying it out ─────────────────────────────────────────────────────

  /** Where something was said; null once a conversation is gone. */
  private async placeOf({
    todo,
    message: { serverId, channelId },
    conversation,
  }: Order<BotTodo>): Promise<Place | null> {
    if (todo.in === "CHAT") return { conversation: null, channelId };
    const talk = conversation ?? (await this.deps.conversation(serverId));
    return talk && { conversation: talk, channelId };
  }

  /** Whether a bot heard this already, of this server or the one before it. */
  async took({ who, todo, message }: Order<BotTodo>): Promise<boolean> {
    // To stop the same things again does nothing.
    if (todo.do === "STOP") return false;
    const botId = botIdOf(who) ?? "";
    const runId = runIdOf(botId, message.id);
    if (await runById(await this.deps.db(), runId)) return true;
    if ((await this.deps.find([unheardIdOf(runId)])).length > 0) return true;
    if (todo.do === "QUESTION") return false;
    const { authorId: id, authorName: name, content } = message;
    return this.tasks.took(todo, { id, name }, content.trim(), message.id);
  }

  /** Has a bot do what was noted for it, and nothing else. */
  async carryOut(order: Order<BotTodo>): Promise<Carried> {
    const { who, todo, message, isAgain } = order;
    if (!this.on || (isAgain && !this.deps.canPost())) return "LATER";
    const row = await botById(await this.deps.db(), botIdOf(who) ?? "");
    if (!row) return { ended: "The bot was deleted." };
    const place = await this.placeOf(order);
    if (!place) return { ended: "The conversation is gone." };
    if (todo.do === "STOP") return this.stopThese(todo.runs, message, place);
    if (todo.do === "TASK") {
      if (await this.saidToTask(row, todo, message, place)) return "DONE";
      if (isAgain && !(await this.taskRow(todo.taskId))) {
        await this.unheard(row, message, place, "UNCLEAR");
        return { ended: "It isn't clear whether the task got it." };
      }
    }
    return this.takeFor(row, message, place, isAgain);
  }

  /** Says under a message that its bot never got to it. */
  async end(order: Order<BotTodo>, why: Why): Promise<void> {
    const { who, todo, message } = order;
    const row = await botById(await this.deps.db(), botIdOf(who) ?? "");
    const place = row && (await this.placeOf(order));
    if (!row || !place) return;
    const isUnclear =
      todo.do === "TASK" && (await this.taskRow(todo.taskId)) === null;
    await this.unheard(row, message, place, isUnclear ? "UNCLEAR" : why);
  }

  /** The note itself, and a row for the administrators. */
  private async unheard(
    row: BotRow,
    message: ReadMessage,
    place: Place,
    why: keyof typeof UNHEARD,
    reason: string = UNHEARD[why],
  ): Promise<void> {
    const run = this.runFor(row, message);
    await this.sayUnheard(row, message, place, run.id, why);
    const result = "REFUSED";
    const db = await this.deps.db();
    await addRun(db, { ...run, result, reason, ended_at: run.at });
  }

  /** Nothing where the bot itself may not write any more. */
  private async sayUnheard(
    row: BotRow,
    message: ReadMessage,
    place: Place,
    runId: string,
    why: keyof typeof UNHEARD,
  ): Promise<void> {
    // The rights of whoever asked may be gone, but not those of the bot.
    const mayWrite =
      (await this.whyNot(row, message.authorId, place)) === null ||
      (await this.whyNot(row, row.owner, place)) === null;
    if (!mayWrite) return;
    await this.deps.post(
      await this.messageOf(row, message, place, {
        id: unheardIdOf(runId),
        serverId: message.serverId,
        content: UNHEARD[why],
        files: [],
      }),
    );
  }

  /** "Stop", written to a bot: ends what was open then, as the button does. */
  private async stopThese(
    ids: readonly string[],
    { authorId: by, authorName }: ReadMessage,
    place: Place,
  ): Promise<Carried> {
    // What the server before this one was at isn't taken up yet.
    if (!this.hasGoneOn) return "LATER";
    const db = await this.deps.db();
    const isChat = place.conversation === null;
    const why = stoppedBy(authorName);
    for (const id of ids) {
      const task = await taskById(db, id);
      if (task) {
        if (isOpen(task) && (await this.mayStop(task, by, isChat))) {
          await this.stopTask(task, why);
        }
        continue;
      }
      const run = await runById(db, id);
      if (!run || !(await this.mayStop(run, by, isChat))) continue;
      const job = this.jobs().find(({ row }) => row.id === id);
      if (job) await this.stopJob(job, why);
      else await this.closeRun(run, { result: "STOPPED", reason: why });
    }
    return "DONE";
  }

  /**
   * A reply to a card: an answer, or something to add. False when it is
   * neither any more, and a question like any other.
   */
  private async saidToTask(
    row: BotRow,
    { taskId, askId }: Extract<BotTodo, { do: "TASK" }>,
    message: ReadMessage,
    place: Place,
  ): Promise<boolean> {
    const { authorId, authorName, content } = message;
    const task = await this.taskRow(taskId);
    if (!task || !isOpen(task)) return false;
    const person = { id: authorId, name: authorName };
    const isChat = place.conversation === null;
    const isTaken =
      (await this.answerWith(
        task,
        row,
        person,
        isChat,
        () => content,
        askId,
      )) === true ||
      ((await this.whyNot(row, authorId, place)) === null &&
        (await this.tasks.add(task.id, person, content.trim(), message.id)) ===
          true);
    if (isTaken) await this.showSeen(row, message);
    return isTaken;
  }

  /** Null when they may not answer, false when it is answered already. */
  private async answerWith(
    task: BotTaskRow,
    row: BotRow,
    person: Person,
    /** Whether it is asked in a chat, and not in a conversation. */
    isChat: boolean,
    words: (ask: TaskEntryRow) => string | null,
    askId: string | null,
  ): Promise<boolean | null> {
    if (task.state !== "ASKING" || !task.ask_id || task.ask_id !== askId) {
      return false;
    }
    const asks = await entriesById(await this.deps.db(), [askId]);
    const ask = asks.get(askId);
    if (!ask) return false;
    // A posted message carries the chat as it was when sent. Check a right
    // only the administrator has against the chat as it is now.
    if (!mayAnswer(task, ask, row, person.id, null)) {
      if (!isChat || task.place_id !== task.server_id) return null;
      const current = await this.deps.chat(task.server_id);
      if (!mayAnswer(task, ask, row, person.id, current)) return null;
    }
    const text = words(ask)?.trim();
    return text ? this.tasks.answer(task, askId, person, text) : null;
  }

  private runFor(row: BotRow, message: ReadMessage): BotRunRow {
    return this.newRun(row, {
      id: runIdOf(row.id, message.id),
      place_id: message.serverId,
      channel_id: message.channelId,
      question_id: message.id,
      asker_id: message.authorId,
      asker_name: message.authorName,
    });
  }

  private async takeFor(
    row: BotRow,
    message: ReadMessage,
    place: Place,
    isAgain: boolean,
  ): Promise<Carried> {
    const db = await this.deps.db();
    const now = this.deps.now();
    const run = this.runFor(row, message);
    const refuse = async (reason: string, notice?: Notice) => {
      if (this.refusals.allows(`${row.id}\n${run.asker_id}`, now)) {
        const at = run.at;
        await addRun(db, { ...run, result: "REFUSED", reason, ended_at: at });
      }
      if (notice) await this.notice(row, message, place, notice);
      return { ended: reason };
    };
    const why = await this.whyNot(row, run.asker_id, place);
    if (why && isAgain) {
      // They may have been allowed to when they asked, and still wait.
      await this.unheard(row, message, place, "REFUSED", why);
      return { ended: why };
    }
    if (why) return refuse(why);
    if (!hasAi(row)) return refuse(AWAY.NO_AI);
    // What a computer has can be in order again at any time.
    if (!row.computer_id && isInTrouble(row, now)) {
      return refuse("Its key didn't work a short while ago.", "TROUBLE");
    }
    const refused = await this.takeUp(row, run);
    if (refused) return refuse(refused.reason, refused.notice);
    this.next();
    return "DONE";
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
      task: false,
      batch_id: null,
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
        run.question_id !== ""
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
      const job = jobOf(run, this.deps.now());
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
    const why =
      (await this.whyNot(row, job.askerId, place)) ??
      (hasAi(row) ? await this.aiIsAway(row) : AWAY.NO_AI);
    if (why) return { refused: why };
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

  /** Why its AI does nothing right now, though it can again by itself. */
  private async aiIsAway(row: BotRow): Promise<string | null> {
    if (row.computer_id) {
      // No failure of its work: a computer is off at night.
      const { owner, computer } = await this.whoseComputer(row);
      return this.computers.isAway(row.computer_id)
        ? isOff({ owner, computer })
        : null;
    }
    return isInTrouble(row, this.deps.now())
      ? "Its key didn't work a short while ago."
      : null;
  }

  // ── what comes in from outside ──────────────────────────────────────────

  /** Why a bot could begin with nothing right now, though that will pass. */
  async whyNotNow(botId: string): Promise<string | null> {
    if (!this.on || !this.deps.canPost()) return "The chat isn't ready yet.";
    const row = await botById(await this.deps.db(), botId);
    if (!row) return null;
    return limitReached(row, await this.usage(row))
      ? "The bot has reached its limit for now."
      : this.aiIsAway(row);
  }

  /**
   * Work that something from outside started, never twice for the same id.
   * What it is about, and whether it may, the triggers say at every start:
   * the run only names the batch. So a version that knows none closes it.
   */
  async startEvent(
    work: EventWork,
  ): Promise<"STARTED" | "LATER" | { refused: string }> {
    if (!this.on || !this.deps.canPost()) return "LATER";
    const db = await this.deps.db();
    if (await runById(db, work.runId)) return "STARTED";
    const row = await botById(db, work.botId);
    if (row?.server_id !== work.serverId) {
      return { refused: "The bot was deleted." };
    }
    if (await this.aiIsAway(row)) return "LATER";
    const run: BotRunRow = {
      ...this.newRun(row, {
        id: work.runId,
        place_id: row.server_id,
        channel_id: work.channelId,
        question_id: "",
        asker_id: work.askerId,
        asker_name: work.askerName,
      }),
      batch_id: work.batchId,
    };
    const refused = await this.takeUp(row, run);
    // Its limits, or too much to do: that passes, so what came in waits.
    if (refused) return "LATER";
    this.next();
    return "STARTED";
  }

  /**
   * What holds a run short, or null for an ordinary one. It is asked anew at
   * every start, and rests on what stays: the run's batch, and the ids of the
   * messages that a question replies to.
   */
  private async heldBy(
    run: BotRunRow,
    question: ReadMessage | null,
  ): Promise<Held | null | { why: string }> {
    if (run.batch_id !== null) {
      const event = await this.events().workOf(run);
      if ("why" in event) return event;
      const known = addressesIn(event.messages.map(({ content }) => content));
      return { event, known };
    }
    let isHeld = false;
    let known: ReadonlySet<string> = new Set();
    let next = question?.replyToId;
    // Further than the AI is shown: people may have talked for long about it.
    for (let i = 0; next && i < MOST_LOOKED_BACK; i++) {
      if (isHeldId(next)) {
        isHeld = true;
        // The first of them was about what came in.
        known = (await this.addressesFor(run.bot_id, next)) ?? known;
      }
      const message = (await this.deps.find([next])).at(0);
      // It was there to be replied to. Nobody can say what it was about.
      if (!message) isHeld = true;
      next = message?.replyToId;
    }
    return isHeld ? { event: null, known } : null;
  }

  /** The addresses in what an answer was about; null for a later one. */
  private async addressesFor(botId: string, answerId: string) {
    const run = await runOfMessage(await this.deps.db(), botId, answerId);
    if (!run?.batch_id) return null;
    const messages = await this.deps.events().batch(TRIGGERS, run.batch_id);
    return messages
      ? addressesIn(messages.messages.map(({ content }) => content))
      : null;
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
    if (conversation?.kind === "GROUP") {
      const listed = await this.listed(row, channelId);
      return whyNotInGroup(row, askerId, conversation, listed);
    }
    if (conversation) {
      if (!(await this.mayWrite(row, askerId, state))) {
        return "They may not write to it directly.";
      }
      const { participants } = conversation;
      const both = [askerId, memberId].every((id) =>
        participants.some((p) => p.id === id),
      );
      if (!both) return "It isn't in this conversation.";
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

  /** Null once the group is gone. */
  private async askedIn(
    place: Place | null,
    askerId: string,
  ): Promise<AskedIn | null> {
    if (place && !place.conversation) return { channelId: place.channelId };
    if (!place || isDirect(place)) return { directlyBy: askerId };
    // As it is now: people come and go.
    const group = await this.deps.conversation(place.channelId);
    const people = group?.participants.map(({ id }) => id);
    return people ? { groupId: place.channelId, people } : null;
  }

  private async reachIn(
    row: BotRow,
    state: ServerState,
    askedIn: AskedIn | null,
  ): Promise<Reach> {
    if (!askedIn) return NOTHING;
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

  /** Whether a bot can work on one more task: two each, and three in all. */
  private hasPlace(botId: string): boolean {
    const tasks = [...this.running.values()].filter(({ task }) => task);
    return (
      tasks.length < MOST_TASKS &&
      tasks.filter(({ row }) => row.bot_id === botId).length < MOST_TASKS_EACH
    );
  }

  /** Whether it is its turn. Quick questions and tasks don't wait for each other. */
  private canStart({ row, task, needsMoney, needsComputer }: Job): boolean {
    if (needsComputer) return false;
    const quick = [...this.running.values()].filter((job) => !job.task);
    const others = quick.filter((job) => job.row.bot_id === row.bot_id);
    if (needsMoney && others.length > 0) return false;
    if (task) return this.hasPlace(row.bot_id);
    return (
      quick.length < MOST_AT_ONCE &&
      others.every((job) => job.row.channel_id !== row.channel_id)
    );
  }

  /** Starts what can start: one question for each bot in a place, and a few in all. */
  private next(): void {
    if (!this.on) return;
    for (const job of [...this.waiting]) {
      if (!this.canStart(job)) continue;
      this.waiting.splice(this.waiting.indexOf(job), 1);
      this.running.set(job.row.id, job);
      this.aside("answering", async () => {
        let then: Then = "OVER";
        try {
          then = await this.work(job);
        } finally {
          this.running.delete(job.row.id);
          this.after(job, then);
        }
        this.next();
      });
    }
  }

  private after(job: Job, then: Then): void {
    if (then === "OVER") return;
    if (!this.on) return this.letGo(job);
    if (job.end) return;
    // The answer may have come before it was asleep.
    if (then === "ASLEEP" && job.task?.state === "ASKING") this.long.sleep(job);
    else if (job.needsMoney) this.waiting.unshift(job);
    else this.waiting.push(job);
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
    if (row.computer_id) {
      job.held = job.row.cost;
      return Promise.resolve(LEAST_CAP);
    }
    return this.deps.lock(`bot:${row.id}`, async () => {
      const usage = await this.usage(row);
      const left = Math.min(
        row.monthly_limit - usage.month,
        row.daily_limit - usage.day,
        // What came in from outside has a limit of its own.
        job.scene?.held?.event?.left ?? Infinity,
      );
      job.later = 0;
      if (left <= 0) return null;
      let inHand = 0;
      let ofTasks = 0;
      for (const other of this.running.values()) {
        if (other === job || other.row.bot_id !== row.id) continue;
        const theirs = Math.max(0, other.held - other.noted);
        if (other.task) ofTasks += theirs;
        else inHand += theirs;
      }
      // A task goes on for long: it never keeps all from the others.
      inHand += Math.min(ofTasks, left / 2);
      const { cost } = job.row;
      const cap = job.task
        ? row.task_limit
        : Math.max(LEAST_CAP, Math.floor(row.daily_limit / 4));
      // What it has spent already is in what is left, once it is noted.
      const alone = left - (cost - job.noted);
      const money = Math.floor(Math.min(alone - inHand, cap - cost));
      job.later = Math.max(0, Math.floor(Math.min(alone, cap - cost)));
      if (money <= 0) return inHand > 0 && cap > cost ? 0 : null;
      job.held = cost + (job.task ? Math.min(money, TASK_SLICE) : money);
      return money;
    });
  }

  /** What the AI may still take, looked at before each of its steps. */
  private async limits(job: Job, row: BotRow): Promise<AskLimits> {
    const { task } = job;
    if (!task) {
      return {
        maxSteps: MOST_STEPS,
        maxCostUsd: inDollars(job.money) / OVER,
        besideUsd: inDollars(job.ofPictures) / OVER,
      };
    }
    const now = (await botById(await this.deps.db(), row.id)) ?? row;
    const left = (await this.hold(now, job)) ?? 0;
    const spent = job.row.cost - job.before;
    job.money = spent + left;
    const most = now.task_minutes * 60_000;
    const upTo = most - Math.min(SPARE_MS, most / 5);
    const isLate = workedMs(task, this.deps.now()) >= upTo;
    return {
      maxSteps: isLate ? 0 : MOST_TASK_STEPS - job.earlier.steps,
      maxCostUsd: inDollars(job.money - job.ofPictures) / OVER,
      // Whoever waits for it now may lose the answer that is there.
      laterCostUsd: isLate
        ? 0
        : inDollars(spent + job.later - job.ofPictures) / OVER,
    };
  }

  /** Ends the work when its time is up. */
  private time(job: Job, minutes = job.scene?.row.task_minutes): void {
    clearTimeout(job.timer);
    const { task } = job;
    const ms =
      task && minutes
        ? minutes * 60_000 - workedMs(task, this.deps.now())
        : MOST_TIME_MS;
    job.timer = setTimeout(
      () => this.endJob(job, { why: "TIMEOUT", reason: "It took too long." }),
      Math.max(0, ms),
    );
    job.timer.unref();
  }

  // ── the work ────────────────────────────────────────────────────────────

  /** Answers one question, or works on one task for as long as it can. */
  private async work(job: Job): Promise<Then> {
    const { row: run } = job;
    job.since = this.deps.now();
    job.needsMoney = false;
    this.time(job);
    let outcome: Outcome;
    try {
      const done = await this.answer(job);
      if (done === "WAIT") await this.long.rest(job);
      // A question that was stopped meanwhile won't get its turn any more. A
      // task is ended by whoever stops it.
      const end = done === "WAIT" && !job.isKept ? job.end : null;
      if (end) outcome = { result: "STOPPED", reason: end.reason };
      else if (done === "WAIT" || done === "ASLEEP") return done;
      else outcome = done;
    } catch (error) {
      this.deps.warn(`a bot couldn't answer: ${reasonOf(error)}`);
      outcome = { result: "FAILED", reason: "Something went wrong here." };
    } finally {
      clearTimeout(job.timer);
    }
    const why = job.end?.why;
    if (outcome.result !== "ANSWERED") {
      // It stays as it is, for the next start or for the server that has it.
      if (why === "CLOSING" && job.isKept) await this.long.release(job);
      if (why === "CLOSING" || why === "LEFT") return "OVER";
    }
    await this.close(job, outcome);
    this.tell(job, "DONE");
    // Everyone sees that it won't answer any more.
    const row = await botById(await this.deps.db(), run.bot_id);
    if (row && run.cost > 0 && limitReached(row, await this.usage(row))) {
      this.deps.changed(row.server_id);
    }
    return "OVER";
  }

  /** Ends a question for good, and its task with it. */
  private async close(job: Job, outcome: Outcome): Promise<void> {
    if (job.isKept) {
      const { result, reason, told, messageId } = outcome;
      const isDone = ["ANSWERED", "REACTED", "SILENT"].includes(result);
      const state =
        result === "FAILED" ? "FAILED" : isDone ? "DONE" : "STOPPED";
      const why = isDone ? null : (told ?? reason);
      const { id } = job.row;
      const ended = await this.tasks.end(
        id,
        { state, why, resultId: messageId },
        { heldBy: this.tasks.me },
      );
      if (ended) take(job, ended);
      else {
        const now = await taskById(await this.deps.db(), id);
        // Another server has taken it up.
        if (now && isOpen(now)) return;
      }
    }
    await this.closeRun(job.row, outcome);
  }

  private async closeRun(run: BotRunRow, outcome: Outcome): Promise<void> {
    const { result, reason, messageId = null } = outcome;
    const at = new Date(this.deps.now()).toISOString();
    // However it ended, its answer may be there, also from before a restart.
    const { place_id, channel_id } = run;
    const message_id = answerIdOf(run.id);
    await this.changes().replace({ place_id, channel_id, message_id });
    const isFirst = await endRun(await this.deps.db(), run.id, {
      result,
      reason: reason?.slice(0, 300) ?? null,
      ended_at: at,
      job: null,
      steps: run.steps,
      messages_read: run.messages_read,
      files: run.files,
      // Whoever works on it notes what it costs. Of a task that may be
      // another server.
      ...(run.task ? {} : { cost: run.cost }),
      model: run.model,
      documents: run.documents,
      apps: run.apps,
      ...(messageId ? { message_id: messageId } : {}),
    });
    const { id: runId, job_id: jobId, batch_id: batchId } = run;
    if (!isFirst) return;
    const end = { runId, result, reason, messageId, at };
    try {
      if (jobId !== null) this.deps.jobEnded({ jobId, ...end });
      if (batchId !== null) this.events().ended({ batchId, ...end });
    } catch (error) {
      this.deps.warn(`a job's end wasn't noted: ${reasonOf(error)}`);
    }
  }

  /** Who works where on what, or why nobody does any more. */
  private async sceneOf(run: BotRunRow): Promise<Scene | Outcome> {
    const row = await botById(await this.deps.db(), run.bot_id);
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
    const isAsked = run.job_id === null && run.batch_id === null;
    const question = isAsked
      ? ((await this.deps.find([run.question_id])).at(0) ?? null)
      : null;
    if (isAsked && (!question || question.deleted)) {
      return { result: "STOPPED", reason: "The question was deleted." };
    }
    const held = await this.heldBy(run, question);
    if (held && "why" in held) return { result: "STOPPED", reason: held.why };
    if (!hasAi(row)) {
      return { result: "REFUSED", reason: AWAY.NO_AI };
    }
    const state = isDirect(place) ? null : await this.deps.chat(row.server_id);
    const alsoDirectly =
      state !== null && (await this.mayWrite(row, run.asker_id, state));
    return { row, place, question, held, alsoDirectly };
  }

  private async answer(job: Job): Promise<Outcome | "WAIT" | "ASLEEP"> {
    const { row: run } = job;
    const db = await this.deps.db();
    if (run.tries > 0) await this.dropLeft(run);
    const scene = await this.sceneOf(run);
    if ("result" in scene) return scene;
    const { row, place, question } = scene;
    // Its talk goes on only with the same AI, and by the same rules.
    if (!job.talk || !job.scene || !isSame(job.scene.row, row)) {
      job.talk = null;
      job.turn = null;
    }
    job.scene = scene;
    if (job.isKept) {
      if (!(await this.long.begin(job))) {
        return { result: "STOPPED", reason: null };
      }
      this.time(job);
      if (!job.task?.carded) {
        this.turnFor(job);
        await this.long.card(job);
      }
    }
    const money = await this.hold(row, job);
    if (money === null) {
      if (job.task) return this.giveUp(job, NO_MONEY, NO_MONEY);
      const limit = limitReached(row, await this.usage(row));
      if (limit && question) await this.notice(row, question, place, limit);
      return { result: "REFUSED", reason: NO_MONEY };
    }
    if (money === 0) {
      job.needsMoney = true;
      return "WAIT";
    }
    job.money = money;
    const at = new Date(this.deps.now()).toISOString();
    run.tries += 1;
    run.model = row.model;
    await changeRun(db, run.id, {
      result: "RUNNING",
      tries: run.tries,
      model: row.model,
    });
    await changeBot(db, row.id, { last_at: at });
    this.tell(job, "THINKING");
    const work = async () => {
      for (;;) {
        const result = await this.ask(job, row, {
          place,
          question,
          text: jobIn(run)?.task ?? "",
          before: [],
        });
        if (!(await this.long.triesAgain(job, result))) return result;
      }
    };
    // Beside each other: the answer doesn't wait for the sign.
    const [result] = await Promise.all([
      work(),
      run.tries > 1 || !question ? undefined : this.showSeen(row, question),
    ]);
    await this.noteTrouble(row, result);
    if (await this.waitsForComputer(row, job, result)) return "WAIT";
    if (result.ok && result.endedBy === "PAUSE" && !job.end) {
      job.talk = result.state ?? null;
      return job.task?.state === "ASKING" ? "ASLEEP" : "WAIT";
    }
    return this.finish(job, result);
  }

  /** Whether a task whose computer went off goes on when it is back. */
  private async waitsForComputer(
    row: BotRow,
    job: Job,
    result: AskResult,
  ): Promise<boolean> {
    if (result.ok || result.reason !== "COMPUTER_OFF") {
      job.awaySince = null;
      return false;
    }
    job.awaySince ??= this.deps.now();
    if (!job.isKept || job.end || job.shut || this.isTooLongAway(job)) {
      return false;
    }
    job.needsComputer = true;
    job.talk = result.state ?? null;
    if (!job.talk) job.turn = null;
    const { owner } = await this.whoseComputer(row);
    await this.long.sayWhy(
      job,
      String(job.awaySince),
      `${owner}'s computer is off. I go on when it is on again.`,
    );
    return true;
  }

  /** Whose computer a bot thinks on, and what it is called. */
  private async whoseComputer(row: BotRow) {
    const lent = (await this.computers.lentTo([row])).get(row.id);
    const state = await this.deps.chat(row.server_id);
    const now = state?.members.find(({ id }) => id === row.owner)?.name;
    return { owner: now ?? row.owner_name, computer: lent?.row.name ?? "" };
  }

  /** What went wrong with a computer, with whose it is and what to do. */
  private async explained(row: BotRow, result: AskResult): Promise<AskResult> {
    if (result.ok || !row.computer_id || !row.provider) return result;
    const { reason, retryAt = null } = result;
    const where = {
      ...(await this.whoseComputer(row)),
      provider: row.provider,
    };
    const words = wordsFor(reason, where, retryAt, this.deps.now());
    return words ? { ...result, ...words } : result;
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
      before: readonly SaidBefore[];
    },
  ): Promise<AskResult> {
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
    job.before = run.cost;
    job.ofAi = 0;
    job.ofStep = 0;
    job.ofPictures = 0;
    const spent = () => {
      run.cost = job.before + job.ofAi + job.ofPictures;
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
    const picture: Picture = async (prompt, stop) => {
      const left = job.money - job.ofAi - job.ofPictures;
      // Without money for its last words nobody would see the picture.
      if (!key || left < PICTURE_COST + job.ofStep) {
        throw new Error("There is no money left for a picture");
      }
      const { strict_privacy: strictPrivacy } = row;
      const made = await this.deps.ai.makePicture({
        key,
        prompt,
        strictPrivacy,
        signal: stop,
      });
      job.ofPictures += inMicro(made.costUsd ?? 0);
      await spent();
      return made;
    };
    const resume = job.turn && job.talk;
    const turn =
      (resume && job.turn) ||
      this.heldTurnOf(job, state?.name ?? "") ||
      new Turn(this.turnDeps(job, row, place), {
        bot: row,
        chatName: state?.name ?? "",
        now: this.deps.now(),
        asker: run.asker_name,
        place: place && {
          id: place.channelId,
          kind: place.conversation?.kind ?? "CHANNEL",
        },
        question,
        text,
        job: jobIn(run),
        longer: place ? this.long.toolsFor(job) : [],
      });
    job.turn = turn;
    job.talk = null;
    job.picture = picture;
    const nothing = { costUsd: 0, costIsEstimate: false, steps: 0 };
    const none = { ...nothing, tokensIn: 0, tokensOut: 0 };
    const isLent = row.computer_id !== null;
    if ((!key && !isLent) || !provider || !model) {
      const message = "The key can't be read any more. Enter it again.";
      return { ...none, ok: false, reason: "KEY_REFUSED", message };
    }
    const beginning = resume
      ? { system: "", turns: [] }
      : await this.beginningOf(job, turn, before);
    const seen = new Map<BotTool, BotTool>();
    const watched = (tool: BotTool): BotTool => {
      const known = seen.get(tool) ?? this.watched(job, tool);
      seen.set(tool, known);
      return known;
    };
    const asking = await this.deps.ai.askBot({
      provider,
      key: key ?? "",
      model,
      ...(isLent && {
        send: (body: string, stop: AbortSignal) =>
          this.computers.ask(row, body, stop),
      }),
      ...beginning,
      ...(resume ? { resume } : {}),
      // An app can bring more tools while the AI is at it.
      get tools() {
        return turn.tools().map(watched);
      },
      strictPrivacy: row.strict_privacy,
      maxSteps: MOST_STEPS,
      maxCostUsd: inDollars(job.money) / OVER,
      signal,
      limits: () => this.limits(job, row),
      between: async (when) => {
        if (!job.isKept || job.end) return null;
        const news = await this.tasks.news(run.id, when);
        turn.hears(news?.said ?? []);
        return news?.text ?? null;
      },
      onStep: ({ number, tool }) => {
        run.steps = job.earlier.steps + number;
        noteReading(job, turn);
        const doing = tool ? (DOING[tool] ?? null) : null;
        this.tell(job, doing ? "WORKING" : "THINKING", doing);
      },
      onCost: (total) => {
        job.ofStep = Math.max(0, inMicro(total) - job.ofAi);
        job.ofAi += job.ofStep;
        void spent();
      },
    });
    const result = await this.explained(row, asking);
    job.ofAi = Math.max(job.ofAi, inMicro(result.costUsd));
    run.steps = job.earlier.steps + result.steps;
    // The next talk goes on counting from here.
    if (job.isKept) job.earlier.steps = run.steps;
    noteReading(job, turn);
    if (!job.task) run.files = turn.files.length;
    await spent();
    return result;
  }

  /** All that an AI is told that knows nothing of it yet. */
  private async beginningOf(
    job: Job,
    turn: Turn,
    before: readonly SaidBefore[],
  ) {
    const { row: run } = job;
    await turn.door.begin();
    let room = "";
    if (job.isKept) {
      job.earlier = {
        steps: run.steps,
        read: run.messages_read,
        documents: run.documents,
        apps: listIn(run.apps),
      };
      turn.door.forTask();
      turn.remember(this.long.remembered(job));
      room = await this.long.room(job, turn);
    }
    const { system, parts } = await turn.begin(room);
    const earlier = await turn.earlier(before.map(({ text: said }) => said));
    return {
      system,
      turns: [
        ...before.map(({ mine }, at) => ({
          role: mine ? ("user" as const) : ("assistant" as const),
          parts: [{ type: "text" as const, text: earlier[at] }],
        })),
        { role: "user" as const, parts },
      ],
    };
  }

  /** A tool as the AI has it: the work ends when nothing may be shown. */
  private watched(job: Job, tool: BotTool): BotTool {
    return {
      ...tool,
      run: async (args, signal) => {
        const over = { text: "", ends: true };
        try {
          const answer = await tool.run(args, signal);
          if (job.shut) return over;
          const isLong = this.deps.now() - job.since > REMIND_MS;
          if (answer.ends || answer.pauses) return answer;
          if (job.task) return this.withStand(job, tool.name, answer);
          if (job.isReminded || !isLong || job.row.trial) return answer;
          job.isReminded = true;
          return { ...answer, text: `${answer.text}\n\n${REMINDER}` };
        } catch (error) {
          if (job.shut) return over;
          throw error;
        }
      },
    };
  }

  /** Says now and then which step people see it at, if it doesn't itself. */
  private withStand(job: Job, tool: string, answer: ToolAnswer): ToolAnswer {
    const says = SAYS_ITS_STEP.has(tool);
    job.unsaid = says ? 0 : job.unsaid + 1;
    if (!job.task || job.unsaid < MOST_UNSAID) return answer;
    const stand = remindOf(stepsIn(job.task));
    if (!stand) return answer;
    job.unsaid = 0;
    return { ...answer, text: `${answer.text}\n\n${stand}` };
  }

  /** One that strangers may have had a hand in; null for any other. */
  private heldTurnOf({ scene, row: run }: Job, chatName: string) {
    if (!scene?.held) return null;
    const { deps } = this;
    const { row, place, question, held } = scene;
    return new HeldTurn(
      {
        reach: this.standingOf(row, place, run.asker_id).reach,
        find: (ids) => deps.find(ids),
        page: (of) => deps.page(of),
        search: (what) => deps.search(what),
        times: (what) => deps.times(what),
        now: () => deps.now(),
        owner: row.owner,
      },
      {
        bot: row,
        chatName,
        now: deps.now(),
        asker: run.asker_name,
        channelId: place.channelId,
        question,
        event: held.event,
      },
    );
  }

  /** What may be read for a question, asked anew each time. */
  private standingOf(row: BotRow, place: Place | null, askerId: string) {
    const { deps } = this;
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
      const askedIn = await this.askedIn(place, askerId);
      return { state, reach: await this.reachIn(now, state, askedIn) };
    };
    return { standing, reach };
  }

  /** The same for a turn, and what goes with it. */
  private turnDeps(job: Job, row: BotRow, place: Place | null): TurnDeps {
    const { deps } = this;
    const { asker_id: askerId } = job.row;
    const { standing, reach } = this.standingOf(row, place, askerId);
    const door = new AppDoor({
      apps: deps.apps,
      now: () => deps.now(),
      owner: row.owner,
      asker: askerId,
      lines: async () => {
        const { now } = await standing();
        return now ? appsOf(await deps.db(), [now.id]) : [];
      },
      audience: () => audienceAt(deps, row, place, askerId),
      place: !place || isDirect(place) ? "DIRECT" : "CHANNEL",
      alsoDirectly: job.scene?.alsoDirectly ?? false,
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
      times: (what) => deps.times(what),
      bytesOf: (message, file, most) => deps.bytesOf(message, file, most),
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
      changes: {
        isTrial: place === null,
        askerId,
        idOf: (of) => digest("change", job.row.id, of),
        stands: (ids, isOpen) => this.changes().stands(row, ids, isOpen),
      },
      picture:
        row.makes_pictures && row.provider === "OPENROUTER"
          ? (prompt, signal) =>
              job.picture
                ? job.picture(prompt, signal)
                : Promise.reject(new Error("No picture can be made now"))
          : null,
      keep: () => (job.task ? (file) => this.long.keepFile(job, file) : null),
      kept: async () => {
        const files = job.task ? await this.long.filesOf(job.row.id) : [];
        return files.map(({ fileName }) => fileName);
      },
      bytesOfOwn: (file) => deps.bytesOfStored(job.row.place_id, file),
    };
  }

  /** Remembers when a key stopped working, and when it works again. */
  private async noteTrouble(row: BotRow, result: AskResult): Promise<void> {
    let trouble: KeyTrouble | null = row.key_trouble;
    if (result.ok) trouble = null;
    else if (/^(KEY_REFUSED|SIGNED_OUT)$/.test(result.reason)) {
      trouble = "KEY_REFUSED";
    } else if (/^(NO_CREDIT|KEY_LIMIT|PLAN_USED_UP)$/.test(result.reason)) {
      trouble = "NO_CREDIT";
    } else return;
    if (trouble === null && row.key_trouble === null) return;
    await this.deps.lock(`bots:${row.server_id}`, async () => {
      const db = await this.deps.db();
      const now = await botById(db, row.id);
      // Another key was entered meanwhile: this says nothing of that one.
      if (!now || !hasSameAi(now, row)) return;
      const at = trouble && new Date(this.deps.now()).toISOString();
      await changeBot(db, row.id, { key_trouble: trouble, key_trouble_at: at });
    });
    this.deps.changed(row.server_id);
  }

  // ── what comes of it ────────────────────────────────────────────────────

  private async finish(job: Job, result: AskResult): Promise<Outcome> {
    const { turn } = job;
    if (job.end && job.end.why !== "TIMEOUT") {
      return { result: "STOPPED", reason: job.end.reason };
    }
    if (job.shut) {
      return job.shut === "CLOSED" ? this.shut(job) : job.shut;
    }
    if (job.end || !result.ok || !turn) {
      const why = job.end || result.ok ? "TIMEOUT" : result.reason;
      const reason =
        job.end?.reason ?? (result.ok ? "It took too long." : result.message);
      const told = result.ok || job.end ? undefined : result.told;
      const words =
        told ?? (why === "TOO_DEAR" && job.isKept ? NO_MONEY : SORRY[why]);
      return this.giveUp(job, words ?? SORRY_AT_ALL, reason);
    }
    if (turn.isSilent(result.text)) {
      return turn.reactions.length > 0
        ? { result: "REACTED", reason: null }
        : { result: "SILENT", reason: "There was nothing to say." };
    }
    const { held } = job.scene ?? {};
    if (held) {
      // Not by what others are written by: see held-answer.ts.
      const content = heldAnswer(result.text, held.known, turn.door.moments);
      if (!content) {
        return this.giveUp(job, SORRY_AT_ALL, "The AI gave no answer.");
      }
      const said = await this.say(job, { content, files: [] }, true);
      return said === "CLOSED" ? this.shut(job) : said;
    }
    // Those of a task are stored already.
    const kept = job.isKept ? await this.long.filesOf(job.row.id) : [];
    const { proposals } = turn.jobs;
    const { changes } = turn;
    const made =
      turn.files.length +
      turn.charts.length +
      proposals.length +
      changes.length +
      kept.length;
    if (!result.text.trim() && made === 0) {
      if (turn.reactions.length > 0) return { result: "REACTED", reason: null };
      return this.giveUp(job, SORRY_AT_ALL, "The AI gave no answer.");
    }
    const names = kept.map(({ fileName }) => fileName);
    const { text, note } = result;
    const written = await this.written(job, text, turn.files, names, note);
    const stored: StoredFile[] = [];
    for (const file of written.files) {
      stored.push(await this.deps.store(job.row.place_id, file));
    }
    // The whole answer comes first.
    const files = [...stored, ...kept.map(storedOf)].slice(0, MOST_FILES);
    job.row.files = files.length;
    const asker = { id: job.row.asker_id, name: job.row.asker_name };
    const proposed: Array<() => Promise<void>> = [];
    const unsay = async () => {
      for (const takeBack of proposed) await takeBack();
    };
    let said: Outcome | "CLOSED";
    try {
      // Before the message with their cards, which asks for them at once.
      if (job.scene?.question) {
        const { row, place, question } = job.scene;
        const takeBack = await this.standing().propose(proposals, {
          bot: row,
          placeId: job.row.place_id,
          channelId: place.channelId,
          messageId: answerIdOf(job.row.id),
          asker: { id: question.authorId, name: question.authorName },
        });
        proposed.push(takeBack);
      }
      if (job.scene) {
        const { row, place } = job.scene;
        const takeBack = await this.changes().propose(changes, {
          bot: row,
          placeId: job.row.place_id,
          channelId: place.channelId,
          messageId: answerIdOf(job.row.id),
          asker,
        });
        proposed.push(takeBack);
      }
      said = await this.say(job, { content: written.content, files }, true);
    } catch (error) {
      // It may have arrived all the same, or still will, and then its cards
      // are needed.
      if (!(error instanceof InDoubt)) {
        const posted = await this.deps.find([answerIdOf(job.row.id)]);
        if (posted.length === 0) await unsay();
      }
      throw error;
    }
    // Only what everybody can see a card of may happen.
    if (said !== "CLOSED" && said.result === "ANSWERED") {
      this.changes().goAhead(changes, asker.id);
    } else await unsay();
    return said === "CLOSED" ? this.shut(job) : said;
  }

  /** Something that it had read was closed before it answered. */
  private async shut(job: Job): Promise<Outcome> {
    const said = await this.sorry(job, CLOSED_MEANWHILE);
    return {
      result: "FAILED",
      reason: "Something it had read was closed before it answered.",
      told: NOT_OPEN,
      messageId: said?.messageId,
    };
  }

  /** To whoever waits for an answer. Of a standing job, nobody does. */
  private async sorry(job: Job, content: string): Promise<Outcome | null> {
    if (!job.scene?.question) return null;
    const said = await this.say(job, { content, files: [] }, false);
    return said === "CLOSED" ? null : said;
  }

  /** Ends without an answer, but with what a task found and made, if it did. */
  private async giveUp(
    job: Job,
    words: string,
    reason: string,
  ): Promise<Outcome> {
    // The company's own words are for the administrators alone.
    const told = job.end?.reason ?? words;
    const { files, hasNotes } = job.isKept
      ? await this.long.leftOf(job.row.id)
      : { files: [], hasNotes: false };
    if (files.length > 0 || hasNotes) {
      const content = hasNotes ? `${words} ${MORE_IN_THE_TASK}` : words;
      this.turnFor(job);
      const what = { content, files: files.map(storedOf) };
      const said = await this.say(job, what, true);
      if (said !== "CLOSED") {
        const { messageId } = said;
        return { result: "FAILED", reason, told, messageId };
      }
    }
    const said = await this.sorry(job, words);
    return { result: "FAILED", reason, told, messageId: said?.messageId };
  }

  /** What has to be looked at again, where no AI is at work on it. */
  private turnFor(job: Job): void {
    const { scene, row: run } = job;
    if (job.turn || !scene) return;
    const { row, place, question } = scene;
    job.turn = this.heldTurnOf(job, "");
    if (job.turn) return;
    const turn = new Turn(this.turnDeps(job, row, place), {
      bot: row,
      chatName: "",
      now: this.deps.now(),
      asker: run.asker_name,
      place: {
        id: place.channelId,
        kind: place.conversation?.kind ?? "CHANNEL",
      },
      question,
      text: "",
      job: jobIn(run),
      longer: [],
    });
    if (job.task) turn.remember(this.long.remembered(job));
    job.turn = turn;
  }

  /** A task has ended without its bot at work: says so, if there is something. */
  private async leave(
    run: BotRunRow,
    task: BotTaskRow,
    why: string,
  ): Promise<void> {
    const outcome: Outcome = { result: "FAILED", reason: why };
    await this.dropLeft(run);
    try {
      const scene = await this.sceneOf(run);
      const { files, hasNotes } = await this.long.leftOf(task.id);
      if (!("result" in scene) && (files.length > 0 || hasNotes)) {
        const job = jobOf(run, this.deps.now());
        Object.assign(job, { task, scene });
        this.turnFor(job);
        const content = hasNotes ? `${why} ${MORE_IN_THE_TASK}` : why;
        const what = { content, files: files.map(storedOf) };
        const said = await this.say(job, what, true);
        if (said !== "CLOSED" && said.messageId) {
          outcome.messageId = said.messageId;
          const change = { result_id: said.messageId };
          const db = await this.deps.db();
          await changeTask(db, task.id, change, { states: ["FAILED"] });
        }
      }
    } catch (error) {
      this.deps.warn(`a task's end wasn't told: ${reasonOf(error)}`);
    }
    await this.closeRun(run, outcome);
    this.tasks.tell(task.id, true);
  }

  /** Posts for a bot, if it still may: the last look before anyone sees it. */
  private async say(
    job: Job,
    { content, files }: Pick<BotMessage, "content" | "files">,
    /** Whether the text rests on what it read. */
    isMeasured: boolean,
  ): Promise<Outcome | "CLOSED"> {
    const { scene } = job;
    if (!scene) return { result: "STOPPED", reason: null };
    const { id: runId, place_id: serverId } = job.row;
    const { row, question, held, place } = scene;
    // Whoever replies to it is held short as well, whenever that is.
    const id = held ? heldIdOf(runId) : answerIdOf(runId);
    const replyTo = question ?? held?.event?.messages.at(-1) ?? null;
    const message = await this.messageOf(row, replyTo, place, {
      id,
      serverId,
      content,
      files,
    });
    const shut = await this.look(job, isMeasured);
    if (shut) return shut;
    // From here on nobody stops it any more, on whichever server they are.
    if (job.isKept && !(await this.tasks.posting(runId))) {
      this.endJob(job, { why: "LEFT", reason: "" });
      return { result: "STOPPED", reason: null };
    }
    if (job.end && job.end.why !== "TIMEOUT") {
      return { result: "STOPPED", reason: job.end.reason };
    }
    try {
      await this.deps.post(message);
    } catch (error) {
      throw surelyFailed(error) ? error : new InDoubt(reasonOf(error));
    }
    return { result: "ANSWERED", reason: null, messageId: id };
  }

  /**
   * Why nothing may be shown for a question any more, or null. CLOSED:
   * something that it read isn't open there now.
   */
  private async look(
    job: Job,
    isMeasured = true,
  ): Promise<Outcome | "CLOSED" | null> {
    const { scene, turn, row: run } = job;
    if (!scene) return { result: "STOPPED", reason: null };
    const { row, place, question } = scene;
    const now = await botById(await this.deps.db(), row.id);
    if (!now) return { result: "STOPPED", reason: "The bot was deleted." };
    const conversation =
      place.conversation && (await this.deps.conversation(run.place_id));
    if (place.conversation && !conversation) {
      return { result: "STOPPED", reason: "The conversation is gone." };
    }
    const why = await this.whyNot(now, run.asker_id, {
      ...place,
      conversation,
    });
    if (why) return { result: "STOPPED", reason: why };
    const asked = question && (await this.deps.find([question.id])).at(0);
    if (question && (!asked || asked.deleted)) {
      return { result: "STOPPED", reason: "The question was deleted." };
    }
    if (scene.held?.event) {
      const event = await this.events().workOf(run);
      if ("why" in event) return { result: "STOPPED", reason: event.why };
    }
    if (!isMeasured || !turn) return null;
    const state = await this.deps.chat(row.server_id);
    if (!state) return { result: "STOPPED", reason: "The chat was deleted." };
    const reach = await this.reachIn(
      now,
      state,
      await this.askedIn(place, run.asker_id),
    );
    const theirs = scene.held ? onlyIn(reach, place.channelId) : reach;
    if (!turn.mayStillRead(theirs)) return "CLOSED";
    return (await turn.door.stillOpen()) ? null : "CLOSED";
  }

  /** The AI's text and files, as they are posted. */
  private async written(
    job: Job,
    said: string,
    made: readonly MadeFile[],
    /** BESIDE the answer, or names of files that go along with it. */
    taken: "BESIDE" | readonly string[] = [],
    note = "",
  ): Promise<{ content: string; files: MadeFile[] }> {
    const { scene, turn } = job;
    if (!turn) throw new Error("Nothing was read for this");
    const { door } = turn;
    const named: Parameters<typeof withMarksAtIds>[1] = door.hasApps
      ? (id) => door.named(id)
      : null;
    const { content, files, docs } = writtenAs({
      said: taken === "BESIDE" ? withMarksAtIds(said, named) : said,
      files: made,
      charts: turn.charts,
      moments: door.moments,
      isBeside: taken === "BESIDE",
      taken: taken === "BESIDE" ? [] : taken,
      cited: (id) => {
        const message = turn.named(id);
        if (!message) return null;
        const search = new URLSearchParams({
          [message.serverId === job.row.server_id ? "channel" : "dm"]:
            message.channelId,
          message: message.id,
        });
        return {
          to: `?${search.toString()}`,
          by: harmlessName(message.authorName, 60),
        };
      },
      named,
      ends: [
        note,
        taken === "BESIDE" ? "" : turn.links,
        taken !== "BESIDE" &&
        door.keptBack &&
        scene?.question &&
        door.alsoDirectly
          ? askPrivately(botMember(scene.row.id), scene.question.id)
          : "",
      ]
        .filter(Boolean)
        .join("\n\n"),
    });
    // What it copied from an earlier answer has to be open now, too.
    door.cites(docs);
    noteReading(job, turn);
    if (!scene) return { content, files };
    const people = await this.peopleAt(scene.row, scene.place);
    return {
      content: notifyingFew(content, people.readers, people.all),
      files,
    };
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
    // A task has its card for that.
    if (job.task?.carded) this.tasks.tell(job.row.id);
    else this.deps.tell(workOf(job));
  }

  /**
   * What goes on in a chat's channels, or in a conversation. Null while what
   * an earlier server was at isn't taken up: an empty list would say it ended.
   */
  works(placeId: string, visible: ReadonlySet<string>): Work[] | null {
    if (!this.on || !this.hasGoneOn) return null;
    return this.jobs()
      .filter(
        ({ row, task }) =>
          !row.trial &&
          !task?.carded &&
          row.place_id === placeId &&
          visible.has(row.channel_id),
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
    if (job.isKept && job.task) {
      await this.stopTask(job.task, reason);
      return;
    }
    const at = this.waiting.indexOf(job);
    this.endJob(job, { why: "STOPPED", reason });
    if (at < 0) return;
    this.waiting.splice(at, 1);
    await this.closeRun(job.row, { result: "STOPPED", reason });
    this.tell(job, "DONE");
  }

  /** The same for a task, wherever it is worked on. False when it is over. */
  private async stopTask({ id }: BotTaskRow, reason: string): Promise<boolean> {
    // In the database first: from here on no server shows anything of it.
    const ended = await this.tasks.end(
      id,
      { state: "STOPPED", why: reason },
      { doors: ["OPEN", "CLOSED"] },
    );
    if (!ended) return false;
    const job = this.jobs().find(({ row }) => row.id === id);
    if (job) {
      this.endJob(job, { why: "STOPPED", reason });
      take(job, ended);
      const at = this.waiting.indexOf(job);
      if (at >= 0) this.waiting.splice(at, 1);
    }
    this.long.forget(id);
    const run = job?.row ?? (await runById(await this.deps.db(), id));
    if (run) await this.closeRun(run, { result: "STOPPED", reason });
    // Once more: its card can take longer than whoever reads the list waits.
    this.tasks.tell(id, true);
    return true;
  }

  /** Whoever asked, the bot's owner, and who may delete others' messages there. */
  private async mayStop(
    run: Pick<
      BotRunRow,
      "asker_id" | "bot_id" | "place_id" | "server_id" | "channel_id"
    >,
    userId: string,
    /** Whether they say so in a chat, and not in a conversation. */
    isChat: boolean,
  ): Promise<boolean> {
    if (run.asker_id === userId) return true;
    const bot = await botById(await this.deps.db(), run.bot_id);
    if (bot?.owner === userId) return true;
    if (!isChat || run.place_id !== run.server_id) return false;
    const current = await this.deps.chat(run.server_id);
    return (
      current !== null &&
      can(current, userId, "MANAGE_MESSAGES") &&
      visibleChannelIds(current, userId).has(run.channel_id)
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
    const isThere = (row: Pick<BotRunRow, "place_id" | "server_id">) =>
      row.place_id === placeId || row.server_id === placeId;
    const name = state.members.find(({ id }) => id === userId)?.name;
    const why = stoppedBy(name ?? "Someone");
    const task = await taskById(await this.deps.db(), runId);
    if (task) {
      if (!isThere(task) || !isOpen(task)) return false;
      if (!(await this.mayStop(task, userId, true))) return null;
      return this.stopTask(task, why);
    }
    const job = this.jobs().find(({ row }) => row.id === runId);
    if (!job || job.row.trial || !isThere(job.row)) return false;
    if (!(await this.mayStop(job.row, userId, true))) return null;
    await this.stopJob(job, why);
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
    await this.stopTasks({ botId, channelId }, reason);
  }

  /** The same for tasks alone, on whichever server they are. */
  private async stopTasks(which: TaskFilter, reason: string): Promise<void> {
    const db = await this.deps.db();
    for (const task of await tasksWhere(db, { ...which, states: OPEN })) {
      await this.stopTask(task, reason);
    }
  }

  /** Whoever asked is out of the chat: their tasks end. */
  async askerGone(serverId: string, askerId: string): Promise<void> {
    const db = await this.deps.db();
    for (const task of await tasksWhere(db, { askerId, states: OPEN })) {
      if (task.server_id !== serverId) continue;
      const reason = "Whoever asked isn't in the chat any more.";
      await this.stopTask(task, reason);
    }
  }

  /** A message was deleted: a card with its room, a question with its task. */
  async messageGone(messageId: string): Promise<void> {
    const db = await this.deps.db();
    await this.stopTasks(
      { questionId: messageId },
      "The question was deleted.",
    );
    if (!isCardId(messageId)) return;
    const task = await taskOfCard(db, messageId);
    if (!task) return;
    await this.stopTask(task, "Its card was deleted.");
    await dropTask(db, task.id);
  }

  // ── tasks, as people have them ──────────────────────────────────────────

  /** Those that a filter finds, if `isTheirs` says so of each. */
  async tasksFor(
    filter: TaskFilter,
    isTheirs: (task: BotTaskRow) => boolean | Promise<boolean>,
  ): Promise<Task[]> {
    const rows: BotTaskRow[] = [];
    for (const row of await tasksWhere(await this.deps.db(), filter)) {
      if (row.carded && (await isTheirs(row))) rows.push(row);
    }
    return this.tasks.shown(rows);
  }

  async taskRow(taskId: string): Promise<BotTaskRow | null> {
    return (await taskById(await this.deps.db(), taskId)) ?? null;
  }
  room(task: BotTaskRow) {
    return this.tasks.room(task);
  }

  /** A file of a task that isn't in a message yet. */
  async fileOfCard(cardId: string, fileId: string) {
    if (!isCardId(cardId)) return null;
    const task = await taskOfCard(await this.deps.db(), cardId);
    if (!task) return null;
    const files = await this.long.filesOf(task.id);
    const file = files.find(({ id }) => id === fileId);
    return file ? { task, file } : null;
  }

  /** False: it was answered already. Null: it isn't theirs to answer. */
  async answerAsk(
    task: BotTaskRow,
    person: Person,
    state: ServerState | null,
    askId: string,
    given: { option: number | null; text: string | null },
  ): Promise<boolean | null> {
    const row = await botById(await this.deps.db(), task.bot_id);
    if (!row) return false;
    const words = (ask: TaskEntryRow) =>
      answerIn(ask, given.option, given.text);
    return this.answerWith(task, row, person, state !== null, words, askId);
  }

  /** False: it is over. Null: they may not ask this bot, with the reason. */
  async addTo(
    task: BotTaskRow,
    person: Person,
    text: string,
  ): Promise<boolean | "FULL" | { refused: string }> {
    if (!isOpen(task)) return false;
    const row = await botById(await this.deps.db(), task.bot_id);
    if (!row) return false;
    const conversation =
      task.place_id === task.server_id
        ? null
        : await this.deps.conversation(task.place_id);
    const place = { conversation, channelId: task.channel_id };
    const why = await this.whyNot(row, person.id, place);
    return why ? { refused: why } : this.tasks.add(task.id, person, text, null);
  }

  // ── trying it out ───────────────────────────────────────────────────────

  /** Asks a bot as its administrators do in the settings: nothing is posted. */
  async tryOut(
    row: BotRow,
    asker: { id: string; name: string },
    text: string,
    before: readonly SaidBefore[],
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
    const quick = [...this.running.values()].filter((job) => !job.task);
    if (quick.length >= MOST_AT_ONCE) {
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
    const job = jobOf(run, this.deps.now());
    this.trying.add(asker.id);
    this.running.set(id, job);
    this.time(job);
    try {
      const money = await this.hold(row, job);
      if (!money) return { ...none, failed: AWAY.LIMIT_REACHED };
      job.money = money;
      await addRun(await this.deps.db(), run);
      const result = await this.ask(job, row, {
        place: null,
        question: null,
        text,
        before,
      });
      await this.noteTrouble(row, result);
      const { turn } = job;
      if (!turn) throw new Error("It never began");
      const sum = {
        ...none,
        reaction: turn.reactions[0] ?? null,
        read: turn.read,
        documents: turn.door.documents,
        costUsd: inDollars(run.cost),
        seconds: Math.round((this.deps.now() - started) / 1000),
      };
      if (!result.ok) {
        await this.closeRun(run, { result: "FAILED", reason: null });
        return { ...sum, failed: job.end?.reason ?? result.message };
      }
      const place = { conversation: null, channelId: run.channel_id };
      job.scene = {
        row,
        place,
        question: null,
        held: null,
        alsoDirectly: false,
      };
      const { text: said } = result;
      const { content, files } = await this.written(job, said, turn.files);
      if (!(await turn.maySayNow()) || !(await turn.door.stillOpen())) {
        const reason = "Something it had read was closed before it answered.";
        await this.closeRun(run, { result: "FAILED", reason });
        return { ...sum, failed: CLOSED_MEANWHILE };
      }
      await this.closeRun(run, { result: "ANSWERED", reason: null });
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
      await this.closeRun(run, { result: "FAILED", reason: null });
      return { ...none, failed: SORRY_AT_ALL };
    } finally {
      clearTimeout(job.timer);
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

/**
 * The people who will read an answer, as of now: nobody else may learn from
 * it what they can't open in another app themselves.
 */
export async function audienceAt(
  deps: Pick<BotDeps, "chat" | "conversation">,
  row: BotRow,
  place: Place | null,
  askerId: string,
): Promise<string[]> {
  const people = new Set([askerId]);
  if (place?.conversation) {
    const conversation = await deps.conversation(place.channelId);
    if (!conversation) return [];
    for (const one of conversation.participants) people.add(one.id);
  } else if (place) {
    const state = await deps.chat(row.server_id);
    const channel = state?.channels.find((c) => c.id === place.channelId);
    if (!state || !channel) return [];
    for (const { id } of readersOf(state, channel.id)) people.add(id);
  }
  return [...people].filter((id) => !isBotMember(id));
}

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
function noteReading({ row, earlier }: Job, { read, door }: Turn): void {
  row.messages_read = earlier.read + read;
  row.documents = earlier.documents + door.documents;
  row.apps = JSON.stringify([...new Set([...earlier.apps, ...door.asked])]);
}

/** How a task went, for the activity. */
const endOf = ({ state, ended_why, result_id }: BotTaskRow): Outcome => ({
  result:
    state === "DONE" ? "ANSWERED" : state === "FAILED" ? state : "STOPPED",
  reason: ended_why,
  ...(result_id ? { messageId: result_id } : {}),
});

const hasSameAi = (a: BotRow, b: BotRow) =>
  a.provider === b.provider &&
  a.key_sealed === b.key_sealed &&
  a.computer_id === b.computer_id &&
  a.offer_id === b.offer_id;

/** Whether a talk that began with one can go on with the other. */
const isSame = (a: BotRow, b: BotRow) =>
  hasSameAi(a, b) &&
  a.model === b.model &&
  a.owner === b.owner &&
  a.strict_privacy === b.strict_privacy;

const storedOf = ({ width, height, ...file }: AttachmentDto): StoredFile => ({
  ...file,
  ...(width && height ? { width, height } : {}),
});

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
