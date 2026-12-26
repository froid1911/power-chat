/**
 * Standing jobs: what a bot does by itself, once at a time or again and again.
 *
 * Somebody sets each one up, by a card in the chat or in the settings, and it
 * acts for them: it reaches no further than they and its place do. When they
 * left, or the bot can't write there, it stands still and says why. The
 * engine does the work; this knows when, for whom, and what became of it.
 */
import { createHash } from "node:crypto";
import { generateId } from "document-model";
import { GraphQLError } from "graphql";
import { plainText } from "../../../editors/power-chat/lib/message-text.js";
import type { ConversationState } from "../conversations.js";
import {
  can,
  isMember,
  type ServerState,
  visibleChannelIds,
} from "../permissions.js";
import { harmlessWhere } from "../webhook-mentions.js";
import { botMember, isBotMember } from "./author.js";
import { type BotDeps, reasonOf } from "./deps.js";
import { line, refused } from "./input.js";
import {
  addJob,
  type BotJobRow,
  changeJob,
  dropJob,
  dueJobs,
  forgetOldJobs,
  jobById,
  type JobChange,
  jobsOf,
  runningJobs,
  strandedJobs,
} from "./jobs-store.js";
import {
  type KnownJob,
  MAX_JOB_TASK,
  MAX_JOB_TITLE,
  type Proposal,
  timeKey,
} from "./jobs-tool.js";
import type { JobEnd, StandingJob } from "./kinds.js";
import { answersIn } from "./reach.js";
import {
  hasAi,
  hasOwner,
  mayAsk,
  mayWriteTo,
  whyNotInGroup,
} from "./standing.js";
import { botById, type BotRow, channelsOf, runById } from "./store.js";
import {
  checkedWhen,
  firstOf,
  inWords,
  isZone,
  type JobPlan,
  type JobWhen,
  latestUpTo,
  nextAfter,
  planIn,
  WhenError,
} from "./when.js";

export const MOST_JOBS_A_BOT = 10;
export const MOST_JOBS_A_CHAT = 20;
const LOOK_MS = 30_000;
/** Later than this, a job waits for its next time. */
const TOO_LATE_MS = 6 * 60 * 60_000;
/** After this long without a word, a time is handed over once more. */
const STRANDED_MS = 2 * 60_000;
const MOST_FAILURES = 3;
const DAY_MS = 24 * 60 * 60_000;
const KEEP_PROPOSED_MS = 30 * DAY_MS;
const KEEP_DONE_MS = 90 * DAY_MS;
/** Of what it wrote last time, for the next. */
const MOST_OF_LAST = 1500;

/** Who does something with a job, in its place: a chat, or a conversation. */
export type JobsBy = {
  serverId: string;
  state: ServerState;
  actor: string;
  /** Refuses whoever only claims to be who they are, where that counts. */
  vouch?: (chat: ServerState) => void;
};

export type JobInput = {
  id?: string | null;
  botId: string;
  channelId: string;
  title: string;
  task: string;
  when: { [key in keyof JobWhen]?: unknown };
};

export type JobsEngine = {
  startJob(job: StandingJob): Promise<{ runId: string } | { refused: string }>;
  stopRun(
    placeId: string,
    state: ServerState,
    userId: string,
    runId: string,
  ): Promise<boolean | null>;
};

/** Why a job stands still. What it is about says who can help. */
type Obstacle = {
  about: "GONE" | "BOT" | "PLACE" | "PERSON";
  why: string;
};

const NO_JOB = "JOB_NOT_FOUND";
export const noJob = () => refused("There is no such job any more.", NO_JOB);
export const isNoJob = (error: unknown) =>
  error instanceof GraphQLError && error.extensions.code === NO_JOB;
const OVER = "That time is over. Give the job a new one.";
const later = (at: number, by: number) => new Date(at - by).toISOString();
const isoOf = (at: number | null) =>
  at === null ? null : new Date(at).toISOString();
const whenIn = ({ due }: BotJobRow) => JSON.parse(due) as JobWhen;
const planOf = ({ due }: BotJobRow) => JSON.parse(due) as JobPlan;
const nameIn = (state: ServerState, id: string) =>
  state.members.find((m) => m.id === id)?.name;
/** Nobody has said yes to it, so its time isn't one of a place yet. */
const isUnset = (row: BotJobRow) => !("zone" in planOf(row));
const stands = ({ state }: BotJobRow) => state === "ON" || state === "PAUSED";
/** An id that only the server's own messages of bots have. */
const messageIdOf = (...parts: string[]) =>
  `bot-${createHash("sha256")
    .update(["job", ...parts].join("\n"))
    .digest("hex")
    .slice(0, 40)}`;

