/**
 * When a standing job is due. Pure, and with nothing but `Intl`: a job says a
 * time as people do, on the clock of the place where it was set up, and keeps
 * to it when the clocks change. The app reads the same file for its words.
 *
 * An hour that a change of clocks leaves out is taken as much later as the
 * clocks jump: 02:30 is then 03:30. One that comes twice counts the first time.
 */

export const WHEN_KINDS = ["ONCE", "WEEKLY", "MONTHLY"] as const;
export type WhenKind = (typeof WHEN_KINDS)[number];

export const DAYS = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"] as const;
export type Day = (typeof DAYS)[number];

export const DAY_NAMES: Record<Day, string> = {
  MON: "Monday",
  TUE: "Tuesday",
  WED: "Wednesday",
  THU: "Thursday",
  FRI: "Friday",
  SAT: "Saturday",
  SUN: "Sunday",
};

/** Stands for the last day of a month, however many it has. */
export const LAST_DAY = 31;
const MOST_DAY = 28;

export type JobWhen = {
  kind: WhenKind;
  /** Of ONCE: "2026-12-31". */
  date: string | null;
  /** Of WEEKLY; all seven are every day. */
  days: Day[] | null;
  /** Of MONTHLY: 1 to 28, or 31 for the last. */
  dayOfMonth: number | null;
  /** "16:00" */
  time: string;
  /** "Europe/Berlin" */
  zone: string;
};

/**
 * The same as somebody said it in the chat, before anyone has said where:
 * "tomorrow" is another day in Auckland than on the server.
 */
export type JobPlan = Omit<JobWhen, "zone"> & {
  /** Days after the one on which it was said, instead of a date. */
  inDays: number | null;
  /** Minutes after it was said, instead of a date and a time. */
  inMinutes: number | null;
  /** When it was said, ISO. */
  saidAt: string;
};

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** Nobody plans further ahead than this. */
const MOST_AHEAD_DAYS = 366;

// ── clocks of a place ─────────────────────────────────────────────────────

const clocks = new Map<string, Intl.DateTimeFormat>();

function clockIn(zone: string): Intl.DateTimeFormat {
  let clock = clocks.get(zone);
  if (!clock) {
    clock = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      calendar: "gregory",
      numberingSystem: "latn",
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    if (clocks.size > 1000) clocks.clear();
    clocks.set(zone, clock);
  }
  return clock;
}

/** Whether there is a place of this name, as "Europe/Berlin". */
export function isZone(zone: string): boolean {
  // Not "+05:30": such a clock never changes, and names no place.
  if (!/^[A-Za-z][\w+/-]{0,63}$/.test(zone)) return false;
  try {
    clockIn(zone);
    return true;
  } catch {
    return false;
  }
}

/** What the clocks there show, as if it were UTC. */
function shownIn(at: number, zone: string): number {
  const of: Partial<Record<Intl.DateTimeFormatPartTypes, number>> = {};
  for (const { type, value } of clockIn(zone).formatToParts(at)) {
    of[type] = Number(value);
  }
  const { year = 0, month = 1, day = 1, hour, minute, second } = of;
  return Date.UTC(year, month - 1, day, hour, minute, second);
}

const isoDay = (at: number) => new Date(at).toISOString().slice(0, 10);
const plusDays = (date: string, days: number) =>
  isoDay(Date.parse(date) + days * DAY_MS);

/** The day that it is there. */
export const dateIn = (at: number, zone: string) => isoDay(shownIn(at, zone));
/** The time of day there: "16:00". */
export const timeIn = (at: number, zone: string) =>
  new Date(shownIn(at, zone)).toISOString().slice(11, 16);

/** The moment at which the clocks there show this. */
export function momentOf(date: string, time: string, zone: string): number {
  const wanted = Date.parse(`${date}T${time}:00.000Z`);
  const aheadAt = (at: number) => shownIn(at, zone) - at;
  // A day before and a day after: between them the clocks change once at most.
  const before = wanted - aheadAt(wanted - DAY_MS);
  const after = wanted - aheadAt(wanted + DAY_MS);
  const fitting = [before, after].filter((at) => shownIn(at, zone) === wanted);
  return fitting.length > 0 ? Math.min(...fitting) : before;
}

/** What {@link sameClock} found: looking at a whole year takes a moment. */
const sameClocks = new Map<string, boolean>();

