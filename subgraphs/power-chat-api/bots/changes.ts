/**
 * What bots change in other apps. A bot only ever proposes: its answer has a
 * card that shows what would happen, and somebody who may do it themselves
 * says yes. What an administrator allowed to go ahead without that is a card,
 * too, and the yes is that of whoever asked.
 *
 * Each step is taken as the owner or, for signed actions, the signer, on this
 * Switchboard, which checks each step. No right is kept from one moment for
 * the next: owner, whoever says yes, app and plan are looked at anew.
 *
 * An app may go on by itself after a change, such as reading a page that was
 * added. Then it is asked how that went, at growing distances and with the
 * same rights looked at anew each time, until the card can say how it ended.
 *
 * It happens once or not at all. The step from PROPOSED to RUNNING is one
 * change in the database, which only one of two clicks or servers can make.
 * From there it isn't tried again by itself, whatever goes wrong.
 */
import { createHash } from "node:crypto";
import { verifyActionSignature } from "@powerhousedao/reactor";
import {
  isMember,
  type ServerState,
  visibleChannelIds,
} from "../permissions.js";
import { AppDoor, allOf, type AppLine } from "./apps.js";
import { AppOffers, sentenceOf } from "./app-offers.js";
import {
  type AssistantChange,
  assistantsHere,
  type ChangeHere,
  type ChangePlan,
  type ChangeReached,
  type ToSign,
} from "./assistants.js";
import { botMember } from "./author.js";
import { areActions } from "./change-actions.js";
import { modeOf } from "./change-modes.js";
import { type Draft, isSamePlan } from "./changes-tool.js";
import { changesIn } from "./cites.js";
import {
  addChange,
  type BotChangeRow,
  changeById,
  changesNamed,
  changesWith,
  type ChangeState,
  dropChangesOf,
  dropProposal,
  dropProposalsOf,
  followed,
  moveChange,
  moveFollowed,
  overdue,
  PLAN_GONE,
  serversWithChanges,
  waitingIn,
} from "./changes-store.js";
import { type BotDeps, type Keys, reasonOf } from "./deps.js";
import { audienceAt } from "./engine.js";
import { refused } from "./input.js";
import { isDirect } from "./job.js";
import { hasOwner } from "./standing.js";
import { appsOf, botById, type BotRow } from "./store.js";

const DAY_MS = 24 * 60 * 60_000;
const KEEP_PROPOSED_MS = 7 * DAY_MS;
/** What an app has for one change, and until when it is given up for lost. */
const RUN_MS = 60_000;
const LOST_MS = 3 * 60_000;
/** Whoever says yes waits this long to see what comes of it. */
const WAIT_MS = 8_000;
/** An app that goes on is asked after this, then after ever longer. */
const FOLLOW_FIRST_MS = 3_000;
const FOLLOW_MOST_MS = 2 * 60_000;
/** So long, and what isn't over by then is left to people. */
const FOLLOW_FOR_MS = 15 * 60_000;
/** One that nobody asked about for so long was left by a server that stopped. */
const FOLLOW_LOOK_MS = 60_000;
/** After a start, so that the apps have left their offers. */
const FOLLOW_START_MS = 15_000;
const MOST_FOLLOW = 4_000;
const MOST_RESULT = 500;
const MOST_DOCUMENTS = 50;
const MOST_LINKS = 3;

/** Who looks at a change or decides it, in the place that it belongs to. */
export type ChangesBy = {
  serverId: string;
  state: ServerState;
  actor: string;
  /** The browser key from the authenticated request, for a signed yes. */
  appKey?: string;
};

/**
 * A document of the app. Where it isn't one but a page of the app, its kind is
 * empty and its id is what follows the address of the drive: an older chat on
 * either side knows no other field.
 */
type Shown = { id: string; title: string; driveId: string; kind: string };
/** All that it takes to do it, as it was found a moment ago. */
type Able = {
  bot: BotRow;
  chat: ServerState;
  offers: AppOffers;
  line: AppLine;
  change: AssistantChange;
};

export const noChange = () =>
  refused("There is no such change any more.", "CHANGE_NOT_FOUND");
const nameIn = (state: ServerState, id: string) =>
  state.members.find((m) => m.id === id)?.name;
const isSignedIn = (id: string) => /^0x[0-9a-f]{40}$/i.test(id);
const isoOf = (at: number) => new Date(at).toISOString();
const planOf = (row: BotChangeRow): ChangePlan => ({
  title: row.title,
  lines: JSON.parse(row.lines) as ChangePlan["lines"],
  touches: JSON.parse(row.touches) as string[],
  basis: row.basis,
  todo: JSON.parse(row.todo) as unknown,
});