/** Said with a time that can't be, a form shows it beside its field. */
function whenOf<T>(check: () => T): T {
  try {
    return check();
  } catch (error) {
    if (error instanceof WhenError) throw refused(error.message, "INVALID");
    throw error;
  }
}

export class Jobs {
  private timer: ReturnType<typeof setInterval> | undefined;
  private looking: Promise<void> | null = null;
  /** What goes on beside the callers, for a clean end. */
  private readonly tasks = new Set<Promise<void>>();

  constructor(
    private readonly deps: BotDeps,
    private readonly engine: JobsEngine,
  ) {}

  start(): void {
    clearInterval(this.timer);
    this.timer = setInterval(() => void this.look(), LOOK_MS);
    this.timer.unref();
    void this.look();
  }

  async stop(): Promise<void> {
    clearInterval(this.timer);
    await this.settled();
  }

  /** When nothing goes on any more. */
  async settled(): Promise<void> {
    while (this.tasks.size > 0) await Promise.allSettled([...this.tasks]);
  }

  /** Does something that nobody waits for. */
  private aside(what: string, task: () => Promise<void>): Promise<void> {
    const run: Promise<void> = task()
      .catch((error: unknown) =>
        this.deps.warn(`${what} failed: ${reasonOf(error)}`),
      )
      .finally(() => this.tasks.delete(run));
    this.tasks.add(run);
    return run;
  }

  private locked<T>(id: string, task: () => Promise<T>): Promise<T> {
    return this.deps.lock(`bot-job:${id}`, task);
  }

  // ── when they are due ───────────────────────────────────────────────────

  /** Starts all that is due. Every 30 seconds, and one look at a time. */
  look(): Promise<void> {
    this.looking ??= this.aside("looking for a bot's jobs", () =>
      this.lookNow(),
    ).finally(() => {
      this.looking = null;
    });
    return this.looking;
  }

  private async lookNow(): Promise<void> {
    // Until then a job couldn't write, and its time would be lost.
    if (!this.deps.canPost()) return;
    const db = await this.deps.db();
    const now = this.deps.now();
    const each = async (
      rows: BotJobRow[],
      task: (row: BotJobRow) => Promise<void>,
    ) => {
      for (const { id } of rows) {
        await this.locked(id, async () => {
          const row = await jobById(db, id);
          if (row) await task(row);
        }).catch((error: unknown) =>
          this.deps.warn(`a bot's job didn't start: ${reasonOf(error)}`),
        );
      }
    };
    // Its end was lost, as with a server that stopped just then.
    await each(await runningJobs(db), async (row) => {
      if (row.run_id) await this.settle(row, await this.endOf(row.run_id));
    });
    await each(await strandedJobs(db, later(now, STRANDED_MS)), (row) =>
      this.handAgain(row),
    );
    await each(await dueJobs(db, new Date(now).toISOString()), (row) =>
      this.take(row),
    );
  }

  /** What became of a run that nobody told of; null while it goes on. */
  private async endOf(runId: string): Promise<Omit<JobEnd, "jobId"> | null> {
    const run = await runById(await this.deps.db(), runId);
    if (run && !run.ended_at) return null;
    return {
      runId,
      result: run?.result ?? "STOPPED",
      reason: run?.reason ?? null,
      messageId: run?.message_id ?? null,
      at: run?.ended_at ?? new Date(this.deps.now()).toISOString(),
    };
  }

  /**
   * Claims a time that has come, and has it done. The claim is one change
   * that only works on what was read: of two servers, one gets it.
   */
  private async take(row: BotJobRow): Promise<void> {
    const db = await this.deps.db();
    const now = this.deps.now();
    const { next_at: nextAt } = row;
    if (row.state !== "ON" || !nextAt || Date.parse(nextAt) > now) return;
    const when = whenIn(row);
    const planned = latestUpTo(when, Date.parse(nextAt), now);
    const claim = (change: JobChange) =>
      changeJob(
        db,
        row.id,
        { next_at: isoOf(nextAfter(when, now)), ...change },
        { state: "ON", next_at: nextAt },
      );
    const isOnce = row.kind === "ONCE";
    const obstacle = await this.obstacleTo(row);
    if (obstacle?.about === "GONE") return this.drop(row);
    if (obstacle || now - planned >= TOO_LATE_MS) {
      const why = obstacle
        ? `It couldn't run on time. ${obstacle.why}`
        : "The server was off at that time.";
      // What repeats has another time, and what comes once needs a person.
      const claimed = await claim(isOnce ? { state: "PAUSED", why } : {});
      if (claimed) this.tell(row);
      return;
    }
    // Still at the last time: two at once would only repeat each other.
    if (row.run_id) {
      if (!isOnce && (await claim({}))) this.tell(row);
      return;
    }
    const plannedAt = new Date(planned).toISOString();
    const handedAt = new Date(now).toISOString();
    const mine = await claim({ handed_for: plannedAt, handed_at: handedAt });
    if (mine) await this.hand(row, plannedAt);
  }

