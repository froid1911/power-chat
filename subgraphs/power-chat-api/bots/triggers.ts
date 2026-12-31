/**
 * What a bot does when an incoming webhook writes.
 *
 * An administrator sets each one up, and it acts for them, as a standing job
 * does. But whoever starts it is a stranger: so it also stands still once the
 * webhook isn't the one that an administrator said yes to, and its answers are
 * made and shown by the rules of held-turn.ts and held-answer.ts. events/
 * writes down what comes in and gathers it; the engine does the work; this
 * says for whom, how often, for how much money, and what became of it.
 */
import { generateId } from "document-model";
import {
  type Batch,
  type Follower,
  type Takes,
  TOO_OLD_MS,
} from "../events/gathering.js";
import { can, isMember, type ServerState } from "../permissions.js";
import { isWebhookAuthor, webhookIdOf } from "../webhook-author.js";
import { harmlessWhere } from "../webhook-mentions.js";
import type { HookChange, HookFacts } from "../webhooks.js";
import { botMember } from "./author.js";
import { type BotDeps, reasonOf } from "./deps.js";
import { line, listIn, refused } from "./input.js";
import { MAX_JOB_TASK, MAX_JOB_TITLE } from "./jobs-tool.js";
import type { EventEnd, EventWork } from "./kinds.js";
import type { ReadMessage } from "./message.js";
import { type Obstacle, obstacleFor } from "./obstacles.js";
import {
  botById,
  type BotRunRow,
  costsOf,
  inDollars,
  inMicro,
  periodOf,
  runById,
} from "./store.js";
import { digest } from "./tasks.js";
import {
  addTrigger,
  type BotTriggerRow,
  changeTrigger,
  dropTrigger,
  type TriggerChange,
  triggerById,
  triggersOf,
} from "./triggers-store.js";

/** Its listeners' names begin with this, in events/. */
export const TRIGGERS = "trigger";
export const RUNS_AN_HOUR = 6;
export const MOST_TRIGGERS_A_BOT = 10;
export const MOST_TRIGGERS_A_CHAT = 20;
const MOST_FAILURES = 3;
const LEAST_A_DAY = 0.1;
const MOST_A_DAY = 100;

const PARTS: Record<HookChange, string> = {
  ADDRESS: "address",
  CHANNEL: "channel",
  SIGNATURE: "signature",
  OWNER: "owner",
};

/** Who does something with a trigger: an administrator of its chat. */
export type TriggersBy = {
  serverId: string;
  state: ServerState;
  actor: string;
  /** Whether a sign-in proves who they are. */
  proved: boolean;
};

export type TriggerInput = {
  id?: string | null;
  botId: string;
  webhookId: string;
  title: string;
  task: string;
  dailyLimitUsd: number;
};

export type TriggersEngine = {
  /** Why it could begin with nothing right now, though that will pass. */
  whyNotNow(botId: string): Promise<string | null>;
  startEvent(
    work: EventWork,
  ): Promise<"STARTED" | "LATER" | { refused: string }>;
  stopRun(
    placeId: string,
    state: ServerState,
    userId: string,
    runId: string,
  ): Promise<boolean | null>;
};

/** What a run by strangers is about, as it is right now. */
export type EventNow = {
  title: string;
  task: string;
  messages: ReadMessage[];
  /** How many came more than an hour before, and are left out. */
  leftOut: number;
  /** What it may still cost today, in millionths of a dollar. */
  left: number;
};

type Seals = Partial<HookFacts["seals"]>;

const noTrigger = () =>
  refused("The bot doesn't do this any more.", "TRIGGER_NOT_FOUND");
const nameIn = (state: ServerState, id: string) =>
  state.members.find((m) => m.id === id)?.name;
const sealsIn = (row: BotTriggerRow) => JSON.parse(row.seals) as Seals;
const isPart = (part: string): part is HookChange => Object.hasOwn(PARTS, part);

/** What of a webhook isn't as it was when somebody last said yes to it. */
const changedOf = (row: BotTriggerRow, facts: HookFacts): HookChange[] => {
  const before = sealsIn(row);
  const noted = listIn(row.changed);
  return Object.keys(PARTS)
    .filter(isPart)
    .filter(
      (part) => noted.includes(part) || before[part] !== facts.seals[part],
    );
};

