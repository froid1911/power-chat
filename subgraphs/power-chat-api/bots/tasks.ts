/**
 * Tasks as people have them: the card, the room, what they answer and add,
 * and the end. The work itself is engine.ts and long-work.ts.
 *
 * Whatever goes into a room is there before the task's revision grows, so an
 * app that asks for the room because of it finds everything.
 */
import { createHash, randomUUID } from "node:crypto";
import { MAX_MESSAGE_LENGTH } from "../../../document-models/message-bucket/v1/modules/messages.js";
import type { AttachmentDto } from "../attachments.js";
import type { Between } from "../bot-ai/types.js";
import { can, type ServerState } from "../permissions.js";
import { botMember } from "./author.js";
import { type BotDeps, reasonOf } from "./deps.js";
import { listIn } from "./input.js";
import type { Task, TaskEntry, TaskState } from "./kinds.js";
import { mayAsk } from "./standing.js";
import { botById, type BotRow, costsOf, inDollars } from "./store.js";
import {
  addEntry,
  type BotTaskRow,
  changeTask,
  dropEntry,
  entriesById,
  entriesOf,
  filesIn,
  isOpen,
  markTaken,
  type NewEntry,
  noteCard,
  noteCarded,
  type TaskEntryRow,
  type TaskIs,
  taskById,
} from "./task-store.js";
import {
  cardOf,
  lastSteps,
  lastWords,
  newsOf,
  stepsIn,
  workedMs,
} from "./task-words.js";

/** How long a server surely has a task that it works on. */
export const HELD_MS = 60_000;
const MOST_ADDED = 20;
/** In the room's own form. A reply to the card is as long as any message. */
export const MOST_SAID = 1_000;
/** The same words again so soon are a second click. */
const SAME_AGAIN_MS = 10_000;
const TELL_EVERY_MS = 1_000;

export const digest = (...parts: string[]) =>
  createHash("sha256").update(parts.join("\n")).digest("hex").slice(0, 40);
export const answerEntryOf = (askId: string) => digest("answer to", askId);

const addedIdOf = (taskId: string, about: string) =>
  digest("added", taskId, about);

export type Person = { id: string; name: string };

/** Whom a question of a bot is for. */
export const mayAnswer = (
  task: BotTaskRow,
  ask: Pick<TaskEntryRow, "anyone">,
  bot: BotRow,
  userId: string,
  /** The chat it is asked in; null in a conversation. */
  state: ServerState | null,
): boolean =>
  userId === task.asker_id ||
  (state !== null &&
    can(state, userId, "ADMINISTRATOR") &&
    // It goes on thinking with that, on somebody's own computer.
    (!bot.computer_id || mayAsk(bot, userId))) ||
  (ask.anyone && mayAsk(bot, userId));

export const fileIn = ({ file }: TaskEntryRow): AttachmentDto | null =>
  file === null ? null : (JSON.parse(file) as AttachmentDto);

/** One of the answers that were offered, or own words. Null: neither. */
export function answerIn(
  { options }: Pick<TaskEntryRow, "options">,
  option: number | null,
  text: string | null,
): string | null {
  if (option === null) return text?.trim() || null;
  return listIn(options ?? "").find((_, at) => at === option) ?? null;
}

export class Tasks {
  /** This server, among others on the same database. */
  readonly me = randomUUID();
  private readonly telling = new Map<
    string,
    { last: number; timer?: ReturnType<typeof setTimeout>; line: Promise<void> }
  >();

  constructor(
    private readonly deps: BotDeps,
    private readonly engine: {
      /** What a bot does right now, if this server works on the task. */
      doing(taskId: string): string | null;
      /** An answer came: it can go on. */
      wake(task: BotTaskRow): void;
    },
  ) {}

  at(): string {
    return new Date(this.deps.now()).toISOString();
  }
  /** What to change so that this server has it for now. */
  held() {
    const until = new Date(this.deps.now() + HELD_MS).toISOString();
    return { held_by: this.me, held_until: until };
  }

