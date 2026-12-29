/**
 * Times that several people read. A moment is the same everywhere, only the
 * clocks differ. So a message keeps the moment itself, with the place that it
 * was planned for, and the page shows everybody their own clock
 * (own-clock.ts).
 *
 * In here is how such a time is found in words, whoever wrote them, and how it
 * is written down: for the AI as a mark, `{{2027-01-11T09:00Z}}`, in a message
 * as a link that only the server writes, in a page as a `<time>`. The words in
 * those say the time where it was planned, for wherever nothing draws them.
 */
import {
  dateIn,
  isZone,
  momentOf,
  placeOf,
  timeIn,
} from "../../../subgraphs/power-chat-api/bots/when.js";

/** What of it is shown: the day with the time, or one of them. */
export type Show = "ALL" | "DAY" | "TIME";
export type Moment = {
  at: number;
  show: Show;
  /** Where it was planned, as "Europe/Berlin"; null where nobody said. */
  zone: string | null;
};
export type Span = {
  from: number;
  to: number;
  /** Two for "10:00–11:00". */
  moments: Moment[];
  /** Whether it is a mark already. */
  isMark: boolean;
};
/** Moments that came up before, with their places. */
export type Seen = ReadonlyMap<string, string | null>;

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/** "2027-01-11T09:00Z": to the minute, as clocks show it. */
export const stampOf = (at: number) =>
  `${new Date(at).toISOString().slice(0, 16)}Z`;

export const markOf = ({ at, show }: Pick<Moment, "at" | "show">) =>
  `{{${stampOf(at)}${show === "ALL" ? "" : ` ${show.toLowerCase()}`}}}`;

const showOf = (word: string | null | undefined): Show =>
  /^day$/i.test(word ?? "")
    ? "DAY"
    : /^time$/i.test(word ?? "")
      ? "TIME"
      : "ALL";

// ── finding them ──────────────────────────────────────────────────────────

const MONTHS = [
  ...["jan", "feb", "mar", "apr", "may", "jun"],
  ...["jul", "aug", "sep", "oct", "nov", "dec"],
];
const MONTH = String.raw`(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)`;
const WEEKDAY = String.raw`(?:(?:Mon|Tues?|Wed(?:nes)?|Thu(?:rs?)?|Fri|Sat(?:ur)?|Sun)(?:day)?,?[ ])?`;
const DAY = String.raw`(?:(?<iso>\d{4}-\d\d-\d\d)|(?<d>\d{1,2})[ ](?<m>${MONTH})(?:,?[ ](?<y>\d{4}))?|(?<m2>${MONTH})[ ](?<d2>\d{1,2})(?:,?[ ](?<y2>\d{4}))?)`;
const HOURS = String.raw`(?<start>\d{1,2}:\d\d)(?:[ ]?[–-][ ]?(?<end>\d{1,2}:\d\d))?`;
const ZONE = String.raw`[A-Za-z][\w/ +\-]{2,63}?`;
const PLACE = String.raw`(?:[ ]?\((?<zone>${ZONE})(?:[ ]time)?\)|[ ](?<utc>UTC|GMT)\b)`;
const STAMP = String.raw`\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,9})?)?`;
/** In brackets, as its sources are, the AI took them for one and cited times. */
export const MARK = String.raw`(?:\{\{|\[\[)\s*(?:${STAMP}(?:Z|[+-]\d\d:\d\d)|\d{4}-\d\d-\d\d)(?:\s+(?:day|time))?\s*(?:\}\}|\]\])`;
/** Not in an address, a name of a file or a longer number. */
const ALONE = String.raw`(?<![\w=/&?%.+[-])`;

