/**
 * Numbers as Excel shows them: a cell has the number, and a format such as
 * `#,##0.00 "€"` or `dd/mm/yyyy` says how it looks. The marks for thousands
 * and decimals are those of whoever looks, as in Excel.
 */

export type Show = (value: number) => string;

/** What Excel has built in, by number. What isn't here shows as it is. */
const BUILT_IN: Partial<Record<number, string>> = {
  ...{ 1: "0", 2: "0.00", 3: "#,##0", 4: "#,##0.00", 9: "0%", 10: "0.00%" },
  ...{ 5: "$#,##0", 6: "$#,##0", 7: "$#,##0.00", 8: "$#,##0.00" },
  ...{ 11: "0.00E+00", 37: "#,##0", 38: "#,##0", 39: "#,##0.00" },
  ...{ 40: "#,##0.00", 41: "#,##0", 42: "$#,##0", 43: "#,##0.00" },
  ...{ 44: "$#,##0.00", 48: "##0.0E+0" },
  ...{ 14: "yyyy-mm-dd", 15: "d-mmm-yy", 16: "d-mmm", 17: "mmm-yy" },
  ...{ 18: "h:mm AM/PM", 19: "h:mm:ss AM/PM", 20: "h:mm", 21: "h:mm:ss" },
  ...{ 22: "yyyy-mm-dd h:mm", 45: "mm:ss", 46: "[h]:mm:ss", 47: "mm:ss.0" },
};

const DAY = 86_400_000;

/** One piece of a format: text as it is, or what stands for a part of the value. */
type Token =
  | {
      literal: string;
      /** It makes hundredths of the value, which one in quotes doesn't. */
      percent?: true;
      /** It makes a fraction, which one in quotes doesn't. */
      fraction?: true;
    }
  | { code: string };

type Kind = [RegExp, (found: string[]) => Token | null];

