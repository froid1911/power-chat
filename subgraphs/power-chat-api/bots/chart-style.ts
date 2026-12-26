/** What all kinds of charts have in common: colours, sizes and rules. */
import type { ChartOf } from "./chart.js";

/**
 * Any two can be told apart, also by those who see no red or green, and on
 * white as well. The chat's violet would look like its blue to them.
 */
const COLOURS = [
  "var(--chart-3,#2458c0)",
  "var(--chart-1,#bd6d00)",
  "var(--chart-2,#0a8f86)",
  "var(--chart-5,#a3124a)",
  "var(--foreground,#222)",
];
export const BEHIND = "var(--background,#fff)";
export const LINE = "var(--border,#ddd)";
export const QUIET = "var(--muted-foreground,#666)";

/** The room in a message on a small phone, and on anything wider than that. */
export const NARROW = 244;
export const WIDE = 450;
/**
 * Begins the rules for a phone. The \ means nothing to a browser, and keeps
 * the chat from taking it for a mention.
 */
export const ON_A_PHONE = String.raw`@\media(max-width:479px)`;
/** Of the numbers and names in a chart, in pixels. */
export const SMALL = 12;

/** Text for HTML, and for a block of code in a message. */
export const escaped = (text: string): string =>
  text.replace(/[&<>"'`@]/g, (sign) => `&#${sign.charCodeAt(0)};`);

/** A selector with its style. One for a phone begins the rules for that. */
export type Rule = [selector: string, style: string];

/** A part of a chart: its HTML and the rules that it needs. */
export type Drawn = { html: string; rules: Rule[] };

export type DrawOptions = {
  /** A class to keep the rules to, where the chart is part of a larger page. */
  within?: string;
  /**
   * What is left out to be smaller. 1: what is only there under a mouse or on
   * a wide screen. 2: also each single number for screen readers.
   */
  lean?: 0 | 1 | 2;
};

export const when = (is: boolean, ...rules: Rule[]): Rule[] =>
  is ? rules : [];

export const numbersOf = ({ series }: ChartOf): number[] =>
  series.flatMap(({ values }) => values).filter((value) => value !== null);

/**
 * The colour of each series, for its bars or lines (`tag`). What goes by its
 * name has the same, `--c`, as series come in the same order everywhere.
 */
export const coloured = (tag: string, what: string, count: number): Rule[] => [
  ...COLOURS.slice(0, count).map((colour, at): Rule => [
    at === 0 ? "*" : `:nth-of-type(${at + 1})`,
    `--c:${colour}`,
  ]),
  [tag, `${what}:var(--c)`],
];

export const classed = (tag: string, ...names: (string | false)[]): string => {
  const all = names.filter(Boolean).join(" ");
  if (!all) return `<${tag}`;
  return `<${tag} class=${all.includes(" ") ? `"${all}"` : all}`;
};