/** How its card shows it: it is over once the app that goes on is, too. */
const shownState = ({ state, reached }: BotChangeRow): ChangeState => {
  if (state !== "DONE") return state;
  if (reached === "WAITING") return "RUNNING";
  return reached === "STUCK" ? "FAILED" : "DONE";
};
const REACHED = {
  WAITING: "done, and the app is still going on with it",
  WELL: "done",
  STUCK: "done, but the app couldn't bring it to its end",
} as const;
const NOT_FOLLOWED = { follow: null, follow_at: null } as const;

/** How a change stands, for the AI that proposed it. */
const STANDS: Record<ChangeState, string> = {
  PROPOSED: "nobody has said yes yet, so nothing was changed",
  RUNNING: "it is being done right now",
  DONE: "somebody said yes, and it is done",
  DECLINED: "somebody said no, so nothing was changed",
  FAILED: "it didn't work",
  UNKNOWN: "it was interrupted, and nobody knows whether it was done",
  EXPIRED: "it is over without a yes, so nothing was changed",
};

export class Changes {
  /** What goes on beside the callers, for a clean end. */
  private readonly tasks = new Set<Promise<void>>();
  private isOn = false;
  private isStopped = false;
  /** Only there while something is followed: a server at rest asks nothing. */
  private timer: ReturnType<typeof setTimeout> | undefined;
  private wakesAt = Infinity;
  private looking: Promise<void> | null = null;

  constructor(
    private readonly deps: BotDeps,
    private readonly keys: () => Keys | null,
  ) {}

  /** Goes on following what was followed before a restart. */
  start(): void {
    this.isOn = true;
    this.wake(FOLLOW_START_MS);
  }

  async stop(): Promise<void> {
    this.isOn = false;
    this.isStopped = true;
    clearTimeout(this.timer);
    await this.settled();
  }

  /** When nothing goes on any more. */
  async settled(): Promise<void> {
    while (this.tasks.size > 0) await Promise.allSettled([...this.tasks]);
  }

  private aside(what: string, task: () => Promise<void>): Promise<void> {
    const run: Promise<void> = task()
      .catch((error: unknown) =>
        this.deps.warn(`${what} failed: ${reasonOf(error)}`),
      )
      .finally(() => this.tasks.delete(run));
    this.tasks.add(run);
    return run;
  }

  // ── what a bot proposes ─────────────────────────────────────────────────

  /**
   * Keeps what goes out as cards with a message, until somebody decides. Gives
   * what takes them back, for when that message isn't posted.
   */
  async propose(
    drafts: readonly Draft[],
    of: {
      bot: BotRow;
      placeId: string;
      channelId: string;
      messageId: string;
      asker: { id: string; name: string };
    },
  ): Promise<() => Promise<void>> {
    const nothing = () => Promise.resolve();
    if (drafts.length === 0) return nothing;
    // It is posted already, as after a restart, and its cards are others.
    if ((await this.deps.find([of.messageId])).length > 0) return nothing;
    const db = await this.deps.db();
    const now = this.deps.now();
    const takeBack = async () => {
      for (const { id } of drafts) await dropProposal(db, id);
    };
    const keep = async ({
      id,
      driveId,
      appName,
      change,
      needsSignature,
      args,
      plan,
    }: Draft) => {
      const row: BotChangeRow = {
        id,
        bot_id: of.bot.id,
        bot_name: of.bot.name,
        owner: of.bot.owner,
        server_id: of.bot.server_id,
        place_id: of.placeId,
        channel_id: of.channelId,
        message_id: of.messageId,
        asker_id: of.asker.id,
        asker_name: of.asker.name,
        drive_id: driveId,
        app_name: appName,
        ...change,
        needs_signature: needsSignature,
        title: plan.title,
        lines: JSON.stringify(plan.lines),
        touches: JSON.stringify(plan.touches),
        args: JSON.stringify(args),
        basis: plan.basis,
        todo: JSON.stringify(plan.todo),
        seal: "",
        state: "PROPOSED",
        at: isoOf(now),
        ends_at: isoOf(now + KEEP_PROPOSED_MS),
        decided_by: null,
        decided_by_name: null,
        decided_at: null,
        result: null,
        documents: "[]",
        reached: null,
        ...NOT_FOLLOWED,
      };
      row.seal = this.sealOf(row);
      await addChange(db, row);
    };
    try {
      for (const draft of drafts) await keep(draft);
    } catch (error) {
      await takeBack();
      throw error;
    }
    return takeBack;
  }

  /** Takes back what an earlier server kept for a message that never came. */
  async dropFor(messageId: string): Promise<void> {
    await dropProposalsOf(await this.deps.db(), messageId);
  }

