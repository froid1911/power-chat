/** Charts whose bars lie: names at the left, or above on a phone. */
import {
  fullScale,
  percentsOf,
  placeOn,
  tenth,
  widthOf,
  writerFor,
} from "./chart-numbers.js";
import {
  BEHIND,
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
  WIDE,
} from "./chart-style.js";
import type { ChartOf } from "./chart.js";

const inRows = (more: Rule[], beside: boolean): Rule[] => [
  [
    "dl",
    "display:grid;grid-template-columns:fit-content(42%) 1fr;column-gap:10px;margin:0",
  ],
  ["dt", "padding:4px 0;overflow-wrap:anywhere"],
  ["dd", "margin:0;padding:4px 0;align-self:center;white-space:nowrap"],
  ...more,
  // Long names stand above their bars where there is no room beside them.
  ...(beside
    ? []
    : ([
        [ON_A_PHONE, ""],
        ["dl", "display:block"],
        ["dt", "padding-bottom:0"],
      ] satisfies Rule[])),
];

export function drawBars(chart: ChartOf, { lean = 0 }: DrawOptions): Drawn {
  const { labels, series } = chart;
  const values = numbersOf(chart);
  const write = writerFor(values, chart);
  const scale = fullScale(values);
  const zero = placeOn(scale, 0);
  const bar = (value: number | null, name: string) => {
    if (value === null) return "<i></i>–";
    const size = tenth(Math.abs(placeOn(scale, value) - zero));
    const from = value < 0 ? tenth(zero - size) : zero;
    const style = [
      from > 0 && `margin-left:${from}%`,
      value !== 0 && `width:${size}%`,
      // Next to nothing is still more than nothing.
      value !== 0 && size < 1 && "min-width:2px",
    ].filter(Boolean);
    const said = series.length > 1 && !lean ? ` title="${name}"` : "";
    return `<i${style.length > 0 ? ` style=${style.join(";")}` : ""}${said}></i>${write(value)}`;
  };
  const rows = labels.map(
    (label, at) =>
      `<dt>${escaped(label)}<dd>${series
        .map((one) => bar(one.values[at], escaped(one.name)))
        .join("<br>")}`,
  );
  const room = Math.max(...values.map((v) => widthOf(write(v), 13))) + 10;
  const longest = Math.max(...labels.map((label) => widthOf(label, 13)));
  return {
    html: `<dl>${rows.join("")}</dl>`,
    rules: [
      ...inRows(
        [
          ["dd", `padding-right:${room}px`],
          [
            "i",
            `display:inline-block;height:${series.length > 1 ? 10 : 14}px;margin-right:6px;vertical-align:middle;border-radius:${zero > 0 ? "3px" : "0 4px 4px 0"}`,
          ],
          ...coloured("i", "background", series.length),
          ...(zero > 0
            ? ([
                [
                  "dd",
                  `background:linear-gradient(${QUIET},${QUIET}) ${zero}% 50%/1px 99px no-repeat content-box border-box;align-self:stretch`,
                ],
              ] satisfies Rule[])
            : []),
        ],
        longest <= 100,
      ),
    ],
  };
}

