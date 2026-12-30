/**
 * Charts on two axes: columns and lines. All positions are in percent of a
 * box. A drawing stretches with it, while its strokes and all words stay.
 */
import {
  fullScale,
  placeOn,
  roundScale,
  type Scale,
  tenth,
  widthOf,
  writerFor,
} from "./chart-numbers.js";
import { areInOrder } from "./chart-order.js";
import {
  BEHIND,
  classed,
  coloured,
  type Drawn,
  type DrawOptions,
  escaped,
  LINE,
  NARROW,
  numbersOf,
  ON_A_PHONE,
  QUIET,
  type Rule,
  SMALL,
  when,
  WIDE,
} from "./chart-style.js";
import type { ChartOf } from "./chart.js";

const HEIGHT = 170;
/** How finely a drawing goes up and down. */
const DEEP = 200;
/** Names at the ends of lines take room from the lines. */
const MOST_AT_END = 84;
/** What a page has at its left and right, in pixels: see page-theme.ts. */
const PADDING = 14;
/** Two numbers one above the other, in percent of the height. */
const APART = 9;

type Write = (value: number) => string;

/**
 * Which labels have room: always, only on wide screens (`w`), or never (`n`).
 * Counted from the last one, which is often today.
 */
function labelled(labels: readonly string[], room: number, wideRoom: number) {
  const wide = Math.max(...labels.map((label) => widthOf(label))) + 8;
  const every = (within: number) =>
    Math.max(1, Math.ceil((labels.length * wide) / within));
  const onWide = every(wideRoom);
  const onPhone = onWide * Math.ceil(every(room) / onWide);
  return labels.map((_, at) => {
    const fromEnd = labels.length - 1 - at;
    if (fromEnd % onPhone === 0) return "";
    return fromEnd % onWide === 0 ? "w" : "n";
  });
}

/** The room that the numbers of a scale need at its left. */
const gutterFor = (ticks: readonly string[]) =>
  Math.max(-8, ...ticks.map((tick) => widthOf(tick, SMALL))) + 8;

const ticksOf = (scale: Scale, chart: ChartOf) =>
  scale.ticks.map(writerFor(scale.ticks, { ...chart, shortFrom: 1e4 }));

const linesAcross = (scale: Scale, ticks: readonly string[]) =>
  scale.ticks
    .map(
      (tick, at) =>
        `${classed("p", tick === 0 && "z")} style=bottom:${placeOn(scale, tick)}%>${ticks[at]}`,
    )
    .join("");

const px = (size: number) => (size === 0 ? "0" : `${size}px`);

/** What both have: the lines across, the names below, and the numbers. */
const onAxes = ({
  gutter,
  right = 0,
  low = false,
}: {
  gutter: number;
  right?: number;
  /** Numbers stand below the columns, too. */
  low?: boolean;
}): Rule[] => [
  [
    ".p",
    `position:relative;height:${HEIGHT}px;margin:24px ${px(right)} ${low ? 40 : 24}px ${px(gutter)};padding:0;font-size:${SMALL}px;line-height:1`,
  ],
  ...when(
    gutter > 0 || low,
    [
      ".t p",
      `position:absolute;left:${px(-gutter)};right:0;margin:0;transform:translateY(50%)`,
    ],
    [
      ".t p:after",
      `content:"";position:absolute;inset:50% 0 auto ${px(gutter)};border-top:1px solid ${LINE}`,
    ],
    [".t .z:after", `border-color:${QUIET}`],
  ),
  [
    "u,b",
    "position:absolute;left:50%;transform:translate(-50%);white-space:nowrap;text-decoration:none",
  ],
  ["u", `top:calc(100% + ${low ? 22 : 8}px);color:${QUIET}`],
];

/** A number under its place rather than on it. */
const BELOW = "margin:0;transform:translate(-50%,18px)";
const DRAWING = "position:absolute;width:100%;height:100%;overflow:visible";

/** The numbers in words, or only the first and the last of each series. */
function saidOf({ labels, series }: ChartOf, write: Write, lean: number) {
  const said = (value: number | null) => (value === null ? "–" : write(value));
  return series
    .map(({ name, values }, of) => {
      const known = values.filter((value) => value !== null);
      const list = values.map((value, at) =>
        of === 0 ? `${escaped(labels[at])} ${said(value)}` : said(value),
      );
      return `${series.length > 1 ? `${escaped(name)}: ` : ""}${
        lean > 1 && known.length > 0
          ? `${write(known[0])} … ${write(known[known.length - 1])}`
          : list.join(", ")
      }`;
    })
    .join("; ");
}