/** "Mon, 11 Jan 2027, 10:00–11:00 (Europe/Berlin)". */
const WRITTEN = String.raw`${ALONE}${WEEKDAY}${DAY},?[ ](?:at[ ])?${HOURS}(?:${PLACE}|(?![\d:]|[ ]?[aApP]\.?[mM]\b))`;
const INSTANT = String.raw`${ALONE}(?<instant>${STAMP}(?:Z|[+-]\d\d:\d\d))(?![\w=/&%-])`;
/** A mark, and the place behind it that the AI may have left standing. */
const MARKED = String.raw`(?<mark>${MARK})(?:[ ]?\((?<at>[^(){}[\]:\n]{2,60})\)|[ ](?<behind>[A-Za-zÀ-ÿ]+[ ](?:time|Zeit|Ortszeit)\b)|[ ](?<suffix>UTC|GMT)\b)?`;
const TIME = new RegExp(`${WRITTEN}|${INSTANT}|${MARKED}`, "g");
/** The hour in words right before its mark. */
const HOUR_BEFORE = new RegExp(
  String.raw`(?<![\d:.])(\d{1,2}:\d\d)([ ]?[–-][ ]?\d{1,2}:\d\d)?(?:[ ]\([^(){}[\]:\n]{2,60}\)|[ ][A-Za-zÀ-ÿ]+[ ](?:time|Zeit|Ortszeit)|[ ](?:UTC|GMT|Uhr))?,?[ ]?(\(?)$`,
);
/** "Thursday 7 January 2027 at", in whatever language: whether it is the same day is looked at then. */
const DAY_BEFORE =
  /(?<![\p{L}\d.:/-])(?:(?<d>\d{1,2})(?:\.|st|nd|rd|th)?[ ](?:de[ ])?(?<m>\p{L}{3,})\.?|(?<m2>\p{L}{3,})\.?[ ](?<d2>\d{1,2})(?:st|nd|rd|th)?)(?:,?[ ](?:de[ ])?(?<y>\d{4}))?,?(?:[ ](?:at|um|às|as|a las|à|alle|om|from|von|ab))?[ ]?\(?$/iu;
const LANGUAGES = ["en", "de", "pt", "es", "fr", "it", "nl"];
/** Whether the words before a mark end with the day that it is on. */
function saysDay(before: string, { at, zone }: Moment): boolean {
  const { d, m, m2, d2, y } = DAY_BEFORE.exec(before)?.groups ?? {};
  const [year, , day] = dateIn(at, zone ?? "UTC").split("-");
  if (Number(d ?? d2) !== Number(day) || (y && y !== year)) return false;
  const month = (m ?? m2).slice(0, 3).toLowerCase();
  return LANGUAGES.some((language) =>
    new Intl.DateTimeFormat(language, {
      month: "long",
      timeZone: zone ?? "UTC",
    })
      .format(at)
      .toLowerCase()
      .startsWith(month),
  );
}
const ONE_MARK = new RegExp(
  String.raw`(?:\{\{|\[\[)\s*(?:(${STAMP}(?:Z|[+-]\d\d:\d\d))|(\d{4}-\d\d-\d\d))(?:\s+(day|time))?\s*(?:\}\}|\]\])`,
);
const MINUTE = /^\d{4}-\d\d-\d\dT\d\d:\d\dZ$/;

// Date.parse rolls a day like 31 February into the following month.
function instantOf(stamp: string) {
  const at = Date.parse(stamp);
  if (
    !Number.isFinite(at) ||
    stamp.slice(11, 13) >= "24" ||
    new Date(stamp.slice(0, 10)).toJSON()?.slice(0, 10) !== stamp.slice(0, 10)
  )
    return NaN;
  return at;
}

const plain = (words: string) =>
  words.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** What else stands with a place that only says whose clock it is. */
const CLOCK_WORDS =
  /^(?:(?:er|time|local|zeit|uhr|ortszeit|hora|horario|local|heure|ora|orario|tijd|tid|czas|of|in|de|di|da|do|del|van|von|d|a)\b[ ']*)*$/;

/** "Europe/Berlin", also where only "Berlin" or "Berliner Zeit" was written of a place seen before. */
function zoneNamed(name: string, seen: Seen): string | null | undefined {
  if (/^(?:UTC|GMT)$/i.test(name)) return null;
  const words = plain(name);
  const zone = name.replace(/ time$/i, "");
  if (zone.includes("/")) return isZone(zone) ? zone : undefined;
  for (const one of seen.values()) {
    if (!one) continue;
    const [before, after, more] = words.split(plain(placeOf(one)));
    if (after === undefined || more !== undefined) continue;
    if (CLOCK_WORDS.test(`${before}${after}`.trim())) return one;
  }
  return undefined;
}

const two = (n: number | string) => String(n).padStart(2, "0");
const isTime = (time: string) => {
  const [hour, minute] = time.split(":").map(Number);
  return hour < 24 && minute < 60;
};

type Groups = Record<string, string | undefined>;

type Dates = Map<string, Map<string, string>>;

/** Where it is that time on that day, if only one moment that came up before fits. */
function onlyPlace(
  rest: string,
  year: string | undefined,
  clock: string,
  seen: Seen,
) {
  const fits = new Map<number, string>();
  for (const [stamp, zone] of seen) {
    if (!zone) continue;
    const at = Date.parse(stamp);
    const day = dateIn(at, zone);
    const isThen =
      day.slice(5) === rest &&
      (!year || day.startsWith(year)) &&
      timeIn(at, zone) === clock;
    if (isThen) fits.set(at, zone);
  }
  return fits.size === 1 ? [...fits.values()][0] : undefined;
}

/** Without a year, only use a date that came up before. Look it up once per zone. */
function knownDays(zone: string, seen: Seen, dates: Dates) {
  let known = dates.get(zone);
  if (!known) {
    known = new Map();
    for (const stamp of seen.keys()) {
      const at = Date.parse(stamp);
      const day = dateIn(at, zone);
      const key = day.slice(5) + " " + timeIn(at, zone);
      if (!known.has(key)) known.set(key, day);
    }
    dates.set(zone, known);
  }
  return known;
}

function written(of: Groups, seen: Seen, dates: Dates): Moment[] | null {
  const { start = "", end } = of;
  const clock = (time: string) => time.padStart(5, "0");
  const month = (of.m ?? of.m2 ?? "").slice(0, 3).toLowerCase();
  const rest =
    of.iso?.slice(5) ??
    `${two(MONTHS.indexOf(month) + 1)}-${two(of.d ?? of.d2 ?? "")}`;
  const year = of.iso?.slice(0, 4) ?? of.y ?? of.y2;
  const zone = of.utc
    ? null
    : of.zone
      ? zoneNamed(of.zone, seen)
      : onlyPlace(rest, year, clock(start), seen);
  if (zone === undefined || !isTime(start) || (end && !isTime(end))) {
    return null;
  }
  const there = zone ?? "UTC";
  const day =
    of.iso ??
    (year
      ? `${year}-${rest}`
      : knownDays(there, seen, dates).get(`${rest} ${clock(start)}`));
  if (!day || new Date(`${day}T00:00Z`).toJSON()?.slice(0, 10) !== day) {
    return null;
  }
  const at = momentOf(day, clock(start), there);
  const moments: Moment[] = [{ at, show: "ALL", zone }];
  if (end) {
    const until = momentOf(day, clock(end), there);
    // Past midnight.
    const last =
      until > at
        ? until
        : momentOf(
            new Date(Date.parse(day) + DAY_MS).toISOString().slice(0, 10),
            clock(end),
            there,
          );
    moments.push({ at: last, show: "TIME", zone });
  }
  return moments;
}

function marked(mark: string, seen: Seen): Moment | null {
  const [, stamp, day, show] = ONE_MARK.exec(mark) ?? [];
  const at = instantOf(stamp ?? `${day}T00:00Z`);
  if (Number.isNaN(at)) return null;
  // Without an hour it is a day, whatever else begins at that midnight.
  if (day) return { at, show: "DAY", zone: null };
  return { at, show: showOf(show), zone: seen.get(stampOf(at)) ?? null };
}

/**
 * The times in a text that stand for one moment: those that say where, those
 * that came up before with their place, those that machines write, and marks. "At ten" stays what it is, and so does a
 * day, which is one for everybody.
 */
export function timesIn(text: string, seen: Seen = new Map()): Span[] {
  const spans: Span[] = [];
  const dates: Dates = new Map();
  let next = 0;
  for (const match of text.matchAll(TIME)) {
    const of = (match.groups ?? {}) as Groups;
    const span = (moments: Moment[], isMark: boolean, length: number) => {
      // Only a matching mark belongs to the words before it.
      const last = spans.at(-1);
      const one = last?.moments[next];
      if (
        isMark &&
        last &&
        one &&
        stampOf(one.at) === stampOf(moments[0].at) &&
        /^ ?[–-]? ?$/.test(text.slice(last.to, match.index))
      ) {
        last.to = match.index + length;
        last.isMark = true;
        next++;
        return;
      }
      // "10:00 (10:00)", the same twice.
      const again = last?.moments.length === 1 ? last.moments[0] : undefined;
      if (
        isMark &&
        last &&
        again &&
        stampOf(again.at) === stampOf(moments[0].at) &&
        /^ ?\($/.test(text.slice(last.to, match.index)) &&
        text[match.index + length] === ")"
      ) {
        last.to = match.index + length + 1;
        return;
      }
      next = isMark ? 1 : 0;
      let from = match.index;
      let to = from + length;
      if (isMark) {
        const [{ at, zone }] = moments;
        const before = text.slice(Math.max(last?.to ?? 0, from - 90), from);
        const [words = "", hour = "", end, open] =
          HOUR_BEFORE.exec(before) ?? [];
        const isSame = hour.padStart(5, "0") === timeIn(at, zone ?? "UTC");
        // The end of it goes only if its own mark follows.
        const isWhole = !end || /^ ?[–-] ?(?:\{\{|\[\[)\d/.test(text.slice(to));
        if (isSame && isWhole && (!open || text[to] === ")")) {
          from -= words.length;
          if (open) to += 1;
        }
        const [one] = moments;
        if (
          one.show === "ALL" &&
          saysDay(text.slice(Math.max(last?.to ?? 0, from - 60), from), one)
        )
          moments = [{ ...one, show: "TIME" }];
      }
      spans.push({
        ...{ from, to },
        ...{ moments, isMark },
      });
    };
    const [whole] = match;
    if (of.mark) {
      const moment = marked(of.mark, seen);
      if (!moment) continue;
      const place = of.at ?? of.behind;
      const zone = place
        ? zoneNamed(place, seen)
        : of.suffix
          ? moment.zone
          : undefined;
      if (zone === undefined) span([moment], true, of.mark.length);
      else span([{ ...moment, zone }], true, whole.length);
    } else if (of.instant) {
      const at = instantOf(of.instant);
      // Apps write a day as its first moment.
      if (Number.isNaN(at) || /T00:00(?::00(?:\.0+)?)?Z$/.test(of.instant))
        continue;
      const zone = seen.get(stampOf(at)) ?? null;
      span([{ at, show: "ALL", zone }], false, whole.length);
    } else {
      const moments = written(of, seen, dates);
      if (moments) span(moments, false, whole.length);
    }
  }
  return spans;
}

/** An unnamed instant never erases a place learned earlier. */
export function rememberMoment(
  seen: Map<string, string | null>,
  { at, zone }: Moment,
) {
  const key = stampOf(at);
  if (zone || !seen.has(key)) seen.set(key, zone);
}

/** The text with something else in place of its times; null leaves one as it is. */
export function withTimes(
  text: string,
  seen: Seen,
  instead: (span: Span, words: string) => string | null,
): string {
  let done = "";
  let last = 0;
  for (const span of timesIn(text, seen)) {
    const words = text.slice(span.from, span.to);
    done += text.slice(last, span.from) + (instead(span, words) ?? words);
    last = span.to;
  }
  return done + text.slice(last);
}

const HOURS_ALONE = /^(\d\d:\d\d)(?: ?(?:[–-]|to) ?(\d\d:\d\d))?$/;
const DATED = /^(?:[A-Z][a-z]+,? )?(\d{4}-\d\d-\d\d)(?: (\d\d:\d\d))?$/;

/**
 * An app's answer with a mark behind each time that it splits up: the zone
 * once for all of it, a day, and hours that stand alone, as in
 * `{"timeZone":"Europe/Berlin","meetings":[{"day":"Monday 2027-01-11","start":"10:00"}]}`.
 * Hours without a day or a zone around them stay what they are.
 */
export function withSplitTimes(
  text: string,
  remember: (moment: Moment) => void,
): string {
  // Some words may stand before it.
  const from = /^[[{]/m.exec(text)?.index ?? -1;
  if (from < 0 || !/"time_?zone"/i.test(text)) return text;
  const json = text.slice(from).trimEnd();
  let answer: unknown;
  try {
    answer = JSON.parse(json);
  } catch {
    return text;
  }
  // Written in another way, such as a number that JavaScript rounds.
  if (JSON.stringify(answer) !== json) return text;

  type Around = { zone: string | null; day: string | null };
  const mark = (words: string, moments: Moment[]) => {
    moments.forEach(remember);
    return `${words} ${moments.map(markOf).join("–")}`;
  };
  /** `since` is when it began, for the hour at which it ends. */
  const placedIn = (words: string, { zone, day }: Around, since?: number) => {
    const [, date, clock] = DATED.exec(words) ?? [];
    const [, from = clock, to] = HOURS_ALONE.exec(words) ?? [];
    const on = date ?? day;
    if (!zone || !on || !from || !isTime(from) || (to && !isTime(to))) {
      return null;
    }
    const after = (time: string, start: number) => {
      const at = momentOf(on, time, zone);
      if (at > start) return at;
      // Past midnight.
      const next = new Date(Date.parse(on) + DAY_MS).toISOString();
      return momentOf(next.slice(0, 10), time, zone);
    };
    if (since !== undefined && !date && !to) {
      const at = after(from, since);
      return { at, words: mark(words, [{ at, show: "TIME", zone }]) };
    }
    const at = momentOf(on, from, zone);
    const moments: Moment[] = [{ at, show: "ALL", zone }];
    if (to) moments.push({ at: after(to, at), show: "TIME", zone });
    return { at, words: mark(words, moments) };
  };
  const inside = (value: unknown, around: Around): unknown => {
    if (typeof value === "string") {
      return placedIn(value, around)?.words ?? value;
    }
    if (Array.isArray(value)) return value.map((one) => inside(one, around));
    if (typeof value !== "object" || value === null) return value;
    const entries = Object.entries(value as Record<string, unknown>);
    const said = (keys: RegExp) => {
      const of = entries.find(([key]) => keys.test(key))?.[1];
      return typeof of === "string" ? of : "";
    };
    const zone = said(/^time_?zone$/i);
    const here: Around = {
      zone: isZone(zone) ? zone : around.zone,
      day: DATED.exec(said(/^(?:day|date)$/i))?.[1] ?? around.day,
    };
    let since: number | undefined;
    return Object.fromEntries(
      entries.map(([key, of]) => {
        if (typeof of !== "string") return [key, inside(of, here)];
        const isEnd = /^(?:end|ends|until|to|stop)$/i.test(key);
        const placed = placedIn(of, here, isEnd ? since : undefined);
        since ??= placed?.at;
        return [key, placed?.words ?? of];
      }),
    );
  };
  const placed = JSON.stringify(inside(answer, { zone: null, day: null }));
  return text.slice(0, from) + placed + text.slice(from + json.length);
}

// ── writing them down ─────────────────────────────────────────────────────

const WORDS = new Map<string, Intl.DateTimeFormat>();
const DAY_WORDS = {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
} as const;

/** "Mon, 11 Jan 2027, 10:00 (Berlin)", for where nobody's clock is known. */
export function inWords({ at, show, zone }: Moment): string {
  const there = zone ?? "UTC";
  let day = WORDS.get(there);
  if (!day) {
    day = new Intl.DateTimeFormat("en-GB", { ...DAY_WORDS, timeZone: there });
    if (WORDS.size > 1000) WORDS.clear();
    WORDS.set(there, day);
  }
  if (show === "DAY") return day.format(at);
  const time = `${timeIn(at, there)}${zone ? ` (${placeOf(zone)})` : " UTC"}`;
  return show === "TIME" ? time : `${day.format(at)}, ${time}`;
}

/** Two moments of one span in words: the place stands once, at the end. */
export const spanInWords = (moments: readonly Moment[]): string =>
  moments
    .map((moment, i) =>
      i < moments.length - 1
        ? inWords(moment).replace(/ (?:\([^()]*\)|UTC)$/, "")
        : inWords(moment),
    )
    .join("–");

/** The address of a moment in a message. */
export const addressOf = ({ at, show, zone }: Moment): string =>
  [
    `?time=${stampOf(at)}`,
    zone && `zone=${encodeURIComponent(zone)}`,
    show !== "ALL" && `show=${show.toLowerCase()}`,
  ]
    .filter(Boolean)
    .join("&");

export function momentIn(address: string): Moment | null {
  if (!address.startsWith("?time=")) return null;
  const search = new URLSearchParams(address);
  const stamp = search.get("time") ?? "";
  const zone = search.get("zone");
  if (!MINUTE.test(stamp) || (zone !== null && !isZone(zone))) return null;
  const at = instantOf(stamp);
  if (Number.isNaN(at)) return null;
  const moment = { at, zone, show: showOf(search.get("show")) };
  return addressOf(moment) === address ? moment : null;
}

/** Apps write a day as its first moment in UTC. It is the same day for everybody, so no clock may move it. */
export const isPlainDay = ({ at, show, zone }: Moment): boolean =>
  zone === null && show !== "TIME" && at % 86_400_000 === 0;

export const linkTo = (moment: Moment): string =>
  isPlainDay(moment)
    ? inWords({ ...moment, show: "DAY" })
    : `[${inWords(moment)}](<${addressOf(moment)}>)`;

/** The same in a page. The words are what a page shows that is only opened. */
export const tagOf = (moment: Moment): string => {
  const { at, show } = moment;
  const zone = moment.zone && isZone(moment.zone) ? moment.zone : null;
  // Still a <time>: the page may give it a place of its own.
  if (isPlainDay({ at, show, zone }))
    return `<time datetime="${stampOf(at).slice(0, 10)}">${inWords({ at, zone, show: "DAY" })}</time>`;
  const part = show === "ALL" ? "" : ` data-show="${show.toLowerCase()}"`;
  return `<time datetime="${stampOf(at)}" data-zone="${zone ?? ""}"${part}>${inWords({ at, show, zone })}</time>`;
};

const LINK = /\[[^[\]\n]{1,120}\]\(<(\?time=[\w.:~%&=-]+)>\)/g;
const TAG =
  /<time datetime="(\d{4}-\d\d-\d\dT\d\d:\d\dZ)" data-zone="([\w/+-]{0,64})"(?: data-show="(day|time)")?>[^<]{1,120}<\/time>/g;

/** A page can quote our tags in a script, an attribute or an example. */
export const HTML_PART = String.raw`<!--[^]*?(?:-->|$)|<(script|style|title|code|pre|textarea)\b[^>]*>[^]*?(?:<\/\1\s*>|$)`;
export const HTML_TAG = String.raw`<[a-z!/?](?:"[^"]*"|'[^']*'|[^<>"'])*>`;
const PAGE = new RegExp(`${HTML_PART}|${TAG.source}|${HTML_TAG}`, "gi");

export function withMomentTags(
  html: string,
  instead: (moment: Moment, tag: string) => string,
): string {
  if (!html.includes('<time datetime="')) return html;
  return html.replace(
    PAGE,
    (whole, _, stamp?: string, zone?: string, show?: string) => {
      if (
        !stamp ||
        !whole.startsWith('<time datetime="') ||
        (zone && !isZone(zone))
      )
        return whole;
      const at = instantOf(stamp);
      if (Number.isNaN(at)) return whole;
      return instead({ at, zone: zone || null, show: showOf(show) }, whole);
    },
  );
}

/** A message or a page with something else in place of its moments. */
export function withMoments(
  text: string,
  instead: (moment: Moment, in_: "LINK" | "TAG") => string,
): string {
  const words = text.includes("](<?time=")
    ? text.replace(LINK, (whole, address: string) => {
        const moment = momentIn(address);
        return moment ? instead(moment, "LINK") : whole;
      })
    : text;
  return withMomentTags(words, (moment) => instead(moment, "TAG"));
}

/** A message for where links mean nothing, as in a notification. */
export const momentsAsWords = (text: string): string =>
  withMoments(text, inWords);

/** How far the clocks there are ahead of UTC at that moment. */
export function aheadIn(zone: string | null, at: number): number {
  if (!zone) return 0;
  const minute = Math.floor(at / MINUTE_MS) * MINUTE_MS;
  return Date.parse(`${dateIn(at, zone)}T${timeIn(at, zone)}Z`) - minute;
}