  /**
   * If a message is there, earlier cards for the same as its own are over:
   * said once more, perhaps with something else in it, the newest counts. It
   * never fails, and may be done again.
   */
  replace(
    of: Pick<BotChangeRow, "place_id" | "channel_id" | "message_id">,
  ): Promise<void> {
    return this.aside("replacing a bot's changes", async () => {
      const db = await this.deps.db();
      const result = "There is a newer proposal.";
      const rows = await changesWith(db, of);
      if (rows.length === 0) return;
      const message = (await this.deps.find([of.message_id])).at(0);
      // Those of a try that never got as far as a message are in none.
      const shown = new Set(changesIn(message?.content ?? ""));
      for (const row of rows) {
        if (!shown.has(row.id)) continue;
        for (const other of await waitingIn(db, row)) {
          if (other.at >= row.at || other.drive_id !== row.drive_id) continue;
          if (other.name !== row.name || other.title !== row.title) continue;
          await this.end(other, "EXPIRED", { result }, ["PROPOSED"]);
        }
      }
    });
  }

  /**
   * What goes ahead without a card's yes, now that the card can be seen. It
   * is the asker who lets it happen, so all is checked for them; where
   * anything is in the way, the card stays and waits.
   */
  goAhead(drafts: readonly Draft[], askerId: string): void {
    const ids = drafts.filter(({ atOnce }) => atOnce).map(({ id }) => id);
    if (ids.length === 0) return;
    void this.aside("a bot's change", async () => {
      for (const id of ids) {
        const row = await changeById(await this.deps.db(), id);
        if (row?.state !== "PROPOSED") continue;
        const able = await this.ableFor(row, askerId);
        if (typeof able === "string") continue;
        const { line, change } = able;
        if (modeOf(line.modes, change) !== "DIRECT") continue;
        await (
          await this.begin(row, able, askerId)
        )?.done;
      }
    });
  }

  /**
   * How changes stand, by their ids, for the AI. What came of one is said by
   * its app, so it is only told where all who read the answer can open that.
   */
  async stands(
    bot: BotRow,
    ids: readonly string[],
    isOpen: (driveId: string) => Promise<boolean>,
  ): Promise<ReadonlyMap<string, string>> {
    const rows = await changesNamed(await this.deps.db(), bot.server_id, ids);
    const stands = new Map<string, string>();
    for (const row of rows) {
      this.takeOver(row);
      const state = this.stateOf(row);
      const stand =
        state === "DONE" && row.reached ? REACHED[row.reached] : STANDS[state];
      const isTold = row.result !== null && (await isOpen(row.drive_id));
      stands.set(
        row.id,
        isTold
          ? `${stand}. Its card says: ${JSON.stringify(row.result)}`
          : stand,
      );
    }
    return stands;
  }

  /**
   * Binds a proposal to what it was: whoever can write to the database can't
   * have another plan carried out with somebody's yes to this one.
   */
  private sealOf(row: BotChangeRow): string {
    const box = this.keys();
    if (!box) throw new Error("There is no key to seal a change with");
    return box.seal(digestOf(row), `change:${row.id}`);
  }
  private isWhole(row: BotChangeRow): boolean {
    try {
      const said = this.keys()?.open(row.seal, `change:${row.id}`);
      return said === digestOf(row);
    } catch {
      return false;
    }
  }

  // ── what is shown ───────────────────────────────────────────────────────

  /** The place that a change belongs to, for asking who may go there. */
  async placeOf(id: string): Promise<string | null> {
    return (await changeById(await this.deps.db(), id))?.place_id ?? null;
  }

  /** Null when it is gone, or was proposed where they can't look. */
  async one(by: ChangesBy, id: string) {
    const row = await this.seen(by, id);
    return row && this.shown(row, by.actor);
  }

  /** One in a place, wherever its card is linked, if they see that place. */
  private async seen(by: ChangesBy, id: string): Promise<BotChangeRow | null> {
    const row = await this.visible(by, id);
    return row && this.upToDate(row);
  }

  private async visible(
    by: ChangesBy,
    id: string,
  ): Promise<BotChangeRow | null> {
    const row = await changeById(await this.deps.db(), id);
    if (
      row?.place_id !== by.serverId ||
      !isMember(by.state, by.actor) ||
      !visibleChannelIds(by.state, by.actor).has(row.channel_id)
    ) {
      return null;
    }
    return row;
  }

