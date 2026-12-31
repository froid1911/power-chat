/**
 * Work that takes longer: what a bot does with its card and room while it
 * works, and how a task is taken up again, by whichever server is there.
 *
 * What the AI wants shown is measured first, like an answer: `mayShow` comes
 * before every write that people see.
 */
import { randomUUID } from "node:crypto";
import type { AttachmentDto } from "../attachments.js";
import type { AskResult, BotTool, ToolAnswer } from "../bot-ai/types.js";
import { BOT_CARD, botMember } from "./author.js";
import { type BotDeps, type BotMessage, reasonOf } from "./deps.js";
import type { End, Job, Outcome, Scene } from "./job.js";
import { jobOf } from "./job.js";
import type { Step } from "./kinds.js";
import { type BotRunRow, changeRun, runById } from "./store.js";
import {
  addEntry,
  addTask,
  type BotTaskRow,
  dropEntry,
  entriesOf,
  holdTasks,
  leftTasks,
  markTaken,
  type NewEntry,
  putEntry,
  type TaskEntryRow,
  taskById,
  tasksWhere,
  tasksWithOldCard,
} from "./task-store.js";
import { taskTools } from "./task-tools.js";
import {
  cardOf,
  notifyingNobody,
  remindOf,
  roomFor,
  standOf,
  stepsIn,
  workedMs,
} from "./task-words.js";
import { answerEntryOf, digest, fileIn, HELD_MS, type Tasks } from "./tasks.js";
import {
  type MadeFile,
  type Memory,
  MOST_FILES,
  placeFor,
  type Turn,
} from "./turn.js";

/** After so long, a task whose server went away isn't gone on with. */
const TOO_LATE_MS = 24 * 60 * 60_000;
/** A task that ends the server each time isn't tried forever. */
const MOST_RESTARTS = 5;
const MOST_WAIT_MS = 3 * 24 * 60 * 60_000;
/** A talk that waits for a person is kept so long, and so many bytes in all. */
const KEEP_TALK_MS = 60 * 60_000;
const MOST_TALKS = 20 * 1024 * 1024;
const LARGEST_TALK = 4 * 1024 * 1024;
const MOST_NOTES = 100;
const MOST_ANEW = 2;
/** Before it asks an AI again that had trouble. */
const WAITS_MS = [1_000, 20_000, 60_000];

const NO_ANSWER = "No answer came.";
export const RESTARTED = "Power Chat was restarted meanwhile.";
export const NOT_OPEN = "Something it had read isn't open here any more.";

export const cardIdOf = (taskId: string) =>
  `${BOT_CARD}${digest("card", taskId)}`;

/** What the engine does for it. */
export type Shop = {
  /** What is worked on, and what waits for its turn. */
  running: ReadonlyMap<string, Job>;
  waiting: Job[];
  isOn(): boolean;
  /** Whether this bot can work on one more task now. */
  hasPlace(botId: string): boolean;
  /** Why nothing may be shown for this any more, or null. */
  look(job: Job): Promise<Outcome | "CLOSED" | null>;
  /** The words for it, with links to what they rest on. */
  written(
    job: Job,
    said: string,
    files: readonly MadeFile[],
  ): Promise<{ content: string; files: MadeFile[] }>;
  messageOf(
    scene: Scene,
    what: Pick<BotMessage, "id" | "serverId" | "content" | "files">,
  ): Promise<BotMessage>;
  endJob(job: Job, end: End): void;
  /** It is a task from here on: with another time, and another place. */
  began(job: Job): void;
  /** The card is there: the live line can go. */
  carded(job: Job): void;
  /** A task ends without its bot at work. */
  close(run: BotRunRow, outcome: Outcome): Promise<void>;
  /** Tells the asker that nothing came of it, with what there is. */
  leave(run: BotRunRow, task: BotTaskRow, why: string): Promise<void>;
  next(): void;
  aside(what: string, task: () => Promise<void>): void;
};

export class LongWork {
  /** Tasks that wait for a person, with the talk to go on from. */
  private readonly asleep = new Map<string, { job: Job; until: number }>();
  /** Those that are being taken up right now. */
  private readonly waking = new Set<string>();