const namesBelow = (
  labels: readonly string[],
  names: readonly string[],
  lean: number,
  xOf: (at: number) => number,
  /** Where the first one stands if not at its place. */
  first = "",
) =>
  names
    .map((name, at) =>
      name === "n" || (name && lean > 1)
        ? ""
        : `${classed("u", name)} style=left:${(at === 0 && first) || `${xOf(at)}%`}>${escaped(labels[at])}</u>`,
    )
    .join("");

/**
 * How far from the left the first name has its middle, where half of it has no
 * room there otherwise. No further than the next one lets it.
 */
function pushed(
  labels: readonly string[],
  names: readonly string[],
  gutter: number,
  rooms: { phone: number; wide: number },
  /** The part of the room that is at the left of a name's middle. */
  partAt: (at: number) => number,
): number {
  const halfOf = (at: number) => widthOf(labels[at]) / 2;
  const free = (room: number, shown: readonly string[]) => {
    const next = names.findIndex((name, at) => at > 0 && shown.includes(name));
    return room * partAt(next) - halfOf(0) - halfOf(next);
  };
  const most = Math.min(
    free(rooms.wide, ["", "w"]),
    names[0] === "" ? free(rooms.phone, [""]) : Infinity,
  );
  return Math.max(0, Math.floor(Math.min(halfOf(0) - gutter - 8, most)));
}

/**
 * The names under columns, the first one whole or not at all: some are left
 * out anyway, and it doesn't always have room between the edge and the next.
 */
function firstWhole(
  labels: readonly string[],
  names: readonly string[],
  gutter: number,
  rooms: { phone: number; wide: number },
  /** Where it stands if it isn't moved. */
  place: string,
): { names: readonly string[]; first: string } {
  if (labels.length < 2 || names[0] === "n") return { names, first: "" };
  const partAt = (at: number) => (at + 0.5) / labels.length;
  const isAlways = names[0] === "";
  const own = (isAlways ? rooms.phone : rooms.wide) * partAt(0);
  const first = pushed(labels, names, gutter, rooms, partAt);
  if (Math.max(own, first) + gutter + PADDING < widthOf(labels[0]) / 2) {
    const fewer = [isAlways ? "w" : "n", ...names.slice(1)];
    return firstWhole(labels, fewer, gutter, rooms, place);
  }
  return { names, first: first > own ? `max(${place},${first}px)` : "" };
}

/**
 * Where numbers stand when not all have room: at some of the last, the
 * highest and the lowest, as long as they don't lie on each other.
 */
function markedIn(
  values: readonly (number | null)[],
  /** How many places one number takes. */
  apart: number,
  /** Of columns, others would stand in the way. */
  ofColumns = false,
): Set<number> {
  const known = values.flatMap((value, at) =>
    value === null ? [] : [{ value, at }],
  );
  const by = (isMore: (a: number, b: number) => boolean) =>
    known.reduce((a, b) => (isMore(b.value, a.value) ? b : a)).at;
  const marked = new Set<number>();
  const lowest = by((a, b) => a < b);
  for (const at of [
    ...(ofColumns ? [] : [known[known.length - 1].at]),
    by((a, b) => a > b),
    ...(ofColumns && (values[lowest] ?? 0) >= 0 ? [] : [lowest]),
  ]) {
    if ([...marked].every((one) => Math.abs(one - at) >= apart)) marked.add(at);
  }
  return marked;
}

/** What isn't there on a phone. */
const onlyWide = (html: string): Rule[] =>
  when(
    / class="?(?:\w )*w\b/.test(html),
    [ON_A_PHONE, ""],
    [".w", "opacity:0"],
  );

// ── columns ───────────────────────────────────────────────────────────────

/** The part of its place that a column takes, or several beside each other. */
const partOf = ({ series }: ChartOf) => (series.length > 1 ? 0.84 : 0.72);