export function drawShares(chart: ChartOf): Drawn {
  const { labels, series, unit, language } = chart;
  const values = series[0].values.map((value) => value ?? 0);
  const given = unit === "%";
  const shares = given ? values : percentsOf(values);
  const write = writerFor(shares, { unit: "%", language });
  const least = shares.some((share) => share % 1 !== 0) ? 0.1 : 1;
  /** What was rounded to nothing isn't nothing. */
  const said = (at: number) =>
    shares[at] === 0 && values[at] > 0
      ? `&lt;${write(least)}`
      : write(shares[at]);
  const amount = writerFor(values, chart);
  const amounts = !given && values.some((value, at) => value !== shares[at]);
  const rows = labels.map((label, at) => {
    if (series[0].values[at] === null) {
      // Under the other shares, not under their amounts.
      return `<dt>${escaped(label)}<dd><b>–${amounts ? " <u></u>" : ""}</b>`;
    }
    const share = shares[at];
    const own = values[at];
    const style = `width:${tenth(share)}%${share < 1 ? ";min-width:2px" : ""}`;
    return `<dt>${escaped(label)}<dd>${own ? `<i style=${style}></i>` : ""}<b>${said(at)}${amounts ? ` <u>${amount(own)}</u>` : ""}</b>`;
  });
  const wide = (text: string) => widthOf(text, 13);
  const room =
    Math.max(...shares.map((_, at) => wide(said(at).replace("&lt;", "<")))) +
    (amounts ? Math.max(...values.map((own) => wide(amount(own)))) + 8 : 0) +
    10;
  return {
    html: `<dl>${rows.join("")}</dl>`,
    rules: inRows(
      [
        [
          "dd",
          `position:relative;height:20px;padding-right:${room}px;background:linear-gradient(${LINE},${LINE}) 0/100% 14px no-repeat content-box`,
        ],
        ["i", "display:block;height:14px;margin-top:3px"],
        ...coloured("i", "background", 1),
        ["b", "position:absolute;right:0;top:4px;font-weight:600"],
        [
          "u",
          `display:inline-block;min-width:${amounts ? Math.max(...values.map((own) => wide(amount(own)))) : 0}px;margin-left:4px;text-align:right;text-decoration:none;font-weight:400;color:${QUIET}`,
        ],
      ],
      Math.max(...labels.map(wide)) <= 80,
    ),
  };
}

export function drawStacked(chart: ChartOf, { lean = 0 }: DrawOptions): Drawn {
  const { labels, series } = chart;
  const totals = labels.map((_, at) => {
    const parts = series.map(({ values }) => values[at]);
    return parts.every((part) => part === null)
      ? null
      : Number(
          parts
            .reduce<number>((sum, part) => sum + (part ?? 0), 0)
            .toPrecision(12),
        );
  });
  const numbers = totals.filter((total) => total !== null);
  const most = Math.max(...numbers);
  const write = writerFor([...numbersOf(chart), ...numbers], chart);
  // The total has the unit.
  const bare = writerFor([...numbersOf(chart), ...numbers], {
    ...chart,
    unit: "",
  });
  const room = Math.max(...numbers.map((v) => widthOf(write(v), 13))) + 10;
  const longest = Math.max(...labels.map((label) => widthOf(label, 13)));
  const beside = longest <= 50;
  const left = Math.min(longest, WIDE * 0.42) + 10;
  const narrow = NARROW - room - (beside ? left : 0);
  const wide = WIDE - room - left;
  const rows = labels.map((label, at) => {
    const total = totals[at];
    if (total === null) return `<dt>${escaped(label)}<dd>–`;
    const parts = series.map(({ name, values }) => {
      const value = values[at] ?? 0;
      if (value === 0) return "<i></i>";
      const text = bare(value);
      const needs = widthOf(text) + 4;
      const share = value / most;
      const fits =
        share * narrow >= needs
          ? ""
          : share * wide >= needs
            ? " class=w"
            : null;
      const said = lean ? "" : ` title="${escaped(name)}: ${write(value)}"`;
      return `<i style=width:${tenth((value / total) * 100)}%${said}${fits ?? ""}>${fits === null ? "" : text}</i>`;
    });
    return `<dt>${escaped(label)}<dd><p style=width:${tenth((total / most) * 100)}%>${parts.join("")}</p>${write(total)}`;
  });
  return {
    html: `<dl>${rows.join("")}</dl>`,
    rules: inRows(
      [
        ["dd", `padding-right:${room}px;font-weight:600`],
        [
          "dd p",
          "display:inline-flex;height:20px;margin:0 6px 0 0;vertical-align:middle",
        ],
        [
          "dd i",
          `overflow:hidden;box-sizing:border-box;font-size:${SMALL}px;line-height:20px;font-style:normal;font-weight:400;text-align:center;color:${BEHIND};box-shadow:inset -2px 0 ${BEHIND}`,
        ],
        ["dd i:last-child", "box-shadow:none"],
        ...coloured("i", "background", series.length),
        ...(rows.some((row) => row.includes(" class=w>"))
          ? ([
              [ON_A_PHONE, ""],
              [".w", "color:transparent"],
            ] satisfies Rule[])
          : []),
      ],
      beside,
    ),
  };
}
