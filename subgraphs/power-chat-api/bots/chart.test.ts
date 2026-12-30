import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  drawsItself,
  isWebPage,
} from "../../../editors/power-chat/lib/code-block.js";
import {
  mentionsIn,
  partsOf,
  plainText,
} from "../../../editors/power-chat/lib/message-text.js";
import { themeFor } from "../../../editors/power-chat/lib/page-theme.js";
import { spread } from "./chart-axes.js";
import { drawChart } from "./chart-draw.js";
import {
  fullScale,
  percentsOf,
  placeOn,
  roundScale,
  widthOf,
  writerFor,
} from "./chart-numbers.js";
import {
  asPage,
  asTable,
  chartsAsWords,
  drawnIntoFile,
  inMessage,
  settled,
} from "./chart-place.js";
import { type ChartOf, chartFrom } from "./chart.js";
import { notifyingFew } from "./text.js";
import { writtenAs } from "./written.js";

type Values = (number | null)[];
const given = (
  kind: string,
  labels: string[],
  values: Values | Record<string, Values>,
  more: object = {},
) => ({
  ...{ kind, title: "A title", labels },
  series: Array.isArray(values)
    ? [{ name: "", values }]
    : Object.entries(values).map(([name, own]) => ({ name, values: own })),
  ...more,
});
const made = (...of: Parameters<typeof given>): ChartOf =>
  chartFrom(given(...of)).chart;
const drawn = (...of: Parameters<typeof given>) => drawChart(made(...of));
const days = (count: number) =>
  Array.from({ length: count }, (_, at) => `Day ${at + 1}`);
/** All that a part of the style of each such tag says. */
const styles = (html: string, tag: string) =>
  [
    ...html.matchAll(new RegExp(`<${tag}(?: class=\\S+)? style=([^ >]+)`, "g")),
  ].map(([, style]) => style);
