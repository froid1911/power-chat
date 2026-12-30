/**
 * The charts of an answer, and where they stand in it. The AI writes `[[c1]]`
 * where one belongs. It may forget that, write it twice, or put it in the
 * middle of a sentence or into code: each chart is shown once all the same.
 */
import { extensionOf } from "../attachments.js";
import { drawChart } from "./chart-draw.js";
import { escaped } from "./chart-style.js";
import { isShort, writerFor } from "./chart-numbers.js";
import type { ChartOf } from "./chart.js";
import { harmlessName } from "./cites.js";

export const MOST_CHARTS = 3;
/**
 * Of a message's 4,000 characters, so that a text of 1,400 has room beside it.
 * A larger one goes along as a file.
 */
const MOST_IN_TEXT = 2_500;

export type Chart = { id: string; of: ChartOf };

const BEGIN = "```html\n";
const END = "\n```";

/** What a page calls itself, which notifications and searches show. */
const titled = (title: string) =>
  `<title>${title.replace(/&/g, "&amp;").replace(/[<>`]+/g, " ")}</title>`;

const blocks = new WeakMap<ChartOf, string | null>();
/** A chart as a part of a message, or null if it is too large for that. */
export function inMessage(chart: ChartOf): string | null {
  let block = blocks.get(chart);
  if (block === undefined) {
    block =
      ([0, 1, 2] as const)
        .map(
          (lean) =>
            `${BEGIN}${titled(chart.title)}${drawChart(chart, { lean })}${END}`,
        )
        .find(({ length }) => length <= MOST_IN_TEXT) ?? null;
    blocks.set(chart, block);
  }
  return block;
}

/** A chart as a page of its own, which also opens outside of the chat. */
export const asPage = (chart: ChartOf): string =>
  `<!doctype html>
<html lang="${escaped(chart.language)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${titled(chart.title)}<style>body{max-width:720px;margin:12px auto;padding:0 12px;font-family:system-ui,sans-serif}</style></head>
<body>${drawChart(chart)}</body></html>
`;

/** A chart's numbers as a table, for a text that can't show a chart. */
export function asTable(chart: ChartOf): string {
  const { title, unit, labels, series, note } = chart;
  const write = writerFor(
    series.flatMap(({ values }) => values).filter((value) => value !== null),
    chart,
  );
  const row = (cells: string[]) => `| ${cells.join(" | ")} |`;
  const about = unit && !isShort(unit) ? ` (${harmlessName(unit)})` : "";
  return [
    `**${harmlessName(title)}**${about}`,
    "",
    row(["", ...series.map(({ name }) => harmlessName(name))]),
    row(["---", ...series.map(() => "---:")]),
    ...labels.map((label, at) =>
      row([
        harmlessName(label),
        ...series.map(({ values }) => {
          const value = values[at];
          return value === null ? "–" : write(value);
        }),
      ]),
    ),
    ...(note ? ["", harmlessName(note, 200)] : []),
  ].join("\n");
}

// ── the marks ─────────────────────────────────────────────────────────────

const MARK = String.raw`\[\[\s*c\d+(?:\s*[,;]\s*c\d+)*\s*\]\]`;
const MARKS = new RegExp(String.raw`[ \t]*\`?${MARK}\`?`, "gi");
/** A line, or a block of code, that has nothing but marks in it. */
const ALONE = new RegExp(
  String.raw`^[\s>*_•-]*(?:\`?${MARK}\`?[\s*_.:,]*)+$`,
  "i",
);
const FENCE = /(```[\s\S]*?(?:```|$))/;
/** What is left of a mark that a text was cut in. */
const CUT_MARK = /[ \t]*\[(?:\[[^\]\n]*\]?)?…?$/;

const idsIn = (text: string): string[] =>
  [...text.matchAll(MARKS)].flatMap(([mark]) =>
    (mark.match(/c\d+/gi) ?? []).map((id) => id.toLowerCase()),
  );
const markOf = (id: string) => `[[${id}]]`;

/** The charts that a text has a place for. */
export const namedIn = (text: string, charts: readonly Chart[]): Chart[] => {
  const ids = new Set(idsIn(text));
  return charts.filter(({ id }) => ids.has(id));
};

/**
 * The text with a mark for each chart that it names, once, and as a paragraph
 * of its own: right there if it had a line for itself, else behind the
 * paragraph, table, list or code that it was in.
 */
export function settled(text: string, charts: readonly Chart[]): string {
  if (idsIn(text).length === 0) return text;
  const open = new Set(charts.map(({ id }) => id));
  const placed = (ids: readonly string[]) =>
    ids
      .filter((id) => open.delete(id))
      .map((id) => `\n\n${markOf(id)}\n\n`)
      .join("");
  const made = text.split(FENCE).map((part, at) => {
    if (idsIn(part).length === 0) return part;
    if (at % 2 === 1) {
      // Code can have such signs of its own.
      if (namedIn(part, charts).length === 0) return part;
      const code = part.replace(/^```[\w-]*|```$/g, "");
      const marks = placed(idsIn(part));
      return ALONE.test(code) ? marks : `${part.replace(MARKS, "")}${marks}`;
    }
    const lines: string[] = [];
    let waiting: string[] = [];
    const leave = () => {
      const marks = placed(waiting);
      if (marks) lines.push(marks);
      waiting = [];
    };
    for (const line of part.split("\n")) {
      if (!line.trim()) leave();
      const ids = idsIn(line);
      if (ids.length === 0) lines.push(line);
      else if (ALONE.test(line)) {
        const marks = placed(ids);
        if (marks) lines.push(marks);
      } else {
        lines.push(line.replace(MARKS, "").trimEnd());
        waiting.push(...ids);
      }
    }
    leave();
    return lines.join("\n");
  });
  return made
    .join("")
    .split(FENCE)
    .map((part, at) => (at % 2 === 1 ? part : part.replace(/\n{3,}/g, "\n\n")))
    .join("")
    .trim();
}