/** "another address, another channel and another owner" */
function inWords(parts: readonly HookChange[]): string {
  const said = parts.map((part) => `another ${PARTS[part]}`);
  const last = said.pop() ?? "";
  return said.length > 0 ? `${said.join(", ")} and ${last}` : last;
}

export class Triggers implements Follower {
  /** What goes on beside the callers, for a clean end. */
  private readonly tasks = new Set<Promise<void>>();

  constructor(
    private readonly deps: BotDeps,
    private readonly engine: TriggersEngine,
  ) {}

  /** Looks at what ended without anyone being told. */
  start(): void {
    this.aside("looking at what webhooks had started", async () => {
      for (const { id } of await triggersOf(await this.deps.db())) {
        await this.tended(id);
      }
    });
  }

  /** When nothing goes on any more. */
  async settled(): Promise<void> {
    while (this.tasks.size > 0) await Promise.allSettled([...this.tasks]);
  }

  private aside(what: string, task: () => Promise<void>): void {
    const run: Promise<void> = task()
      .catch((error: unknown) =>
        this.deps.warn(`${what} failed: ${reasonOf(error)}`),
      )
      .finally(() => this.tasks.delete(run));
    this.tasks.add(run);
  }

  private locked<T>(id: string, task: () => Promise<T>): Promise<T> {
    return this.deps.lock(`bot-trigger:${id}`, task);
  }

  // ── for events/ ─────────────────────────────────────────────────────────

  /** Which of them a webhook's message is for. */
  async listenersTo({
    authorId,
    serverId,
  }: {
    authorId: string;
    serverId: string;
  }): Promise<string[]> {
    if (!isWebhookAuthor(authorId) || !this.deps.provesPeople()) return [];
    const webhookId = webhookIdOf(authorId);
    const rows = await triggersOf(await this.deps.db(), { webhookId });
    return rows
      .filter(
        (row) =>
          row.server_id === serverId &&
          row.state === "ON" &&
          listIn(row.changed).length === 0,
      )
      .map(({ id }) => id);
  }

  async takes(id: string): Promise<Takes> {
    // Nothing is known of any then, and so nothing is let go of.
    if (!this.deps.hasWebhooks()) return { now: "LATER" };
    return this.locked(id, async () => {
      const row = await this.settle(id);
      // What stands still lets go of what waits: whoever has it go on begins
      // with what comes after that.
      if (!row || (await this.obstacleTo(row))) return { now: "NEVER" };
      const waits =
        row.run_id !== null ||
        (await this.spentToday(id)) >= row.daily_limit ||
        (await this.engine.whyNotNow(row.bot_id)) !== null;
      return waits ? { now: "LATER" } : { now: "YES", anHour: RUNS_AN_HOUR };
    });
  }

  async follow(batch: Batch): Promise<"DONE" | "LATER"> {
    return this.locked(batch.listener, async () => {
      const db = await this.deps.db();
      const row = await triggerById(db, batch.listener);
      const { outcomeId: runId } = batch;
      // Let go of while this waited for its turn.
      const isThere = await this.deps.events().listenerOf(TRIGGERS, batch.id);
      if (isThere === null) return "DONE";
      // It had begun before the server stopped.
      if (!row || row.run_id === runId || row.last_run_id === runId) {
        return "DONE";
      }
      const now = this.deps.now();
      const at = new Date(now).toISOString();
      const refuse = async (reason: string) => {
        await this.note(row, { result: "REFUSED", reason, at, runId });
        return "DONE" as const;
      };
      const obstacle = await this.obstacleTo(row);
      if (obstacle) return refuse(obstacle.why);
      const isLate = now - Date.parse(batch.at) >= TOO_OLD_MS;
      if (isLate && !(await runById(db, runId))) {
        return refuse("Power Chat was off, and it is too late now.");
      }
      const started = await this.engine.startEvent({
        runId,
        batchId: batch.id,
        botId: row.bot_id,
        serverId: row.server_id,
        channelId: row.channel_id,
        askerId: row.made_by,
        askerName: row.made_by_name,
      });
      if (started === "LATER") return "LATER";
      if (started !== "STARTED") return refuse(started.refused);
      await changeTrigger(db, row.id, { run_id: runId });
      this.deps.changed(row.server_id);
      return "DONE";
    });
  }

  // ── for the engine ──────────────────────────────────────────────────────