export function drawColumns(chart: ChartOf, options: DrawOptions): Drawn {
  const { labels, series } = chart;
  const values = numbersOf(chart);
  const write = writerFor(values, chart);
  const wide = Math.max(...values.map((value) => widthOf(write(value)))) + 3;
  const each = series.length > 1 ? partOf(chart) / series.length : 1;
  const fits = (room: number) => (room / labels.length) * each >= wide;
  const all = fits(NARROW);
  const scale = all ? fullScale(values) : roundScale(values, true);
  const ticks = all ? [] : ticksOf(scale, chart);
  const gutter = gutterFor(ticks);
  const step = (NARROW - gutter) / labels.length;
  // What stands in the middle of the last column may be wider than that.
  const right = Math.max(
    0,
    Math.ceil(
      (Math.max(wide, ...labels.map((label) => widthOf(label))) - step) / 2,
    ) - 8,
  );
  const isBoxed = all || !options.lean;
  // Of days in their order some can be left out, and of names none.
  const { names, first } = areInOrder(labels, chart.language)
    ? firstWhole(
        labels,
        labelled(labels, NARROW - gutter, WIDE - gutter),
        gutter,
        { phone: NARROW - gutter - right, wide: WIDE - gutter - right },
        `${isBoxed ? 50 : tenth(50 / labels.length)}%`,
      )
    : { names: labels.map(() => ""), first: "" };
  const marked =
    series.length > 1
      ? new Set<number>()
      : markedIn(series[0].values, wide / step, true);
  const parts: Parts = {
    ...{ chart, scale, ticks, gutter, right, names, first, marked, write },
  };
  if (!isBoxed) return drawnColumns(parts, options.lean ?? 0);
  return boxedColumns(parts, all ? "" : fits(WIDE - gutter) ? "w" : "n");
}

type Parts = {
  chart: ChartOf;
  scale: Scale;
  ticks: readonly string[];
  gutter: number;
  right: number;
  names: readonly string[];
  /** Where the first of them stands if not at its place. */
  first: string;
  /** The columns whose numbers always stand there. */
  marked: ReadonlySet<number>;
  write: Write;
};

/** Each column as a box, with its number. */
function boxedColumns(
  { chart, scale, ticks, gutter, right, names, first, marked, write }: Parts,
  shown: string,
): Drawn {
  const { labels, series } = chart;
  const zero = placeOn(scale, 0);
  const low = zero > 0;
  const many = series.length > 1;
  const column = (value: number | null, name: string, at: number) => {
    const size =
      value === null ? 0 : tenth(Math.abs(placeOn(scale, value) - zero));
    const isBelow = value !== null && value < 0;
    const from = isBelow ? tenth(zero - size) : zero;
    const text = value === null ? "–" : write(value);
    const style = [
      `height:${size}%`,
      from > 0 && `bottom:${from}%`,
      // Next to nothing is still more than nothing.
      value && size < 1 && "min-height:2px",
    ].filter(Boolean);
    const said = many ? ` title="${escaped(name)}: ${text}"` : "";
    return `${classed("i", isBelow && "m")} style=${style.join(";")}${said}>${classed("b", !marked.has(at) && shown)}>${text}</b></i>`;
  };
  const columns = labels.map(
    (label, at) =>
      `<li>${classed("u", names[at])}${at === 0 && first ? ` style=left:${first}` : ""}>${escaped(label)}</u>${series
        .map(({ name, values }) => column(values[at], name, at))
        .join("")}`,
  );
  const across =
    ticks.length > 0
      ? linesAcross(scale, ticks)
      : low && `<p class=z style=bottom:${zero}%>`;
  const html = `<ol class=p>${across ? `<li class=t aria-hidden=true>${across}` : ""}${columns.join("")}</ol>`;
  return {
    html,
    rules: [
      ...onAxes({ gutter, right, low }),
      [
        ".p",
        `display:flex;list-style:none${low ? "" : `;border-bottom:1px solid ${QUIET}`}`,
      ],
      [
        "li",
        `position:relative;flex:1;min-width:0;display:flex;align-items:flex-end;justify-content:center;gap:${many ? "1px" : 0}`,
      ],
      ...when(Boolean(across), [".p .t", "position:static;flex:0"]),
      [
        "i",
        `position:relative;width:${tenth((partOf(chart) / series.length) * 100)}%;max-width:36px;border-radius:3px 3px 0 0;font-style:normal`,
      ],
      ...coloured("i", "background", series.length),
      ["b", "bottom:calc(100% + 4px)"],
      ...when(
        low,
        [".m", "border-radius:0 0 3px 3px"],
        [".m b", "bottom:auto;top:calc(100% + 4px)"],
      ),
      ...when(
        / class=n>/.test(html),
        [".n", "opacity:0"],
        ["li:hover u,li:hover b", `opacity:1;z-index:1;background:${BEHIND}`],
      ),
      ...onlyWide(html),
    ],
  };
}