  private async shown(row: BotChangeRow, viewer: string) {
    const chat = await this.deps.chat(row.server_id);
    const isOpen = await this.deps.apps
      .mayRead(row.drive_id, viewer)
      .catch(() => false);
    this.takeOver(row);
    const { state } = row;
    const isProposed = state === "PROPOSED";
    const able = isProposed ? await this.ableFor(row, viewer) : null;
    return {
      id: row.id,
      botId: botMember(row.bot_id),
      serverId: row.place_id,
      channelId: row.channel_id,
      messageId: row.message_id,
      askerId: row.asker_id,
      askerName: (chat && nameIn(chat, row.asker_id)) ?? row.asker_name,
      driveId: row.drive_id,
      appName: row.app_name,
      label: row.label,
      title: row.title,
      lines: isOpen
        ? planOf(row).lines.map(({ label, before, after }) => ({
            label,
            before: before ?? null,
            after,
          }))
        : [],
      careful: row.careful,
      needsSignature:
        !!row.needs_signature ||
        !!(able && typeof able !== "string" && able.change.sign),
      state: shownState(row),
      at: row.at,
      endsAt: isProposed ? row.ends_at : null,
      mayDecide: able !== null && typeof able !== "string",
      whyNot: typeof able === "string" ? able : null,
      decidedBy: row.decided_by,
      decidedByName:
        row.decided_by &&
        ((chat && nameIn(chat, row.decided_by)) ?? row.decided_by_name),
      decidedAt: row.decided_at,
      result: isOpen ? row.result : null,
      documents: isOpen ? (JSON.parse(row.documents) as Shown[]) : [],
    };
  }

  // ── whose time is over ──────────────────────────────────────────────────

  /** How it stands now, also where nobody has noted it yet. */
  private stateOf({ state, ends_at, decided_at }: BotChangeRow): ChangeState {
    const now = this.deps.now();
    if (state === "PROPOSED" && Date.parse(ends_at) <= now) return "EXPIRED";
    const isLost =
      state === "RUNNING" && Date.parse(decided_at ?? "") < now - LOST_MS;
    return isLost ? "UNKNOWN" : state;
  }

  private async upToDate(row: BotChangeRow): Promise<BotChangeRow> {
    const state = this.stateOf(row);
    if (state === row.state) return row;
    const result = state === "UNKNOWN" ? nobodyKnows(row) : null;
    await this.end(row, state, { result }, [row.state]);
    return (await changeById(await this.deps.db(), row.id)) ?? row;
  }

  async tidy(): Promise<void> {
    this.wake(0);
    const db = await this.deps.db();
    const now = this.deps.now();
    const since = isoOf(now - LOST_MS);
    for (const row of await overdue(db, { now: isoOf(now), since })) {
      await this.upToDate(row);
    }
    for (const serverId of await serversWithChanges(db)) {
      if (await this.deps.isGone(serverId)) await dropChangesOf(db, serverId);
    }
  }

  // ── whether it may ──────────────────────────────────────────────────────

  /**
   * What it takes for somebody to have it done now, or a sentence that says
   * why they can't. About an app that they can't open it says nothing more.
   */
  private async ableFor(
    row: BotChangeRow,
    actor: string,
  ): Promise<Able | string> {
    try {
      return await this.lookedAt(row, actor);
    } catch (error) {
      // Who can't be asked hasn't said yes.
      this.deps.warn(`a change couldn't be looked at: ${reasonOf(error)}`);
      return `${row.app_name} can't be reached right now.`;
    }
  }
  private async lookedAt(
    row: BotChangeRow,
    actor: string,
  ): Promise<Able | string> {
    const { apps } = this.deps;
    const { app_name: app, bot_name: botName, server_id: serverId } = row;
    if (!(await apps.mayRead(row.drive_id, actor))) {
      return `You can't open ${app}, so you can't decide this.`;
    }
    const db = await this.deps.db();
    const bot = await botById(db, row.bot_id);
    if (!bot) return `${botName} was deleted.`;
    const chat = await this.deps.chat(serverId);
    if (!chat) return "The chat was deleted.";
    if ((await this.deps.find([row.message_id])).at(0)?.deleted) {
      return "The message with this card was deleted.";
    }
    const isIn = await this.isThere(row, chat, actor);
    if (!isIn) return "You can't open the place where this was proposed.";
    if (bot.paused || !isMember(chat, botMember(bot.id))) {
      return `${botName} is paused.`;
    }
    const isOut = await this.deps.isShutOut(serverId, bot.owner);
    if (bot.owner !== row.owner || !hasOwner(chat, bot, isOut)) {
      return `Whoever answered for ${botName} doesn't any more. Ask it again once somebody does.`;
    }
    const offers = await this.offersFor(row, bot, actor);
    const found = offers.changeIn(row.drive_id, row.name);
    if (!found || (row.needs_signature && !found.change.sign)) {
      return `${botName} may not change this in ${app} from here any more.`;
    }
    const { line, change } = found;
    const mayAll = (id: string) => offers.mayDo(line, change, planOf(row), id);
    if (!(await mayAll(actor))) {
      return isSignedIn(actor)
        ? `You may not change this in ${app} yourself, so you can't decide it.`
        : `Only somebody who is signed in and may change this in ${app} can decide it.`;
    }
    if (!(await mayAll(bot.owner))) {
      return `${nameIn(chat, bot.owner) ?? bot.owner_name}, who answers for ${botName}, may not change this in ${app} any more.`;
    }
    return { bot, chat, offers, ...found };
  }