  /**
   * What a run is about, asked at every start and once more before anything
   * is posted; or why nothing may come of it.
   */
  async workOf(run: BotRunRow): Promise<EventNow | { why: string }> {
    const batch = run.batch_id
      ? await this.deps.events().batch(TRIGGERS, run.batch_id)
      : null;
    const row =
      batch && (await triggerById(await this.deps.db(), batch.listener));
    if (
      !row ||
      batch.outcomeId !== run.id ||
      row.bot_id !== run.bot_id ||
      row.made_by !== run.asker_id
    ) {
      return { why: "What had started it isn't there any more." };
    }
    const obstacle = await this.obstacleTo(row);
    if (obstacle) return { why: obstacle.why };
    // Some can have come just before another webhook was chosen.
    const ofHook = batch.messages.filter(
      ({ authorId }) => webhookIdOf(authorId) === row.webhook_id,
    );
    if (ofHook.length === 0 && batch.messages.length > 0) {
      return { why: "Another webhook was chosen meanwhile." };
    }
    const messages = ofHook.filter(
      (one) =>
        one.serverId === row.server_id &&
        one.channelId === row.channel_id &&
        one.channelId === run.channel_id,
    );
    if (messages.length === 0) return { why: "What came in was deleted." };
    const left = row.daily_limit - (await this.spentToday(row.id));
    const { title, task } = row;
    return { title, task, messages, leftOut: batch.leftOut, left };
  }

  /** The engine is done with one. */
  ended({ batchId, ...end }: EventEnd): void {
    this.aside("noting what became of an event", async () => {
      const id = await this.deps.events().listenerOf(TRIGGERS, batchId);
      if (id === null) return;
      await this.locked(id, async () => {
        const row = await triggerById(await this.deps.db(), id);
        if (row?.run_id === end.runId) await this.note(row, end);
      });
    });
  }

  private tended(id: string): Promise<BotTriggerRow | undefined> {
    return this.locked(id, () => this.settle(id));
  }

  /** A trigger, with the end of its run noted if that was lost. */
  private async settle(id: string): Promise<BotTriggerRow | undefined> {
    const db = await this.deps.db();
    const row = await triggerById(db, id);
    if (!row?.run_id) return row;
    const run = await runById(db, row.run_id);
    if (run && !run.ended_at) return row;
    await this.note(row, {
      runId: row.run_id,
      result: run?.result ?? "STOPPED",
      reason: run?.reason ?? null,
      messageId: run?.message_id ?? null,
      at: run?.ended_at ?? new Date(this.deps.now()).toISOString(),
    });
    return triggerById(db, id);
  }

  private async note(
    row: BotTriggerRow,
    end: Omit<EventEnd, "batchId" | "messageId"> & {
      messageId?: string | null;
    },
  ): Promise<void> {
    const { result, reason, at, messageId, runId } = end;
    const hasFailed = result === "FAILED";
    const counts = !hasFailed && result !== "REFUSED" && result !== "STOPPED";
    const failures = hasFailed ? row.failures + 1 : counts ? 0 : row.failures;
    const change: TriggerChange = {
      run_id: null,
      last_run_id: runId,
      last_at: at,
      last_result: result,
      last_why: reason,
      failures,
    };
    if (messageId && !hasFailed) change.last_message_id = messageId;
    const isTooMuch = row.state === "ON" && failures >= MOST_FAILURES;
    if (isTooMuch) {
      change.state = "PAUSED";
      change.why = `It didn't work ${MOST_FAILURES} times in a row.${reason ? ` ${reason}` : ""}`;
    }
    await changeTrigger(await this.deps.db(), row.id, change);
    this.deps.changed(row.server_id);
    if (isTooMuch) await this.sayPaused(row, at);
  }

  /** Says in the channel that nothing comes of it any more, once. */
  private async sayPaused(row: BotTriggerRow, at: string): Promise<void> {
    if (await this.obstacleTo(row)) return;
    const bot = await botById(await this.deps.db(), row.bot_id);
    const state = await this.deps.chat(row.server_id);
    const channel = state?.channels.find((c) => c.id === row.channel_id);
    if (!bot || !channel) return;
    const text = `I have paused “${row.title}”: it didn't work ${MOST_FAILURES} times in a row. An administrator can look at it in my settings, under Jobs.`;
    await this.deps.post({
      id: `bot-${digest("trigger", row.id, at)}`,
      serverId: row.server_id,
      channelId: row.channel_id,
      channelName: channel.name,
      authorId: botMember(bot.id),
      authorName: bot.name,
      authorColor: bot.color,
      content: harmlessWhere(text, () => true),
      replyTo: null,
      files: [],
    });
  }

