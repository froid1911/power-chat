/**
 * Draws a chart as a small piece of HTML for the chat, without scripts. Bars
 * are boxes with sizes in percent and lines are an SVG that stretches, while
 * all words are plain text on top: so everything goes along with the width,
 * and letters and strokes stay as large and as sharp as they are. The colours
 * are the chat's (`editors/power-chat/lib/page-theme.ts`), with others behind
 * them for a page that is opened elsewhere, on white.
 */
import { drawColumns, drawLines } from "./chart-axes.js";
import { isShort, writerFor } from "./chart-numbers.js";
import { drawBars, drawShares, drawStacked } from "./chart-rows.js";
import {
  type DrawOptions,
  escaped,
  numbersOf,
  QUIET,
  type Rule,
  when,
} from "./chart-style.js";
import type { ChartOf } from "./chart.js";

const DRAW = {
  BARS: drawBars,
  COLUMNS: drawColumns,
  LINES: drawLines,
  SHARES: drawShares,
  STACKED: drawStacked,
};

/** Rules as they are written, those after a condition within it. */
function styleOf(rules: readonly Rule[], within = ""): string {
  let made = "";
  let isOpen = false;
  for (const [selector, style] of rules) {
    if (selector.startsWith("@")) {
      made += `${isOpen ? "}" : ""}${selector}{`;
      isOpen = true;
      continue;
    }
    const own = within
      ? selector
          .split(",")
          .map((one) => (one === "&" ? `.${within}` : `.${within} ${one}`))
          .join()
      : selector.replace("&", "figure");
    made += `${own}{${style}}`;
  }
  return made + (isOpen ? "}" : "");
}

/**
 * One rule for each selector, where the first of them was. Conditions go to
 * the end, where they have the last word.
 */
function inOrder(rules: readonly Rule[]): Rule[] {
  const always = new Map<string, string>();
  const narrow = new Map<string, string>();
  let to = always;
  for (const [selector, style] of rules) {
    if (selector.startsWith("@")) to = narrow;
    const before = to.get(selector);
    to.set(selector, before ? `${before};${style}` : style);
  }
  return [...always, ...narrow];
}

export function drawChart(chart: ChartOf, options: DrawOptions = {}): string {
  const { kind, title, unit, note, series } = chart;
  const { html, rules } = DRAW[kind](chart, options);
  const { within } = options;
  const isNamedAtEnd = html.includes("<q>");
  const legend =
    series.length > 1 && !isNamedAtEnd
      ? `<p>${series.map(({ name }) => `<em>${escaped(name)}</em>`).join(" ")}</p>`
      : "";
  const whole =
    kind === "SHARES" && html.includes("<u>")
      ? `100% = ${writerFor(numbersOf(chart), chart)(numbersOf(chart).reduce((sum, one) => sum + one, 0))}`
      : "";
  const about = [whole, unit && !isShort(unit) ? unit : ""]
    .filter(Boolean)
    .join(" ");
  const all: Rule[] = [
    ["&", "margin:0;font-size:13px"],
    ["figcaption", "font-size:14px;font-weight:600;margin-bottom:6px"],
    ["p", `margin:0 0 6px;font-size:12px;color:${QUIET}`],
    ...when(
      legend !== "",
      ["em", "display:inline-block;margin-right:10px;font-style:normal"],
      [
        "em:before",
        'content:"";display:inline-block;padding:5px;margin-right:5px;border-radius:3px;background:var(--c)',
      ],
    ),
    ...when(note !== "", [".o", "margin:6px 0 0"]),
    ...rules,
  ];
  return [
    `<style>${styleOf(inOrder(all), within)}</style>`,
    within ? `<figure class="chart ${within}">` : "<figure class=chart>",
    `<figcaption>${escaped(title)}</figcaption>`,
    about && `<p>${escaped(about)}</p>`,
    legend,
    html,
    note && `<p class=o>${escaped(note)}</p>`,
    "</figure>",
  ]
    .filter(Boolean)
    .join("");
}