/** Many columns as one drawing, which takes less than half of the room. */
function drawnColumns(
  { chart, scale, ticks, gutter, right, names, first, marked, write }: Parts,
  lean: number,
): Drawn {
  const { labels, series } = chart;
  const count = labels.length;
  const each = partOf(chart) / series.length;
  const high = (value: number) =>
    Math.round((DEEP * value) / (scale.to - scale.from));
  const base = high(scale.to);
  const short = (number: number) =>
    String(Math.round(number * 100) / 100).replace(/^0\./, ".");
  const paths = series.map(({ values }, of) => {
    let path = "";
    let from = { at: 0, up: 0 };
    values.forEach((value, at) => {
      if (!value) return;
      // Next to nothing is still more than nothing.
      const up = Math.sign(value) * Math.max(2, Math.abs(high(value)));
      const x = 0.5 + (of - (series.length - 1) / 2) * each;
      path += path
        ? `m${at - from.at} ${from.up}v${-up}`
        : `M${short(at + x)} ${base}v${-up}`;
      from = { at, up };
    });
    return `<path d="${path.replace(/ -/g, "-")}"/>`;
  });
  const middle = (at: number) => tenth(((at + 0.5) / count) * 100);
  const numbers = [...marked].map((at) => {
    const value = series[0].values[at] ?? 0;
    return `${classed("b", value < 0 && "m")} style=left:${middle(at)}%;bottom:${placeOn(scale, value)}%>${write(value)}</b>`;
  });
  const html = `<div class=p><div class=t aria-hidden=true>${linesAcross(scale, ticks)}</div><svg viewBox="0 0 ${count} ${DEEP}" preserveAspectRatio=none role=img aria-label="${saidOf(chart, write, lean)}">${paths.join("")}</svg>${namesBelow(labels, names, lean, middle, first)}${numbers.join("")}</div>`;
  return {
    html,
    rules: [
      ...onAxes({ gutter, right, low: scale.from < 0 }),
      ...when(marked.size > 0, ["b", "margin-bottom:4px"]),
      ...when(html.includes("<b class=m"), [".m", BELOW]),
      ["svg", DRAWING],
      ["path", `stroke-width:${short(each * (series.length > 1 ? 0.94 : 1))}`],
      ...coloured("path", "stroke", series.length),
      ...onlyWide(html),
    ],
  };
}

// ── lines ─────────────────────────────────────────────────────────────────

/** Moves what would lie on each other apart, and not above the chart. */
export function spread(places: readonly number[], apart = APART): number[] {
  const order = places.map((_, at) => at).sort((a, b) => places[a] - places[b]);
  const made = [...places];
  let least = -Infinity;
  for (const at of order) {
    made[at] = Math.max(places[at], least);
    least = made[at] + apart;
  }
  let most = 100;
  for (const at of order.reverse()) {
    made[at] = Math.min(made[at], most);
    most = made[at] - apart;
  }
  return made.map(tenth);
}

/** A line, broken where there is no number, and its dots. */
function pathOf(
  values: readonly (number | null)[],
  yOf: (value: number) => number,
  spots: ReadonlySet<number>,
): string {
  let path = "";
  let dots = "";
  values.forEach((value, at) => {
    if (value === null) return;
    const before = values[at - 1] ?? null;
    const y = yOf(value);
    const isAlone = before === null && (values[at + 1] ?? null) === null;
    if (isAlone || spots.has(at)) dots += `M${at} ${y}h0`;
    if (isAlone) return;
    if (before === null) path += `M${at} ${y}l`;
    else {
      // One step to the right, and as much up or down.
      const down = y - yOf(before);
      path += `${/\d$/.test(path) ? " " : ""}1${down < 0 ? "" : " "}${down}`;
    }
  });
  return `<g>${path && `<path d="${path}"/>`}<path class=d d="${dots}"/></g>`;
}

/**
 * Which numbers stand at the points of a single line, besides the last: all
 * that have room, else the highest and the lowest.
 */
function numbersAt(
  values: readonly (number | null)[],
  write: Write,
  rooms: { phone: number; wide: number },
): { at: number; value: number; names: (string | false)[] }[] {
  const known = values.filter((value) => value !== null);
  const wide = Math.max(...known.map((value) => widthOf(write(value)))) + 4;
  const last = values.length - 1;
  const fits = (room: number) => (room / last) * 0.95 >= wide;
  const marked = markedIn(values, (wide * last) / rooms.phone);
  const end = values.findLastIndex((value) => value !== null);
  const top = Math.max(...known);
  return values.flatMap((value, at) => {
    if (value === null || at === end) return [];
    if (!fits(rooms.wide) && !marked.has(at)) return [];
    const before = values[at - 1] ?? value;
    const after = values[at + 1] ?? value;
    const isDip = value <= before && value <= after && value < top;
    const isWide = !fits(rooms.phone) && !marked.has(at);
    return [
      { at, value, names: [isDip && "m", at === 0 && "f", isWide && "w"] },
    ];
  });
}