  private async spentToday(id: string): Promise<number> {
    const since = Date.parse(periodOf(this.deps.now()).day);
    const lately = await this.deps.events().lately(TRIGGERS, id, since);
    const ids = lately.map(({ outcomeId }) => outcomeId);
    const costs = await costsOf(await this.deps.db(), ids);
    return [...costs.values()].reduce((sum, cost) => sum + cost, 0);
  }

  // ── whether it may ──────────────────────────────────────────────────────

  /** What keeps it from starting anything, or null. */
  private async obstacleTo(row: BotTriggerRow): Promise<Obstacle | null> {
    if (row.state === "PAUSED") {
      return { about: "SOURCE", why: row.why ?? "It is paused." };
    }
    return this.obstacleOf(row);
  }

  private async obstacleOf(row: BotTriggerRow): Promise<Obstacle | null> {
    const ofSource = (why: string): Obstacle => ({ about: "SOURCE", why });
    if (!this.deps.hasWebhooks()) return ofSource(NO_WEBHOOKS);
    if (!this.deps.provesPeople()) {
      return ofSource(
        "Your workspace doesn't check who is writing, so nothing from outside starts a bot here.",
      );
    }
    const facts = await this.deps.hook(row.webhook_id);
    const obstacle = await obstacleFor(
      this.deps,
      { ...row, place_id: row.server_id },
      (_, chat) => can(chat, row.made_by, "ADMINISTRATOR"),
    );
    if (obstacle && obstacle.about !== "PLACE") return obstacle;
    if (facts?.serverId !== row.server_id) {
      return ofSource("The webhook was deleted. Choose another one.");
    }
    const changed = changedOf(row, facts);
    if (changed.length > 0) {
      return ofSource(
        `The webhook has ${inWords(changed)} since ${row.made_by_name} looked at it last. Let it go on if that is right.`,
      );
    }
    if (obstacle) return obstacle;
    switch (facts.standing) {
      case "ON":
        return null;
      case "PAUSED":
        return ofSource("The webhook is paused.");
      case "MAKER_GONE":
        return ofSource(
          "Whoever is responsible for the webhook is no longer an administrator, or can't open the chat any more.",
        );
      case "CHANNEL_GONE":
        return ofSource("The webhook's channel was deleted.");
    }
  }

  /** Told before a webhook changes: from here on it starts nothing. */
  async hookChanging(webhookId: string, what: HookChange): Promise<void> {
    const db = await this.deps.db();
    for (const { id } of await triggersOf(db, { webhookId })) {
      await this.locked(id, async () => {
        const row = await triggerById(db, id);
        const changed = row && listIn(row.changed);
        if (!changed || changed.includes(what)) return;
        const all = JSON.stringify([...changed, what]);
        await changeTrigger(db, id, { changed: all });
        this.deps.changed(row.server_id);
      });
    }
  }

  // ── what administrators do with them ────────────────────────────────────

  /** Whether they are offered: only where people are known. */
  get isOffered(): boolean {
    return this.deps.provesPeople() && this.deps.hasWebhooks();
  }

  async list({ serverId }: Pick<TriggersBy, "serverId">, botId: string | null) {
    const rows = await triggersOf(await this.deps.db(), { serverId });
    const shown: Array<Awaited<ReturnType<Triggers["shown"]>>> = [];
    for (const { id, bot_id } of rows) {
      if (botId !== null && bot_id !== botId) continue;
      const row = await this.tended(id);
      if (row) shown.push(await this.shown(row));
    }
    return shown;
  }

  private async shown(row: BotTriggerRow) {
    const chat = await this.deps.chat(row.server_id);
    const facts = this.deps.hasWebhooks()
      ? await this.deps.hook(row.webhook_id)
      : null;
    const obstacle = await this.obstacleTo(row);
    return {
      id: row.id,
      botId: botMember(row.bot_id),
      serverId: row.server_id,
      webhookId: row.webhook_id,
      webhookName: facts?.name ?? null,
      channelId: row.channel_id,
      title: row.title,
      task: row.task,
      dailyLimitUsd: inDollars(row.daily_limit),
      spentTodayUsd: inDollars(await this.spentToday(row.id)),
      runsAnHour: RUNS_AN_HOUR,
      state: obstacle ? ("PAUSED" as const) : ("ON" as const),
      pausedWhy: obstacle?.why ?? null,
      /** The channel that it would write to once somebody says yes. */
      movesTo:
        facts && facts.channelId !== row.channel_id ? facts.channelId : null,
      running: row.run_id !== null,
      lastAt: row.last_at,
      lastResult: row.last_result,
      lastWhy: row.last_why,
      lastMessageId: row.last_message_id,
      madeBy: row.made_by,
      madeByName: (chat && nameIn(chat, row.made_by)) ?? row.made_by_name,
      madeAt: row.made_at,
    };
  }

