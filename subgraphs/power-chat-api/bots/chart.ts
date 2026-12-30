/**
 * What the AI gives for a chart, checked, and in the order it is drawn in. A
 * refusal says what to do instead, as the AI is the one who reads it.
 */
import { isShort, widthOf } from "./chart-numbers.js";
import { asked, schema, textIn } from "./tool-input.js";
import { cut } from "../webhook-formats.js";

export const CHART_KINDS = [
  "BARS",
  "COLUMNS",
  "LINES",
  "SHARES",
  "STACKED",
] as const;
export type ChartKind = (typeof CHART_KINDS)[number];

/**
 * A short unit stands at every number, in HTML and in tables. So it has no
 * sign that means something there; others are only written above a chart.
 */
function unitIn(args: unknown): string {
  const unit = wordsIn(textIn(args, "unit") ?? "", 30);
  return isShort(unit)
    ? unit.replace(/[^\p{L}\p{N}\p{Sc} %‰°/.·]/gu, "")
    : unit;
}

export type ChartOf = {
  kind: ChartKind;
  title: string;
  unit: string;
  labels: string[];
  /** Null where there is no number. */
  series: { name: string; values: (number | null)[] }[];
  note: string;
  /** Whose way of writing numbers. */
  language: string;
};

const MOST_BARS = 60;
const MOST_POINTS = 400;
const MOST_SHARES = 8;
const MOST_SERIES: Record<ChartKind, number> = {
  BARS: 3,
  COLUMNS: 3,
  LINES: 4,
  SHARES: 1,
  STACKED: 5,
};
/** Beyond that, numbers aren't exact any more. */
const LARGEST = 1e15;
/** What is left for columns in a message on a phone. */
const COLUMNS_WIDE = 230;

/** What the tool takes. */
export const CHART_INPUT = schema(
  {
    kind: { type: "string", enum: CHART_KINDS },
    title: {
      type: "string",
      description:
        "What the chart shows, or better what it says, without the numbers. Up to 80 characters",
    },
    unit: {
      type: "string",
      description:
        "What the numbers are: %, €, h, or a word such as messages. Leave it out if the title says it",
    },
    labels: {
      type: "array",
      items: { type: "string" },
      description: "The names, days or months. Short ones",
    },
    series: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          values: {
            type: "array",
            items: { type: ["number", "null"] },
            description:
              "One for each label. null where there is no number, never 0 instead",
          },
        },
        required: ["name", "values"],
        additionalProperties: false,
      },
    },
    note: {
      type: "string",
      description:
        "One line under the chart, if something has to be known to read it rightly",
    },
    language: {
      type: "string",
      description: "Of the answer, for how numbers are written: en, de, fr",
    },
  },
  ["kind", "title", "labels", "series"],
);

/** Words alone, on one line: no marks, no links and no Markdown. */
const wordsIn = (text: string, most: number) =>
  cut(
    text
      .replace(/[ \t]*(?:\[\[[^\]\n]*\]\]|\{\{[^}\n]*\}\})/g, "")
      .replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, "$1")
      .replace(/\*\*/g, "")
      // What turns the letters behind it around, or can't be seen.
      .replace(/[\p{Cc}\s\u200b\u202a-\u202e\u2066-\u2069]+/gu, " ")
      .trim(),
    most,
  );

function numberFrom(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const number = typeof value === "string" ? Number(value) : value;
  if (typeof number !== "number" || !Number.isFinite(number)) {
    throw new Error(
      "The values have to be plain numbers, such as 1234.5, or null",
    );
  }
  if (Math.abs(number) > LARGEST) {
    throw new Error("The numbers are too large. Give them in millions");
  }
  // There is no such thing as minus nothing.
  return number === 0 ? 0 : number;
}

const listIn = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : [];

/** What sums up the rest comes last, whatever its size. */
const REST =
  /^(?:(?:all )?others?|rest|sonstiges?|andere|übrige|weitere|autres?|otros?|otras|altri|altro|overig|outros)$/i;

/** The largest first, the rest and what has no number last. */
function ranked(chart: ChartOf): ChartOf {
  const [{ values }] = chart.series;
  const rank = (at: number) =>
    values[at] === null
      ? -Infinity
      : REST.test(chart.labels[at])
        ? -Number.MAX_VALUE
        : values[at];
  const order = chart.labels
    .map((_, at) => at)
    .sort((a, b) => (rank(a) === rank(b) ? a - b : rank(b) > rank(a) ? 1 : -1));
  return {
    ...chart,
    labels: order.map((at) => chart.labels[at]),
    series: chart.series.map((one) => ({
      ...one,
      values: order.map((at) => one.values[at]),
    })),
  };
}

/**
 * Whether labels are days or something else that goes on, so that some can be
 * left out. Names can have a number as well, but "Windows 11, macOS 14, Ubuntu
 * 24" share no word and no number, and don't count on as "Fri 30, Mon 2" does.
 */
