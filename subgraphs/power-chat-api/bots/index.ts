/**
 * Bots: members of a chat that are an AI. Administrators make them, give them
 * a key and a model, and say where they read and who may ask them; engine.ts
 * has them answer.
 *
 * A bot works for its owner, an administrator, and only as long as they are
 * one. Its settings are for the chat's administrators, what every member may
 * know is its face, and its key is for nobody: it goes in, and is only ever
 * opened to ask the AI.
 */
import { nameKey } from "../../../document-models/chat-server/v2/names.js";
import { meansThem } from "../../../editors/power-chat/lib/mentions.js";
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { generateId } from "document-model";
import type { HookChange } from "../webhooks.js";
import type { Named } from "./text.js";
import type { BotModel, BotProvider, KeyProvider } from "../bot-ai/types.js";
import { Computers, type Lent } from "../computers/index.js";
import { onceEach } from "../core/once.js";
import { modelsOf } from "../computers/offers.js";
import { ownersOnly, widens } from "../computers/rules.js";
import {
  type ConversationState,
  MAX_IN_CONVERSATION,
} from "../conversations.js";
import {
  atLeast,
  can,
  channelLevel,
  isMember,
  type ServerState,
  visibleChannelIds,
} from "../permissions.js";
import { AppSettings } from "./app-settings.js";
import { botIdOf, botMember, isBotMember } from "./author.js";
import { type BotDeps, type Keys, reasonOf } from "./deps.js";
import type { ChangeMode } from "./change-modes.js";
import { Changes } from "./changes.js";
import { Jobs } from "./jobs.js";
import { Triggers } from "./triggers.js";
import { BOT_MESSAGE, Engine, type TrialResult } from "./engine.js";
import {
  type BotInput,
  checkedBot,
  listIn,
  refused,
  trialSoFar,
} from "./input.js";
import type {
  JobEnd,
  Listening,
  StandingJob,
  Task,
  TaskEntry,
  Work,
} from "./kinds.js";
import type {
  BotTodo,
  Carried,
  Meant,
  Order,
  Said,
  Why,
} from "../spoken/todo.js";
import { answersIn } from "./reach.js";
import {
  AWAY,
  awayWhy,
  hasAi,
  isOnPlan,
  mayAsk,
  mayWriteTo,
  standingOf,
} from "./standing.js";
import {
  addBot,
  botById,
  type BotChannelRow,
  type BotRow,
  type BotRunRow,
  type BotsDB,
  botsOf,
  changeBot,
  channelsOf,
  dropApp,
  dropBot,
  dropChannel,
  forgetOldRuns,
  inDollars,
  putChannel,
  runsOf,
  serversWithBots,
  setQuiet,
  type Usage,
  usageOf,
  USUAL_TASK,
} from "./store.js";
import { type BotTaskRow, type TaskFilter, tasksWhere } from "./task-store.js";
import { digest, MOST_SAID, type Person } from "./tasks.js";

export { isBotMember, isCardId } from "./author.js";
export type { BotDeps, MemberChange } from "./deps.js";
export { isBotMessageId } from "./engine.js";
export type { BotInput } from "./input.js";

const MAX_BOTS = 20;
const MOST_ASKED = 4000;
const LOGIN_MS = 10 * 60_000;
const TIDY_MS = 60 * 60_000;

const COMPANY: Record<BotProvider, string> = {
  OPENROUTER: "OpenRouter",
  OPENAI: "OpenAI",
  ANTHROPIC: "Anthropic",
  GOOGLE: "Google",
  XAI: "xAI",
  CHATGPT: "ChatGPT",
  LOCAL: "The computer",
};

/** Who changes something about a chat's bots, and the chat as they see it. */
export type By = { serverId: string; state: ServerState; actor: string };

type Login = {
  botId: string;
  serverId: string;
  actor: string;
  verifier: string;
  until: number;
};

const notFound = () =>
  refused("This chat has no such bot any more.", "BOT_NOT_FOUND");
const nameOf = (state: ServerState, id: string) =>
  state.members.find((m) => m.id === id)?.name ?? "";
function assertShort(text: string): void {
  if (text.length <= MOST_SAID) return;
  throw refused(
    `Write at most ${MOST_SAID.toLocaleString("en")} characters.`,
    "TOO_LONG",
  );
}
const NOTHING_USED: Usage = { month: 0, day: 0, questions: 0 };

const NO_KEY = {
  key_sealed: null,
  key_hint: null,
  key_set_by_name: null,
  key_set_at: null,
  key_expires_at: null,
  key_limit_usd: null,
  key_page: null,
  key_trouble: null,
  key_trouble_at: null,
  computer_id: null,
  offer_id: null,
  offer_title: null,
} as const;