  /** Strangers will start this: it is known for sure who said yes to it. */
  private assertProved({ proved }: TriggersBy): void {
    if (!this.deps.provesPeople()) {
      throw refused(
        "Your workspace doesn't check who is writing, so nothing from outside starts a bot here.",
        "NEEDS_SIGN_IN",
      );
    }
    if (proved) return;
    throw refused("Sign in with Renown for this.", "SIGN_IN_REQUIRED");
  }

  private assertKeeper({ state, actor }: TriggersBy): void {
    if (isMember(state, actor) && can(state, actor, "ADMINISTRATOR")) return;
    throw refused("Only an administrator can set this up.", "FORBIDDEN");
  }

  /** Whoever says yes to a webhook, as it is now, answers for it. */
  private async saidYes(
    by: TriggersBy,
    webhookId: string,
  ): Promise<
    Pick<
      BotTriggerRow,
      | "webhook_id"
      | "channel_id"
      | "seals"
      | "changed"
      | "made_by"
      | "made_by_name"
    >
  > {
    this.assertProved(by);
    this.assertKeeper(by);
    if (!this.deps.hasWebhooks()) {
      throw refused(NO_WEBHOOKS, "WEBHOOKS_OFF");
    }
    const facts = await this.deps.hook(webhookId);
    if (facts?.serverId !== by.serverId) {
      throw refused("There is no such webhook any more.", "WEBHOOK_NOT_FOUND");
    }
    return {
      webhook_id: facts.id,
      channel_id: facts.channelId,
      seals: JSON.stringify(facts.seals),
      changed: "[]",
      made_by: by.actor,
      made_by_name: nameIn(by.state, by.actor) ?? "",
    };
  }

  /** Whoever isn't fit to answer for it doesn't get one. */
  private async assertCanStand(row: BotTriggerRow): Promise<void> {
    const obstacle = await this.obstacleOf(row);
    // What is wrong with the bot or the webhook can be put right later.
    if (!obstacle || /^(?:BOT|SOURCE)$/.test(obstacle.about)) return;
    throw refused(obstacle.why, "FORBIDDEN");
  }

  async save(by: TriggersBy, input: TriggerInput) {
    const db = await this.deps.db();
    const bot = await botById(db, input.botId);
    if (bot?.server_id !== by.serverId) {
      throw refused("This chat has no such bot any more.", "BOT_NOT_FOUND");
    }
    const title = line(input.title);
    const task = input.task.trim();
    if (!title || title.length > MAX_JOB_TITLE) {
      throw refused(
        `Give it a name of at most ${MAX_JOB_TITLE} characters.`,
        "INVALID",
      );
    }
    if (!task || task.length > MAX_JOB_TASK) {
      throw refused(
        `Say what to do, in at most ${MAX_JOB_TASK.toLocaleString("en")} characters.`,
        "INVALID",
      );
    }
    const { dailyLimitUsd: dollars } = input;
    if (!(dollars >= LEAST_A_DAY && dollars <= MOST_A_DAY)) {
      throw refused(
        `It may cost between $0.10 and $${MOST_A_DAY} a day.`,
        "INVALID_LIMIT",
      );
    }
    const set = { title, task, daily_limit: inMicro(dollars) };
    if (input.id) {
      return this.changing(by, input.id, async (row) => {
        if (row.bot_id !== bot.id) throw noTrigger();
        const yes = await this.saidYes(by, input.webhookId);
        await this.assertCanStand({ ...row, ...set, ...yes });
        await this.letGo(by, row);
        // Paused by a person, it stays so. By itself, this may be the cure.
        const byHand = row.state === "PAUSED" && row.why?.endsWith(BY_HAND);
        const cure = byHand ? {} : ({ state: "ON", why: null } as const);
        const change = { ...set, ...yes, ...cure, failures: 0 };
        await changeTrigger(db, row.id, change);
      });
    }
    const row: BotTriggerRow = {
      ...set,
      ...(await this.saidYes(by, input.webhookId)),
      id: generateId(),
      bot_id: bot.id,
      server_id: by.serverId,
      state: "ON",
      why: null,
      made_at: new Date(this.deps.now()).toISOString(),
      run_id: null,
      last_run_id: null,
      last_at: null,
      last_result: null,
      last_why: null,
      last_message_id: null,
      failures: 0,
    };
    await this.assertCanStand(row);
    await this.deps.lock(`bot-triggers:${by.serverId}`, async () => {
      const all = await triggersOf(db, { serverId: by.serverId });
      const ofBot = all.filter((one) => one.bot_id === bot.id).length;
      if (ofBot >= MOST_TRIGGERS_A_BOT || all.length >= MOST_TRIGGERS_A_CHAT) {
        throw refused(
          ofBot >= MOST_TRIGGERS_A_BOT
            ? `A bot does this for at most ${MOST_TRIGGERS_A_BOT} webhooks. Delete one first.`
            : `A chat has at most ${MOST_TRIGGERS_A_CHAT} of these. Delete one first.`,
          "TOO_MANY_TRIGGERS",
        );
      }
      await addTrigger(db, row);
    });
    this.deps.changed(by.serverId);
    return this.shown(row);
  }