  constructor(
    private readonly deps: BotDeps,
    private readonly tasks: Tasks,
    private readonly shop: Shop,
  ) {}

  toolsFor(job: Job): BotTool[] {
    return taskTools({
      get moments() {
        return job.turn?.door.moments;
      },
      start: (title, steps) => this.start(job, title, steps),
      plan: (change) => this.plan(job, change),
      note: (text) => this.note(job, text),
      ask: (question, options, anyone) =>
        this.ask(job, question, options, anyone),
    });
  }

  // ── what the bot shows ──────────────────────────────────────────────────

  private async start(
    job: Job,
    title: string,
    steps: Step[],
  ): Promise<ToolAnswer> {
    if (job.task) throw new Error("It is a task already. Go on with its steps");
    await this.mayShow(job);
    const { row: run } = job;
    const now = this.deps.now();
    const hasPlace = this.shop.hasPlace(run.bot_id);
    const since = new Date(job.since).toISOString();
    const task: BotTaskRow = {
      id: run.id,
      bot_id: run.bot_id,
      server_id: run.server_id,
      place_id: run.place_id,
      channel_id: run.channel_id,
      message_id: cardIdOf(run.id),
      question_id: run.question_id,
      job_id: run.job_id,
      asker_id: run.asker_id,
      asker_name: run.asker_name,
      title,
      state: hasPlace ? "WORKING" : "WAITING",
      steps: JSON.stringify(steps),
      started_at: since,
      worked_ms: hasPlace ? 0 : now - job.since,
      working_since: hasPlace ? since : null,
      updated_at: this.tasks.at(),
      ended_at: null,
      ended_why: null,
      result_id: null,
      ask_id: null,
      asked_at: null,
      revision: 1,
      door: "OPEN",
      carded: false,
      card_done: false,
      ...this.tasks.held(),
      restarts: 0,
      memory: memoryOf(job),
    };
    // From here on it has a place among the tasks: two at once can't both
    // take the last one.
    job.task = task;
    try {
      const db = await this.deps.db();
      if (!(await addTask(db, task))) {
        this.shop.endJob(job, { why: "LEFT", reason: "" });
        throw new Error("It is worked on already");
      }
      job.isKept = true;
      run.task = true;
      await changeRun(db, run.id, { task: true });
    } catch (error) {
      if (!job.isKept) job.task = null;
      throw error;
    }
    job.turn?.door.forTask();
    this.shop.began(job);
    await this.card(job);
    // What it had made before belongs to the task, too.
    let lost = "";
    for (const file of job.turn?.files.splice(0) ?? []) {
      try {
        await this.keepFile(job, file);
      } catch (error) {
        if (job.end || job.shut) throw error;
        // The task is there all the same, and so are the other files.
        lost += ` ${JSON.stringify(file.fileName)} couldn't be stored (${reasonOf(error)}). Make it again.`;
      }
    }
    return hasPlace
      ? {
          text: `People see the card now. ${standOf(steps)}. Use next_step as you go, and write down with note what you find.${lost}`,
        }
      : {
          text: `Others are being worked on first. Your turn has come now: go on.${lost}`,
          pauses: true,
        };
  }

  /** Puts the card into the chat, once. */
  async card(job: Job): Promise<void> {
    const { task, scene } = job;
    if (!task || !scene || task.carded || job.end) return;
    try {
      if (await this.shop.look(job)) return;
      const message = await this.shop.messageOf(scene, {
        id: task.message_id,
        serverId: task.place_id,
        content: cardOf(task),
        files: [],
      });
      await this.deps.post({ ...message, isQuiet: true });
      const row = await this.tasks.carded(task.id);
      if (row) take(job, row);
      this.shop.carded(job);
    } catch (error) {
      // It is tried again a little later.
      this.deps.warn(`a task's card wasn't posted: ${reasonOf(error)}`);
    }
  }

  /** Throws when nothing may be shown any more: the work ends then. */
  private async mayShow(job: Job): Promise<void> {
    const shut = await this.shop.look(job);
    if (job.end) throw new Error("It was stopped");
    if (!shut) return;
    job.shut = shut;
    throw new Error("Something that you read isn't open here any more");
  }

