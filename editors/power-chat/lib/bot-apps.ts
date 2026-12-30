/**
 * The other apps that a bot reads, as its page knows them: asked for once the
 * page opens, kept while it is open, and put in few words.
 */
import { useEffect, useMemo } from "react";
import type { Bot, BotApp, ChatApi } from "./api.js";
import { MODES } from "./bot-changes.js";

type Known = {
  /** Null until the server has told once. */
  apps: BotApp[] | null;
  /** Nothing is known, and the last try went wrong. */
  failed: boolean;
};

export class BotAppsBook {
  private known: Known = { apps: null, failed: false };
  private readonly watchers = new Set<() => void>();
  private asked = 0;
  /** The newest answer there is: a slower one to an older question is over. */
  private heard = 0;
  private looking: Promise<void> | null = null;
  /** Something is to be asked once the page is seen again. */
  private due = false;

  constructor(
    private readonly ask: () => Promise<BotApp[]>,
    private readonly isHidden = () => document.hidden,
  ) {}

  readonly watch = (tell: () => void) => {
    this.watchers.add(tell);
    return () => void this.watchers.delete(tell);
  };
  readonly read = (): Known => this.known;

  private set(known: Known): void {
    this.known = known;
    for (const tell of this.watchers) tell();
  }

  /**
   * Asks how they are now; what is there stays until then. With `again`, an
   * answer that is on its way already is too old.
   */
  look(again = false): Promise<void> {
    if (this.isHidden()) {
      this.due = true;
      return Promise.resolve();
    }
    this.due = false;
    if (this.looking && !again) return this.looking;
    if (this.known.failed) this.set({ apps: null, failed: false });
    const mine = ++this.asked;
    const looking = this.ask()
      .then((apps) => {
        if (mine <= this.heard) return;
        this.heard = mine;
        this.set({ apps, failed: false });
      })
      .catch(() => {
        // What is known stays, and may be a little old.
        if (mine === this.asked && !this.known.apps)
          this.set({ apps: null, failed: true });
      })
      .finally(() => {
        if (this.looking === looking) this.looking = null;
      });
    this.looking = looking;
    return looking;
  }

  /** The page is seen again. */
  readonly seen = () => {
    if (this.due) void this.look();
  };

  /** Changes something. The server answers with how they all are then. */
  async change(work: () => Promise<BotApp[]>): Promise<void> {
    const apps = await work();
    this.heard = ++this.asked;
    this.set({ apps, failed: false });
  }
}

const SEEN_AGAIN = "visibilitychange";

/** They are asked for as the page of a bot opens, and as they are `shown`. */
export function useBotAppsBook(
  api: ChatApi,
  serverId: string,
  userId: string,
  { id }: Pick<Bot, "id">,
  { on, shown }: { on: boolean; shown: boolean },
): BotAppsBook {
  const book = useMemo(
    () => new BotAppsBook(() => api.botApps(serverId, userId, id)),
    [api, serverId, userId, id],
  );
  useEffect(() => {
    if (!on) return;
    document.addEventListener(SEEN_AGAIN, book.seen);
    return () => document.removeEventListener(SEEN_AGAIN, book.seen);
  }, [book, on]);
  useEffect(() => {
    if (on && (shown || !book.read().apps)) void book.look();
  }, [book, on, shown]);
  return book;
}

// ── in few words ──────────────────────────────────────────────────────────

/** What keeps an app from being of use, the worst first. */
export type Trouble =
  /** Its drive is there no more. */
  | "GONE"
  /** It gave no answer. */
  | "AWAY"
  /** Whoever runs the bot has lost access to it. */
  | "SHUT"
  /** None of its kinds is ticked. */
  | "NOTHING"
  /** Not everybody in one of the bot's channels can open it. */
  | "CLOSED";

/** What a server calls them that has no `gone` yet. */
const GONE_THERE = "A drive that is gone";
const AWAY_THERE = "An app that can't be reached now";

const isGone = ({ gone, open, name }: BotApp): boolean =>
  gone === undefined ? !open && name === GONE_THERE : gone === true;
const isAway = ({ gone, open, name }: BotApp): boolean =>
  gone === undefined ? !open && name === AWAY_THERE : gone === null;

/** Null when the bot can use it wherever it answers. */
export const troubleOf = (app: BotApp): Trouble | null =>
  isGone(app)
    ? "GONE"
    : isAway(app)
      ? "AWAY"
      : !app.open
        ? "SHUT"
        : app.types.length > 0 && !app.types.some(({ on }) => on)
          ? "NOTHING"
          : app.closedIn.length > 0
            ? "CLOSED"
            : null;

const STATES = new Map<Trouble | null, string>([
  [null, "Works"],
  ["GONE", "Gone"],
  ["AWAY", "No answer"],
  ["SHUT", "No access"],
  ["NOTHING", "Not set up"],
  ["CLOSED", "Not for all"],
]);
/** One or two words for the state. */
export const stateOf = (app: BotApp): string =>
  STATES.get(troubleOf(app)) ?? "";

const countOf = (count: number, one: string, more = `${one}s`) =>
  `${count} ${count === 1 ? one : more}`;
const kinds = (count: number) => countOf(count, "kind");
const channels = (count: number) => countOf(count, "channel");

/** It has tools of its own, and decides itself what they show a bot. */
const UP_TO_IT = "Up to the app";
const kindsRead = (all: number, on: number): string =>
  all === 0
    ? UP_TO_IT
    : on === 0
      ? "Nothing yet"
      : on === all
        ? "Everything"
        : `${on} of ${kinds(all)}`;

/** "Everything", "2 of 3 kinds" */
export const readsShort = ({ kind, topics, types }: BotApp): string =>
  kind === "RECORDS"
    ? kindsRead(types.length, types.filter(({ on }) => on).length)
    : !topics
      ? "Everything"
      : // Which ones is only for those who can open the vault.
        topics.length === 0
        ? "Some topics"
        : countOf(topics.length, "topic");

/** "Asks first", "3 of 5"; null for an app that offers nothing to change. */
export const mayShort = (app: BotApp): string | null => {
  const { changes = [], changesHidden } = app;
  const modes = new Set(changes.map(({ mode }) => mode));
  const on = changes.filter(({ mode }) => mode !== "OFF").length;
  return changes.length === 0
    ? changesHidden
      ? "Not shown"
      : null
    : on === 0
      ? "Never"
      : modes.size > 1
        ? `${on} of ${changes.length}`
        : modes.has("ASK")
          ? "Asks first"
          : MODES.DIRECT;
};

/** What is wrong with it, or else what it reads: the one line on a phone. */
export const lineOf = (app: BotApp, ownerName: string): string => {
  const { length } = app.closedIn;
  const trouble = troubleOf(app);
  const reads = readsShort(app);
  return trouble === "GONE"
    ? "Its drive is gone"
    : trouble === "AWAY"
      ? "It didn't answer"
      : trouble === "SHUT"
        ? `${ownerName} can't open it`
        : trouble === "CLOSED"
          ? `Not for everybody in ${channels(length)}`
          : reads === UP_TO_IT
            ? "Reads what the app shows it"
            : `Reads ${reads.charAt(0).toLowerCase()}${reads.slice(1)}`;
};

/** "2 apps need a look"; null when all of them work. */
export const needALook = (apps: readonly BotApp[]): string | null => {
  const { length } = apps.filter((app) => troubleOf(app) !== null);
  return length === 0
    ? null
    : countOf(length, "app needs a look", "apps need a look");
};