  /** What came in before is nothing for what is set now, also once begun. */
  private async letGo(
    { serverId, state, actor }: TriggersBy,
    { id, run_id: runId }: BotTriggerRow,
  ): Promise<void> {
    await this.deps.events().drop(TRIGGERS, id);
    if (runId) await this.engine.stopRun(serverId, state, actor, runId);
  }

  private async changing(
    by: TriggersBy,
    id: string,
    task: (row: BotTriggerRow) => Promise<void>,
  ) {
    return this.locked(id, async () => {
      const db = await this.deps.db();
      const row = await triggerById(db, id);
      if (row?.server_id !== by.serverId) throw noTrigger();
      await task(row);
      this.deps.changed(row.server_id);
      const now = await triggerById(db, id);
      if (!now) throw noTrigger();
      return this.shown(now);
    });
  }

  /** Whoever has it go on says yes to the webhook as it is now. */
  async pause(by: TriggersBy, id: string, paused: boolean) {
    return this.changing(by, id, async (row) => {
      this.assertKeeper(by);
      const db = await this.deps.db();
      if (paused) {
        if (row.state === "PAUSED") return;
        const why = `${nameIn(by.state, by.actor) ?? "Someone"}${BY_HAND}`;
        await changeTrigger(db, id, { state: "PAUSED", why });
        await this.letGo(by, row);
        return;
      }
      const again = {
        ...(await this.saidYes(by, row.webhook_id)),
        state: "ON",
        why: null,
        failures: 0,
      } as const;
      const obstacle = await this.obstacleOf({ ...row, ...again });
      if (obstacle) throw refused(obstacle.why, "CANT_GO_ON");
      await this.letGo(by, row);
      await changeTrigger(db, id, again);
    });
  }

  async remove(by: TriggersBy, id: string): Promise<boolean> {
    this.assertKeeper(by);
    return this.locked(id, async () => {
      const row = await triggerById(await this.deps.db(), id);
      if (row?.server_id !== by.serverId) return false;
      await this.drop(row);
      if (row.run_id) {
        const { serverId, state, actor } = by;
        await this.engine.stopRun(serverId, state, actor, row.run_id);
      }
      return true;
    });
  }

  private async drop({ id, server_id }: BotTriggerRow): Promise<void> {
    await dropTrigger(await this.deps.db(), id);
    await this.deps.events().forget(TRIGGERS, id);
    this.deps.changed(server_id);
  }

  /** One whose bot or chat is gone goes, too. A channel can be chosen anew. */
  async tidy(): Promise<void> {
    const db = await this.deps.db();
    for (const row of await triggersOf(db)) {
      const isGone =
        !(await botById(db, row.bot_id)) ||
        (await this.deps.isGone(row.server_id));
      if (isGone) await this.locked(row.id, () => this.drop(row));
    }
  }
}

const NO_WEBHOOKS = "Webhooks aren't available here yet.";
const BY_HAND = " paused it.";