export class Bots {
  private started = false;
  private box: Keys | null = null;
  /** What they do by themselves, at a time that somebody set. */
  readonly jobs: Jobs;
  /** What they do when a webhook writes. */
  readonly triggers: Triggers;
  /** What they propose to change in other apps, and what came of it. */
  readonly changes: Changes;
  /** People's own computers, which lend them an AI. */
  readonly computers: Computers;
  private readonly engine: Engine;
  private readonly apps: AppSettings;
  private readonly logins = new Map<string, Login>();
  private tidyTimer: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly deps: BotDeps) {
    this.computers = new Computers(deps, {
      left: async (rows) => {
        const db = await deps.db();
        for (const { id } of rows) await this.offComputer(db, id);
      },
    });
    this.engine = new Engine(
      deps,
      () => this.box,
      () => this.jobs,
      () => this.changes,
      this.computers,
      () => this.triggers,
    );
    this.changes = new Changes(deps, () => this.box);
    this.jobs = new Jobs(deps, this.engine);
    this.triggers = new Triggers(deps, this.engine);
    this.apps = new AppSettings(deps);
  }

  /** Whether this Switchboard has bots at all. */
  get isOn(): boolean {
    return this.started;
  }
  /** Whether it can keep their keys. */
  get keepsKeys(): boolean {
    return this.started && this.box !== null;
  }

  /** `box` is null where the server has nothing to seal keys with. */
  async start(box: Keys | null): Promise<void> {
    await this.deps.db();
    this.box = box;
    this.started = true;
    clearInterval(this.tidyTimer);
    this.tidyTimer = setInterval(() => void this.tidy(), TIDY_MS);
    this.tidyTimer.unref();
    this.computers.start();
    this.engine.start();
    this.jobs.start();
    this.triggers.start();
    this.changes.start();
  }

  /** What is under way is taken up again at the next start. */
  async stop(): Promise<void> {
    clearInterval(this.tidyTimer);
    this.started = false;
    // First, so that none is handed to an engine that stands still.
    await this.jobs.stop();
    await this.engine.stop();
    await this.triggers.settled();
    this.computers.stop();
    // What is being done is brought to its end.
    await this.changes.stop();
  }

  /** When nothing goes on any more, for tests. */
  async settled(): Promise<void> {
    await this.jobs.settled();
    await this.engine.settled();
    await this.jobs.settled();
    await this.triggers.settled();
    await this.changes.settled();
  }

  /** All of a chat's, also those that were taken out and may come back. */
  async namesIn(serverId: string): Promise<Named[]> {
    const rows = await botsOf(await this.deps.db(), serverId);
    return rows.map(({ id, name }) => ({ id: botMember(id), name }));
  }

  // ── what they hear ──────────────────────────────────────────────────────

  /** Which bots a message is for, before it is stored. Changes nothing. */
  meant(said: Said): Promise<Array<Meant<BotTodo>>> {
    return this.engine.meant(said);
  }
  took(order: Order<BotTodo>): Promise<boolean> {
    return this.engine.took(order);
  }
  carryOut(order: Order<BotTodo>): Promise<Carried> {
    return this.engine.carryOut(order);
  }
  end(order: Order<BotTodo>, why: Why): Promise<void> {
    return this.engine.end(order, why);
  }

  /**
   * Has a bot do a standing job now, never twice for the same time. What
   * comes of it is told to `jobEnded`; not when it is refused right here.
   */
  startJob(job: StandingJob): Promise<{ runId: string } | { refused: string }> {
    return this.engine.startJob(job);
  }

  /** Told before an incoming webhook changes. */
  hookChanging(webhookId: string, what: HookChange): Promise<void> {
    return this.triggers.hookChanging(webhookId, what);
  }

  /** The engine is done with a standing job. */
  jobEnded(end: JobEnd): void {
    this.jobs.ended(end);
  }

  works(placeId: string, visible: ReadonlySet<string>): Work[] {
    const works = this.engine.works(placeId, visible);
    if (works) return works;
    throw refused("The bots are still starting.", "UNAVAILABLE");
  }

  /**
   * Somebody was taken off a chat's members, or can't use it any more: if it
   * was a bot, it pauses. What a person had asked for ends.
   */
  async memberGone(serverId: string, memberId: string): Promise<void> {
    const id = botIdOf(memberId);
    if (!this.started) return;
    if (!id) return this.engine.askerGone(serverId, memberId);
    const db = await this.deps.db();
    const row = await botById(db, id);
    if (row?.server_id !== serverId) return;
    await changeBot(db, id, { paused: true, paused_with_all: false });
    await this.engine.stopAll(id, "The bot was taken out of the chat.");
    this.deps.changed(serverId);
  }

  /**
   * Why someone can't write to a bot directly, or null. In a direct
   * conversation it is only with whom it answers, and into a group it comes
   * through its settings alone.
   */
  async whyNotTalk(
    serverId: string,
    memberId: string,
    actor: string,
    isGroup: boolean,
  ): Promise<string | null> {
    if (isGroup) {
      return "An administrator adds a bot to a group in the bot's settings.";
    }
    const db = await this.deps.db();
    const row = this.started
      ? await botById(db, botIdOf(memberId) ?? "")
      : undefined;
    const state = await this.deps.chat(serverId);
    if (row?.server_id !== serverId || !state) {
      return "This bot isn't here any more.";
    }
    return mayWriteTo(row, actor, state, await channelsOf(db, [row.id]))
      ? null
      : `${row.name} doesn't take direct messages from you.`;
  }

  // ── what is shown ───────────────────────────────────────────────────────

  async list({ serverId, state, actor }: By) {
    this.assertOn();
    const rows = await botsOf(await this.deps.db(), serverId);
    return this.shown(rows, state, actor);
  }

  private async show({ id }: Pick<BotRow, "id">, by: By) {
    const row = await this.own(await this.deps.db(), by.serverId, id);
    const state = (await this.deps.chat(by.serverId)) ?? by.state;
    return (await this.shown([row], state, by.actor))[0];
  }

  private async shown(rows: BotRow[], state: ServerState, actor: string) {
    const db = await this.deps.db();
    const ids = rows.map(({ id }) => id);
    const [channels, usage, apps, lent] = await Promise.all([
      channelsOf(db, ids),
      usageOf(db, ids, this.deps.now()),
      this.apps.namesOf(rows),
      this.computers.lentTo(rows),
    ]);
    const there = new Set(state.channels.map(({ id }) => id));
    const groups = await this.groupsOf(channels, state);
    return Promise.all(
      rows.map(async (row) => {
        const used = usage.get(row.id) ?? NOTHING_USED;
        const computer = lent.get(row.id);
        const ownerName = nameOf(state, row.owner) || row.owner_name;
        // Both of them need a company that a computer has nothing to do with.
        const isLent = row.computer_id !== null;
        return {
          id: row.id,
          memberId: botMember(row.id),
          name: row.name,
          color: row.color,
          picture: row.picture,
          purpose: row.purpose,
          instructions: row.instructions,
          examples: listIn(row.examples),
          owner: row.owner,
          ownerName,
          standing: await this.standing(row, state, used, computer),
          createdAt: row.created_at,
          lastAt: row.last_at,
          ai:
            (row.key_sealed || row.computer_id) && row.provider
              ? {
                  provider: row.provider,
                  keyHint: row.key_hint ?? "",
                  keySetByName: row.key_set_by_name,
                  keySetAt: row.key_set_at,
                  keyExpiresAt: row.key_expires_at,
                  keyLimitUsd: row.key_limit_usd,
                  keyPage: row.key_page,
                  computer: computer
                    ? computerOf(row, computer, ownerName, actor)
                    : null,
                }
              : null,
          model: row.model,
          modelName: row.model_name,
          strictPrivacy: row.strict_privacy && !isLent,
          makesPictures: row.makes_pictures && !isLent,
          channels: channels
            .filter(
              ({ bot_id, channel_id: id }) =>
                bot_id === row.id &&
                (there.has(id) || isAmong(groups.get(id), botMember(row.id))),
            )
            .map((c) => ({
              channelId: c.channel_id,
              listening: c.listening,
              since: c.since,
              quiet: c.quiet,
            })),
          apps: apps.get(row.id) ?? [],
          ...askersOf(isOnPlan(row) ? { ...row, ...ownersOnly(row) } : row),
          monthlyLimitUsd: inDollars(row.monthly_limit),
          dailyLimitUsd: inDollars(row.daily_limit),
          questionsPerPerson: row.questions_per_person,
          taskLimitUsd: inDollars(row.task_limit),
          taskMinutes: row.task_minutes,
          spentMonthUsd: inDollars(used.month),
          spentTodayUsd: inDollars(used.day),
          questionsToday: used.questions,
        };
      }),
    );
  }

  private async standing(
    row: BotRow,
    state: ServerState,
    usage: Usage,
    computer: Lent | undefined,
  ) {
    const isOut = await this.deps.isShutOut(row.server_id, row.owner);
    return standingOf(row, state, isOut, usage, computer, this.deps.now());
  }

  /** What every member may know: of bots that are in the chat, no settings. */
  async faces({ serverId, state, actor }: By) {
    if (!this.started) return [];
    const db = await this.deps.db();
    const rows = (await botsOf(db, serverId)).filter(({ id }) =>
      isMember(state, botMember(id)),
    );
    const ids = rows.map(({ id }) => id);
    // Every open app asks this: nothing here is read anew for each bot.
    const [channels, usage, apps, lent] = await Promise.all([
      channelsOf(db, ids),
      usageOf(db, ids, this.deps.now()),
      this.apps.namesShown(rows),
      this.computers.lentTo(rows),
    ]);
    const visible = visibleChannelIds(state, actor);
    const groups = await this.groupsOf(channels, state, (id) =>
      this.deps.glance(id),
    );
    const isOut = onceEach((id) => this.deps.isShutOut(serverId, id));
    return Promise.all(
      rows.map(async (row) => {
        const memberId = botMember(row.id);
        const standing = standingOf(
          row,
          state,
          await isOut(row.owner),
          usage.get(row.id) ?? NOTHING_USED,
          lent.get(row.id),
          this.deps.now(),
        );
        const ownerName = nameOf(state, row.owner) || row.owner_name;
        const seesItself = visibleChannelIds(state, memberId);
        const theirs = channels.filter(
          (c) =>
            c.bot_id === row.id &&
            visible.has(c.channel_id) &&
            seesItself.has(c.channel_id),
        );
        const inGroups = channels.filter(
          (c) =>
            c.bot_id === row.id &&
            isAmong(groups.get(c.channel_id), memberId, actor),
        );
        return {
          id: memberId,
          name: row.name,
          color: row.color,
          picture: row.picture,
          purpose: row.purpose,
          examples: listIn(row.examples),
          owner: row.owner,
          ownerName,
          awake: standing === "ON",
          awayWhy: awayWhy(standing, row, lent.get(row.id), ownerName),
          mayAsk: mayAsk(row, actor),
          directMessages: mayWriteTo(row, actor, state, channels),
          channelIds: [...theirs, ...inGroups].map((c) => c.channel_id),
          quietChannelIds: [
            ...theirs.filter((c) => !answersIn(state, memberId, c)),
            // Without whoever runs it, it says nothing there.
            ...inGroups.filter(
              (c) => !isAmong(groups.get(c.channel_id), row.owner),
            ),
          ].map((c) => c.channel_id),
          apps: apps.get(row.id) ?? [],
          textsGoTo: textsGoTo(row, ownerName),
          modelName: hasAi(row) ? row.model_name : null,
          onComputer: row.computer_id !== null,
        };
      }),
    );
  }

  async runs({ serverId }: By, botId: string, before: string | null) {
    this.assertOn();
    const db = await this.deps.db();
    const { id } = await this.own(db, serverId, botId);
    const runs = await runsOf(db, id, before);
    const ids = runs.flatMap((run) => (run.task ? [run.id] : []));
    const worked = new Map(
      (await tasksWhere(db, { ids })).map((row) => [row.id, row.worked_ms]),
    );
    return runs.map((run) => ({
      ...shownRun(run),
      // Without the days that a task waited for somebody.
      ...(worked.has(run.id)
        ? { seconds: Math.round((worked.get(run.id) ?? 0) / 1000) }
        : {}),
    }));
  }

  async models(
    { serverId, actor }: By,
    provider: BotProvider,
    botId: string | null,
  ): Promise<BotModel[]> {
    this.assertOn();
    const row = botId
      ? await this.own(await this.deps.db(), serverId, botId)
      : null;
    return this.modelsOf(provider, row, actor);
  }

  private async modelsOf(
    provider: BotProvider,
    row: BotRow | null,
    actor: string,
  ) {
    if (provider === "CHATGPT" || provider === "LOCAL") {
      return this.modelsThere(row?.provider === provider ? row : null, actor);
    }
    const key = row?.provider === provider ? this.keyOf(row) : null;
    try {
      return await this.deps.ai.listModels(provider, key);
    } catch (error) {
      this.deps.warn(`no list of models came: ${reasonOf(error)}`);
      throw refused(
        `${COMPANY[provider]} didn't say which models it has. Try again in a moment.`,
        "NO_MODELS",
      );
    }
  }

  /** Those of the caller's own computer, while it is on. */
  private async modelsThere(
    row: BotRow | null,
    actor: string,
  ): Promise<BotModel[]> {
    const lent = row && (await this.computers.lentTo([row])).get(row.id);
    if (!row || !lent) {
      throw refused("Link a computer with this bot first.", "NO_MODELS");
    }
    if (row.owner !== actor) {
      throw refused(
        `Only ${row.owner_name}, whose computer it is, can choose its model.`,
        "FORBIDDEN",
      );
    }
    if (!lent.offer) {
      throw refused(
        lent.isOn
          ? "The computer doesn't offer this AI any more. Choose another one."
          : `“${lent.row.name}” is off. Start it to choose a model.`,
        "NO_MODELS",
      );
    }
    return modelsOf(lent.offer);
  }

  private keyOf({ id, key_sealed }: BotRow): string | null {
    if (!key_sealed || !this.box) return null;
    try {
      return this.box.open(key_sealed, id);
    } catch {
      return null;
    }
  }

  // ── the settings ────────────────────────────────────────────────────────

  async save(by: By, botId: string | null, input: BotInput) {
    this.assertOn();
    const { serverId, actor } = by;
    const former = await this.deps.formerNames(serverId, by.state);
    const memberId = botId === null ? null : botMember(botId);
    const checked = checkedBot(input, by.state, former, memberId);
    const row =
      botId === null
        ? null
        : await this.own(await this.deps.db(), serverId, botId);
    const chosen = row ? await this.chosen(by, row, input) : {};
    const id = await this.changing(serverId, async (db) => {
      const { name, color } = checked;
      const before = botId && (await this.own(db, serverId, botId));
      // One that has such a name from before keeps it.
      if (!before || nameKey(before.name) !== nameKey(name)) {
        await this.assertNoWord(serverId, name);
      }
      if (before) {
        const hasOtherAi =
          before.provider !== row?.provider ||
          before.computer_id !== row.computer_id ||
          before.offer_id !== row.offer_id;
        if ("model" in chosen && chosen.model && hasOtherAi) {
          throw refused(
            "This bot has another AI now. Choose its model again.",
            "MODEL_GONE",
          );
        }
        // Its name first: another member may have taken it meanwhile.
        const isIn = isMember(by.state, botMember(botId));
        if (isIn && (before.name !== name || before.color !== color)) {
          await this.deps.change(serverId, [
            { is: "rename", id: botMember(botId), name, color },
          ]);
        }
        await changeBot(db, botId, {
          ...checked,
          ...(await this.keptByComputer(db, before, checked, by)),
          ...chosen,
        });
        return botId;
      }
      if ((await botsOf(db, serverId)).length >= MAX_BOTS) {
        throw refused(
          `A chat has at most ${MAX_BOTS} bots. Delete one first.`,
          "TOO_MANY_BOTS",
        );
      }
      const id = generateId();
      await addBot(db, {
        id,
        server_id: serverId,
        task_limit: USUAL_TASK.limit,
        task_minutes: USUAL_TASK.minutes,
        ...checked,
        owner: actor,
        owner_name: nameOf(by.state, actor),
        created_at: this.at(),
        last_at: null,
        paused: false,
        paused_with_all: false,
        provider: null,
        ...NO_KEY,
        model: null,
        model_name: null,
        model_company: null,
        reads_pictures: false,
        reads_pdfs: false,
        uses_tools: true,
      });
      try {
        await this.deps.change(serverId, [
          { is: "join", id: botMember(id), name, color },
        ]);
      } catch (error) {
        await dropBot(db, id);
        throw error;
      }
      return id;
    });
    return this.show({ id }, by);
  }

  /** One name means one: a service may listen for it already. */
  private async assertNoWord(serverId: string, name: string): Promise<void> {
    const words = await this.deps.wordsIn(serverId);
    const word = words.find((one) => meansThem(one, { name }));
    if (word === undefined) return;
    throw refused(
      `@${word} already goes to a service in this chat. Pick another name.`,
      "NAME_TAKEN",
    );
  }

  /** What stays as it is for a bot on somebody's own computer. */
  private async keptByComputer(
    db: IRelationalDb<BotsDB>,
    row: BotRow,
    checked: ReturnType<typeof checkedBot>,
    { state, actor }: By,
  ): Promise<Partial<BotRow>> {
    if (!row.computer_id) return {};
    const channels = await channelsOf(db, [row.id]);
    const mayWrite = (id: string) => mayWriteTo(row, id, state, channels);
    if (
      !isOnPlan(row) &&
      row.owner !== actor &&
      widens(row, checked, mayWrite)
    ) {
      throw refused(
        `Only ${row.owner_name}, whose computer it is, can let more people ask this bot.`,
        "FORBIDDEN",
      );
    }
    return {
      // For when it gets an AI of a company again.
      strict_privacy: row.strict_privacy,
      makes_pictures: row.makes_pictures,
      ...(isOnPlan(row) ? ownersOnly(checked) : {}),
    };
  }

  /** The model that was picked, with what has to be known of it. */
  private async chosen(
    by: By,
    row: BotRow,
    { model, strictPrivacy }: BotInput,
  ) {
    const wanted = model || null;
    const isLent = row.computer_id !== null;
    const isStricter = !isLent && strictPrivacy && !row.strict_privacy;
    if (wanted === row.model && !isStricter) return {};
    // Without an AI there is nothing to pick from.
    if (wanted === null || !row.provider || !(row.key_sealed || isLent)) {
      return wanted === null ? NO_MODEL : {};
    }
    const models = await this.modelsOf(row.provider, row, by.actor);
    const found = models.find(({ id }) => id === wanted);
    if (!found) {
      throw refused(
        `${COMPANY[row.provider]} doesn't have this model any more. Choose another one.`,
        "MODEL_GONE",
      );
    }
    if (!isLent && strictPrivacy && found.keepsNothing === false) {
      throw refused(
        `Whoever offers ${found.name} keeps what is sent. Choose another model, or allow that.`,
        "NOT_PRIVATE",
      );
    }
    return {
      model: found.id,
      model_name: found.name.slice(0, 255),
      model_company: found.company.slice(0, 255),
      reads_pictures: found.readsPictures,
      reads_pdfs: found.readsPdfs,
      uses_tools: found.usesTools,
    };
  }

  async setChannel(
    by: By,
    botId: string,
    channelId: string,
    listening: Listening,
    olderMessages: boolean,
  ) {
    this.assertOn();
    const { serverId } = by;
    await this.changing(serverId, async (db) => {
      const row = await this.own(db, serverId, botId);
      await this.assertMayPlace(db, row, by.actor, channelId, listening);
      const state = (await this.deps.chat(serverId)) ?? by.state;
      const channel = state.channels.find((c) => c.id === channelId);
      if (!channel) return this.setGroup(db, by, row, channelId, olderMessages);
      if (!visibleChannelIds(state, by.actor).has(channelId)) {
        throw refused("There is no such channel any more.", "NO_CHANNEL");
      }
      if (channel.kind === "VOICE") {
        throw refused("A bot can't be in a voice room.", "NO_CHANNEL");
      }
      if (channel.private) {
        const level = listening === "MENTIONED" ? "WRITE" : "READ";
        await this.deps.change(serverId, [
          { is: "access", id: botMember(row.id), channelId, level },
        ]);
      }
      const before = await this.listed(db, row.id, channelId);
      // Once it may read from some day on, that day stays.
      const since = olderMessages ? null : (before?.since ?? this.at());
      const quiet = before?.quiet ?? false;
      await putChannel(db, {
        bot_id: row.id,
        channel_id: channelId,
        listening,
        since,
        quiet,
      });
    });
    return this.show({ id: botId }, by);
  }

  /** Where everybody may ask it, another channel brings more people. */
  private async assertMayPlace(
    db: IRelationalDb<BotsDB>,
    row: BotRow,
    actor: string,
    channelId: string,
    listening: Listening,
  ): Promise<void> {
    if (!row.computer_id || isOnPlan(row) || row.owner === actor) return;
    if (row.askers !== "EVERYONE") return;
    const before = await this.listed(db, row.id, channelId);
    if (before?.listening === "MENTIONED" || before?.listening === listening) {
      return;
    }
    throw refused(
      `Everyone in its channels may ask this bot, and it thinks on ${row.owner_name}'s computer. So only ${row.owner_name} can add it to another one.`,
      "FORBIDDEN",
    );
  }

  async removeChannel(by: By, botId: string, channelId: string) {
    this.assertOn();
    const { serverId } = by;
    await this.changing(serverId, async (db) => {
      const { id } = await this.own(db, serverId, botId);
      // The list first: from here on it reads nothing there.
      await this.leave(db, id, channelId);
      const state = (await this.deps.chat(serverId)) ?? by.state;
      const channel = state.channels.find((c) => c.id === channelId);
      if (!channel) await this.outOfGroup(id, channelId);
      if (channel?.access?.some((a) => a.memberId === botMember(id))) {
        await this.deps.change(serverId, [
          { is: "access", id: botMember(id), channelId, level: null },
        ]);
      }
    });
    return this.show({ id: botId }, by);
  }

  // ── groups ──────────────────────────────────────────────────────────────

  /** The groups among the places of bots. */
  private async groupsOf(
    places: readonly BotChannelRow[],
    { channels }: ServerState,
    read = (id: string) => this.deps.conversation(id),
  ): Promise<Map<string, ConversationState | null>> {
    const ids = new Set(places.map((place) => place.channel_id));
    for (const { id } of channels) ids.delete(id);
    return new Map(
      await Promise.all(
        [...ids].map(async (id) => {
          return [id, await read(id).catch(() => null)] as const;
        }),
      ),
    );
  }

  /** Lets a bot into a group, and tells everybody there. */
  private async setGroup(
    db: IRelationalDb<BotsDB>,
    by: By,
    row: BotRow,
    groupId: string,
    olderMessages: boolean,
  ): Promise<void> {
    const group = await this.deps.conversation(groupId);
    const isIn = (id: string) => isAmong(group, id);
    if (!group || !isIn(by.actor)) {
      throw refused("There is no such channel any more.", "NO_CHANNEL");
    }
    if (group.kind !== "GROUP") {
      throw refused(
        "A direct message is between two people. Start a group for a bot.",
        "NO_CHANNEL",
      );
    }
    const { id, name, color } = row;
    if (!isIn(row.owner)) {
      const owner = nameOf(by.state, row.owner) || row.owner_name;
      throw refused(
        `${owner} runs this bot and isn't in the group. It reads nothing that they can't.`,
        "OWNER_NOT_THERE",
      );
    }
    const wasIn = isIn(botMember(id));
    if (!wasIn && group.participants.length >= MAX_IN_CONVERSATION) {
      throw refused(
        `A group has at most ${MAX_IN_CONVERSATION} members, with its bots.`,
        "GROUP_FULL",
      );
    }
    // What is left from a time before counts no more.
    const before = wasIn ? await this.listed(db, id, groupId) : undefined;
    const since = olderMessages ? null : (before?.since ?? this.at());
    await putChannel(db, {
      bot_id: id,
      channel_id: groupId,
      listening: "MENTIONED",
      since,
      quiet: false,
    });
    if (!wasIn) {
      const join = { is: "join", id: botMember(id), name, color } as const;
      await this.deps.changeGroup(groupId, by.actor, join);
    }
    if (before && before.since === since) return;
    const who = nameOf(by.state, by.actor) || "An administrator";
    await this.deps.post({
      id: `${BOT_MESSAGE}${digest("group", id, groupId, before ? "older" : "new", this.at())}`,
      serverId: groupId,
      channelId: groupId,
      channelName: "channel",
      authorId: botMember(id),
      authorName: name,
      authorColor: color,
      content: before
        ? since === null
          ? `${who} lets me read the older messages here now, too.`
          : `${who} lets me read only what is written here from now on.`
        : [
            `${who} added me to this group. Mention me with @ and my name, or reply to me, and I answer.`,
            `For that I read what is written here ${since === null ? "and everything from before" : "from now on"}. To answer, it goes to ${textsGoTo(row, nameOf(by.state, row.owner) || row.owner_name) ?? "the company whose AI I use"}. I use it only here.`,
            "Anyone here can remove me: open ⋯ at the top.",
          ].join("\n"),
      files: [],
      replyTo: null,
    });
  }

  private async leave(
    db: IRelationalDb<BotsDB>,
    botId: string,
    channelId: string,
  ) {
    await dropChannel(db, botId, channelId);
    await this.engine.stopAll(
      botId,
      "The bot was taken out of the channel.",
      channelId,
    );
  }

  /** Takes it off the people of a group, if it is still among them. */
  private async outOfGroup(botId: string, groupId: string): Promise<void> {
    const id = botMember(botId);
    const group = await this.deps.conversation(groupId);
    if (!isAmong(group, id)) return;
    await this.deps.changeGroup(groupId, id, { is: "leave", id });
  }

  /** Takes it out of its groups; false when one couldn't be changed now. */
  private async leftGroups(
    db: IRelationalDb<BotsDB>,
    botId: string,
  ): Promise<boolean> {
    let isOut = true;
    for (const { channel_id: id } of await channelsOf(db, [botId])) {
      try {
        await this.outOfGroup(botId, id);
      } catch (error) {
        this.deps.warn(`a bot couldn't leave a group: ${reasonOf(error)}`);
        isOut = false;
      }
    }
    return isOut;
  }

  /**
   * Someone is out of a group. If it is a bot, it reads nothing there from
   * here on; if a person, the bots that they run go with them.
   */
  async leftGroup(groupId: string, userId: string): Promise<void> {
    if (!this.started) return;
    const db = await this.deps.db();
    const group = isBotMember(userId)
      ? null
      : await this.deps.conversation(groupId);
    const ids = group?.participants.map(({ id }) => id) ?? [userId];
    for (const id of ids) {
      const row = await botById(db, botIdOf(id) ?? "");
      if (!row || (group && row.owner !== userId)) continue;
      await this.leave(db, row.id, groupId);
      if (group) await this.outOfGroup(row.id, groupId);
      this.deps.changed(row.server_id);
    }
  }

  // ── other apps ──────────────────────────────────────────────────────────

  /** What a bot reads next to the chat. */
  async appsOf(by: By, botId: string) {
    this.assertOn();
    const db = await this.deps.db();
    const row = await this.own(db, by.serverId, botId);
    const state = (await this.deps.chat(by.serverId)) ?? by.state;
    const channels = (await channelsOf(db, [row.id]))
      .filter((c) => answersIn(state, botMember(row.id), c))
      .map((c) => c.channel_id);
    return this.apps.list(row, { ...by, state }, channels);
  }

  /** What it could read, of what the caller can open, too. */
  async appChoices(by: By, botId: string) {
    this.assertOn();
    const row = await this.own(await this.deps.db(), by.serverId, botId);
    return this.apps.choices(row, by);
  }

  /** One of them, without going through all the others; null where it isn't one. */
  async appChoice(by: By, botId: string, driveId: string) {
    this.assertOn();
    const row = await this.own(await this.deps.db(), by.serverId, botId);
    return (await this.apps.choices(row, by, driveId)).at(0) ?? null;
  }

  async setApp(
    by: By,
    botId: string,
    app: {
      driveId: string;
      topics: readonly string[] | null;
      types: readonly string[] | null;
    },
  ) {
    this.assertOn();
    await this.changing(by.serverId, async (db) => {
      const row = await this.own(db, by.serverId, botId);
      await this.apps.set(db, row, by, app, this.at());
    });
    return this.appsOf(by, botId);
  }

  /** Says for some kinds of change whether the bot may propose them there. */
  async setAppChanges(
    by: By,
    botId: string,
    driveId: string,
    given: ReadonlyArray<{ name: string; mode: ChangeMode }>,
  ) {
    this.assertOn();
    await this.changing(by.serverId, async (db) => {
      const row = await this.own(db, by.serverId, botId);
      await this.apps.setChanges(db, row, by, driveId, given);
    });
    return this.appsOf(by, botId);
  }

  /** From here on it reads nothing there, and posts nothing that rests on it. */
  async removeApp(by: By, botId: string, driveId: string) {
    this.assertOn();
    await this.changing(by.serverId, async (db) => {
      const { id } = await this.own(db, by.serverId, botId);
      await dropApp(db, id, driveId);
    });
    return this.appsOf(by, botId);
  }

  private async listed(
    db: IRelationalDb<BotsDB>,
    botId: string,
    channelId: string,
  ): Promise<BotChannelRow | undefined> {
    const listed = await channelsOf(db, [botId]);
    return listed.find((c) => c.channel_id === channelId);
  }

  async setKey(by: By, botId: string, provider: BotProvider, given: string) {
    if (provider === "CHATGPT" || provider === "LOCAL") {
      throw refused("This AI needs a linked computer, not a key.", "INVALID");
    }
    return this.setKeyOf(by, botId, provider, given);
  }

  private async setKeyOf(
    by: By,
    botId: string,
    provider: KeyProvider,
    given: string,
  ) {
    const box = this.assertKeepsKeys();
    const { serverId, state, actor } = by;
    await this.own(await this.deps.db(), serverId, botId);
    const key = given.trim();
    if (!key || key.length > 512) {
      throw refused("Paste the whole key.", "KEY_REFUSED");
    }
    const check = await this.deps.ai.checkKey(provider, key);
    if (!check.ok) throw refused(check.message, check.reason);
    const { facts } = check;
    await this.changing(serverId, async (db) => {
      const row = await this.own(db, serverId, botId);
      await changeBot(db, row.id, {
        ...NO_KEY,
        provider,
        key_sealed: box.seal(key, row.id),
        key_hint: facts.hint.slice(0, 64),
        key_set_by_name: nameOf(state, actor),
        key_set_at: this.at(),
        key_expires_at: facts.expiresAt,
        key_limit_usd: facts.limitUsd,
        key_page: facts.keyPage,
        // Another company knows another model by the same name, or none.
        ...(row.provider === provider ? {} : NO_MODEL),
      });
    });
    return this.show({ id: botId }, by);
  }

  async removeKey(by: By, botId: string) {
    this.assertOn();
    await this.changing(by.serverId, async (db) => {
      const { id, computer_id } = await this.own(db, by.serverId, botId);
      if (computer_id) return this.offComputer(db, id);
      await changeBot(db, id, NO_KEY);
      await this.engine.stopAll(id, "The bot's key was removed.");
    });
    return this.show({ id: botId }, by);
  }

  // ── somebody's own computer ─────────────────────────────────────────────

  /** A bot of the caller's: their computer is for no others. */
  private async ownRun(by: By, botId: string): Promise<BotRow> {
    const row = await this.own(await this.deps.db(), by.serverId, botId);
    if (row.owner === by.actor) return row;
    const owner = nameOf(by.state, row.owner) || row.owner_name;
    throw refused(
      `${owner} runs this bot, and your computer works only for bots that you run. To take it over, pause it and have it answer again.`,
      "FORBIDDEN",
    );
  }

  async linkComputer(by: By, botId: string) {
    this.assertOn();
    return this.computers.link(by, await this.ownRun(by, botId));
  }

  /** Has a bot think on the caller's computer from now on. */
  async setComputer(
    by: By,
    botId: string,
    computerId: string,
    offerId: string,
  ) {
    this.assertOn();
    await this.changing(by.serverId, async (db) => {
      const row = await this.ownRun(by, botId);
      const { id, name } = await this.computers.mine(by, computerId);
      const offer = this.computers.isOn(id)
        ? this.computers.offerOf(id, offerId)
        : null;
      if (!offer?.ready) {
        throw refused(
          offer
            ? `${offer.title} on “${name}” isn't ready. ${offer.problem ?? ""}`.trim()
            : this.computers.isOn(id)
              ? `“${name}” doesn't offer this AI any more.`
              : `“${name}” is off. Start it first.`,
          offer ? "NOT_READY" : "COMPUTER_OFF",
        );
      }
      const isAsBefore = row.computer_id === id && row.offer_id === offer.id;
      if (isAsBefore) {
        // They have looked after it there.
        const trouble = { key_trouble: null, key_trouble_at: null };
        await changeBot(db, row.id, trouble);
        return;
      }
      await changeBot(db, row.id, {
        ...NO_KEY,
        ...NO_MODEL,
        ...ownersOnly(row),
        provider: offer.kind,
        computer_id: id,
        offer_id: offer.id,
        offer_title: offer.title,
      });
    });
    return this.show({ id: botId }, by);
  }

  /** Without an AI, until somebody gives it another. */
  private async offComputer(db: IRelationalDb<BotsDB>, botId: string) {
    await changeBot(db, botId, OFF_COMPUTER);
    await this.engine.stopAll(botId, "The bot was taken off the computer.");
  }

  /** The address where the caller makes a key for a bot. */
  async beginLogin(by: By, botId: string, returnTo: string): Promise<string> {
    this.assertKeepsKeys();
    const { serverId, actor } = by;
    const row = await this.own(await this.deps.db(), serverId, botId);
    if (!isWebAddress(returnTo)) {
      throw refused("This isn't an address to come back to.", "INVALID");
    }
    const { url, state, verifier } = this.deps.ai.beginLogin({
      returnTo,
      label: `Power Chat: ${row.name}`,
    });
    const now = this.deps.now();
    for (const [id, login] of this.logins) {
      if (login.until < now) this.logins.delete(id);
    }
    const until = now + LOGIN_MS;
    this.logins.set(state, { botId, serverId, actor, verifier, until });
    return url;
  }

  async finishLogin(by: By, state: string, code: string) {
    this.assertKeepsKeys();
    const login = this.logins.get(state);
    if (
      login?.serverId !== by.serverId ||
      login.actor !== by.actor ||
      login.until < this.deps.now()
    ) {
      throw refused(
        "This took too long, or was done already. Connect once more.",
        "LOGIN_OVER",
      );
    }
    // It counts once, whatever becomes of it.
    this.logins.delete(state);
    const { verifier, botId } = login;
    const end = await this.deps.ai.finishLogin({ code, verifier });
    if (!end.ok) throw refused(end.message, "LOGIN_FAILED");
    return this.setKeyOf(by, botId, "OPENROUTER", end.key);
  }

  async pause(by: By, botId: string, paused: boolean) {
    this.assertOn();
    const { serverId } = by;
    await this.changing(serverId, async (db) => {
      const row = await this.own(db, serverId, botId);
      if (paused) {
        await changeBot(db, row.id, { paused, paused_with_all: false });
        await this.engine.stopAll(row.id, "The bot was paused.");
        return;
      }
      await this.backIn(serverId, row);
      // A computer works for nobody but the one whose it is.
      if (row.computer_id && row.owner !== by.actor) {
        await this.offComputer(db, row.id);
      }
      // Whoever has it answer again answers for it from now on.
      await changeBot(db, row.id, {
        paused,
        paused_with_all: false,
        owner: by.actor,
        owner_name: nameOf(by.state, by.actor),
      });
    });
    return this.show({ id: botId }, by);
  }

  /** Back among the members, if someone took it off them. */
  private async backIn(serverId: string, row: BotRow): Promise<void> {
    const state = await this.deps.chat(serverId);
    const id = botMember(row.id);
    if (!state || isMember(state, id)) return;
    if (await this.deps.isBanned(serverId, id)) {
      throw refused(
        `${row.name} is banned. Lift the ban in the settings first.`,
        "BOT_BANNED",
      );
    }
    const { name, color } = row;
    await this.deps.change(serverId, [{ is: "join", id, name, color }]);
  }

  async pauseAll(by: By, paused: boolean) {
    this.assertOn();
    const { serverId } = by;
    await this.changing(serverId, async (db) => {
      for (const { id, ...row } of await botsOf(db, serverId)) {
        if (paused === row.paused) continue;
        if (!paused && !row.paused_with_all) continue;
        await changeBot(db, id, { paused, paused_with_all: paused });
        if (paused) await this.engine.stopAll(id, "All bots were paused.");
      }
    });
    return this.list(by);
  }

  async remove(by: By, botId: string): Promise<void> {
    this.assertOn();
    const { serverId } = by;
    await this.changing(serverId, async (db) => {
      const { id } = await this.own(db, serverId, botId);
      // The key first: whatever fails after that, it does nothing any more.
      await changeBot(db, id, { ...NO_KEY, paused: true });
      await this.engine.stopAll(id, "The bot was deleted.");
      const state = await this.deps.chat(serverId);
      if (state) {
        const groups = await this.groupsOf(await channelsOf(db, [id]), state);
        for (const groupId of groups.keys()) await this.outOfGroup(id, groupId);
      }
      if (state && isMember(state, botMember(id))) {
        await this.deps.change(serverId, [{ is: "leave", id: botMember(id) }]);
      }
      await dropBot(db, id);
    });
  }

  // ── tasks ───────────────────────────────────────────────────────────────

  /** Says again that this server is at its tasks. For tests, too. */
  tend(): Promise<void> {
    return this.engine.tend();
  }

  /** Tasks as their cards show them, of those that `isTheirs` lets through. */
  async tasksFor(
    filter: TaskFilter,
    isTheirs: (task: BotTaskRow) => boolean | Promise<boolean>,
  ): Promise<Task[]> {
    return this.started ? this.engine.tasksFor(filter, isTheirs) : [];
  }

  /** Where a task is, to see who may open it. */
  async taskRow(taskId: string): Promise<BotTaskRow | null> {
    return this.started ? this.engine.taskRow(taskId) : null;
  }
  room(task: BotTaskRow): Promise<{ task: Task; entries: TaskEntry[] }> {
    return this.engine.room(task);
  }
  async fileOfCard(cardId: string, fileId: string) {
    return this.started ? this.engine.fileOfCard(cardId, fileId) : null;
  }

  /** `state` is null in a direct conversation. False: answered already. */
  async answerAsk(
    task: BotTaskRow,
    person: Person,
    state: ServerState | null,
    askId: string,
    given: { option: number | null; text: string | null },
  ): Promise<boolean> {
    this.assertOn();
    const { text, option } = given;
    if ((option === null) === (text === null || !text.trim())) {
      throw refused("Choose an answer, or write one.", "INVALID");
    }
    assertShort(text ?? "");
    const isTaken = await this.engine.answerAsk(
      task,
      person,
      state,
      askId,
      given,
    );
    if (isTaken === null) {
      throw refused("This question isn't for you to answer.", "FORBIDDEN");
    }
    return isTaken;
  }

  /** False: it is over. */
  async addTo(
    task: BotTaskRow,
    person: Person,
    text: string,
  ): Promise<boolean> {
    this.assertOn();
    const said = text.trim();
    if (!said) throw refused("Write something to add.", "INVALID");
    assertShort(said);
    const added = await this.engine.addTo(task, person, said);
    if (added === "FULL") {
      throw refused("Enough was added to this task already.", "TOO_MANY");
    }
    if (typeof added === "object") throw refused(added.refused, "FORBIDDEN");
    return added;
  }

  /** A message was deleted: its task ends, if it has one. */
  async messageGone(messageId: string): Promise<void> {
    if (this.started) await this.engine.messageGone(messageId);
  }

  // ── what members do ─────────────────────────────────────────────────────

  async stopRun({ serverId, state, actor }: By, runId: string) {
    if (!this.started) return false;
    const stopped = await this.engine.stopRun(serverId, state, actor, runId);
    if (stopped === null) {
      throw refused("Only whoever asked can stop this.", "FORBIDDEN");
    }
    return stopped;
  }

  async quiet(by: By, botId: string, channelId: string, quiet: boolean) {
    this.assertOn();
    const { serverId, state, actor } = by;
    const channel = state.channels.find((c) => c.id === channelId);
    const may = quiet
      ? atLeast(channelLevel(state, actor, channel), "WRITE")
      : can(state, actor, "ADMINISTRATOR");
    if (!may) {
      throw refused(
        quiet
          ? "Only people who can write in this channel can do that."
          : "Only the chat's administrators can have it answer here again.",
        "FORBIDDEN",
      );
    }
    await this.changing(serverId, async (db) => {
      const { id } = await this.own(db, serverId, botId);
      await setQuiet(db, id, channelId, quiet);
      if (quiet) {
        const who = nameOf(state, actor) || "Someone";
        await this.engine.stopAll(id, `${who} told it to be quiet.`, channelId);
      }
    });
    return true;
  }

  async tryOut(
    { serverId, state, actor }: By,
    botId: string,
    text: string,
    before: string | null,
  ): Promise<TrialResult> {
    this.assertOn();
    const row = await this.own(await this.deps.db(), serverId, botId);
    const asked = text.trim().slice(0, MOST_ASKED);
    if (!asked) throw refused("Ask it something.", "INVALID");
    const soFar = trialSoFar(before);
    if (row.computer_id && !mayAsk(row, actor)) {
      throw refused(
        `It thinks on ${row.owner_name}'s computer, and only ${row.owner_name} may ask it.`,
        "FORBIDDEN",
      );
    }
    const lent = (await this.computers.lentTo([row])).get(row.id);
    const standing = await this.standing(row, state, NOTHING_USED, lent);
    // Trying it is how one finds out whether its key works again.
    if (["PAUSED", "OWNER_GONE", "NO_AI"].includes(standing)) {
      throw refused(AWAY[standing as keyof typeof AWAY], standing);
    }
    const asker = { id: actor, name: nameOf(state, actor) };
    return this.engine.tryOut(row, asker, asked, soFar);
  }

  // ── common to all ───────────────────────────────────────────────────────

  private assertOn(): void {
    if (this.started) return;
    throw refused("This Switchboard has no bots.", "BOTS_OFF");
  }

  private assertKeepsKeys(): Keys {
    this.assertOn();
    if (this.box) return this.box;
    throw refused(
      "This server can't keep keys safely yet. Whoever runs it has to set PH_WORKFLOWS_SECRETS_MASTER_KEY.",
      "KEYS_OFF",
    );
  }

  /** One change at a time in each chat, and open apps ask for the faces again. */
  private async changing<T>(
    serverId: string,
    change: (db: IRelationalDb<BotsDB>) => Promise<T>,
  ): Promise<T> {
    try {
      return await this.deps.lock(`bots:${serverId}`, async () =>
        change(await this.deps.db()),
      );
    } finally {
      this.deps.changed(serverId);
    }
  }

  /** A bot of this chat. Another chat's is as unknown as a made-up one. */
  private async own(
    db: IRelationalDb<BotsDB>,
    serverId: string,
    botId: string,
  ): Promise<BotRow> {
    const row = await botById(db, botId);
    if (row?.server_id !== serverId) throw notFound();
    return row;
  }

  private at(): string {
    return new Date(this.deps.now()).toISOString();
  }

  /** Forgets old questions, and the bots of chats that are gone. */
  async tidy(): Promise<void> {
    try {
      const db = await this.deps.db();
      for (const serverId of await serversWithBots(db)) {
        if (!(await this.deps.isGone(serverId))) continue;
        for (const { id } of await botsOf(db, serverId)) {
          await changeBot(db, id, { ...NO_KEY, paused: true });
          await this.engine.stopAll(id, "The chat was deleted.");
          // Else it is tried again: without its row, nobody knows its groups.
          if (await this.leftGroups(db, id)) await dropBot(db, id);
        }
      }
      await this.computers.tidy();
      await forgetOldRuns(db, this.deps.now());
      await this.jobs.tidy();
      await this.triggers.tidy();
      await this.changes.tidy();
    } catch (error) {
      this.deps.warn(`tidying up after bots failed: ${reasonOf(error)}`);
    }
  }
}