  /** Changes the task that this server works on. */
  private async change(
    job: Job,
    change: Parameters<Tasks["change"]>[1],
  ): Promise<BotTaskRow> {
    const { task } = job;
    const row =
      task &&
      (await this.tasks.change(
        task.id,
        { ...change, memory: memoryOf(job) },
        // It waits only while it still puts away what it had made before.
        {
          states: ["WORKING", "WAITING"],
          doors: ["OPEN"],
          heldBy: this.tasks.me,
        },
      ));
    if (!row) {
      // Somebody ended it, or another server has it.
      this.shop.endJob(job, { why: "LEFT", reason: "" });
      throw new Error("It was stopped");
    }
    take(job, row);
    return row;
  }

  /** Puts something into the room that the bot wrote. */
  private async enter(
    job: Job,
    entry: Pick<NewEntry, "id" | "kind" | "text"> & Partial<NewEntry>,
    change: Parameters<Tasks["change"]>[1] = {},
    /** What it takes the place of. */
    earlier?: TaskEntryRow,
  ): Promise<BotTaskRow> {
    const db = await this.deps.db();
    const row = this.tasks.entry(taskIn(job), authorOf(job), entry);
    if (entry.kind === "FILE") await putEntry(db, row);
    else await addEntry(db, row);
    try {
      return await this.change(job, change);
    } catch (error) {
      // The room can be gone, too, and then nothing goes back into it.
      if (earlier && (await taskById(db, row.task_id))) {
        await putEntry(db, earlier);
      } else await dropEntry(db, row.id);
      throw error;
    }
  }

  private async plan(
    job: Job,
    changed: (steps: Step[]) => Step[],
  ): Promise<ToolAnswer> {
    const steps = changed(stepsIn(taskIn(job)));
    await this.mayShow(job);
    await this.change(job, { steps: JSON.stringify(steps) });
    return { text: standOf(steps) };
  }

  private async note(job: Job, said: string): Promise<ToolAnswer> {
    const { id } = taskIn(job);
    const written = await this.shop.written(job, said, []);
    const text = notifyingNobody(written.content);
    if (!text) throw new Error("Write something into the note");
    await this.mayShow(job);
    const notes = await this.entries(id, "NOTE");
    if (notes.length >= MOST_NOTES) throw new Error("That is enough notes");
    await this.enter(job, {
      id: digest("note", id, randomUUID()),
      kind: "NOTE",
      text,
    });
    return { text: `Noted. ${remindOf(stepsIn(taskIn(job)))}`.trim() };
  }

  /** The bot says why nothing goes on, once for each `about`. */
  async sayWhy(job: Job, about: string, text: string): Promise<void> {
    const { id } = taskIn(job);
    try {
      await this.reopen(job);
      await this.enter(job, {
        id: digest("why", id, about),
        kind: "NOTE",
        text: notifyingNobody(text),
      });
    } catch (error) {
      this.deps.warn(`a task didn't say why it waits: ${reasonOf(error)}`);
    }
  }

  private async ask(
    job: Job,
    question: string,
    options: string[],
    anyone: boolean,
  ): Promise<ToolAnswer> {
    const task = taskIn(job);
    await this.mayShow(job);
    const asked = await this.entries(task.id, "ASKED");
    const id = digest("ask", task.id, String(asked.length));
    const now = this.deps.now();
    const row = await this.enter(
      job,
      {
        id,
        kind: "ASKED",
        text: notifyingNobody(question),
        options: JSON.stringify(options.map(notifyingNobody)),
        anyone,
        ask_id: id,
      },
      {
        state: "ASKING",
        ask_id: id,
        asked_at: this.tasks.at(),
        worked_ms: Math.round(workedMs(task, now)),
        working_since: null,
        held_by: null,
        held_until: null,
      },
    );
    this.tasks.tell(task.id, true);
    try {
      const [shown] = await this.tasks.shown([row]);
      this.deps.needs(shown, authorOf(job).name);
    } catch (error) {
      this.deps.warn(`nobody was told of a question: ${reasonOf(error)}`);
    }
    return { text: "It was asked. What came of it follows.", pauses: true };
  }

