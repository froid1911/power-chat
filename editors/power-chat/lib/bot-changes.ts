/**
 * What bots would change in other apps, or have changed, as cards show it, and
 * how that is put in words.
 */
import type {
  BotApp,
  BotAppChange,
  BotChange,
  BotChangeMode,
  ChatEvent,
} from "./api.js";
import { LiveCards } from "./live-cards.js";

/** Each may be a long read for the server. */
const PER_REQUEST = 20;
/** Within how long everyone who sees a card asks how it is now. */
const SPREAD_MS = 400;
const SERVER_SPREAD_MS = 1500;

/** It only goes forward, so that what comes in late can't take it back. */
const stage = ({ state }: BotChange): number =>
  state === "PROPOSED" ? 0 : state === "RUNNING" ? 1 : 2;

export class BotChanges extends LiveCards<BotChange> {
  private soon: ReturnType<typeof setTimeout> | undefined;

  constructor(ask: (ids: string[]) => Promise<BotChange[]>) {
    super(ask, PER_REQUEST);
  }

  protected isOver(change: BotChange): boolean {
    return stage(change) === 2;
  }
  protected isNews(now: BotChange, before: BotChange): boolean {
    return (
      stage(now) >= stage(before) &&
      JSON.stringify(now) !== JSON.stringify(before)
    );
  }

  /** Asks at once, as someone else may have been faster. */
  look(id: string): Promise<void> {
    return this.request([id]);
  }

  hear(event: Pick<ChatEvent, "kind" | "botChange" | "messageId">): void {
    const { kind, botChange } = event;
    if (kind === "BOT_CHANGE" && botChange) this.take([botChange]);
    else if (kind === "BOT_CHANGE") this.refreshSoon(SPREAD_MS);
    // Who may decide depends on it, too.
    else if (kind === "SERVER_UPDATED") this.refreshSoon(SERVER_SPREAD_MS);
    else super.hear(event);
  }

  stop(): void {
    clearTimeout(this.soon);
    super.stop();
  }

  private refreshSoon(withinMs: number): void {
    clearTimeout(this.soon);
    this.soon = setTimeout(() => this.refresh(), Math.random() * withinMs);
  }
}

// ── in words ──────────────────────────────────────────────────────────────

/** Nobody can decide any more, also before the server has said so. */
export const isTooLate = (
  { state, endsAt }: BotChange,
  now = Date.now(),
): boolean =>
  state === "EXPIRED" ||
  (state === "PROPOSED" && !!endsAt && Date.parse(endsAt) <= now);

/** What came of it, where it is over or under way. */
export function outcomeOf(change: BotChange): string {
  const { state, result, appName } = change;
  if (isTooLate(change))
    return result
      ? `${result} Nothing was changed.`
      : "Nobody decided, so nothing was changed.";
  switch (state) {
    // The app may go on by itself after it, and say how far it is.
    case "RUNNING":
      return result ?? "It is being done…";
    case "DONE":
      return result ?? "Done.";
    case "DECLINED":
      return "Nothing was changed.";
    case "FAILED":
      return result ?? "It didn't work.";
    case "UNKNOWN":
      return (
        result ??
        `It was interrupted, and nobody knows whether it happened. Look in ${appName} before you ask for it again.`
      );
    default:
      return "";
  }
}

const LONG = 240;
const LONG_LINES = 5;
/** How much stays in front of what is different, in letters and in lines. */
const LEAD = 60;
const LEAD_LINES = 3;

/**
 * The part of a long text to show at first; null for one that is short. Of two
 * versions it is the part where they begin to differ.
 */
export function folded(
  text: string,
  other: string | null = null,
): string | null {
  if (text.length <= LONG && text.split("\n").length <= LONG_LINES) return null;
  let from = 0;
  if (other !== null) {
    while (from < text.length && text[from] === other[from]) from++;
    const isFar =
      from > LONG / 2 || text.slice(0, from).split("\n").length >= LONG_LINES;
    const lead = text.slice(Math.max(0, from - LEAD), from);
    const lines = lead.split("\n");
    if (!isFar) from = 0;
    else if (lines.length > LEAD_LINES)
      from -= lines.slice(-LEAD_LINES).join("\n").length;
    else from -= lead.length - lead.indexOf(" ") - 1;
  }
  const rest = text.slice(from);
  let part = rest.slice(0, LONG).split("\n").slice(0, LONG_LINES).join("\n");
  // Whole words, where there are any.
  if (part.length === LONG && LONG < rest.length)
    part = part.replace(/\s\S{0,30}$/, "");
  const more = part.length < rest.length;
  // Not half of an emoji.
  part = part.replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g, "");
  return `${from > 0 ? "…" : ""}${part.trimEnd()}${more ? "…" : ""}`;
}

export const MODES: Record<BotChangeMode, string> = {
  OFF: "Off",
  ASK: "Ask first",
  DIRECT: "Right away",
};

const named = (changes: readonly BotAppChange[]): string => {
  const names = changes.map(({ label }) => label);
  return names.length > 4
    ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`
    : names.join(", ");
};

/** What it may change in an app: "Nothing", or what in which way. */
export function maySay({ changes = [], changesHidden }: BotApp): string[] {
  if (changesHidden) return ["Only people who can open the app see this."];
  const ways = (["ASK", "DIRECT"] as const).flatMap((mode) => {
    const those = changes.filter((change) => change.mode === mode);
    return those.length > 0 ? [`${MODES[mode]}: ${named(those)}`] : [];
  });
  return ways.length > 0 ? ways : ["Nothing"];
}