  private async isThere(
    { place_id, server_id, channel_id }: BotChangeRow,
    chat: ServerState,
    actor: string,
  ): Promise<boolean> {
    if (await this.deps.isShutOut(place_id, actor)) return false;
    if (place_id === server_id) {
      return (
        isMember(chat, actor) && visibleChannelIds(chat, actor).has(channel_id)
      );
    }
    const conversation = await this.deps.conversation(place_id);
    return !!conversation?.participants.some(({ id }) => id === actor);
  }

  /** What the app offers there now, through the same door as for a question. */
  private async offersFor(
    row: BotChangeRow,
    bot: BotRow,
    actor: string,
  ): Promise<AppOffers> {
    const { deps } = this;
    const conversation =
      row.place_id === row.server_id
        ? null
        : await deps.conversation(row.place_id);
    const place = { conversation, channelId: row.channel_id };
    const door = new AppDoor({
      apps: deps.apps,
      now: () => deps.now(),
      owner: bot.owner,
      asker: row.asker_id,
      lines: async () =>
        (await appsOf(await deps.db(), [bot.id])).filter(
          ({ drive_id }) => drive_id === row.drive_id,
        ),
      audience: () => audienceAt(deps, bot, place, actor),
      place: isDirect(place) ? "DIRECT" : "CHANNEL",
      alsoDirectly: false,
      doing: () => undefined,
      warn: (text) => deps.warn(text),
    });
    await door.begin();
    const people = async () => {
      const members = (await deps.chat(bot.server_id))?.members ?? [];
      return new Map(members.map(({ id, name }) => [id.toLowerCase(), name]));
    };
    const now = () => deps.now();
    const offers = new AppOffers(door, deps.apps, now, people);
    await offers.begin();
    return offers;
  }

  // ── yes or no ───────────────────────────────────────────────────────────

  /** A look only. Even expiry is left for the usual card reads to record. */
  async toSign(by: ChangesBy, id: string): Promise<ToSign[]> {
    const row = await this.visible(by, id);
    if (!row || this.stateOf(row) !== "PROPOSED") throw noChange();
    const able = await this.ableFor(row, by.actor);
    if (typeof able === "string") throw refused(able, "FORBIDDEN");
    const { offers, line, change } = able;
    if (!change.sign) throw unexpectedSignature();
    if (!isSignedIn(by.actor) || !by.appKey) throw signIn();
    const plan = await this.checkedPlan(row, able, by.actor);
    if (typeof plan === "string") throw refused(plan, "INVALID");
    let documents: ToSign[];
    try {
      documents = await offers.toSign(
        line,
        change.sign,
        plan.todo,
        by.actor.toLowerCase(),
      );
    } catch (error) {
      throw refused(
        sentenceOf(error) ?? "This change couldn't be prepared.",
        "INVALID",
      );
    }
    if (!areActions(documents, false) || !withinPlan(documents, plan)) {
      throw refused("The app didn't give actions for this change.", "INVALID");
    }
    // Somebody may have decided while the app was reading.
    const now = await this.visible(by, id);
    if (
      !now ||
      this.stateOf(now) !== "PROPOSED" ||
      now.seal !== row.seal ||
      !this.isWhole(now)
    )
      throw noChange();
    return documents;
  }

  /** Whoever comes second gets to see what came of the first. */
  async decide(by: ChangesBy, id: string, yes: boolean, signed?: unknown) {
    const { actor } = by;
    const row = await this.seen(by, id);
    if (!row) throw noChange();
    if (
      signed != null &&
      (!yes || (row.state !== "PROPOSED" && !row.needs_signature))
    )
      throw unexpectedSignature();
    if (row.state === "PROPOSED") {
      const able = await this.ableFor(row, actor);
      if (typeof able === "string") throw refused(able, "FORBIDDEN");
      if (signed != null && !able.change.sign) throw unexpectedSignature();
      if (yes) {
        const documents = able.change.sign
          ? await this.verified(row, by, signed)
          : undefined;
        const begun = await this.begin(row, able, actor, documents);
        if (begun) await soon(begun.done);
      } else {
        const decided = this.decidedBy(actor, able.chat);
        await this.end(row, "DECLINED", decided, ["PROPOSED"]);
      }
    }
    const now = await this.seen(by, id);
    if (!now) throw noChange();
    return this.shown(now, actor);
  }