  /** Changes a task, and tells everyone. Undefined: something came first. */
  async change(
    id: string,
    change: Parameters<typeof changeTask>[2],
    is?: TaskIs,
  ): Promise<BotTaskRow | undefined> {
    const db = await this.deps.db();
    const updated_at = this.at();
    const row = await changeTask(db, id, { updated_at, ...change }, is);
    if (row) this.tell(id);
    return row;
  }

  /** An entry by a bot or a person, with what most of them don't have. */
  entry(
    task: Pick<BotTaskRow, "id">,
    author: Person,
    entry: Pick<NewEntry, "id" | "kind" | "text"> & Partial<NewEntry>,
  ): NewEntry {
    return {
      task_id: task.id,
      at: this.at(),
      author_id: author.id,
      author_name: author.name,
      options: null,
      anyone: false,
      ask_id: null,
      file: null,
      taken: true,
      ...entry,
    };
  }

  // ── what is shown ───────────────────────────────────────────────────────

  async shown(rows: readonly BotTaskRow[]): Promise<Task[]> {
    const db = await this.deps.db();
    const ids = rows.map(({ id }) => id);
    const [asks, files, costs] = await Promise.all([
      entriesById(
        db,
        rows.flatMap(({ ask_id }) => ask_id ?? []),
      ),
      filesIn(db, ids),
      costsOf(db, ids),
    ]);
    return rows.map((row): Task => {
      const ask =
        row.state === "ASKING" ? asks.get(row.ask_id ?? "") : undefined;
      const upTo = Date.parse(row.updated_at);
      return {
        id: row.id,
        botId: botMember(row.bot_id),
        serverId: row.place_id,
        channelId: row.channel_id,
        messageId: row.message_id,
        questionId: row.question_id || null,
        jobId: row.job_id,
        askerId: row.asker_id,
        askerName: row.asker_name,
        title: row.title,
        state: row.state,
        steps: stepsIn(row),
        doing: row.state === "WORKING" ? this.engine.doing(row.id) : null,
        startedAt: row.started_at,
        workedSeconds: Math.round(workedMs(row, upTo) / 1000),
        updatedAt: row.updated_at,
        endedAt: row.ended_at,
        endedWhy: row.ended_why,
        files: files.get(row.id) ?? 0,
        costUsd: inDollars(costs.get(row.id) ?? 0),
        resultId: row.result_id,
        ask: ask
          ? {
              id: ask.id,
              question: ask.text,
              options: listIn(ask.options ?? ""),
              anyone: ask.anyone,
              at: ask.at,
            }
          : null,
        revision: row.revision,
      };
    });
  }

  async room(row: BotTaskRow): Promise<{ task: Task; entries: TaskEntry[] }> {
    const db = await this.deps.db();
    const [[task], entries] = await Promise.all([
      this.shown([row]),
      entriesOf(db, row.id),
    ]);
    return {
      task,
      entries: entries.map((entry) => ({
        id: entry.id,
        at: entry.at,
        kind: entry.kind,
        authorId: entry.author_id,
        authorName: entry.author_name,
        text: entry.text,
        options: entry.kind === "ASKED" ? listIn(entry.options ?? "") : null,
        askId: entry.ask_id,
        file: fileIn(entry),
      })),
    };
  }

  /** Tells open apps how a task stands, about once a second at most. */
  tell(id: string, atOnce = false): void {
    let at = this.telling.get(id);
    if (!at) {
      at = { last: -Infinity, line: Promise.resolve() };
      this.telling.set(id, at);
    }
    const it = at;
    if (it.timer && !atOnce) return;
    clearTimeout(it.timer);
    const send = () => {
      it.timer = undefined;
      it.last = Date.now();
      // One after another, or an older one could come last.
      it.line = it.line.then(() => this.send(id));
    };
    const pause = it.last + TELL_EVERY_MS - Date.now();
    if (atOnce || pause <= 0) return send();
    it.timer = setTimeout(send, pause);
    it.timer.unref();
  }