/** Whether the clocks of two places show the same, all year round. */
export function sameClock(one: string, other: string, now: number): boolean {
  if (one === other) return true;
  if (!isZone(one) || !isZone(other)) return false;
  const today = Math.floor(now / DAY_MS);
  const key = `${one} ${other} ${today}`;
  let is = sameClocks.get(key);
  if (is === undefined) {
    // Some change their clocks only a day or two apart.
    is = Array.from({ length: 366 }, (_, i) => (today + i) * DAY_MS).every(
      (at) => shownIn(at, one) === shownIn(at, other),
    );
    if (sameClocks.size > 1000) sameClocks.clear();
    sameClocks.set(key, is);
  }
  return is;
}

// ── when it is due ────────────────────────────────────────────────────────

const dayOf = (date: string): Day => DAYS[(new Date(date).getUTCDay() + 6) % 7];

/** The next time after a moment, or null when there is none any more. */
export function nextAfter(when: JobWhen, after: number): number | null {
  const { kind, date, days, dayOfMonth, time, zone } = when;
  const isLater = (day: string) => {
    const at = momentOf(day, time, zone);
    return at > after ? at : null;
  };
  if (kind === "ONCE") return date ? isLater(date) : null;
  // The day before too: a time that was left out may fall into the next day.
  const first = plusDays(dateIn(after, zone), -1);
  if (kind === "WEEKLY") {
    for (let i = 0; i < 10; i++) {
      const day = plusDays(first, i);
      const at = days?.includes(dayOf(day)) ? isLater(day) : null;
      if (at !== null) return at;
    }
    return null;
  }
  const [year, month] = first.split("-").map(Number);
  for (let i = 0; i < 3 && dayOfMonth; i++) {
    const last = new Date(Date.UTC(year, month + i, 0)).getUTCDate();
    const on = Math.min(dayOfMonth, last);
    const at = isLater(isoDay(Date.UTC(year, month - 1 + i, on)));
    if (at !== null) return at;
  }
  return null;
}

/** Of all times since `planned`, which is over, the last one up to now. */
export function latestUpTo(
  when: JobWhen,
  planned: number,
  now: number,
): number {
  let latest = planned;
  let from = Math.max(planned, now - 40 * DAY_MS);
  for (;;) {
    const next = nextAfter(when, from);
    if (next === null || next > now) return latest;
    latest = from = next;
  }
}

// ── what somebody said ────────────────────────────────────────────────────

/** A plan, with the place whose clocks count. */
export function planIn(plan: JobPlan, zone: string): JobWhen {
  const { kind, days, dayOfMonth, inDays, inMinutes } = plan;
  let { date, time } = plan;
  const said = Date.parse(plan.saidAt);
  if (inMinutes !== null) {
    const at = momentIn(said, inMinutes);
    [date, time] = [dateIn(at, zone), timeIn(at, zone)];
  } else if (inDays !== null) date = plusDays(dateIn(said, zone), inDays);
  return { kind, date, days, dayOfMonth, time, zone };
}

/** On a whole minute, as a clock shows it. */
const momentIn = (said: number, minutes: number) =>
  Math.ceil((said + minutes * MINUTE_MS) / MINUTE_MS) * MINUTE_MS;

/** When a plan is due first, with the clocks of a place. */
export function firstOf(
  plan: JobPlan,
  zone: string,
  now: number,
): number | null {
  if (plan.inMinutes === null) return nextAfter(planIn(plan, zone), now);
  // In an hour that comes twice, the clock alone wouldn't say which it is.
  const at = momentIn(Date.parse(plan.saidAt), plan.inMinutes);
  return at > now ? at : null;
}

// ── checking ──────────────────────────────────────────────────────────────

/** Said to people, and to an AI that got it wrong. */
export class WhenError extends Error {}

const wrong = (message: string) => new WhenError(message);

function checkedTime(time: unknown): string {
  const [, hour, minute] =
    /^\s*(\d{1,2}):(\d\d)\s*$/.exec(typeof time === "string" ? time : "") ?? [];
  if (!hour || Number(hour) > 23 || Number(minute) > 59) {
    throw wrong("Give a time of day, such as 16:00.");
  }
  return `${hour.padStart(2, "0")}:${minute}`;
}