  private async verified(
    row: BotChangeRow,
    { actor, appKey }: ChangesBy,
    signed: unknown,
  ): Promise<ToSign[]> {
    if (signed == null) {
      throw refused(
        "Reload the page, then say yes once more.",
        "SIGNATURE_NEEDED",
      );
    }
    if (!isSignedIn(actor) || !appKey) throw signIn();
    const invalid = () =>
      refused("The signatures don't match this change.", "INVALID");
    if (
      !this.isWhole(row) ||
      !areActions(signed, true) ||
      !withinPlan(signed, planOf(row))
    )
      throw invalid();
    for (const { documentId, actions } of signed) {
      for (const action of actions) {
        const signer = action.context?.signer;
        if (
          signer?.user?.address !== actor.toLowerCase() ||
          typeof signer.user.networkId !== "string" ||
          !Number.isSafeInteger(signer.user.chainId) ||
          signer.app?.key !== appKey ||
          typeof signer.app.name !== "string" ||
          signer.signatures?.length !== 1
        )
          throw invalid();
        const verdict = await verifyActionSignature(
          action,
          { documentId, branch: "main", policy: "v2-required" },
          "mutation",
        );
        if (!verdict.ok) throw invalid();
      }
    }
    return signed;
  }

  private decidedBy(actor: string, chat: ServerState) {
    return {
      decided_by: actor,
      decided_by_name: nameIn(chat, actor) ?? actor,
      decided_at: isoOf(this.deps.now()),
    };
  }

  /** Takes it on, unless somebody was faster; `done` never fails. */
  private async begin(
    row: BotChangeRow,
    able: Able,
    actor: string,
    documents?: ToSign[],
  ): Promise<{ done: Promise<void> } | null> {
    const { chat } = able;
    const decided = this.decidedBy(actor, chat);
    const isMine = await moveChange(
      await this.deps.db(),
      row.id,
      { state: "RUNNING", ...decided, needs_signature: !!documents },
      ["PROPOSED"],
    );
    if (!isMine) return null;
    this.tell(row);
    const names = {
      bot: able.bot.name,
      owner: nameIn(chat, row.owner) ?? able.bot.owner_name,
      asker: nameIn(chat, row.asker_id) ?? row.asker_name,
      decided: decided.decided_by_name,
    };
    // Not awaited here: whoever said yes may be gone before it is done.
    return {
      done: this.aside("a bot's change", () =>
        this.run(row, able, actor, names, documents),
      ),
    };
  }

  private async checkedPlan(
    row: BotChangeRow,
    { offers, line, change }: Able,
    actor: string,
  ): Promise<ChangePlan | string> {
    const { app_name: app } = row;
    if (!this.isWhole(row)) {
      return "Nothing was changed: this isn't what was proposed any more. Ask again.";
    }
    const planned = planOf(row);
    try {
      const args = JSON.parse(row.args) as Record<string, unknown>;
      const { signal } = new AbortController();
      const plan = await offers.planOf(line, change, args, signal);
      if (!isSamePlan(plan, planned)) {
        return `Nothing was changed: something in ${app} is different now from when this was proposed. Ask again.`;
      }
      // Reading takes a while, and a right can end meanwhile.
      const mayStill = await allOf([row.owner, actor], (id) =>
        offers.mayDo(line, change, planned, id),
      );
      if (!mayStill) {
        return `Nothing was changed: not everybody it takes may change this in ${app} any more.`;
      }
      return planned;
    } catch (error) {
      const why = sentenceOf(error) ?? `${app} can't be reached right now.`;
      return `Nothing was changed. ${why}`;
    }
  }

  private async run(
    row: BotChangeRow,
    able: Able,
    actor: string,
    by: { bot: string; owner: string; asker: string; decided: string },
    signed?: ToSign[],
  ): Promise<void> {
    const { apps } = this.deps;
    const { offers, line, change } = able;
    const { app_name: app } = row;
    const failed = (why: string) =>
      this.end(row, "FAILED", { result: why }, ["RUNNING"]);
    const planned = await this.checkedPlan(row, able, actor);
    if (typeof planned === "string") return failed(planned);
    let [sent, refusals, isTooLong] = [0, 0, false];
    const mutate =
      (who: string): ChangeHere =>
      async (...mutation) => {
        sent += 1;
        try {
          return await apps.change(who, ...mutation);
        } catch (error) {
          if (/forbidden|permission/i.test(reasonOf(error))) refusals += 1;
          throw error;
        }
      };
    const address = actor.toLowerCase();
    let got: unknown;
    try {
      got = await offers.carryOut(
        line,
        change,
        planned.todo,
        {
          change: mutate(row.owner),
          by,
          changeId: row.id,
          ...(signed && {
            signed: { by: address, documents: signed, send: mutate(address) },
          }),
        },
        RUN_MS,
        () => {
          isTooLong = true;
        },
      );
    } catch (error) {
      this.deps.warn(`a bot's change didn't work: ${reasonOf(error)}`);
      if (isTooLong) {
        const result = nobodyKnows(row);
        return this.end(row, "UNKNOWN", { result }, ["RUNNING"]);
      }
      const said = sentenceOf(error);
      if (said !== null) return failed(said);
      if (sent === 0) return failed(`Nothing was changed. It didn't work.`);
      // One that is still on its way, or ended unclearly, may have been done.
      const isRefused = refusals === sent;
      if (signed && isRefused)
        return failed(`Nothing was changed. ${app} refused this change.`);
      return failed(
        isRefused
          ? `Nothing was changed. ${by.owner}, who answers for ${by.bot}, may not do this in ${app}.`
          : `It didn't work, and part of it may have been done. Look into ${app} before you ask again.`,
      );
    }
    // Not in the `try`: what breaks from here on is no failure of the change.
    const { text, documents } = await this.cameOf(row, got);
    const what = change.follow && followIn(got);
    const goesOn = what
      ? {
          reached: "WAITING" as const,
          follow: what,
          follow_at: isoOf(this.deps.now() + FOLLOW_FIRST_MS),
          // At each look its app is asked again who may do this.
          todo: row.todo,
        }
      : {};
    await this.end(row, "DONE", { result: text, documents, ...goesOn }, [
      "RUNNING",
    ]);
    if (what) this.wake(FOLLOW_FIRST_MS);
  }