  private async send(id: string): Promise<void> {
    try {
      const row = await taskById(await this.deps.db(), id);
      if (!row || !isOpen(row)) this.telling.delete(id);
      if (row?.carded) this.deps.tellTask((await this.shown([row]))[0]);
    } catch (error) {
      this.deps.warn(`a task wasn't told of: ${reasonOf(error)}`);
    }
  }

  stop(): void {
    for (const { timer } of this.telling.values()) clearTimeout(timer);
    this.telling.clear();
  }

  // ── what people say ─────────────────────────────────────────────────────

  /** The first answer counts: false for all others. */
  async answer(
    task: BotTaskRow,
    askId: string,
    person: Person,
    text: string,
  ): Promise<boolean> {
    if (task.state !== "ASKING" || task.ask_id !== askId) return false;
    const db = await this.deps.db();
    // Its id is made of the question's, so there is only ever one.
    const id = answerEntryOf(askId);
    const said = text.slice(0, MAX_MESSAGE_LENGTH);
    const entry = { id, kind: "ANSWERED", text: said, taken: false } as const;
    const ask_id = askId;
    if (!(await addEntry(db, this.entry(task, person, { ...entry, ask_id })))) {
      return false;
    }
    const row = await this.goesOn(task.id, askId);
    if (row) {
      this.engine.wake(row);
      return true;
    }
    // The look after all tasks can have gone on with this very answer already.
    const now = await taskById(db, task.id);
    if (now && isOpen(now)) return true;
    await dropEntry(db, id);
    return false;
  }

  /**
   * Whether the words of a message are in a task's room already, because a
   * server stopped after it put them there. What nobody will hear there any
   * more is taken out again.
   */
  async took(
    { taskId, askId }: { taskId: string; askId: string | null },
    person: Person,
    text: string,
    about: string,
  ): Promise<boolean> {
    const db = await this.deps.db();
    // Older servers kept only so much of a reply.
    const said = [MAX_MESSAGE_LENGTH, MOST_SAID].map((n) => text.slice(0, n));
    const ids = [addedIdOf(taskId, about)];
    if (askId !== null) ids.push(answerEntryOf(askId));
    for (const entry of (await entriesById(db, ids)).values()) {
      if (entry.author_id !== person.id || !said.includes(entry.text)) continue;
      if (entry.taken) return true;
      const goneOn =
        entry.kind === "ANSWERED" && askId !== null
          ? await this.goesOn(taskId, askId)
          : undefined;
      if (goneOn) this.engine.wake(goneOn);
      if (goneOn || (await this.change(taskId, {}, { doors: ["OPEN"] }))) {
        return true;
      }
      await dropEntry(db, entry.id);
    }
    return false;
  }

  /** A question that has its answer: the task waits for its turn. */
  goesOn(id: string, askId: string): Promise<BotTaskRow | undefined> {
    return this.change(
      id,
      { state: "WAITING", ask_id: null, asked_at: null, ...this.held() },
      { states: ["ASKING"], doors: ["OPEN"], askId },
    );
  }

  /**
   * Something that somebody adds: false when it is too late for it. `about`
   * is the message that says it, if one does.
   */
  async add(
    taskId: string,
    person: Person,
    text: string,
    about: string | null,
  ): Promise<boolean | "FULL"> {
    return this.deps.lock(`task:${taskId}`, async () => {
      const db = await this.deps.db();
      const task = await taskById(db, taskId);
      if (!task || !isOpen(task) || task.door !== "OPEN") return false;
      const added = (await entriesOf(db, taskId)).filter(
        ({ kind }) => kind === "ADDED",
      );
      const said = text.slice(0, MAX_MESSAGE_LENGTH);
      const again = this.deps.now() - SAME_AGAIN_MS;
      const isAgain = added.some(
        (one) =>
          one.author_id === person.id &&
          one.text === said &&
          Date.parse(one.at) > again,
      );
      if (about === null && isAgain) return true;
      if (added.length >= MOST_ADDED) return "FULL";
      const id = addedIdOf(taskId, about ?? randomUUID());
      const entry = { id, kind: "ADDED", text: said, taken: false } as const;
      if (!(await addEntry(db, this.entry(task, person, entry)))) return true;
      if (await this.change(taskId, {}, { doors: ["OPEN"] })) return true;
      await dropEntry(db, id);
      return false;
    });
  }