  /** The server stopped between claiming a time and starting the work. */
  private async handAgain(row: BotJobRow): Promise<void> {
    const { handed_for: plannedAt, handed_at: handedAt } = row;
    const now = this.deps.now();
    if (!plannedAt || !handedAt) return;
    if (now - Date.parse(handedAt) < STRANDED_MS) return;
    const isLate = now - Date.parse(plannedAt) >= TOO_LATE_MS;
    const mine = await changeJob(
      await this.deps.db(),
      row.id,
      isLate
        ? { handed_for: null, handed_at: null }
        : { handed_at: new Date(now).toISOString() },
      { handed_at: handedAt },
    );
    if (mine && !isLate) await this.hand(row, plannedAt);
  }

  /** The same time twice is one run: the engine sees to that. */
  private async hand(
    row: BotJobRow,
    plannedAt: string,
  ): Promise<string | null> {
    const db = await this.deps.db();
    const { id } = row;
    const isInChannel = row.place_id === row.server_id;
    const started = await this.engine.startJob({
      id,
      botId: row.bot_id,
      serverId: row.server_id,
      channelId: row.channel_id,
      conversationId: isInChannel ? null : row.place_id,
      title: row.title,
      task: row.task,
      last: await this.lastSaid(row),
      askerId: row.made_by,
      askerName: row.made_by_name,
      plannedAt,
    });
    const done = { handed_for: null, handed_at: null };
    if ("runId" in started) {
      await changeJob(db, id, { ...done, run_id: started.runId });
      this.tell(row);
      return null;
    }
    await changeJob(db, id, done);
    const at = new Date(this.deps.now()).toISOString();
    const { refused: reason } = started;
    const now = await jobById(db, id);
    if (now) await this.note(now, { result: "REFUSED", reason, at });
    return reason;
  }

  /** What it wrote for this job last time, if that still is there. */
  private async lastSaid(row: BotJobRow): Promise<StandingJob["last"]> {
    const { last_message_id: id } = row;
    const message = id ? (await this.deps.find([id])).at(0) : undefined;
    if (!message || message.deleted || message.channelId !== row.channel_id) {
      return null;
    }
    const text = plainText(message.content).slice(0, MOST_OF_LAST);
    return text ? { at: message.createdAt, text } : null;
  }

  // ── how it went ─────────────────────────────────────────────────────────

  /** The engine is done with one. */
  ended(end: JobEnd): void {
    void this.aside("noting the end of a bot's job", () =>
      this.locked(end.jobId, async () => {
        const row = await jobById(await this.deps.db(), end.jobId);
        if (row) await this.settle(row, end);
      }),
    );
  }

  private async settle(
    row: BotJobRow,
    end: Omit<JobEnd, "jobId"> | null,
  ): Promise<void> {
    if (!end || row.run_id !== end.runId) return;
    const mine = await changeJob(
      await this.deps.db(),
      row.id,
      { run_id: null },
      { run_id: end.runId },
    );
    if (mine) await this.note(row, end);
  }

  private async note(
    row: BotJobRow,
    end: Pick<JobEnd, "result" | "reason" | "at"> & {
      messageId?: string | null;
    },
  ): Promise<void> {
    const { result, reason, at, messageId } = end;
    const hasFailed = result === "FAILED";
    const counts = !hasFailed && result !== "REFUSED" && result !== "STOPPED";
    const failures = hasFailed ? row.failures + 1 : counts ? 0 : row.failures;
    const change: JobChange = {
      last_at: at,
      last_result: result,
      last_why: reason,
      failures,
    };
    if (messageId && !hasFailed) change.last_message_id = messageId;
    const because = reason ? ` ${reason}` : "";
    let said: string | null = null;
    if (row.state === "ON" && row.kind === "ONCE" && !row.next_at) {
      const isMissed = hasFailed || result === "REFUSED";
      change.state = isMissed ? "PAUSED" : "DONE";
      if (isMissed) {
        change.why = `It didn't work.${because}`;
        said = `It is time for “${row.title}”, and it didn't work.${because}`;
      }
    } else if (row.state === "ON" && failures >= MOST_FAILURES) {
      change.state = "PAUSED";
      change.why = `It didn't work ${MOST_FAILURES} times in a row.${because}`;
      said = `I have paused my job “${row.title}”: it didn't work ${MOST_FAILURES} times in a row.${because} An administrator can look at it in my settings, under Jobs.`;
    }
    await changeJob(await this.deps.db(), row.id, change);
    this.tell(row);
    if (said) await this.say({ ...row, ...change }, said, at);
  }