  // ── what the app goes on with ───────────────────────────────────────────

  /** Asks the apps that are due how it went; one look at a time. */
  look(): Promise<void> {
    this.looking ??= this.aside("following bots' changes", () =>
      this.lookNow(),
    ).finally(() => {
      this.looking = null;
    });
    return this.looking;
  }

  /** Looks after so long, or earlier when that was asked for already. */
  private wake(inMs: number): void {
    const at = Date.now() + inMs;
    if (!this.isOn || at >= this.wakesAt) return;
    clearTimeout(this.timer);
    this.wakesAt = at;
    this.timer = setTimeout(() => {
      this.wakesAt = Infinity;
      // A look that goes on already may have missed what this one is for.
      void (this.looking ?? Promise.resolve()).then(() => this.look());
    }, inMs);
    this.timer.unref();
  }

  /** The server that followed it may be gone: whoever sees its card goes on. */
  private takeOver({ reached, follow_at }: BotChangeRow): void {
    const isLeft =
      reached === "WAITING" &&
      Date.parse(follow_at ?? "") < this.deps.now() - FOLLOW_LOOK_MS;
    if (isLeft) this.wake(0);
  }

  private async lookNow(): Promise<void> {
    try {
      const next = await this.askDue();
      if (next !== null) this.wake(next);
    } catch (error) {
      this.wake(FOLLOW_LOOK_MS);
      throw error;
    }
  }

  /** Asks about all that are due; gives how long the next has, if there is one. */
  private async askDue(): Promise<number | null> {
    const db = await this.deps.db();
    let next: number | null = null;
    for (const row of await followed(db)) {
      if (this.isStopped) return null;
      const now = this.deps.now();
      const due = Date.parse(row.follow_at ?? "") - now;
      if (due > 0) {
        next = Math.min(next ?? due, due);
        continue;
      }
      const since = now - Date.parse(row.decided_at ?? row.at);
      const pause = Math.min(
        FOLLOW_MOST_MS,
        Math.max(FOLLOW_FIRST_MS, since / 2),
      );
      next = Math.min(next ?? pause, pause);
      // Whoever moves it on asks: a server that stops now leaves it to the next.
      const follow_at = isoOf(now + pause);
      if (!(await moveFollowed(db, row, { follow_at }))) continue;
      await this.follow({ ...row, follow_at }, since >= FOLLOW_FOR_MS);
    }
    return next;
  }

  private isOffered(name: string): boolean {
    return assistantsHere((text) => this.deps.warn(text)).some(
      ({ changes = [] }) => changes.some((change) => change.name === name),
    );
  }

  private async follow(row: BotChangeRow, isLast: boolean): Promise<void> {
    const { app_name: app } = row;
    let reached: ChangeReached;
    try {
      const able = await this.lookedAt(row, row.decided_by ?? row.owner);
      if (typeof able === "string") {
        // Right after a restart an app may not have left its offer yet.
        if (!this.isOffered(row.name)) throw new Error("its app isn't there");
        reached = {
          state: "STUCK",
          text: `It was done, but what came of it can't be followed from here any more. Look into ${app}.`,
        };
      } else {
        const { offers, line, change } = able;
        const what = JSON.parse(row.follow ?? "null") as unknown;
        reached = reachedFrom(await offers.followed(line, change, what));
      }
    } catch (error) {
      this.deps.warn(`a bot's change couldn't be followed: ${reasonOf(error)}`);
      if (!isLast) return;
      reached = { state: "WAITING", text: "It was done." };
    }
    const isOver = reached.state !== "WAITING";
    const isLeft = !isOver && isLast;
    const result = isLeft
      ? `${reached.text} That took longer than I could wait: look into ${app}.`
      : reached.text;
    if (!isOver && !isLeft && result === row.result) return;
    const moved = await moveFollowed(await this.deps.db(), row, {
      result,
      reached: isLeft ? "STUCK" : reached.state,
      ...(isOver || isLeft ? { ...NOT_FOLLOWED, todo: PLAN_GONE.todo } : {}),
    });
    if (moved) this.tell(row);
  }

