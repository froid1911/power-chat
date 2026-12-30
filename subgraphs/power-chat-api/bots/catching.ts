import { markOf } from "../../../editors/power-chat/lib/moments.js";
import type { ReadMessage } from "./message.js";
import { SAID_BY_PEOPLE } from "./prompt.js";
import type { Reach } from "./reach.js";
import { isBefore, MOST_TIMES } from "./reading.js";
import { asked } from "./tool-input.js";
import type { TurnDeps, TurnOf } from "./turn.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
/** Who was away for longer is told of the last week. */
const MONTH = 30 * DAY;
const MOST = 400;
const ROOM = 60_000;
const LEFT_WITH = "What they left with is the first below.";
const LEFT_OUT =
  "There are older messages in that time, left out here: read_messages with before the first of these has them. Say that you went through the latest part.";

function utc(value: unknown, end: number) {
  const wrong = new Error(
    "Give since as a UTC day or moment, like 2026-12-25 or 2026-12-25T18:00Z",
  );
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d\d-\d\d(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?Z)?$/.test(
      value,
    )
  )
    throw wrong;
  const time = Date.parse(value);
  if (
    !Number.isFinite(time) ||
    new Date(time).toISOString().slice(0, 10) !== value.slice(0, 10)
  )
    throw wrong;
  if (time > end) throw new Error("The time given for since is in the future");
  return time;
}

function ago(ms: number) {
  if (ms < MINUTE) return "just now";
  // Which day was yesterday depends on the reader's clock.
  if (ms < 2 * DAY) {
    const unit = ms < HOUR ? "minute" : "hour";
    const n = Math.round(ms / (ms < HOUR ? MINUTE : HOUR));
    return `about ${n} ${unit}${n === 1 ? "" : "s"} ago`;
  }
  return `${Math.floor(ms / DAY)} days ago`;
}

type Reading = {
  deps: TurnDeps;
  of: TurnOf;
  channels: Reach;
  serverOf(id: string): string;
  mayRead(message: ReadMessage): boolean;
  remember(channelId: string, since: string): void;
  linesOf(messages: ReadMessage[]): Promise<string[]>;
  /** Notes these as read. */
  count(messages: ReadMessage[]): void;
};

async function start(read: Reading, since: unknown, end: number) {
  const { of, deps, channels } = read;
  if (since !== undefined)
    return { at: utc(since, end), why: "as asked for", isNamed: true };
  if (of.job) {
    return of.job.last
      ? { at: Date.parse(of.job.last.at), why: "when this job last wrote" }
      : { at: end - DAY, why: "this job hasn't written before" };
  }
  const { place } = of;
  // Who asks the bot alone may have been here just for that.
  const rooms = new Map(channels);
  if (place?.kind === "DIRECT") rooms.set(place.id, null);
  // A group has its own server id.
  const places = new Map<string, Map<string, string | null>>();
  for (const [id, from] of rooms) {
    const server = read.serverOf(id);
    const within = places.get(server) ?? new Map<string, string | null>();
    within.set(id, from);
    places.set(server, within);
  }
  const all: string[] = [];
  for (const [serverId, within] of places) {
    all.push(
      ...(await deps.times({
        serverId,
        channels: within,
        authorId: deps.changes.askerId,
        since: new Date(end - MONTH).toISOString(),
        before: new Date(end).toISOString(),
      })),
    );
  }
  const times = all.sort().reverse().slice(0, MOST_TIMES);
  let later = end;
  for (const time of times) {
    const at = Date.parse(time);
    if (later - at >= 30 * MINUTE)
      return { at, why: `${of.asker} was last here then`, isVisit: true };
    later = at;
  }
  if (times.length >= MOST_TIMES)
    return { at: later, why: `${of.asker} never was away since then` };
  return {
    at: end - WEEK,
    why: `${of.asker} hasn't written here in the 30 days before this visit`,
  };
}

const oldestFirst = (a: ReadMessage, b: ReadMessage) =>
  isBefore(a, b) ? -1 : 1;

/** The newest of all these channels, and whether there are older ones in that time. */
async function history(read: Reading, from: string, end: string) {
  const { channels, deps, of } = read;
  const before = { id: of.question?.id ?? "\uffff", createdAt: end };
  let newest: ReadMessage[] = [];
  // One after another, each only as far back as there is still room: of many
  // busy channels at once this would be thousands.
  for (const [channelId, allowed] of channels) {
    const open = allowed && allowed > from ? allowed : from;
    // Even that there was nothing is told only of what stays open to the bot.
    read.remember(channelId, new Date(Date.parse(open) + 1).toISOString());
    const full = newest.length > MOST ? newest[0].createdAt : open;
    const since = full > open ? full : open;
    const page = await deps.page({
      serverId: read.serverOf(channelId),
      channelId,
      since,
      before,
      // One more tells whether there are older ones.
      limit: MOST + 1,
    });
    newest = newest
      .concat(page.filter((m) => m.createdAt > since && read.mayRead(m)))
      .sort(oldestFirst)
      .slice(-MOST - 1);
  }
  return { kept: newest.slice(-MOST), hasMore: newest.length > MOST };
}

function shorten(line: string, limit: number) {
  if (line.length <= limit) return line;
  const message = JSON.parse(line) as { text: string };
  if (message.text.length <= limit) return line;
  message.text = message.text.slice(0, limit - 1) + "…";
  return JSON.stringify(message);
}

function fit(
  header: string,
  lines: string[],
  { hasMore, isTheirsFirst }: { hasMore: boolean; isTheirsFirst: boolean },
) {
  if (lines.length === 0)
    return { text: `${header}\nNo messages in that time.`, dropped: 0 };
  const room = ROOM - sizeOf([header, LEFT_WITH, LEFT_OUT, SAID_BY_PEOPLE]);
  let shown = lines;
  for (const limit of [Infinity, 700, 300, 150]) {
    shown = lines.map((line) => shorten(line, limit));
    if (sizeOf(shown) <= room) break;
  }
  let size = sizeOf(shown);
  let first = 0;
  while (size > room) size -= shown[first++].length + 1;
  const text = [
    header,
    ...(hasMore || first > 0 ? [LEFT_OUT] : isTheirsFirst ? [LEFT_WITH] : []),
    SAID_BY_PEOPLE,
    ...shown.slice(first),
  ].join("\n");
  return { text, dropped: first };
}

const sizeOf = (lines: readonly string[]) =>
  lines.reduce((size, line) => size + line.length + 1, 0);

export async function catchUp(read: Reading, args: unknown) {
  const { question, now } = read.of;
  const until = question?.createdAt ?? new Date(now).toISOString();
  const end = Date.parse(until);
  const { at, why, isNamed, isVisit } = await start(
    read,
    asked(args).since,
    end,
  );
  // Pages leave out the moment they begin at. A named one counts, and so does
  // what somebody left with: it may hold a promise.
  const from = new Date(isNamed || isVisit ? at - 1 : at).toISOString();
  const { kept, hasMore } = await history(read, from, until);
  const first = kept.at(0);
  const isTheirsFirst =
    isVisit === true &&
    first?.authorId === read.deps.changes.askerId &&
    Date.parse(first.createdAt) === at;
  const header = `From ${new Date(at).toISOString()} ${markOf({ at, show: "ALL" })} (${ago(end - at)}, ${why}) to ${until} ${markOf({ at: end, show: "ALL" })}.`;
  const lines = await read.linesOf(kept);
  const { text, dropped } = fit(header, lines, { hasMore, isTheirsFirst });
  read.count(kept.slice(dropped));
  return { text };
}