  /** Says something about a job, once, where it belongs. */
  private async say(row: BotJobRow, text: string, at: string): Promise<void> {
    if (await this.obstacleTo(row)) return;
    const bot = await botById(await this.deps.db(), row.bot_id);
    const state = await this.deps.chat(row.server_id);
    if (!bot || !state) return;
    const channel = state.channels.find((c) => c.id === row.channel_id);
    await this.deps.post({
      id: messageIdOf(row.id, at),
      serverId: row.place_id,
      channelId: row.channel_id,
      channelName: channel?.name ?? "channel",
      authorId: botMember(bot.id),
      authorName: bot.name,
      authorColor: bot.color,
      content: harmlessWhere(text, () => true),
      replyTo: null,
      files: [],
    });
  }

  // ── whether it may ──────────────────────────────────────────────────────

  /** What keeps a job from running, or null. */
  private async obstacleTo(row: BotJobRow): Promise<Obstacle | null> {
    const gone = (why: string): Obstacle => ({ about: "GONE", why });
    const { made_by: maker, server_id: serverId, place_id: placeId } = row;
    const db = await this.deps.db();
    const bot = await botById(db, row.bot_id);
    if (!bot) return gone("The bot was deleted.");
    const state = await this.deps.chat(serverId);
    if (!state) return gone("The chat was deleted.");
    const memberId = botMember(bot.id);
    const ofBot = (why: string): Obstacle => ({ about: "BOT", why });
    const ofPlace = (why: string): Obstacle => ({ about: "PLACE", why });
    const ofPerson = (why: string): Obstacle => ({ about: "PERSON", why });
    let conversation: ConversationState | null = null;
    if (placeId !== serverId) {
      conversation = await this.deps.conversation(placeId);
      if (!conversation) return gone("The conversation is gone.");
    } else if (!state.channels.some((c) => c.id === row.channel_id)) {
      return gone("The channel was deleted.");
    }
    if (bot.paused || !isMember(state, memberId)) {
      return ofBot("The bot is paused.");
    }
    if (!hasOwner(state, bot, await this.deps.isShutOut(serverId, bot.owner))) {
      return ofBot(
        "Whoever was responsible for the bot is no longer an administrator. Another administrator has to take it over.",
      );
    }
    if (!hasAi(bot)) return ofBot("The bot has no AI yet.");
    const name = nameIn(state, maker) ?? row.made_by_name;
    if (
      !isMember(state, maker) ||
      (await this.deps.isShutOut(serverId, maker))
    ) {
      return ofPerson(`${name} set it up and isn't in the chat any more.`);
    }
    if (!maySetUp(row.kind, maker, bot, state)) {
      return ofPerson(`${name} set it up and is no administrator any more.`);
    }
    if (conversation) {
      if (!conversation.participants.some(({ id }) => id === maker)) {
        return ofPerson(`${name} isn't in the conversation any more.`);
      }
      const channels = await channelsOf(db, [bot.id]);
      if (conversation.kind === "GROUP") {
        const listed = channels.find((c) => c.channel_id === placeId);
        const why = whyNotInGroup(bot, maker, conversation, listed);
        return why ? ofPlace(why) : null;
      }
      if (!mayWriteTo(bot, maker, state, channels)) {
        return ofPerson(`${name} may not write to the bot directly.`);
      }
      return (await this.deps.isBlocked(conversation, maker))
        ? ofPlace("Nothing gets through between them.")
        : null;
    }
    if (!mayAsk(bot, maker)) return ofPerson(`${name} may not ask this bot.`);
    if (!visibleChannelIds(state, maker).has(row.channel_id)) {
      return ofPerson(`${name} set it up and can't open the channel any more.`);
    }
    const listed = (await channelsOf(db, [bot.id])).find(
      (c) => c.channel_id === row.channel_id,
    );
    if (!listed || !visibleChannelIds(state, memberId).has(row.channel_id)) {
      return ofPlace("The bot isn't in this channel.");
    }
    if (!visibleChannelIds(state, bot.owner).has(row.channel_id)) {
      return ofBot(
        "Whoever is responsible for the bot can't open the channel.",
      );
    }
    if (listed.quiet) {
      return ofPlace("The bot was told to be quiet in this channel.");
    }
    return answersIn(state, memberId, listed)
      ? null
      : ofPlace("The bot only reads this channel and writes nothing there.");
  }