  /** What an app says that it has done, of what is really there. */
  private async cameOf(
    row: BotChangeRow,
    got: unknown,
  ): Promise<{ text: string; documents: string }> {
    const { text, documents, links } = (got ?? {}) as Record<string, unknown>;
    const said = resultFrom(text);
    const types = await this.deps.apps
      .documentsIn(row.drive_id)
      .catch(() => new Map<string, string>());
    const list = Array.isArray(documents) ? (documents as unknown[]) : [];
    const shown = list.slice(0, MOST_DOCUMENTS).flatMap((one): Shown[] => {
      const { id, title } = (one ?? {}) as Record<string, unknown>;
      const kind = typeof id === "string" ? types.get(id) : undefined;
      return kind !== undefined && typeof title === "string"
        ? [
            {
              id: id as string,
              title: title.slice(0, 255),
              driveId: row.drive_id,
              kind,
            },
          ]
        : [];
    });
    const all = [...linksFrom(links, row.drive_id), ...shown];
    return { text: said || "Done.", documents: JSON.stringify(all) };
  }

  /** It is over, unless it isn't in one of these states any more. */
  private async end(
    row: BotChangeRow,
    state: ChangeState,
    more: Partial<BotChangeRow>,
    from: readonly ChangeState[],
  ): Promise<void> {
    const db = await this.deps.db();
    const change = { ...PLAN_GONE, ...more, state };
    if (await moveChange(db, row.id, change, from)) this.tell(row);
  }

  private tell({ place_id, channel_id, message_id, id }: BotChangeRow): void {
    this.deps.changeTold(place_id, channel_id, message_id, id);
  }
}

/** A sentence of an app, as a card shows it. */
/** Only within the app: it says what follows its own address, and nothing before. */
const linksFrom = (links: unknown, driveId: string): Shown[] =>
  (Array.isArray(links) ? (links as unknown[]) : [])
    .flatMap((one): Shown[] => {
      const { label, at } = (one ?? {}) as Record<string, unknown>;
      const title = resultFrom(label).slice(0, 40);
      return title && typeof at === "string" && /^[?#][!-~]{1,250}$/.test(at)
        ? [{ id: at, title, driveId, kind: "" }]
        : [];
    })
    .slice(0, MOST_LINKS);

const resultFrom = (text: unknown): string =>
  typeof text === "string"
    ? text
        .replace(/[\p{C}\s]+/gu, " ")
        .trim()
        .slice(0, MOST_RESULT)
    : "";

/** What an app wants to be asked with; null when it is done with it. */
function followIn(got: unknown): string | null {
  const { follow } = (got ?? {}) as { follow?: unknown };
  try {
    const json = JSON.stringify(follow ?? null);
    return json === "null" || json.length > MOST_FOLLOW ? null : json;
  } catch {
    // It isn't JSON, so there is nothing to ask with.
    return null;
  }
}

function reachedFrom(given: unknown): ChangeReached {
  const { state, text } = (given ?? {}) as Partial<ChangeReached>;
  const said = resultFrom(text);
  if ((state !== "WAITING" && state !== "WELL" && state !== "STUCK") || !said)
    throw new Error("its answer has another shape");
  return { state, text: said };
}

const nobodyKnows = ({ app_name }: BotChangeRow) =>
  `It was interrupted, and nobody knows whether it was done. Look into ${app_name} before you ask for it again.`;

/** Until it is done, or until people would wonder. */
async function soon(done: Promise<void>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const enough = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, WAIT_MS);
  });
  await Promise.race([done, enough]);
  clearTimeout(timer);
}

const withinPlan = (documents: ToSign[], plan: ChangePlan) =>
  documents.every(({ documentId }) => plan.touches.includes(documentId));
const unexpectedSignature = () =>
  refused("This decision doesn't need a signature.", "INVALID");
const signIn = () => refused("Sign in with Renown to do this.", "FORBIDDEN");

/** All of a proposal that somebody says yes to. */
const digestOf = (row: BotChangeRow): string =>
  createHash("sha256")
    .update(
      JSON.stringify([
        row.id,
        row.bot_id,
        row.owner,
        row.server_id,
        row.place_id,
        row.channel_id,
        row.message_id,
        row.asker_id,
        row.asker_name,
        row.drive_id,
        row.app_name,
        row.name,
        row.label,
        row.careful,
        row.title,
        row.lines,
        row.touches,
        row.args,
        row.basis,
        row.todo,
        row.ends_at,
        // Keep the seals of earlier, unsigned proposals valid.
        ...(row.needs_signature ? [true] : []),
      ]),
    )
    .digest("hex");