export function areInOrder(labels: readonly string[]): boolean {
  const partsOf = (what: RegExp) =>
    labels.map((label) => [...new Set(label.toLowerCase().match(what))]);
  const [words, numbers] = [partsOf(/\p{L}+/gu), partsOf(/\d+/g)];
  if (numbers.some((own) => own.length === 0)) return false;
  const isShared = (parts: string[][]) =>
    new Set(parts.flat()).size < parts.flat().length;
  const countsOn = numbers.slice(1).every(([next], at) => {
    const [a, b] = [Number(numbers[at][0]), Number(next)];
    // After a weekend, or in a new month.
    return Math.abs(a - b) <= 3 || Math.min(a, b) <= 3;
  });
  return (
    countsOn ||
    isShared(words) ||
    isShared(numbers) ||
    words.some((own) => own.length === 0)
  );
}

export function chartFrom(args: unknown): {
  chart: ChartOf;
  /** What the AI should know about how it was drawn. */
  said: string;
} {
  const given = asked(args);
  const kind = CHART_KINDS.find((one) => one === given.kind);
  if (!kind) throw new Error(`kind is one of ${CHART_KINDS.join(", ")}`);
  const title = wordsIn(textIn(args, "title") ?? "", 80);
  if (!title) throw new Error("A chart needs a title");
  const labels = listIn(given.labels).map((one) =>
    wordsIn(
      typeof one === "string" || typeof one === "number" ? String(one) : "",
      60,
    ),
  );
  const series = listIn(given.series).map((one) => ({
    name: wordsIn(textIn(one, "name") ?? "", 40),
    values: listIn(asked(one).values).map(numberFrom),
  }));
  const chart: ChartOf = {
    ...{ kind, title, labels, series },
    unit: unitIn(args),
    note: wordsIn(textIn(args, "note") ?? "", 200),
    language: textIn(args, "language") ?? "en",
  };
  check(chart);
  if (kind === "BARS" || kind === "SHARES") {
    return { chart: ranked(chart), said: "" };
  }
  // Under columns there is only room for short names. Days can be left out.
  const { length } = labels;
  const fits = labels.every(
    (label) => widthOf(label) + 4 <= COLUMNS_WIDE / length,
  );
  if (kind === "COLUMNS" && !fits && !areInOrder(labels)) {
    return {
      chart: { ...chart, kind: "BARS" },
      said: "It is drawn as bars, in your order, because the names don't fit under columns.",
    };
  }
  return { chart, said: "" };
}

/** Says what can't be drawn, or would mislead. */
function check({ kind, labels, series, unit }: ChartOf): void {
  const { length } = labels;
  if (length === 0 || series.length === 0) {
    throw new Error("There is nothing to draw: give labels and a series");
  }
  if (labels.some((label) => !label)) {
    throw new Error("Each label needs a word or a number");
  }
  for (const { name, values } of series) {
    if (values.length !== length) {
      throw new Error(
        `There are ${length} labels, but ${values.length} values${name && ` in ${JSON.stringify(name)}`}. Give one for each, null where there is no number`,
      );
    }
    if (series.length > 1 && values.every((value) => value === null)) {
      throw new Error(
        `There isn't a number in ${JSON.stringify(name)}. Leave it out`,
      );
    }
    if (series.length > 1 && !name) throw new Error("Each series needs a name");
  }
  const values = series.flatMap((one) => one.values).filter((v) => v !== null);
  if (values.length === 0) {
    throw new Error(
      "There isn't a single number. Say in words that there are none",
    );
  }
  const most = MOST_SERIES[kind];
  if (series.length > most) {
    throw new Error(
      kind === "SHARES"
        ? "SHARES shows one whole, so one series. To compare several wholes use STACKED"
        : `${kind} can show ${most} series at most. Leave some out, sum some up, or make two charts`,
    );
  }
  if (kind === "LINES") {
    if (length < 2) {
      throw new Error("A line needs two points at least. Use BARS");
    }
    if (length > MOST_POINTS) {
      throw new Error(
        `${length} points are too many. Sum them up by week or month`,
      );
    }
    return;
  }
  const bars = kind === "STACKED" ? length : length * series.length;
  if (bars > MOST_BARS) {
    throw new Error(
      `${bars} bars are too many to read. Show the 10 to 15 largest and sum up the rest as one, or use LINES if they are days or months`,
    );
  }
  if (kind !== "SHARES" && kind !== "STACKED") return;
  if (values.some((value) => value < 0)) {
    throw new Error(
      `Parts of a whole can't be negative. Use ${series.length > 1 ? "COLUMNS" : "BARS"}`,
    );
  }
  const whole = values.reduce((sum, value) => sum + value, 0);
  if (whole === 0) {
    throw new Error("All of it is zero. Say that in words");
  }
  if (kind !== "SHARES") return;
  if (length > MOST_SHARES) {
    throw new Error(
      `${length} parts are too many. Keep the ${MOST_SHARES - 1} largest and sum up the rest as one, or use BARS`,
    );
  }
  if (unit === "%" && Math.abs(whole - 100) > 2) {
    throw new Error(
      `The parts add up to ${Number(whole.toPrecision(4))}%, not to 100%. Add what is missing as a part, or use BARS`,
    );
  }
}