  // ── what is shown ───────────────────────────────────────────────────────

  /** Those of a place that its viewer sees; of a chat, in channels only. */
  async list(
    by: JobsBy,
    of: { channelId?: string | null; botId?: string | null },
    zone: string | null,
  ) {
    const visible = visibleChannelIds(by.state, by.actor);
    if (!isMember(by.state, by.actor)) return [];
    const db = await this.deps.db();
    const rows = (
      await jobsOf(db, { placeId: by.serverId, channelId: of.channelId })
    ).filter(
      (row) =>
        row.state !== "DONE" &&
        visible.has(row.channel_id) &&
        (!of.botId || row.bot_id === of.botId),
    );
    return Promise.all(rows.map((row) => this.shown(row, by.actor, zone)));
  }

  /** The place that a job belongs to, for asking who may go there. */
  async placeOf(id: string): Promise<string | null> {
    return (await jobById(await this.deps.db(), id))?.place_id ?? null;
  }

  async one(by: JobsBy, id: string, zone: string | null) {
    const row = await this.seen(by, id);
    return row && this.shown(row, by.actor, zone);
  }

  /** A job in a place, if the actor sees where. */
  private async seen(by: JobsBy, id: string): Promise<BotJobRow | null> {
    const row = await jobById(await this.deps.db(), id);
    return row?.place_id === by.serverId &&
      isMember(by.state, by.actor) &&
      visibleChannelIds(by.state, by.actor).has(row.channel_id)
      ? row
      : null;
  }

  private async shown(row: BotJobRow, actor: string, zone: string | null) {
    const now = this.deps.now();
    const db = await this.deps.db();
    const bot = await botById(db, row.bot_id);
    const chat = await this.deps.chat(row.server_id);
    const isProposed = row.state === "PROPOSED";
    const here = zone && isZone(zone) ? zone : "UTC";
    const when = isUnset(row) ? planIn(planOf(row), here) : whenIn(row);
    // It is on, and yet nothing would come of it.
    const obstacle = row.state === "ON" ? await this.obstacleTo(row) : null;
    return {
      id: row.id,
      botId: botMember(row.bot_id),
      serverId: row.place_id,
      channelId: row.channel_id,
      title: row.title,
      task: row.task,
      when,
      inWords: inWords(when, now),
      nextAt: isProposed
        ? isoOf(firstOf(planOf(row), here, now))
        : row.state === "ON" && !obstacle
          ? row.next_at
          : null,
      lastAt: row.last_at,
      lastResult: row.last_result,
      lastWhy: row.last_why,
      lastMessageId: row.last_message_id,
      state: obstacle ? ("PAUSED" as const) : row.state,
      pausedWhy: obstacle?.why ?? row.why,
      running: row.run_id !== null || row.handed_at !== null,
      madeBy: row.made_by,
      madeByName: (chat && nameIn(chat, row.made_by)) ?? row.made_by_name,
      madeAt: row.made_at,
      mayChange:
        !!bot &&
        !!chat &&
        (isProposed
          ? maySetUp(row.kind, actor, bot, chat) &&
            (row.kind !== "ONCE" || mayDecideOnce(row, actor, bot, chat))
          : row.made_by === actor || runsIt(actor, bot, chat)),
    };
  }

  // ── what people do with them ────────────────────────────────────────────

  private tell({
    place_id,
    channel_id,
  }: Pick<BotJobRow, "place_id" | "channel_id">) {
    this.deps.jobsChanged(place_id, channel_id);
  }

  /**
   * Changes a job for someone who sees it and may, one after another; and
   * shows it as it is then.
   */
  private changing(
    by: JobsBy,
    id: string,
    zone: string | null,
    task: (row: BotJobRow, bot: BotRow, chat: ServerState) => Promise<void>,
  ) {
    return this.locked(id, async () => {
      const row = await this.seen(by, id);
      const bot = row && (await botById(await this.deps.db(), row.bot_id));
      const chat = row && (await this.deps.chat(row.server_id));
      if (!row || !bot || !chat) throw noJob();
      await task(row, bot, chat);
      this.tell(row);
      const now = await jobById(await this.deps.db(), id);
      if (!now) throw noJob();
      return this.shown(now, by.actor, zone);
    });
  }