  private async entries(taskId: string, kind: NewEntry["kind"]) {
    const all = await entriesOf(await this.deps.db(), taskId);
    return all.filter((entry) => entry.kind === kind);
  }

  // ── files ───────────────────────────────────────────────────────────────

  /** Stores a file at once, and shows it in the room. */
  async keepFile(job: Job, made: MadeFile): Promise<void> {
    const { id, place_id: placeId } = taskIn(job);
    const {
      files: [file],
    } = await this.shop.written(job, "", [made]);
    await this.mayShow(job);
    const before = await this.entries(id, "FILE");
    const at = placeFor(
      file.fileName,
      before.map(({ text }) => text),
    );
    if (at === null) {
      throw new Error(`A task has at most ${MOST_FILES} files`);
    }
    const earlier = before.at(at);
    const entryId =
      earlier?.id ?? digest("file", id, file.fileName.toLowerCase());
    const stored = await this.deps.store(placeId, file);
    const { width = null, height = null } = stored;
    const attachment: AttachmentDto = { ...stored, width, height };
    const entry = {
      id: entryId,
      kind: "FILE",
      text: stored.fileName,
      file: JSON.stringify(attachment),
    } as const;
    await this.enter(job, entry, {}, earlier);
  }

  async filesOf(taskId: string): Promise<AttachmentDto[]> {
    const entries = await this.entries(taskId, "FILE");
    return entries.flatMap((entry) => fileIn(entry) ?? []);
  }

  /** What there is of a task that came to nothing. */
  async leftOf(taskId: string) {
    const [files, notes] = await Promise.all([
      this.filesOf(taskId),
      this.entries(taskId, "NOTE"),
    ]);
    return { files, hasNotes: notes.length > 0 };
  }

  // ── going on ────────────────────────────────────────────────────────────

  /** Its turn has come. False when it is over, or somebody else's. */
  async begin(job: Job): Promise<boolean> {
    const row = await this.tasks.change(
      taskIn(job).id,
      {
        state: "WORKING",
        working_since: this.tasks.at(),
        door: "OPEN",
        ...this.tasks.held(),
      },
      { states: ["WAITING"], heldBy: this.tasks.me },
    );
    if (row) take(job, row);
    else this.shop.endJob(job, { why: "LEFT", reason: "" });
    return row !== undefined;
  }

  /** It waits for its turn once more, for a place or for money. */
  async rest(job: Job): Promise<void> {
    const { task } = job;
    // A plain question has nothing in the table of tasks.
    if (task?.state !== "WORKING") return;
    const row = await this.tasks.change(
      task.id,
      {
        state: "WAITING",
        worked_ms: Math.round(workedMs(task, this.deps.now())),
        working_since: null,
      },
      { states: ["WORKING"], heldBy: this.tasks.me },
    );
    if (row) take(job, row);
  }

  /** This server stops: the next one can take it up at once. */
  async release(job: Job): Promise<void> {
    if (!job.isKept) return;
    const task = taskIn(job);
    await this.tasks.change(
      task.id,
      {
        state: "WAITING",
        door: "OPEN",
        worked_ms: Math.round(workedMs(task, this.deps.now())),
        working_since: null,
        held_by: null,
        held_until: null,
        ...(job.turn ? { memory: memoryOf(job) } : {}),
      },
      { states: ["WAITING", "WORKING"], heldBy: this.tasks.me },
    );
  }

  /** What is left of it in its room, for an AI that knows nothing of it. */
  async room(job: Job, turn: Turn): Promise<string> {
    const task = taskIn(job);
    const db = await this.deps.db();
    const entries = await entriesOf(db, task.id);
    const heard = entries.filter(
      ({ kind }) => kind === "ANSWERED" || kind === "ADDED",
    );
    turn.hears(heard.map(({ text }) => text));
    const notes = entries.filter(({ kind }) => kind === "NOTE");
    const files = entries.flatMap((entry) => fileIn(entry) ?? []);
    const text = roomFor({
      task,
      notes: await turn.noted(notes.map((entry) => entry.text)),
      asked: new Map(entries.map((entry) => [entry.id, entry])),
      heard,
      files: turn.ownFiles(files),
    });
    await markTaken(
      db,
      heard.map(({ id }) => id),
    );
    return text;
  }