export function drawLines(chart: ChartOf, { lean = 0 }: DrawOptions): Drawn {
  const { labels, series } = chart;
  const values = numbersOf(chart);
  const write = writerFor(values, chart);
  const scale = roundScale(values, false);
  const ticks = ticksOf(scale, chart);
  const gutter = gutterFor(ticks);
  const last = labels.length - 1;
  const xOf = (at: number) => tenth((at / last) * 100);
  const ends = series.flatMap(({ name, values: own }) => {
    const at = own.findLastIndex((value) => value !== null);
    const value = own[at] ?? null;
    return value === null ? [] : [{ at, value, name, number: write(value) }];
  });
  const many = series.length > 1;
  const wideOf = (text: string) => widthOf(text) + (many ? 18 : 12);
  const isNamed =
    many &&
    ends.every((end) => wideOf(`${end.number} ${end.name}`) <= MOST_AT_END);
  const right = Math.max(
    // The last name stands in the middle under its point.
    widthOf(labels[last]) / 2 - 8,
    ...ends.map((end) =>
      wideOf(isNamed ? `${end.number} ${end.name}` : end.number),
    ),
  );
  const phone = NARROW - gutter - right;
  const wide = lean ? phone : WIDE - gutter - right;
  const beside = many
    ? []
    : numbersAt(series[0].values, write, { phone, wide });
  const spots = beside.filter(({ names }) => !names.includes("w"));
  const yOf = (value: number) =>
    Math.round(DEEP * (1 - (value - scale.from) / (scale.to - scale.from)));
  const paths = series.map(({ values: own }) =>
    pathOf(
      own,
      yOf,
      new Set([
        own.findLastIndex((value) => value !== null),
        ...spots.map(({ at }) => at),
      ]),
    ),
  );
  const moved = spread(ends.map(({ value }) => placeOn(scale, value)));
  const texts = [
    ...beside.map(
      ({ at, value, names }) =>
        `${classed("b", ...names)} style=left:${xOf(at)}%;bottom:${placeOn(scale, value)}%>${write(value)}</b>`,
    ),
    ...ends.map(
      ({ at, number, name }, of) =>
        `${classed("b", !many && "e")} style=left:${xOf(at)}%;bottom:${moved[of]}%>${number}${isNamed ? ` <q>${escaped(name)}</q>` : ""}</b>`,
    ),
  ];
  const rooms = { phone, wide: WIDE - gutter - right };
  const names = labelled(labels, rooms.phone, rooms.wide);
  const first = pushed(labels, names, gutter, rooms, (at) => at / last);
  const html = `<div class=p><div class=t aria-hidden=true>${linesAcross(scale, ticks)}</div><svg viewBox="0 0 ${last} ${DEEP}" preserveAspectRatio=none role=img aria-label="${saidOf(chart, write, lean)}">${paths.join("")}</svg>${namesBelow(labels, names, lean, xOf, first > 0 ? `${first}px` : "")}${texts.join("")}</div>`;
  const atEnd = "transform:translate(8px,50%)";
  const has = (...of: string[]) =>
    beside.some(({ names }) => of.every((name) => names.includes(name)));
  return {
    html,
    rules: [
      ...onAxes({ gutter, right }),
      ["svg", DRAWING],
      [
        "path",
        "fill:none;stroke-width:2;stroke-linejoin:round;stroke-linecap:round;vector-effect:non-scaling-stroke",
      ],
      [".d", "stroke-width:7"],
      ...coloured("g", "stroke", series.length),
      [
        "b",
        many
          ? // Beside its number, a piece of the line that it belongs to.
            `${atEnd};border-left:3px solid var(--c);padding-left:4px`
          : `transform:translate(-50%,-6px);text-shadow:0 0 3px ${BEHIND}`,
      ],
      ...when(!many, [".e", atEnd]),
      ...when(has("m"), [".m", BELOW]),
      ...when(has("f"), [".f", "transform:translate(0,-6px)"]),
      ...when(has("m", "f"), [".m.f", "transform:translate(0,18px)"]),
      ...when(isNamed, ["q", `quotes:none;font-weight:400;color:${QUIET}`]),
      ...onlyWide(html),
    ],
  };
}