  /** Yes or no to a proposal. Once it is decided, that stays. */
  async decide(by: JobsBy, id: string, yes: boolean, zone: string) {
    return this.changing(by, id, zone, async (row, bot, chat) => {
      if (row.state !== "PROPOSED") return;
      const { actor } = by;
      const may =
        maySetUp(row.kind, actor, bot, chat) &&
        (row.kind !== "ONCE" || mayDecideOnce(row, actor, bot, chat));
      if (!may) {
        throw refused(
          row.kind === "ONCE"
            ? `Only ${row.made_by_name} or an administrator can decide this.`
            : "Only an administrator of the chat can decide this.",
          "FORBIDDEN",
        );
      }
      if (row.kind !== "ONCE" || row.made_by !== actor) by.vouch?.(chat);
      const name = nameIn(chat, actor) ?? row.made_by_name;
      const db = await this.deps.db();
      const was = { state: "PROPOSED" } as const;
      if (!yes) {
        const why = `${name} didn't want it.`;
        await changeJob(db, id, { state: "DONE", why }, was);
        return;
      }
      if (!isZone(zone)) {
        throw refused("This server doesn't know your time zone.", "INVALID");
      }
      const now = this.deps.now();
      const next = firstOf(planOf(row), zone, now);
      if (next === null) {
        throw refused("That time is over. Ask for it again.", "TOO_LATE");
      }
      const change: JobChange = {
        state: "ON",
        due: JSON.stringify(planIn(planOf(row), zone)),
        next_at: isoOf(next),
        made_by: actor,
        made_by_name: name,
        made_at: new Date(now).toISOString(),
      };
      await this.assertCanStand({ ...row, ...change });
      await this.withRoom(row, async () => {
        await changeJob(db, id, change, was);
      });
    });
  }

  /** From the settings: a new job, or another task, time or place for one. */
  async save(by: JobsBy, input: JobInput) {
    const { state, actor, serverId } = by;
    const now = this.deps.now();
    const db = await this.deps.db();
    const bot = await botById(db, input.botId);
    if (bot?.server_id !== serverId) {
      throw refused("This chat has no such bot any more.", "BOT_NOT_FOUND");
    }
    if (!runsIt(actor, bot, state)) {
      throw refused("Only an administrator can set up jobs here.", "FORBIDDEN");
    }
    const title = line(input.title);
    const task = input.task.trim();
    if (!title || title.length > MAX_JOB_TITLE) {
      throw refused(
        `Give the job a name of at most ${MAX_JOB_TITLE} characters.`,
        "INVALID",
      );
    }
    if (!task || task.length > MAX_JOB_TASK) {
      throw refused(
        `Say what to do, in at most ${MAX_JOB_TASK.toLocaleString("en")} characters.`,
        "INVALID",
      );
    }
    const when = whenOf(() => checkedWhen(input.when, now));
    if (!visibleChannelIds(state, actor).has(input.channelId)) {
      throw refused("There is no such channel any more.", "NO_CHANNEL");
    }
    const set = {
      channel_id: input.channelId,
      title,
      task,
      kind: when.kind,
      due: JSON.stringify(when),
      next_at: isoOf(nextAfter(when, now)),
      // It acts for whoever said last what it does.
      made_by: actor,
      made_by_name: nameIn(state, actor) ?? "",
    } satisfies JobChange;
    if (input.id) {
      const { id } = input;
      return this.changing(by, id, null, async (row) => {
        if (row.bot_id !== bot.id || !(stands(row) || row.state === "DONE")) {
          throw noJob();
        }
        await this.assertCanStand({ ...row, ...set });
        // Paused by a person, it stays so. By itself, this may be the cure.
        const byHand = row.state === "PAUSED" && row.why?.endsWith(BY_HAND);
        const cure = byHand ? {} : ({ state: "ON", why: null } as const);
        await changeJob(db, id, { ...set, ...cure, failures: 0 });
        // Where it was, it has to go from the list, too.
        this.tell(row);
        this.tell({ ...row, ...set });
      });
    }
    const row: BotJobRow = {
      ...NEW,
      ...set,
      id: generateId(),
      bot_id: bot.id,
      server_id: serverId,
      place_id: serverId,
      state: "ON",
      made_at: new Date(now).toISOString(),
    };
    await this.assertCanStand(row);
    await this.withRoom(row, () => addJob(db, row));
    this.tell(row);
    return this.shown(row, actor, null);
  }