/** With a mark for each of these charts, at the end if it has none. */
export function withMarks(text: string, charts: readonly Chart[]): string {
  const named = new Set(idsIn(text));
  const missing = charts.filter(({ id }) => !named.has(id));
  if (missing.length === 0) return text;
  return [
    text.replace(CUT_MARK, "").trimEnd(),
    ...missing.map(({ id }) => markOf(id)),
  ]
    .filter(Boolean)
    .join("\n\n");
}

const SETTLED = /\[\[(c\d+)\]\]/g;
const replaced = (
  text: string,
  charts: readonly Chart[],
  by: (chart: Chart) => string,
) =>
  text.replace(SETTLED, (mark, id: string) => {
    const chart = charts.find((one) => one.id === id);
    return chart ? by(chart) : mark;
  });

/**
 * Puts the charts into a settled text, as long as they fit into a message of
 * `most` characters. Gives back those that didn't, which go along as files.
 */
export function drawnInto(
  text: string,
  charts: readonly Chart[],
  most: number,
): { text: string; left: Chart[] } {
  let { length } = text;
  const left: Chart[] = [];
  const made = replaced(text, charts, (chart) => {
    const block = inMessage(chart.of);
    if (block === null || length + block.length > most) {
      left.push(chart);
      return "";
    }
    length += block.length;
    return block;
  });
  const isMade = made !== text;
  return {
    text: isMade
      ? made
          .split(FENCE)
          .map((part, at) =>
            at % 2 === 1 ? part : part.replace(/\n{3,}/g, "\n\n"),
          )
          .join("")
          .trim()
      : text,
    left,
  };
}

/** A Markdown or plain text with its charts as tables. */
export const withTables = (text: string, charts: readonly Chart[]): string =>
  replaced(settled(text, charts), charts, ({ of }) => asTable(of));

/** A web page with its charts drawn into it, each with rules of its own. */
function drawnIntoPage(html: string, charts: readonly Chart[]): string {
  const open = new Set(charts.map(({ id }) => id));
  return html.replace(MARKS, (mark) =>
    idsIn(mark)
      .filter((id) => open.delete(id))
      .map((id) => {
        const chart = charts.find((one) => one.id === id);
        return chart ? drawChart(chart.of, { within: id }) : "";
      })
      .join(""),
  );
}

/** A file's text with the charts that it names. */
export function drawnIntoFile(
  fileName: string,
  text: string,
  charts: readonly Chart[],
): string {
  if (charts.length === 0 || idsIn(text).length === 0) return text;
  const end = extensionOf(fileName);
  if (end === "md" || end === "txt") return withTables(text, charts);
  return end === "html" || end === "htm" ? drawnIntoPage(text, charts) : text;
}

// ── reading it again ──────────────────────────────────────────────────────

const DRAWN =
  /```html\n<title>(?<title>[^<]*)<\/title><style>[^<]*<\/style><figure class=chart>(?<inside>[\s\S]*?)<\/figure>\n```/g;

const plain = (html: string) =>
  html
    .replace(/&lt;/g, "<")
    .replace(/&#(\d+);/g, (_, code: string) =>
      String.fromCodePoint(Number(code)),
    )
    .replace(/&amp;/g, "&");

/**
 * The parts of a stacked bar that had no room for their number: with the one
 * that shows under the mouse, or else with their share of the bar.
 */
const withSmallParts = (parts: string) =>
  parts
    .replace(/<i [^>]*title="([^"]*)"[^>]*><\/i>/g, " $1 ")
    .replace(/<i style=width:([\d.]+)%><\/i>/g, " (about $1% of the total) ")
    .replace(/<i><\/i>/g, " – ");

/**
 * An earlier answer as the AI reads it: a chart as its numbers. Its HTML
 * would only be long, and an example to copy.
 */
export const chartsAsWords = (text: string): string =>
  text.replace(DRAWN, (_, title: string, inside: string) => {
    const words = plain(
      inside
        .replace(/<figcaption>.*?<\/figcaption>/, "")
        .replace(/<(li|div) class=t[^>]*>.*?(?=<\/div>|<li>)/, "")
        .replace(/<svg[^>]*aria-label="([^"]*)".*?(?=<p class=o>|$)/, " $1")
        .replace(/<dd><p [^>]*>.*?<\/p>/g, withSmallParts)
        .replace(/<[^>]*>/g, " "),
    )
      .replace(/\s+/g, " ")
      .trim();
    return `(A chart that you made with make_chart: ${plain(title)}. ${words})`;
  });