const NO_MODEL = {
  model: null,
  model_name: null,
  model_company: null,
  reads_pictures: false,
  reads_pdfs: false,
  uses_tools: true,
} as const;

const OFF_COMPUTER = { ...NO_KEY, ...NO_MODEL, provider: null } as const;

const askersOf = (
  row: Pick<
    BotRow,
    "askers" | "asker_ids" | "direct_askers" | "direct_asker_ids"
  >,
) => ({
  askers: row.askers,
  askerIds: listIn(row.asker_ids),
  directAskers: row.direct_askers,
  directAskerIds: listIn(row.direct_asker_ids),
});

/** Others learn its name and whether it is on, and nothing more. */
function computerOf(
  row: BotRow,
  { row: { id, name }, isOn, offer }: Lent,
  ownerName: string,
  actor: string,
) {
  const isMine = row.owner === actor;
  return {
    id,
    name,
    ownerName,
    isOn,
    isMine,
    offerId: isMine ? row.offer_id : null,
    title: isMine ? (offer?.title ?? row.offer_title) : null,
    ready: isMine ? (offer?.ready ?? false) : null,
    problem: isMine ? (offer?.problem ?? null) : null,
  };
}

function isWebAddress(address: string): boolean {
  try {
    const { protocol, hostname } = new URL(address);
    return (
      protocol === "https:" ||
      (protocol === "http:" && /^(localhost|127\.0\.0\.1)$/.test(hostname))
    );
  } catch {
    return false;
  }
}