  /** What its work rested on, as of the last that it showed. */
  remembered(job: Job): Memory {
    return JSON.parse(taskIn(job).memory) as Memory;
  }

  /** What was to be its last request failed, so notes and words get in again. */
  private async reopen(job: Job): Promise<void> {
    const row = await this.tasks.change(
      taskIn(job).id,
      { door: "OPEN" },
      { states: ["WORKING"], doors: ["CLOSED"], heldBy: this.tasks.me },
    );
    if (row) take(job, row);
  }

  /** Whether it goes on after the AI had trouble. */
  async triesAgain(job: Job, result: AskResult): Promise<boolean> {
    if (result.ok || !job.isKept || job.end || job.shut) return false;
    const { signal } = job.controller;
    switch (result.reason) {
      case "TOO_LONG":
        // The talk got too long: it begins anew with what it noted.
        if (job.anew >= MOST_ANEW) return false;
        await this.reopen(job);
        job.anew += 1;
        job.talk = null;
        job.turn = null;
        return true;
      case "BUSY":
      case "UNREACHABLE":
      case "BROKEN_OFF":
      case "TIMEOUT": {
        if (job.troubles >= WAITS_MS.length) return false;
        await this.reopen(job);
        await pause(WAITS_MS[job.troubles], signal);
        job.troubles += 1;
        job.talk = result.state ?? null;
        if (!job.talk) job.turn = null;
        return !signal.aborted;
      }
      default:
        return false;
    }
  }

  // ── asleep, and awake again ─────────────────────────────────────────────

  /** Keeps the talk of a task that waits for a person. */
  sleep(job: Job): void {
    const bytes = job.talk?.bytes ?? 0;
    let all = bytes;
    for (const { job: other } of this.asleep.values()) {
      all += other.talk?.bytes ?? 0;
    }
    if (!job.talk || bytes > LARGEST_TALK || all > MOST_TALKS) return;
    const until = this.deps.now() + KEEP_TALK_MS;
    this.asleep.set(job.row.id, { job, until });
  }
  forget(taskId: string): void {
    this.asleep.delete(taskId);
  }

  private known(taskId: string): Job | undefined {
    return (
      this.shop.running.get(taskId) ??
      this.shop.waiting.find(({ row }) => row.id === taskId)
    );
  }

  /** It can go on: an answer came, or no server had it any more. */
  wake(task: BotTaskRow): void {
    if (!this.shop.isOn()) return;
    const known = this.known(task.id);
    if (known) return take(known, task);
    const slept = this.asleep.get(task.id)?.job;
    this.asleep.delete(task.id);
    // If another server worked on it since, this talk lacks all of that. One
    // that crashed at it may have left no time, but it counts as a restart.
    if (
      slept?.task?.worked_ms === task.worked_ms &&
      slept.task.restarts === task.restarts
    ) {
      take(slept, task);
      this.shop.waiting.push(slept);
      return this.shop.next();
    }
    if (this.waking.has(task.id)) return;
    this.waking.add(task.id);
    this.shop.aside("going on with a task", async () => {
      try {
        const run = await runById(await this.deps.db(), task.id);
        if (!run || this.known(task.id) || !this.shop.isOn()) return;
        const job = jobOf({ ...run, task: true }, this.deps.now());
        job.task = task;
        job.isKept = true;
        this.shop.waiting.push(job);
      } finally {
        this.waking.delete(task.id);
      }
      this.shop.next();
    });
  }