  /**
   * What people said since the AI last heard of it. At the END, when there is
   * nothing, nobody can add anything from then on: so all that was taken is
   * heard. Before the LAST request it is too late for more in any case.
   */
  async news(
    taskId: string,
    when: Between,
  ): Promise<{ text: string; said: string[] } | null> {
    const db = await this.deps.db();
    const mine = { states: ["WORKING"], doors: ["OPEN"] } as const;
    if (when === "LAST") await this.change(taskId, { door: "CLOSED" }, mine);
    for (;;) {
      const task = await taskById(db, taskId);
      const entries = task ? await entriesOf(db, taskId) : [];
      const news = entries.filter((entry) => !entry.taken);
      if (news.length > 0) {
        await markTaken(
          db,
          news.map(({ id }) => id),
        );
        const asked = new Map(entries.map((entry) => [entry.id, entry]));
        return {
          text: newsOf(news, asked, when === "END"),
          said: news.map(({ text }) => text),
        };
      }
      if (when !== "END" || !task || task.door !== "OPEN") return null;
      const { revision } = task;
      const closed = await this.change(
        taskId,
        { door: "CLOSED" },
        { ...mine, revision },
      );
      if (closed) return null;
      const now = await taskById(db, taskId);
      if (now?.state !== "WORKING" || now.door !== "OPEN") return null;
      // Somebody added something in this very moment: it looks once more.
    }
  }

  // ── the end ─────────────────────────────────────────────────────────────

  /**
   * It writes its result now, and can't be stopped any more. False when
   * somebody was faster.
   */
  async posting(id: string): Promise<boolean> {
    const is = { states: ["WORKING"], heldBy: this.me } as const;
    return (await this.change(id, { door: "POSTING" }, is)) !== undefined;
  }

  /** Ends a task, once: the row as it ended, or null when it isn't so. */
  async end(
    id: string,
    end: { state: TaskState; why: string | null; resultId?: string | null },
    is: TaskIs,
  ): Promise<BotTaskRow | null> {
    const db = await this.deps.db();
    const task = await taskById(db, id);
    if (!task || !isOpen(task)) return null;
    const ended = await this.change(
      id,
      {
        state: end.state,
        steps: JSON.stringify(lastSteps(stepsIn(task), end.state === "DONE")),
        worked_ms: Math.round(workedMs(task, this.deps.now())),
        working_since: null,
        ended_at: this.at(),
        ended_why: end.why,
        result_id: end.resultId ?? null,
        ask_id: null,
        asked_at: null,
        door: "CLOSED",
        held_by: null,
        held_until: null,
      },
      is,
    );
    if (!ended) return null;
    const text = lastWords(ended);
    const entry = { id: digest("ended", id), kind: "ENDED", text } as const;
    const bot = await botById(db, ended.bot_id);
    const by = { id: botMember(ended.bot_id), name: bot?.name ?? "" };
    await addEntry(db, this.entry(ended, by, entry));
    // The entry came after the change that ends it all.
    const last = await changeTask(db, id, {}, { states: [ended.state] });
    this.tell(id, true);
    await this.finishCard(last ?? ended);
    return last ?? ended;
  }

  /** The card is in the chat. It may be over by now. */
  async carded(id: string): Promise<BotTaskRow | undefined> {
    const row = await noteCarded(await this.deps.db(), id);
    if (row && !isOpen(row)) await this.finishCard(row);
    this.tell(id, true);
    return row;
  }

  /** Has the card say how it ended, for where nothing draws it. */
  async finishCard(task: BotTaskRow): Promise<void> {
    if (!task.carded) return;
    try {
      await this.deps.edit(task.message_id, cardOf(task));
      await noteCard(await this.deps.db(), task.id);
    } catch (error) {
      this.deps.warn(`a task's card wasn't changed: ${reasonOf(error)}`);
    }
  }
}