/** Whether all of them are in a group; nobody is in one that is gone. */
const isAmong = (
  group: ConversationState | null | undefined,
  ...ids: string[]
): boolean =>
  !!group && ids.every((id) => group.participants.some((one) => one.id === id));

/** Whose servers read what a bot reads. */
function textsGoTo(row: BotRow, owner: string): string | null {
  if (row.computer_id) {
    return isOnPlan(row)
      ? `OpenAI, through ${owner}'s computer and ChatGPT plan`
      : `a model on ${owner}'s own computer`;
  }
  if (!row.provider || !row.key_sealed) return null;
  const by = COMPANY[row.provider];
  const { model_company: maker } = row;
  return maker && maker !== by ? `${maker}, through ${by}` : by;
}

const shownRun = (run: BotRunRow) => ({
  id: run.id,
  at: run.at,
  askerId: run.asker_id,
  askerName: run.asker_name,
  channelId: run.place_id === run.server_id ? run.channel_id : null,
  result: run.result,
  reason: run.reason,
  steps: run.steps,
  read: run.messages_read,
  documents: run.documents,
  apps: listIn(run.apps),
  files: run.files,
  costUsd: inDollars(run.cost),
  seconds: run.ended_at
    ? Math.max(
        0,
        Math.round((Date.parse(run.ended_at) - Date.parse(run.at)) / 1000),
      )
    : 0,
  model: run.model,
  messageId: run.message_id,
  task: run.task,
  byWebhook: run.batch_id !== null,
});