/** What a format is made of, whatever it is for; tried in this order. */
const COMMON: Kind[] = [
  [/"([^"]*)"?/y, ([, literal]) => ({ literal })],
  [/\\(.?)/y, ([, literal]) => ({ literal })],
  // Room as wide as a letter, and a letter that fills the cell.
  [/[_*].?/y, () => null],
  [/\[\$([^\]-]*)[^\]]*\]/y, ([, literal]) => ({ literal })],
  [/\[(?:h+|m+|s+)\]/iy, ([code]) => ({ code: code.toLowerCase() })],
  // A colour, a condition or a language.
  [/\[[^\]]*\]?/y, () => null],
  [/general/iy, () => ({ code: "general" })],
];
const LETTER: Kind = [/[\s\S]/y, ([literal]) => ({ literal })];
const DATES: Kind[] = [
  ...COMMON,
  [/am\/pm|a\/p/iy, () => ({ code: "am/pm" })],
  [/y+|m+|d+|h+|s+(?:\.0+)?/iy, ([code]) => ({ code: code.toLowerCase() })],
  LETTER,
];
const NUMBERS: Kind[] = [
  ...COMMON,
  [/%/y, ([literal]) => ({ literal, percent: true })],
  [/\//y, ([literal]) => ({ literal, fraction: true })],
  [
    /(?:[0#?][0#?,]*(?:\.[0#?]*,*)?|\.[0#?]+)(?:e[+-]?[0#?]+)?/iy,
    ([code]) => ({ code }),
  ],
  LETTER,
];

function tokensOf(section: string, kinds: Kind[]): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  while (at < section.length) {
    for (const [pattern, make] of kinds) {
      pattern.lastIndex = at;
      const found = pattern.exec(section);
      if (!found) continue;
      at = pattern.lastIndex;
      const token = make(found);
      if (token) tokens.push(token);
      break;
    }
  }
  return tokens;
}

/** The parts of a format for more than zero, less than zero, and zero. */
function sectionsOf(code: string): string[] {
  const sections = [""];
  for (const [piece] of code.matchAll(/"[^"]*"?|\\.|\[[^\]]*\]?|[\s\S]/g))
    if (piece === ";") sections.push("");
    else sections[sections.length - 1] += piece;
  return sections;
}

const isDate = (section: string): boolean =>
  /[ymdhs]/i.test(
    section.replace(
      /"[^"]*"|\\.|\[(?!h+\]|m+\]|s+\])[^\]]*\]|_.|\*.|general/gi,
      "",
    ),
  );

/** Without what is only text, so that its letters say something about the format. */
const bareOf = (section: string): string =>
  section.replace(/"[^"]*"|\\.|[_*]./g, "");

/** For text only, as `@`: numbers in such a cell are as they would be without a format. */
const isForText = (section: string): boolean => bareOf(section).includes("@");

type Test = { than: number; takes: (value: number) => boolean };
/** The `[>=1000]` of a section, which then is for these values and no others. */
function testOf(section: string): Test | null {
  const found = /\[(<=|>=|<>|<|>|=)\s*(-?\d+(?:\.\d+)?)\]/.exec(
    bareOf(section),
  );
  if (!found) return null;
  const than = Number(found[2]);
  const tests: Record<string, Test["takes"]> = {
    "<=": (value) => value <= than,
    ">=": (value) => value >= than,
    "<>": (value) => value !== than,
    "<": (value) => value < than,
    ">": (value) => value > than,
    "=": (value) => value === than,
  };
  return { than, takes: tests[found[1]] };
}

const codesOf = (tokens: Token[]) =>
  tokens.map((token) => ("code" in token ? token.code : null));

/**
 * A minus beside the number, or parentheses around it. A hyphen in a word or
 * between digits says nothing about the number, nor do parentheses around a word.
 */
function hasSign(section: string): boolean {
  const tokens = tokensOf(
    // A currency may be written in letters, which aren't a word here.
    section.replace(/\[\$[^\]-]+/g, "[$¤"),
    isDate(section) ? DATES : NUMBERS,
  );
  const codes = codesOf(tokens);
  const last = codes.findLastIndex((code) => code !== null);
  const textOf = (some: Token[]) =>
    some.map((token) => ("literal" in token ? token.literal : "")).join("");
  const before = textOf(tokens.slice(0, codes.findIndex(Boolean)));
  // In `0.-` and `0.--` the dashes stand for no cents.
  const after =
    (codes[last]?.endsWith(".") ? "." : "") + textOf(tokens.slice(last + 1));
  const alone = (text: string) => text.replace(/\([^()]*\)/g, "");
  return (
    /^\s*[-−]|[\s\p{Sc}][-−]\S|[-−][\s\p{Sc}]*$/u.test(before) ||
    /(?:^|[^-−.])[-−][\s\p{Sc}]*$|^%?[-−][\s\p{Sc}]/u.test(after) ||
    (alone(before).includes("(") && alone(after).includes(")"))
  );
}

/** Red in Excel, and nothing else says that it is less than zero. Here nothing is red. */
const onlyColoured = (section: string): boolean => {
  const bare = bareOf(section);
  return (
    /\[(?:black|blue|cyan|green|magenta|red|white|yellow|colou?r\s*\d+)\]/i.test(
      bare,
    ) && !hasSign(section)
  );
};

/** `m` is minutes next to hours or seconds, and months otherwise. */
function isMinute(codes: Array<string | null>, at: number): boolean {
  const before = codes.slice(0, at).findLast(Boolean);
  const after = codes.slice(at + 1).find(Boolean);
  return /h/.test(before ?? "") || /^\[?s/.test(after ?? "");
}

/** Whether it names a day, and not only a time or how many days something took. */
const isCalendar = (section: string): boolean =>
  codesOf(tokensOf(section, DATES)).some(
    (code, at, codes) =>
      /^(?:y|ddd)/.test(code ?? "") ||
      (/^m/.test(code ?? "") && !isMinute(codes, at)),
  );

/** Days are counted from the 30th of a month, so also a zero has some. */
const hasDays = (section: string): boolean =>
  codesOf(tokensOf(section, DATES)).some((code) => code?.startsWith("d"));

const pad = (value: number, length: number): string =>
  String(value).padStart(length, "0");

function dateShow(tokens: Token[], from1904: boolean, locale?: string): Show {
  const start = from1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const named = (options: Intl.DateTimeFormatOptions) => {
    const format = new Intl.DateTimeFormat(locale, {
      ...options,
      timeZone: "UTC",
    });
    return (date: Date) => format.format(date);
  };
  const months = {
    short: named({ month: "short" }),
    long: named({ month: "long" }),
  };
  const days = {
    short: named({ weekday: "short" }),
    long: named({ weekday: "long" }),
  };
  const half = tokens.some(
    (token) => "code" in token && token.code === "am/pm",
  );
  const codes = codesOf(tokens);
  // As fine as its seconds are: `mm:ss.00` has hundredths.
  const places = Math.min(
    3,
    Math.max(
      0,
      ...codes.map((code) => /^s+\.(0+)$/.exec(code ?? "")?.[1].length ?? 0),
    ),
  );
  const point = usualPoint(locale);
  const general = plainNumber(locale);
  return (value) => {
    const fine = 10 ** places;
    const time = Math.round(value * 86_400 * fine) * (1000 / fine);
    // To Excel, 1900 had a 29 February: the days before it are one later.
    const early = !from1904 && value >= 1 && value < 60 ? DAY : 0;
    const date = new Date(start + time + early);
    if (Number.isNaN(date.getTime())) return general(value);
    const hours = date.getUTCHours();
    return tokens
      .map((token, at) => {
        if ("literal" in token) return token.literal;
        const { code } = token;
        const { length } = code;
        switch (code[0]) {
          case "y":
            return length <= 2
              ? pad(date.getUTCFullYear() % 100, 2)
              : String(date.getUTCFullYear());
          case "m":
            if (isMinute(codes, at))
              return pad(date.getUTCMinutes(), Math.min(length, 2));
            if (length > 4) return months.long(date).slice(0, 1);
            if (length > 2)
              return (length === 3 ? months.short : months.long)(date);
            return pad(date.getUTCMonth() + 1, length);
          case "d":
            if (length > 2)
              return (length === 3 ? days.short : days.long)(date);
            return pad(date.getUTCDate(), length);
          case "h":
            return pad(half ? hours % 12 || 12 : hours, Math.min(length, 2));
          case "s": {
            const [whole, part] = code.split(".");
            const seconds = pad(
              date.getUTCSeconds(),
              Math.min(whole.length, 2),
            );
            return part
              ? `${seconds}${point}${pad(date.getUTCMilliseconds(), 3).slice(0, part.length)}`
              : seconds;
          }
          case "a":
            return hours < 12 ? "AM" : "PM";
          case "[": {
            const unit =
              code[1] === "h" ? DAY / 24 : code[1] === "m" ? 60_000 : 1000;
            return pad(Math.floor(time / unit), length - 2);
          }
          default:
            return "";
        }
      })
      .join("");
  };
}

/** What stands before decimals where they are written so. */
const usualPoint = (locale?: string): string =>
  new Intl.NumberFormat(locale)
    .formatToParts(0.5)
    .find(({ type }) => type === "decimal")?.value ?? ".";

/** Fifteen digits are all that Excel keeps: 0.1 + 0.2 is 0.3 there. */
const exact = (value: number): number => Number(value.toPrecision(15));

/** A number with no format of its own. */
export function plainNumber(locale?: string): Show {
  const usual = new Intl.NumberFormat(locale, {
    maximumFractionDigits: 10,
    useGrouping: false,
  });
  const point = usualPoint(locale);
  return (value) => {
    const size = Math.abs(value);
    if (size !== 0 && (size >= 1e15 || size < 1e-9))
      return value
        .toExponential(5)
        .replace(/\.?0+e/, "e")
        .replace(".", point)
        .toUpperCase();
    return usual.format(exact(value));
  };
}

function numberShow(tokens: Token[], locale?: string): Show {
  const at = tokens.findIndex(
    (token) => "code" in token && token.code !== "general",
  );
  const general = plainNumber(locale);
  const filled = (parts: string[]) =>
    tokens
      .map((token, i) =>
        "literal" in token ? token.literal : (parts[i] ?? ""),
      )
      .join("");
  const around = (shown: string, from: number) => {
    const parts: string[] = [];
    parts[from] = shown;
    return filled(parts);
  };
  if (at === -1) {
    const own = tokens.findIndex((token) => "code" in token);
    return (value) => around(own === -1 ? "" : general(value), own);
  }
  const codes = tokens.flatMap((token) => ("code" in token ? token.code : []));
  // Fractions, such as `# ?/?`, are shown as decimals.
  if (
    codes.length > 1 &&
    (tokens.some((token) => "literal" in token && token.fraction) ||
      !/^[0#? ]+(?:\.[0#?]*)?$/.test(codes.join(" ")))
  )
    return general;
  const code = codes.join("");
  const [digits, power] = code.split(/E/i);
  const [whole, decimals = ""] = digits.split(".");
  const percent = tokens.filter(
    (token) => "literal" in token && token.percent,
  ).length;
  // Commas after the last digit leave out thousands: 1200000 as 1.2 (million).
  const thousands = /,+$/.exec(decimals || whole)?.[0].length ?? 0;
  const count = (text: string, letters: RegExp) =>
    text.match(letters)?.length ?? 0;
  if (power !== undefined) {
    const places = count(decimals, /[0#?]/g);
    const least = count(power, /[0#?]/g);
    const point = usualPoint(locale);
    return (value) =>
      around(
        value
          .toExponential(places)
          .toUpperCase()
          .replace(/\d+$/, (digits) => digits.padStart(least, "0"))
          .replace(".", point),
        at,
      );
  }
  // Groups, as in `000-00-0000`, fill from the right. The first has what is left.
  const laid = (shown: string): string => {
    const parts: string[] = [];
    const point = shown.search(/\P{Nd}/u);
    let from = point === -1 ? shown.length : point;
    let to = shown.length;
    for (let i = tokens.length - 1; i > at; i--) {
      const token = tokens[i];
      if (!("code" in token)) continue;
      from = Math.max(0, from - token.code.split(".")[0].length);
      parts[i] = shown.slice(from, to);
      to = from;
    }
    parts[at] = shown.slice(0, to);
    return filled(parts);
  };
  const format = new Intl.NumberFormat(locale, {
    minimumIntegerDigits: Math.min(
      21,
      Math.max(1, count(whole.slice(whole.search(/0|$/)), /[0#?]/g)),
    ),
    minimumFractionDigits: Math.min(20, count(decimals, /0/g)),
    maximumFractionDigits: Math.min(20, count(decimals, /[0#?]/g)),
    useGrouping: /[0#?],[0#?]/.test(whole),
  });
  // Without a `0` before the point, as in `#` and `??`, a zero there isn't written.
  const bare = !whole.includes("0");
  // Some languages have digits of their own.
  const nought = new Intl.NumberFormat(locale).format(0);
  return (value) => {
    const scaled = exact(value * 100 ** percent) / 1000 ** thousands;
    // As text it is rounded as on paper: 1.005 is 1.01, though it is stored as a bit less.
    const shown = format.format(String(exact(scaled)) as `${number}`);
    if (!bare) return laid(shown);
    const rest = shown.startsWith(nought) ? shown.slice(nought.length) : shown;
    const left = /^\p{Nd}/u.test(rest) ? shown : rest;
    return laid(/\p{Nd}/u.test(left) ? left : "");
  };
}

/** How a cell's number shows, by the number of its format or its own one. */
export function showBy(
  id: number,
  code: string | undefined,
  from1904: boolean,
  locale?: string,
): { show: Show; date: boolean } {
  const written = (code ?? BUILT_IN[id]) || "General";
  const sections = sectionsOf(written).filter((each) => !isForText(each));
  const make = (section: string): Show =>
    isDate(section)
      ? dateShow(tokensOf(section, DATES), from1904, locale)
      : numberShow(tokensOf(section, NUMBERS), locale);
  const shows = sections.map(make) as Array<Show | undefined>;
  const [above, , zero] = shows;
  const general = plainNumber(locale);
  // There is no day before 1900 in Excel, so the number is all there is to show.
  const calendar = sections.map(isCalendar);
  /** What is below zero, by one of the sections, which may have a sign of its own. */
  const negative = (at: number, value: number, signed = false): string => {
    if (calendar[at] && !from1904) return general(value);
    const show = shows[at] ?? general;
    const shown = show(-value);
    const section = sections[at] ?? "";
    // Fractions show as plain numbers, without the sign that the section has.
    if (shown === general(-value) && hasSign(section)) return general(value);
    // Nothing may be left of a number after rounding.
    const isNothing = !calendar[at] && shown === show(0) && !hasDays(section);
    return signed || isNothing ? shown : `-${shown}`;
  };
  const date = isDate(sections[0] ?? "");
  const [first, second] = sections.map(testOf);
  if (first || second) {
    const sectionFor = (value: number): number => {
      if (first?.takes(value)) return 0;
      if (second?.takes(value)) return 1;
      if (first) return second ? 2 : 1;
      return value > 0 || !shows[2] ? 0 : 2;
    };
    // Each limit, and a bit more than each: other numbers have the same sections.
    const aboveZero = new Set(
      [0, first?.than ?? 0, second?.than ?? 0]
        .flatMap((limit) => [limit, limit + (limit || 1) * 1e-9])
        .filter((each) => each > 0)
        .map(sectionFor),
    );
    return {
      date,
      show: (value) => {
        const at = sectionFor(value);
        const signed = !aboveZero.has(at) && hasSign(sections[at] ?? "");
        return value < 0
          ? negative(at, value, signed)
          : (shows[at] ?? general)(value);
      },
    };
  }
  const isPlain = sections.length > 1 && onlyColoured(sections[1]);
  return {
    date,
    show: (value) => {
      if (value < 0)
        return shows[1] ? negative(1, value, !isPlain) : negative(0, value);
      return (value === 0 ? (zero ?? above) : above)?.(value) ?? general(value);
    },
  };
}