function checkedDate(date: unknown): string {
  if (typeof date === "string" && /^\d{4}-\d\d-\d\d$/.test(date)) {
    const at = Date.parse(date);
    if (!Number.isNaN(at) && isoDay(at) === date) return date;
  }
  throw wrong("Give a day that there is, such as 2026-12-31.");
}

type Given = { [key in keyof JobWhen]?: unknown };
const listOf = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : value == null ? [] : [value];

/** The days or the day of the month: what repeats, and nothing else. */
function repeating(kind: WhenKind, { days, dayOfMonth }: Given) {
  if (kind === "WEEKLY") {
    const given = new Set(
      listOf(days).map((day) => String(day).slice(0, 3).toUpperCase()),
    );
    const known = DAYS.filter((day) => given.has(day));
    if (known.length === 0 || known.length < given.size) {
      throw wrong("Choose at least one day of the week.");
    }
    return { days: known, dayOfMonth: null };
  }
  if (kind === "MONTHLY") {
    const day = Number(dayOfMonth);
    if (
      !Number.isInteger(day) ||
      day < 1 ||
      (day > MOST_DAY && day !== LAST_DAY)
    ) {
      throw wrong(
        "Choose a day from 1 to 28, or the last day of the month as 31.",
      );
    }
    return { days: null, dayOfMonth: day };
  }
  return { days: null, dayOfMonth: null };
}

function checkedKind(kind: unknown): WhenKind {
  const known = WHEN_KINDS.find((one) => one === kind);
  if (!known) throw wrong("Say whether it is ONCE, WEEKLY or MONTHLY.");
  return known;
}

const OVER = "That time is over already. Choose a later one.";
const TOO_FAR = "That is more than a year away. Choose an earlier day.";

/** What somebody sets in a form. */
export function checkedWhen(given: Given, now: number): JobWhen {
  const kind = checkedKind(given.kind);
  const zone = typeof given.zone === "string" ? given.zone : "";
  if (!isZone(zone)) throw wrong("This server doesn't know your time zone.");
  const time = checkedTime(given.time);
  const date = kind === "ONCE" ? checkedDate(given.date) : null;
  const when: JobWhen = { kind, date, ...repeating(kind, given), time, zone };
  if (date) {
    const at = momentOf(date, time, zone);
    if (at <= now) throw wrong(OVER);
    if (at > now + MOST_AHEAD_DAYS * DAY_MS) throw wrong(TOO_FAR);
  }
  return when;
}

/** From the last place that a day comes to, to the first. */
const EVERYWHERE = Array.from({ length: 27 }, (_, i) =>
  i === 12 ? "UTC" : `Etc/GMT${i < 12 ? "+" : "-"}${Math.abs(12 - i)}`,
);

/** What an AI makes of what somebody said at `saidAt`. */
export function checkedPlan(
  given: Given & { inDays?: unknown; inMinutes?: unknown },
  saidAt: string,
  now: number,
): JobPlan {
  const kind = checkedKind(given.kind);
  const plan: JobPlan = {
    kind,
    date: null,
    ...repeating(kind, given),
    time: "00:00",
    inDays: null,
    inMinutes: null,
    saidAt,
  };
  if (kind !== "ONCE") return { ...plan, time: checkedTime(given.time) };
  const wholeIn = (value: unknown, least: number, most: number) => {
    const number = Number(value);
    if (!Number.isInteger(number) || number < least || number > most) {
      throw wrong(`Give a whole number from ${least} to ${most}.`);
    }
    return number;
  };
  const { date, inDays, inMinutes } = given;
  const ways = [date, inDays, inMinutes].filter((way) => way != null);
  if (ways.length !== 1) {
    throw wrong("Give one of these for ONCE: inDays, date or inMinutes.");
  }
  if (inMinutes != null) {
    const most = MOST_AHEAD_DAYS * 24 * 60;
    plan.inMinutes = wholeIn(inMinutes, 1, most);
    return plan;
  }
  plan.time = checkedTime(given.time);
  if (inDays != null) plan.inDays = wholeIn(inDays, 0, MOST_AHEAD_DAYS);
  else plan.date = checkedDate(date);
  // Nobody has said where yet: over only once it is over everywhere.
  const first = EVERYWHERE.map((zone) => firstOf(plan, zone, now));
  const at = first.find((one) => one !== null) ?? undefined;
  if (at === undefined) throw wrong(OVER);
  if (at > now + MOST_AHEAD_DAYS * DAY_MS) throw wrong(TOO_FAR);
  return plan;
}