  /** Whoever isn't fit to answer for a job doesn't get one. */
  private async assertCanStand(row: BotJobRow): Promise<void> {
    const obstacle = await this.obstacleTo(row);
    // What is wrong with the bot can be put right later; the job waits.
    if (!obstacle || obstacle.about === "BOT") return;
    throw refused(obstacle.why, "FORBIDDEN");
  }

  /** Adds one, if there may be another. */
  private withRoom(row: BotJobRow, add: () => Promise<void>): Promise<void> {
    return this.deps.lock(`bot-jobs:${row.server_id}`, async () => {
      const all = await jobsOf(await this.deps.db(), {
        serverId: row.server_id,
      });
      const standing = all.filter((one) => stands(one) && one.id !== row.id);
      const ofBot = standing.filter((one) => one.bot_id === row.bot_id);
      if (ofBot.length >= MOST_JOBS_A_BOT) {
        throw refused(
          `A bot has at most ${MOST_JOBS_A_BOT} jobs. Delete one first.`,
          "TOO_MANY_JOBS",
        );
      }
      if (standing.length >= MOST_JOBS_A_CHAT) {
        throw refused(
          `A chat has at most ${MOST_JOBS_A_CHAT} jobs. Delete one first.`,
          "TOO_MANY_JOBS",
        );
      }
      await add();
    });
  }

  async pause(by: JobsBy, id: string, paused: boolean) {
    return this.changing(by, id, null, async (row, bot, chat) => {
      const { actor } = by;
      assertMayChange(row, by, bot, chat);
      const db = await this.deps.db();
      const name = nameIn(chat, actor) ?? "Someone";
      if (paused) {
        if (row.state !== "ON") return;
        await changeJob(db, id, { state: "PAUSED", why: `${name}${BY_HAND}` });
        return;
      }
      if (!stands(row)) return;
      const now = this.deps.now();
      const next = nextAfter(whenIn(row), now);
      if (next === null) throw refused(OVER, "TOO_LATE");
      const again = {
        state: "ON",
        why: null,
        failures: 0,
        next_at: isoOf(next),
      } satisfies JobChange;
      const obstacle = await this.obstacleTo(row);
      // Whoever has it go on answers for it, if the one before no longer can.
      const taken =
        obstacle?.about === "PERSON"
          ? { ...again, made_by: actor, made_by_name: name }
          : again;
      await this.assertCanStand({ ...row, ...taken });
      if (obstacle?.about === "BOT") throw refused(obstacle.why, "BOT_AWAY");
      await changeJob(db, id, taken);
    });
  }

  /** Does it now, as well as when it is due. */
  async runNow(by: JobsBy, id: string) {
    return this.changing(by, id, null, async (row, bot, chat) => {
      assertMayChange(row, by, bot, chat);
      if (!stands(row)) throw noJob();
      if (row.run_id || row.handed_at) {
        throw refused("It is at it already.", "RUNNING");
      }
      if (bot.computer_id && !mayAsk(bot, by.actor)) {
        throw refused(
          `This bot thinks on ${nameIn(chat, bot.owner) ?? bot.owner_name}'s computer, and you may not ask it.`,
          "FORBIDDEN",
        );
      }
      const obstacle = await this.obstacleTo(row);
      if (obstacle) throw refused(obstacle.why, "FORBIDDEN");
      const at = new Date(this.deps.now()).toISOString();
      const mine = await changeJob(
        await this.deps.db(),
        id,
        { handed_for: at, handed_at: at },
        { handed_at: null, run_id: null },
      );
      if (!mine) throw refused("It is at it already.", "RUNNING");
      const reason = await this.hand(row, at);
      if (reason) throw refused(reason, "REFUSED");
    });
  }

  async remove(by: JobsBy, id: string): Promise<boolean> {
    return this.locked(id, async () => {
      const row = await this.seen(by, id);
      if (!row) return false;
      const bot = await botById(await this.deps.db(), row.bot_id);
      const chat = await this.deps.chat(row.server_id);
      if (bot && chat) assertMayChange(row, by, bot, chat);
      await this.drop(row);
      if (row.run_id && chat) {
        const { place_id: placeId, run_id: runId } = row;
        await this.engine.stopRun(placeId, chat, by.actor, runId);
      }
      return true;
    });
  }

  private async drop(row: BotJobRow): Promise<void> {
    await dropJob(await this.deps.db(), row.id);
    this.tell(row);
  }

  // ── what a bot proposes ─────────────────────────────────────────────────