  /**
   * Every few seconds: says that this server is still at its tasks, and takes
   * up those that no server has any more.
   */
  async tend(): Promise<void> {
    const db = await this.deps.db();
    const now = this.deps.now();
    const mine = [...this.shop.running.values(), ...this.shop.waiting].filter(
      ({ isKept, end }) => isKept && !end,
    );
    const { held_by, held_until } = this.tasks.held();
    const ids = mine.map(({ row }) => row.id);
    const held = await holdTasks(db, ids, held_by, held_until);
    for (const job of mine) {
      // One that asks somebody is held by nobody.
      if (held.has(job.row.id) || job.task?.state === "ASKING") continue;
      this.shop.endJob(job, { why: "LEFT", reason: "" });
      const at = this.shop.waiting.indexOf(job);
      if (at >= 0) this.shop.waiting.splice(at, 1);
    }
    for (const job of mine) if (!job.task?.carded) await this.card(job);
    for (const [id, { until }] of this.asleep) {
      if (until < now) this.asleep.delete(id);
    }
    for (const row of await leftTasks(db, new Date(now).toISOString())) {
      if (!this.known(row.id)) await this.takeUp(row);
    }
    for (const row of await tasksWhere(db, { states: ["ASKING"] })) {
      await this.lookAtAsked(row);
    }
    const lately = new Date(now - TOO_LATE_MS).toISOString();
    for (const row of await tasksWithOldCard(db, lately)) {
      await this.tasks.finishCard(row);
    }
  }

  /** Takes up a task whose server went away. */
  private async takeUp(row: BotTaskRow): Promise<void> {
    const db = await this.deps.db();
    const now = this.deps.now();
    const freeAt = new Date(now).toISOString();
    const run = await runById(db, row.id);
    if (!run) return;
    // Until when it surely was at work.
    const last = Date.parse(row.held_until ?? "") - HELD_MS || 0;
    const seen = Math.max(last, Date.parse(row.updated_at));
    const isLate = now - seen > TOO_LATE_MS;
    const crashed = row.working_since !== null;
    if (isLate || (crashed && row.restarts >= MOST_RESTARTS)) {
      const end = { state: "FAILED", why: RESTARTED } as const;
      const ended = await this.tasks.end(row.id, end, { freeAt });
      if (ended) await this.shop.leave(run, ended, RESTARTED);
      return;
    }
    const taken = await this.tasks.change(
      row.id,
      {
        state: "WAITING",
        door: "OPEN",
        worked_ms: Math.round(workedMs(row, Math.min(seen, now))),
        working_since: null,
        restarts: row.restarts + (crashed ? 1 : 0),
        ...this.tasks.held(),
      },
      { states: ["WAITING", "WORKING"], freeAt },
    );
    if (taken) this.wake(taken);
  }

  private async lookAtAsked(row: BotTaskRow): Promise<void> {
    if (row.ask_id === null) return;
    const { ask_id: askId, asked_at } = row;
    const db = await this.deps.db();
    const entries = await entriesOf(db, row.id);
    if (entries.some(({ id }) => id === answerEntryOf(askId))) {
      // The server went away between the answer and what follows from it.
      const taken = await this.tasks.goesOn(row.id, askId);
      if (taken) this.wake(taken);
      return;
    }
    if (this.deps.now() - Date.parse(asked_at ?? "") < MOST_WAIT_MS) return;
    const end = { state: "FAILED", why: NO_ANSWER } as const;
    const is = { states: ["ASKING"], askId } as const;
    const ended = await this.tasks.end(row.id, end, is);
    if (!ended) return;
    this.forget(row.id);
    const run = await runById(db, row.id);
    if (run) await this.shop.leave(run, ended, NO_ANSWER);
  }
}

/** What a server knows of a task gets newer, never older. */
export function take(job: Job, row: BotTaskRow): void {
  if (!job.task || row.revision >= job.task.revision) job.task = row;
}

function taskIn({ task }: Job): BotTaskRow {
  if (!task) throw new Error("Call start_task first");
  return task;
}

const authorOf = ({ row, scene }: Job) => ({
  id: botMember(row.bot_id),
  name: scene?.row.name ?? "",
});

const memoryOf = ({ turn, task }: Job): string =>
  turn
    ? JSON.stringify(turn.memory())
    : (task?.memory ?? '{"channels":[],"apps":{}}');

const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(resolve, ms);
    const stop = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener("abort", stop, { once: true });
  });