// ── what somebody said ────────────────────────────────────────────────────

const CLOCK =
  /(?<!\b(?:in|within|after|dans|en|nach)\s+(?:about\s+)?)(?<![\d:.,])(?<hour>[01]?\d|2[0-3])(?:(?:[:h]|\.(?=\d\d\s*uhr))(?<minute>[0-5]\d))?(?![\d:])\s*(?<half>[ap]\.?m\b|uhr\b)?/giu;

/**
 * The times of day in what somebody wrote, each as all that it can mean: 4:30
 * is in the night or in the afternoon. A mere number is none, nor is a while
 * from now, as in 1:30 h.
 */
export function clocksIn(said: string): string[][] {
  return [...said.matchAll(CLOCK)].flatMap(({ groups = {} }) => {
    const { hour, minute, half = "" } = groups as Record<string, string>;
    if (!minute && !half) return [];
    const at = Number(hour);
    const isHalf = /^[ap]/i.test(half);
    if (isHalf && (at < 1 || at > 12)) return [];
    const hours = isHalf
      ? [(at % 12) + (/^p/i.test(half) ? 12 : 0)]
      : [at, ...(at >= 1 && at <= 12 && !half ? [(at + 12) % 24] : [])];
    return [
      hours.map((one) => `${String(one).padStart(2, "0")}:${minute ?? "00"}`),
    ];
  });
}

/** Throws where a plan has another time than the one that was said. */
export function checkClock(plan: JobPlan, said: readonly string[]): void {
  const clocks = said.flatMap(clocksIn);
  if (clocks.length === 0) return;
  if (plan.inMinutes === null) {
    if (clocks.some((times) => times.includes(plan.time))) return;
  }
  const day =
    plan.inMinutes === null ? "" : " with inDays or a date, not inMinutes";
  throw wrong(
    `They named a time of day. Give it as time, as they said it${day}: it is on their clock, not on yours.`,
  );
}

// ── in words ──────────────────────────────────────────────────────────────

const WORKDAYS = DAYS.slice(0, 5);
const ends = ["th", "st", "nd", "rd"];
const nth = (n: number) =>
  `${n}${(n > 3 && n < 21 ? undefined : ends[n % 10]) ?? "th"}`;

const onDay = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  weekday: "long",
  day: "numeric",
  month: "long",
});

/** "Friday, 1 January", and with its year when that isn't this one. */
export function dayInWords(date: string, today: string): string {
  const words = onDay.format(Date.parse(date)).replace(/^(\w+) /, "$1, ");
  const [year] = date.split("-");
  return today.startsWith(year) ? words : `${words} ${year}`;
}

const byName = (days: readonly Day[]) => {
  const names = days.map((day) => DAY_NAMES[day]);
  return names.length > 1
    ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`
    : names[0];
};

/**
 * "Every Friday at 16:00", without the place: whoever is somewhere else has to
 * be told that beside it. `shown` writes a time of day.
 */
export function inWords(
  { kind, date, days, dayOfMonth, time, zone }: JobWhen,
  now: number,
  shown: (time: string) => string = (time) => time,
): string {
  const at = `at ${shown(time)}`;
  if (kind === "WEEKLY") {
    const on = DAYS.filter((day) => days?.includes(day));
    if (on.length === 7) return `Every day ${at}`;
    const isWorkdays = on.length === 5 && WORKDAYS.every((d) => on.includes(d));
    return `Every ${isWorkdays ? "weekday" : byName(on)} ${at}`;
  }
  if (kind === "MONTHLY") {
    const day =
      dayOfMonth === LAST_DAY ? "last day" : nth(dayOfMonth ?? LAST_DAY);
    return `On the ${day} of each month ${at}`;
  }
  const today = dateIn(now, zone);
  if (!date || date === today) return `Today ${at}`;
  if (date === plusDays(today, 1)) return `Tomorrow ${at}`;
  return `On ${dayInWords(date, today)} ${at}`;
}

/** "Europe/Berlin" as people say it: "Berlin". */
export const placeOf = (zone: string) =>
  (zone.split("/").at(-1) ?? zone).replace(/_/g, " ");