const inWords = (html: string) =>
  html
    .replace(/<style>.*?<\/style>/, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

describe("the numbers of a chart", () => {
  it("puts bars on a scale with zero, and lines on round numbers", () => {
    expect(fullScale([3, 12])).toMatchObject({ from: 0, to: 12 });
    expect(fullScale([-5, -20])).toMatchObject({ from: -20, to: 0 });
    expect(fullScale([0, 0])).toMatchObject({ from: 0, to: 1 });
    expect(roundScale([12, 47], false).ticks).toEqual([0, 20, 40, 60]);
    expect(roundScale([0.1, 0.3], true).ticks).toEqual([0, 0.1, 0.2, 0.3]);
    expect(roundScale([-7, 4], false).ticks).toEqual([-10, -5, 0, 5]);
    // Far from zero, a line would be flat.
    expect(roundScale([1001, 1010], false).from).toBe(1000);
    expect(roundScale([1001, 1010], true).from).toBe(0);
    expect(roundScale([3, 3], false).ticks).toEqual([0, 1, 2, 3]);
    expect(roundScale([0], false).ticks).toEqual([0, 1]);
    // Nobody is half a person.
    expect(roundScale([1, 9], false).ticks).toEqual([0, 5, 10]);
    expect(roundScale([0, 90], true).ticks).toEqual([0, 25, 50, 75, 100]);
    expect(roundScale([0.5, 9], true).ticks).toEqual([0, 2.5, 5, 7.5, 10]);
    for (const values of [
      [1e15, 1],
      [1e-9, 3e-9],
      [-0.3, 1234.5],
      [7, 7.1],
    ]) {
      const { from, to, ticks } = roundScale(values, false);
      expect(from).toBeLessThanOrEqual(Math.min(...values));
      expect(to).toBeGreaterThanOrEqual(Math.max(...values));
      expect(ticks.length).toBeGreaterThan(1);
      expect(ticks.length).toBeLessThan(8);
    }
    expect(placeOn({ from: -10, to: 30, ticks: [] }, 0)).toBe(25);
  });

  it("rounds shares so that they add up to 100", () => {
    expect(percentsOf([1, 1, 1])).toEqual([34, 33, 33]);
    expect(percentsOf([52000, 18000, 12500, 9000, 8500])).toEqual([
      52, 18, 13, 9, 8,
    ]);
    expect(percentsOf([0, 5])).toEqual([0, 100]);
    const small = percentsOf([9870, 1204, 31, 2]);
    expect(small).toEqual([88.9, 10.8, 0.3, 0]);
    for (const values of [
      [1, 2, 3, 4, 5, 6, 7],
      [0.1, 0.2, 99.7],
      [333, 333, 334],
    ]) {
      const sum = percentsOf(values).reduce((a, b) => a + b, 0);
      expect(sum).toBeCloseTo(100, 9);
    }
  });

  it("writes numbers alike, and nothing but zero as 0", () => {
    const written = (values: number[], unit = "", language = "en") =>
      values
        .map(writerFor(values, { unit, language }))
        .map((text) => text.replace(/\u00a0/g, " "));
    expect(written([0.0001, 12_345_678, 950_000, 0])).toEqual([
      "0.0001",
      "12.3M",
      "950,000",
      "0",
    ]);
    expect(written([12_345_678, 12_349_999])).toEqual(["12.346M", "12.35M"]);
    expect(written([12.5, 8.25, -0.4], "%")).toEqual([
      "12.5%",
      "8.3%",
      "−0.4%",
    ]);
    expect(written([12, 4.5], "€")).toEqual(["€12.00", "€4.50"]);
    expect(written([1234.5, 12], "h", "de")).toEqual(["1.235 h", "12 h"]);
    expect(written([12.5], "€", "de")).toEqual(["12,50 €"]);
    expect(written([3], "messages")).toEqual(["3"]);
    // A word that every object in JavaScript knows is no currency.
    expect(written([3], "constructor")).toEqual(["3"]);
    expect(written([3e-9])).toEqual(["0.000000003"]);
    expect(written([1.5], "", "not a language")).toEqual(["1.5"]);
    expect(written([-1234], "$")).toEqual(["−$1,234"]);
  });

  it("moves numbers at the ends of lines apart", () => {
    expect(spread([50, 51, 80], 10)).toEqual([50, 60, 80]);
    expect(spread([98, 99, 100], 10)).toEqual([80, 90, 100]);
    expect(spread([20, 70], 10)).toEqual([20, 70]);
  });
});

describe("what a chart is made of", () => {
  it("sorts bars and shares, the rest and what is unknown last", () => {
    const labels = ["B", "Others", "C", "A"];
    expect(made("BARS", labels, [2, 99, null, 7]).labels).toEqual([
      "A",
      "B",
      "Others",
      "C",
    ]);
    expect(made("SHARES", ["x", "y"], [1, 3]).labels).toEqual(["y", "x"]);
    expect(made("COLUMNS", ["Mon", "Tue"], [1, 3]).labels).toEqual([
      "Mon",
      "Tue",
    ]);
  });

  it("takes a blank for no number, not for zero", () => {
    const values = [1, " ", "", "0"] as unknown as number[];
    expect(made("LINES", days(4), values).series[0].values).toEqual([
      ...[1, null, null, 0],
    ]);
  });

  it("draws columns as bars, in their order, when the names have no room", () => {
    const labels = ["Very satisfied", "Satisfied", "Neither", "Dissatisfied"];
    const { chart, said } = chartFrom(given("COLUMNS", labels, [1, 5, 2, 3]));
    expect(chart).toMatchObject({ kind: "BARS", labels });
    expect(said).toContain("as bars");
    // Days are in order, and some of them can be left out.
    expect(
      made(
        "COLUMNS",
        days(30),
        days(30).map(() => 1),
      ).kind,
    ).toBe("COLUMNS");
  });

  it("tells names that have a number from days", () => {
    const kindOf = (labels: string[], more = {}) =>
      made(
        "COLUMNS",
        labels,
        labels.map(() => 1),
        more,
      ).kind;
    for (const names of [
      ["Windows 11", "macOS 14", "Ubuntu 24.04", "Android 15"],
      // Their numbers are close, or some share a word.
      ["Windows 11", "macOS 14", "Android 15", "iOS 17"],
      ["Windows 10", "Windows 11", "macOS 14", "Ubuntu 24.04"],
      ["Version 2", "Release 3", "Edition 4", "Preview 5"],
      ["iPhone 16", "iPhone 16 Pro", "iPhone 17", "iPhone 17 Pro"],
      ["Excel 2024", "Office 2024", "Photoshop 2024", "Acrobat 2024"],
      // They share it, but don't go on.
      ["Warehouse 101", "Warehouse 205", "Warehouse 87", "Warehouse 40"],
      ["Warehouse 3", "Warehouse 1", "Warehouse 4", "Warehouse 2"],
      ["Warehouse 3", "Warehouse 4", "Warehouse 1", "Warehouse 2"],
      ["Warehouse 12", "Warehouse 5", "Warehouse 9", "Warehouse 1"],
      // Nor is "Set" a day of settembre when all have it.
      ["Set 10100", "Set 20500", "Set 8700", "Set 4000", "Set 3000"],
    ]) {
      expect(kindOf(names), names.join()).toBe("BARS");
    }
    for (const inOrder of [
      ["5 January", "12 February", "19 March", "16 April"],
      ["5. Januar", "12. Februar", "19. M\u00e4rz", "16. April"],
      ["5 de enero", "12 de febrero", "19 de marzo", "16 de abril"],
      ["January 5th", "February 12th", "March 19th", "April 16th"],
      ["Mon 5", "Tue 6", "Wed 7", "Thu 8", "Fri 9", "Sat 10", "Sun 11"],
      ["Wed 28", "Thu 29", "Fri 30", "Mon 2", "Tue 3", "Wed 4"],
      ["janv. 2026", "f\u00e9vr. 2026", "mars 2026", "avril 2026", "mai 2026"],
      [
        "28 novembre",
        "5 d\u00e9cembre",
        "12 d\u00e9cembre",
        "19 d\u00e9cembre",
      ],
      ["2026-01-05", "2026-01-12", "2026-01-19", "2026-01-26"],
      [
        "under 18 years",
        "18\u201324",
        "25\u201334",
        "35\u201344",
        "45\u201354",
        "55\u201364",
      ],
      ["Q1 2025/2026", "Q2 2025/2026", "Q3 2025/2026", "Q4 2025/2026"],
      ["Week 50", "Week 51", "Week 52", "Week 1", "Week 2 (so far)"],
      ["Quarter 3 2025", "Quarter 4 2025", "Quarter 1 2026", "Quarter 2 2026"],
      ["5 January", "12 January", "19 January", "26 January"],
      ["Monday 12", "Monday 19", "Monday 26", "Monday 2", "Monday 9"],
      ["22 hours", "23 hours", "0 hours", "1 hour", "2 hours", "3 hours"],
      ["1 day", "2 days", "3 days", "4 days", "5 days", "6 days", "7 days"],
      ["9 am", "10 am", "11 am", "12 pm", "1 pm", "2 pm", "3 pm", "4 pm"],
    ]) {
      expect(kindOf(inOrder), inOrder[0]).toBe("COLUMNS");
    }
    // In the language of the answer, whichever that is.
    const polish = ["5 stycznia", "12 lutego", "19 marca", "16 kwietnia"];
    expect(kindOf(polish, { language: "pl" })).toBe("COLUMNS");
    expect(kindOf(polish, { language: "no language" })).toBe("BARS");
    // And where names have room, none is left out.
    const html = drawn(
      "COLUMNS",
      ["Win 11", "iOS 17", "Linux 63", "Edge 40"],
      [123_456, 234_567, 345_678, 456_789],
      { unit: "km" },
    );
    expect(html.match(/<u>/g)).toHaveLength(4);
  });

  it("refuses with words that help", () => {
    const refused = (...of: Parameters<typeof given>) => {
      try {
        made(...of);
      } catch (error) {
        return (error as Error).message;
      }
      return "";
    };
    const many = Array.from({ length: 200 }, () => 1);
    expect(refused("PIE", ["a"], [1])).toContain("BARS, COLUMNS");
    expect(refused("BARS", ["a"], [1], { title: " " })).toContain("title");
    expect(refused("BARS", [], [])).toContain("nothing to draw");
    expect(refused("BARS", ["a", "b"], [null, null])).toContain(
      "isn't a single number",
    );
    expect(refused("BARS", ["a", "b"], [1])).toContain(
      "2 labels, but 1 values",
    );
    expect(refused("BARS", ["a", ""], [1, 2])).toContain("Each label");
    expect(refused("BARS", days(200), many)).toContain("200 bars are too many");
    expect(refused("COLUMNS", days(200), many)).toContain("LINES");
    expect(refused("LINES", ["a"], [1])).toContain("two points");
    // Half of the last name stands beside the lines, and takes their room.
    const long = "x".repeat(60);
    expect(refused("LINES", ["a", long], [1, 2])).toContain("too long");
    expect(refused("LINES", [long, "b"], [1, 2])).toBe("");
    expect(refused("SHARES", ["a", "b"], [1, -1])).toContain(
      "can't be negative",
    );
    expect(refused("SHARES", ["a", "b"], [0, 0])).toContain("zero");
    expect(
      refused(
        "SHARES",
        days(9),
        days(9).map(() => 1),
      ),
    ).toContain("7 largest");
    expect(refused("SHARES", ["a", "b"], [20, 30], { unit: "%" })).toContain(
      "50%, not to 100%",
    );
    expect(refused("SHARES", ["a"], { x: [1], y: [2] })).toContain("STACKED");
    expect(refused("STACKED", ["a"], { x: [1], y: [-2] })).toContain("COLUMNS");
    expect(
      refused("LINES", ["a", "b"], { x: [1, 2], y: [null, null] }),
    ).toContain('number in "y"');
    const words = ["many"] as unknown as number[];
    expect(refused("BARS", ["a"], words)).toContain("plain numbers");
    expect(refused("BARS", ["a"], [1e300])).toContain("too large");
    expect(() => chartFrom(null)).toThrow("kind");
    expect(() => chartFrom({ kind: "BARS", title: "x", labels: 3 })).toThrow();
  });
});

describe("drawing", () => {
  it("draws bars to scale", () => {
    const html = drawn("BARS", ["a", "b", "c", "d"], [100, 25, 0, null]);
    expect(styles(html, "i")).toEqual(["width:100%", "width:25%"]);
    expect(inWords(html)).toBe("A title a 100 b 25 c 0 d –");
  });

  it("draws negative bars from zero to the other side", () => {
    const html = drawn("BARS", ["a", "b"], [30, -10]);
    expect(styles(html, "i")).toEqual([
      "margin-left:25%;width:75%",
      "width:25%",
    ]);
    const columns = drawn("COLUMNS", ["a", "b"], [30, -10]);
    expect(styles(columns, "i")).toEqual([
      "height:75%;bottom:25%",
      "height:25%",
    ]);
  });

  it("shows next to nothing as something, and nothing as nothing", () => {
    const html = drawn("BARS", ["a", "b", "c"], [12_345_678, 0.0001, 0]);
    expect(styles(html, "i")).toEqual(["width:100%", "width:0%;min-width:2px"]);
    expect(inWords(html)).toContain("b 0.0001 c 0");
    expect(inWords(drawn("SHARES", ["a", "b"], [99_999, 1]))).toContain(
      "b &lt;1%",
    );
  });

  it("draws shares of the whole, with the whole above", () => {
    const html = drawn("SHARES", ["a", "b"], [150, 50], { unit: "h" });
    expect(styles(html, "i")).toEqual(["width:75%", "width:25%"]);
    expect(inWords(html)).toBe("A title 100% = 200 h a 75% 150 h b 25% 50 h");
    // Shares as they were given.
    expect(
      inWords(drawn("SHARES", ["a", "b"], [66.7, 33.3], { unit: "%" })),
    ).toBe("A title a 66.7% b 33.3%");
  });

  it("never shows a share that isn't known as nothing", () => {
    const parts = ["a", "b", "c"];
    expect(inWords(drawn("SHARES", parts, [3, 1, null]))).toBe(
      "A title 100% = 4 a 75% 3 b 25% 1 c –",
    );
    const given = drawn("SHARES", parts, [60, 40, null], { unit: "%" });
    expect(inWords(given)).toBe("A title a 60% b 40% c –");
    // What is known to be nothing stays so.
    expect(inWords(drawn("SHARES", parts, [3, 1, 0]))).toContain("c 0% 0");
  });

  it("stacks parts with their sum", () => {
    const html = drawn("STACKED", ["a", "b"], { x: [30, 10], y: [10, 0] });
    expect(styles(html, "p")).toEqual(["width:100%", "width:25%"]);
    expect(styles(html, "i")).toEqual(["width:75%", "width:25%", "width:100%"]);
    expect(html).toContain("</p>40<dt>b");
    expect(drawn("STACKED", ["a"], { x: [0.1], y: [0.2] })).toContain(
      "</p>0.3",
    );
  });

  it("breaks a line where there is no number", () => {
    const html = drawn("LINES", days(6), [0, 10, null, 5, null, 10]);
    expect(html).toContain('viewBox="0 0 5 200"');
    expect(html).toContain('<path d="M0 200l1-200"/>');
    // A point by itself is a dot.
    expect(html).toContain("M3 100h0");
    expect(html).toContain("Day 3 –, Day 4 5");
  });

  it("keeps a long first name under a line on the page", () => {
    const placesOf = (...labels: string[]) =>
      styles(
        drawn(
          "LINES",
          labels,
          labels.map((_, at) => at),
        ),
        "u",
      );
    const long = "Before the new prices came in";
    const [first, last] = placesOf(long, "After");
    expect(last).toBe("left:100%");
    // Half of it goes to the left from there: no further than the page does.
    const at = Number(/^left:(\d+)px$/.exec(first)?.[1]);
    expect(widthOf(long) / 2 - at).toBeLessThanOrEqual(16 + 12);
    expect(at).toBeLessThan(widthOf(long) / 2);
    // A short one stays in the middle under its point.
    expect(placesOf("Mon", "Tue", "Wed")[0]).toBe("left:0%");
  });

  it("shows the first name under columns whole or not at all", () => {
    const weeks = (count: number) =>
      Array.from({ length: count }, (_, at) => {
        const day = new Date(Date.UTC(2026, 0, 5 + at * 7));
        const how = { dateStyle: "long", timeZone: "UTC" } as const;
        return `Week of ${day.toLocaleDateString("en-GB", how)}`;
      });
    const months = ["September", "October", "November", "December", "January"];
    const firstOf = (labels: string[]) =>
      /<u[^>]*>/.exec(
        drawn(
          "COLUMNS",
          labels,
          labels.map((_, at) => at + 1),
        ),
      )?.[0];
    const named = months.map((name) => `${name} 2026`);
    // Half of it would go over the edge of a phone, and there is room to move.
    expect(firstOf(named)).toMatch(/^<u style=left:max\(50%,\d+px\)>$/);
    // The next name is in the way.
    expect(firstOf(weeks(11))).toBe("<u class=n>");
    expect(firstOf(["Mon 5", "Tue 6", "Wed 7"])).toBe("<u>");
  });

  it("starts lines at zero unless they are far from it, and says so", () => {
    expect(drawn("LINES", days(3), [2, 5, 9])).toContain("bottom:0%>0<");
    expect(drawn("LINES", days(3), [1001, 1005, 1010])).toContain(
      "bottom:0%>1,000<",
    );
    expect(
      drawn(
        "COLUMNS",
        days(30),
        days(30).map(() => 1001),
      ),
    ).toContain("bottom:0%>0<");
  });

  it("draws many columns as one drawing, exactly the same", () => {
    const chart = made(
      "COLUMNS",
      days(30),
      days(30).map((_, at) => at % 5),
    );
    const html = drawChart(chart, { lean: 2 });
    expect(html).toContain('viewBox="0 0 30 200"');
    expect(html).toMatch(
      /<path d="M1\.5 200v-50m1 50v-100m1 100v-150m1 150v-200m2 200v-50/,
    );
    expect(html.length).toBeLessThan(drawChart(chart).length);
  });

  it("has a legend only where names are nowhere else", () => {
    expect(drawn("BARS", ["a"], { Plan: [1] })).not.toContain("<em>");
    expect(drawn("BARS", ["a"], { Plan: [1], Real: [2] })).toContain(
      "<em>Plan</em> <em>Real</em>",
    );
    const lines = drawn("LINES", days(3), { EU: [1, 2, 3], US: [3, 2, 1] });
    expect(lines).not.toContain("<em>");
    expect(lines).toContain("<q>EU</q>");
  });

  it("uses the chat's colours, and needs nothing that a page may not have", () => {
    for (const kind of ["BARS", "COLUMNS", "LINES", "STACKED"]) {
      const html = drawn(kind, ["1", "2"], { x: [1, 2], y: [2, 3] });
      expect(themeFor(html)).not.toBe("");
      expect(html.replace(/var\(--[\w-]+,#\w+\)/g, "")).not.toMatch(
        /[:,]#[\da-f]{3}/i,
      );
      expect(html).not.toMatch(/<script|url\(|https?:|\bon\w+=/);
    }
  });

  it("keeps names from being anything but names", () => {
    const names = [
      "<script>alert(1)</script>",
      '" onclick="x',
      "```\n@everyone",
      "[[c1]] [a](https://b.example) **c**",
      "\u202eevil",
    ];
    for (const kind of ["BARS", "LINES", "STACKED"]) {
      const chart = made(
        kind,
        names,
        { "<b>`": [1, 2, 3, 4, 5], "@here": [5, 4, 3, 2, 1] },
        {
          title: "a </title><style> ``` @everyone & b",
          note: names[0],
          unit: names[1],
        },
      );
      const block = inMessage(chart) ?? "";
      expect(block.split("```")).toHaveLength(3);
      expect(block).not.toMatch(
        /<script|" onclick|@everyone(?!.*<\/title>)|\u202e|\[\[/,
      );
      expect(mentionsIn(`Hi\n\n${block}`)).toEqual([]);
      expect(block.match(/<\/title>/g)).toHaveLength(1);
      expect(asPage(chart)).not.toContain("<script");
      const parts = partsOf(`Hi\n\n${block}\n\nBye`);
      expect(parts).toHaveLength(3);
    }
    expect(made("BARS", names, [5, 4, 3, 2, 1]).labels).toEqual([
      "<script>alert(1)</script>",
      '" onclick="x',
      "``` @everyone",
      "a c",
      "evil",
    ]);
  });

  it("keeps a name on one line, also when it is cut within code", () => {
    const [label] = made("BARS", ["``` " + "x".repeat(80)], [1]).labels;
    expect(label).toMatch(/^``` x+…$/);
  });

  it("has no unit that means something in a page or a table", () => {
    const unitOf = (unit: string) => made("BARS", ["a"], [1], { unit }).unit;
    for (const unit of ["%", "€", "kr.", "km²", "°C", "m/s", "人"]) {
      expect(unitOf(unit)).toBe(unit);
    }
    expect(["```", '"><', "<i>", "@me", "|a|"].map(unitOf)).toEqual([
      ...["", "", "i", "me", "a"],
    ]);
  });

  it("is a page that the chat draws, and its title where there is none", () => {
    const block = inMessage(made("BARS", ["a"], [1], { title: "R&D" })) ?? "";
    const [part] = partsOf(block);
    if (!("code" in part)) throw new Error("no block");
    expect(isWebPage(part.code, part.language)).toBe(true);
    expect(drawsItself(part.code)).toBe(true);
    expect(plainText(`Look:\n\n${block}`)).toBe("Look:\nR&D");
    // Making mentions harmless leaves the drawing alone.
    const people = [{ id: "m", name: "media" }];
    expect(notifyingFew(`@media\n\n${block}`, [], people)).toContain(block);
  });

  it("keeps the usual ones small", () => {
    const wave = (count: number) =>
      days(count).map((_, at) => 100 + ((at * 37) % 50));
    const sizes = [
      made("BARS", days(10), wave(10)),
      made("COLUMNS", days(31), wave(31)),
      made("LINES", days(90), wave(90)),
      made("LINES", days(30), { EU: wave(30), US: wave(30), Asia: wave(30) }),
      made("SHARES", days(8), wave(8)),
      made("STACKED", days(7), { a: wave(7), b: wave(7), c: wave(7) }),
    ].map((chart) => inMessage(chart)?.length ?? Infinity);
    for (const size of sizes) expect(size).toBeLessThanOrEqual(2500);
    expect(inMessage(made("BARS", days(60), wave(60)))).toBeNull();
  });
});

describe("where a chart stands", () => {
  const chart = made("BARS", ["Berlin", "Munich"], [2, 1], { title: "Cities" });
  const other = made("LINES", days(3), [1, 2, 3], { title: "Days" });
  const c1 = { id: "c1", of: chart };
  const c2 = { id: "c2", of: other };
  const block = inMessage(chart) ?? "";
  const write = (
    said: string,
    more: Partial<Parameters<typeof writtenAs>[0]> = {},
  ) => {
    const { content, files } = writtenAs({
      ...{ said, files: [], charts: [c1], cited: () => null },
      ...{ named: null, ends: "", ...more },
    });
    return {
      content,
      files: files.map(({ fileName, bytes }) => ({
        fileName,
        text: new TextDecoder().decode(bytes),
      })),
    };
  };
  const file = (fileName: string, text: string) => ({
    fileName,
    mimeType: "",
    bytes: new TextEncoder().encode(text),
  });

  it("puts it where its mark is, or under the text", () => {
    expect(write("Before\n\n[[c1]]\n\nAfter").content).toBe(
      `Before\n\n${block}\n\nAfter`,
    );
    expect(write("Before\n[[ C1 ]]\nAfter").content).toBe(
      `Before\n\n${block}\n\nAfter`,
    );
    expect(write("Only text").content).toBe(`Only text\n\n${block}`);
    expect(write("").content).toBe(block);
  });

  it("puts it once, whatever the AI does with the mark", () => {
    const once = (said: string, content: string) =>
      expect(write(said).content).toBe(content);
    once("A\n\n[[c1]]\n\nB\n\n[[c1]]", `A\n\n${block}\n\nB`);
    once("A [[c9]]\n\n[[c1]]\n\n[[c2]]", `A\n\n${block}`);
    once(
      "See [[c1]] here.\nAnd on.\n\nB",
      `See here.\nAnd on.\n\n${block}\n\nB`,
    );
    once("- a [[c1]]\n- b\n\nB", `- a\n- b\n\n${block}\n\nB`);
    once(
      "| a |\n| --- |\n| [[c1]] x |\n\nB",
      `| a |\n| --- |\n| x |\n\n${block}\n\nB`,
    );
    once("A\n\n**[[c1]]**", `A\n\n${block}`);
    once("A\n\n`[[c1]]`", `A\n\n${block}`);
    once("A\n\n```\n[[c1]]\n```\n\nB", `A\n\n${block}\n\nB`);
    once(
      "A\n\n```html\n<p>[[c1]]</p>\n```\n\nB",
      `A\n\n\`\`\`html\n<p></p>\n\`\`\`\n\n${block}\n\nB`,
    );
  });

  it("leaves code that has such signs of its own alone", () => {
    const code = "```sh\nif [[c7]]; then\n\n\n\nfi\n```";
    expect(write(code, { charts: [] }).content).toBe(code);
    expect(write(code).content).toBe(`${code}\n\n${block}`);
  });

  it("puts several in the order of their marks", () => {
    const { content } = write("[[c2]]\n\nand\n\n[[c1]]", { charts: [c1, c2] });
    expect(content.indexOf(">Days<")).toBeLessThan(content.indexOf(">Cities<"));
    expect(settled("[[c1, c2]]", [c1, c2])).toBe("[[c1]]\n\n[[c2]]");
  });

  it("sends as a file what has no room, and keeps the text whole", () => {
    const text = "word ".repeat(660).trim();
    const { content, files } = write(`${text}\n\n[[c1]]`);
    expect(content).toBe(text);
    expect(files.map(({ fileName }) => fileName)).toEqual(["Cities.html"]);
    expect(files[0].text).toMatch(/^<!doctype html>/);
    const large = made(
      "BARS",
      days(50),
      days(50).map(() => 3),
      { title: "Large/one" },
    );
    const sent = write("Look", { charts: [{ id: "c1", of: large }] });
    expect(sent.content).toBe("Look");
    expect(sent.files[0].fileName).toBe("Large-one.html");
  });

  it("sends its numbers where no page can be sent, or says that it is missing", () => {
    onTestFinished(() => void vi.unstubAllEnvs());
    const text = "word ".repeat(660).trim();
    vi.stubEnv("POWER_CHAT_BLOCKED_FILE_TYPES", "html");
    const { content, files } = write(`${text}\n\n[[c1]]`);
    expect(content).toBe(text);
    expect(files.map(({ fileName }) => fileName)).toEqual(["Cities.md"]);
    expect(files[0].text).toContain("| Berlin | 2 |");
    vi.stubEnv("POWER_CHAT_BLOCKED_FILE_TYPES", "html,md,txt");
    const none = write(`${text}\n\n[[c1]]`);
    expect(none.content).toBe(
      `${text}\n\n*1 chart can't be sent here as a file: Cities.*`,
    );
    expect(none.files).toEqual([]);
  });

  it("stays as it is when a line about missing files goes under it", () => {
    const large = made(
      "BARS",
      days(50),
      days(50).map(() => 3),
      { title: "Large" },
    );
    const files = Array.from({ length: 10 }, (_, at) =>
      file(`list_${at}.csv`, "a,b"),
    );
    const charts = [c1, { id: "c2", of: large }];
    const beside = `\n\n${block}`;
    // The two marks count, too, so this is as full as it gets with a chart.
    for (const spare of [14, 20, 45, 60]) {
      const text = "x".repeat(1_400);
      const ends = "y".repeat(
        3_900 - text.length - beside.length - "\n\n".length - spare,
      );
      const sent = write(`${text}\n\n[[c1]]`, { charts, files, ends });
      expect(sent.content.startsWith(`${text}${beside}\n\n${ends}`)).toBe(true);
      expect(sent.content).toContain("\n\n*1 more file had no room here");
      expect(sent.content.length).toBeLessThanOrEqual(3_950);
      expect(sent.files.map(({ fileName }) => fileName)).toEqual([
        "Large.html",
        ...files.slice(0, 9).map(({ fileName }) => fileName),
      ]);
    }
  });

  it("still shows it when the text is cut, with a table in the whole", () => {
    const { content, files } = write(
      `${"Much to say. ".repeat(400)}\n\n[[c1]]\n\nEnd`,
    );
    expect(content.length).toBeLessThanOrEqual(3900);
    expect(content).toContain(`${block}\n\n*The whole answer is in the file.*`);
    expect(content).not.toContain("[[");
    expect(files[0].fileName).toBe("answer.md");
    expect(files[0].text).toContain(
      "**Cities**\n\n|  |  |\n| --- | ---: |\n| Berlin | 2 |",
    );
  });

  it("never makes a message too long", () => {
    const charts = [c1, c2, { id: "c3", of: { ...other, title: "More" } }];
    for (const length of [0, 100, 900, 1400, 2000, 3400, 3600, 9000]) {
      const { content, files } = write("x".repeat(length), { charts });
      expect(content.length).toBeLessThanOrEqual(3900);
      const shown = content.split("<figure").length - 1;
      const sent = files.filter(({ fileName }) => /html$/.test(fileName));
      expect(shown + sent.length).toBe(3);
    }
  });

  it("goes into files: drawn in a page, as a table in a text", () => {
    const page = "<style>i{color:red}</style><p>Hi</p>[[c1]]<p>[[c1]]</p>";
    const { content, files } = write("In the file.", {
      files: [
        file("report.html", page),
        file("report.md", "# R\n\n[[c1]]"),
        file("a.csv", "[[c1]]"),
      ],
    });
    // What only a file has a place for isn't in the message, too.
    expect(content).toBe("In the file.");
    const [html, md, csv] = files;
    expect(html.text.match(/<figure class="chart c1">/g)).toHaveLength(1);
    expect(html.text).toContain(".c1 dl{");
    expect(html.text).not.toMatch(/[}>](?:dl|dt|i|p|\*)\{(?!color:red)/);
    expect(md.text).toContain("| Berlin | 2 |");
    expect(csv.text).toBe("[[c1]]");
    expect(drawnIntoFile("x.html", "<p>no</p>", [c1])).toBe("<p>no</p>");
  });

  it("writes names into a table that stays one", () => {
    const table = asTable(made("BARS", ["a|b", "*c*"], [1, 2], { note: "n" }));
    expect(table).toContain("| a\\|b | 1 |");
    expect(table).toContain("| \\*c\\* | 2 |");
  });

  it("is read again as numbers, not as HTML", () => {
    expect(chartsAsWords(write("Hi\n\n[[c1]]\n\nBye").content)).toBe(
      "Hi\n\n(A chart that you made with make_chart: Cities. Berlin 2 Munich 1)\n\nBye",
    );
    expect(chartsAsWords(inMessage(other) ?? "")).toContain(
      "Days. Day 1 1, Day 2 2, Day 3 3)",
    );
    const html = "```html\n<p>1</p>\n```";
    expect(chartsAsWords(html)).toBe(html);
  });

  it("is read again with the parts that are too small for their number", () => {
    const small = made("STACKED", ["a", "b"], { x: [100, 5], y: [1, 0] });
    expect(chartsAsWords(inMessage(small) ?? "")).toContain(
      "A title. x y a 100 y: 1 101 b 5 – 5)",
    );
    // A chart that had to be smaller has nothing under the mouse.
    const lean = `\`\`\`html\n<title>A title</title>${drawChart(small, { lean: 1 })}\n\`\`\``;
    expect(chartsAsWords(lean)).toContain(
      "a 100 (about 1% of the total) 101 b 5 – 5)",
    );
  });

  it("is read again with its smallest share as it was shown", () => {
    const shares = made("SHARES", ["a", "&lt;b"], [99_999, 1]);
    expect(chartsAsWords(inMessage(shares) ?? "")).toMatch(/ &lt;b <1% 1\)$/);
  });

  it("is read again with its note, whatever it is drawn as", () => {
    for (const kind of ["COLUMNS", "LINES"]) {
      const noted = made(kind, days(3), [1, 2, 3], { note: "Without May" });
      expect(chartsAsWords(inMessage(noted) ?? "")).toMatch(
        /Day 3 3 Without May\)$/,
      );
    }
  });
});