  /** What stands or waits for a yes where a bot is asked. */
  async known(botId: string, placeId: string, channelId: string) {
    const now = this.deps.now();
    const rows = await jobsOf(await this.deps.db(), { placeId, channelId });
    return rows.flatMap((row): KnownJob[] => {
      if (row.bot_id !== botId || row.state === "DONE") return [];
      const isProposed = row.state === "PROPOSED";
      const when = isProposed ? planOf(row) : whenIn(row);
      return [
        {
          id: row.id,
          title: row.title,
          task: row.task,
          stands: isProposed
            ? null
            : { words: inWords(whenIn(row), now), by: row.made_by_name },
          sameTime: timeKey(when),
        },
      ];
    });
  }

  async mayRepeat(bot: BotRow, askerId: string): Promise<boolean> {
    const chat = await this.deps.chat(bot.server_id);
    return !!chat && runsIt(askerId, bot, chat);
  }

  /** Keeps what goes out as cards with a message, until somebody decides. */
  async propose(
    proposals: readonly Proposal[],
    of: {
      bot: BotRow;
      placeId: string;
      channelId: string;
      messageId: string;
      asker: { id: string; name: string };
    },
  ): Promise<void> {
    const db = await this.deps.db();
    for (const { id, title, task, plan } of proposals) {
      const row: BotJobRow = {
        ...NEW,
        id,
        bot_id: of.bot.id,
        server_id: of.bot.server_id,
        place_id: of.placeId,
        channel_id: of.channelId,
        title,
        task,
        kind: plan.kind,
        due: JSON.stringify(plan),
        state: "PROPOSED",
        made_by: of.asker.id,
        made_by_name: of.asker.name,
        made_at: new Date(this.deps.now()).toISOString(),
        message_id: of.messageId,
      };
      // Said once more with another time: only the newest can be set up.
      for (const other of await jobsOf(db, {
        placeId: of.placeId,
        channelId: of.channelId,
      })) {
        if (other.id === id || other.bot_id !== row.bot_id) continue;
        if (other.title.toLowerCase() !== title.toLowerCase()) continue;
        const why = "There is a newer proposal.";
        const was = { state: "PROPOSED" } as const;
        await changeJob(db, other.id, { state: "DONE", why }, was);
      }
      await addJob(db, row);
      this.tell(row);
    }
  }

  // ── tidying up ──────────────────────────────────────────────────────────

  async tidy(): Promise<void> {
    const db = await this.deps.db();
    const now = this.deps.now();
    await forgetOldJobs(db, {
      proposed: later(now, KEEP_PROPOSED_MS),
      done: later(now, KEEP_DONE_MS),
    });
    // A channel that is gone takes its jobs along.
    for (const row of await jobsOf(db, {})) {
      const obstacle = await this.obstacleTo(row);
      if (obstacle?.about === "GONE") await dropJob(db, row.id);
    }
  }
}

const BY_HAND = " paused it.";

const NEW = {
  why: null,
  message_id: null,
  next_at: null,
  handed_for: null,
  handed_at: null,
  run_id: null,
  last_at: null,
  last_result: null,
  last_why: null,
  last_message_id: null,
  failures: 0,
} as const;

/** The chat's administrators, and whoever is responsible for the bot. */
const runsIt = (userId: string, bot: BotRow, chat: ServerState) =>
  !isBotMember(userId) &&
  isMember(chat, userId) &&
  (can(chat, userId, "ADMINISTRATOR") || bot.owner === userId);

/** What repeats costs again and again: that isn't for everyone to set up. */
const maySetUp = (
  kind: BotJobRow["kind"],
  userId: string,
  bot: BotRow,
  chat: ServerState,
) => (kind === "ONCE" ? isMember(chat, userId) : runsIt(userId, bot, chat));

/** What comes once is for whoever asked for it, too. */
const mayDecideOnce = (
  row: BotJobRow,
  userId: string,
  bot: BotRow,
  chat: ServerState,
) => row.made_by === userId || runsIt(userId, bot, chat);

function assertMayChange(
  row: BotJobRow,
  { actor, vouch }: JobsBy,
  bot: BotRow,
  chat: ServerState,
): void {
  const isTheirs = row.made_by === actor;
  if (isTheirs || runsIt(actor, bot, chat)) {
    // A guest can take back what a guest could ask for.
    if (!isTheirs || row.kind !== "ONCE") vouch?.(chat);
    return;
  }
  throw refused(
    `Only ${row.made_by_name} or an administrator can do that.`,
    "FORBIDDEN",
  );
}
