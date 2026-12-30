/** The numbers of a chart: how they are written, and the scale they stand on. */

/** From where to where a chart goes, and the lines across it. */
export type Scale = { from: number; to: number; ticks: number[] };

/** Where a value stands on a scale, in percent, to a tenth. */
export const placeOn = ({ from, to }: Scale, value: number): number =>
  tenth(((value - from) / (to - from)) * 100);

export const tenth = (value: number) => Math.round(value * 10) / 10;

/** Exactly from the lowest to the highest, zero included: for bars. */
export function fullScale(values: readonly number[]): Scale {
  const from = Math.min(0, ...values);
  const to = Math.max(0, ...values);
  return { from, to: from === to ? from + 1 : to, ticks: [] };
}

/**
 * A scale that begins and ends at round numbers. Bars need their zero; a line
 * may leave it out if all of it is far from there, as its ticks say.
 */
export function roundScale(values: readonly number[], zero: boolean): Scale {
  let low = Math.min(...values);
  let high = Math.max(...values);
  if (zero || low === high || (low > 0 && low < high / 2))
    low = Math.min(0, low);
  if (zero || low === high || (high < 0 && high > low / 2)) {
    high = Math.max(0, high);
  }
  if (low === high) high = low + 1;
  const about = (high - low) / 4;
  const ten = 10 ** Math.floor(Math.log10(about));
  // There is no half a person.
  const isWhole = values.every(Number.isInteger);
  const step =
    [1, 2, 2.5, 5, 10]
      .map((n) => n * ten)
      .find((n) => n >= about * 0.999 && (!isWhole || Number.isInteger(n))) ??
    about;
  const first = Math.floor(low / step + 1e-9);
  const last = Math.ceil(high / step - 1e-9);
  const ticks = Array.from({ length: last - first + 1 }, (_, at) =>
    // Without the dust of 0.1 + 0.2.
    Number(((first + at) * step).toPrecision(12)),
  );
  return { from: ticks[0], to: ticks[ticks.length - 1], ticks };
}

/** Parts of a whole in percent that add up to 100, each rounded fairly. */
export function percentsOf(values: readonly number[]): number[] {
  const whole = values.reduce((sum, value) => sum + value, 0);
  const exact = values.map((value) => (value / whole) * 100);
  const isSmall = exact.some((one) => one > 0 && one < 1);
  const parts = isSmall ? 10 : 1;
  const made = exact.map((one) => Math.floor(one * parts + 1e-9));
  let left = 100 * parts - made.reduce((sum, one) => sum + one, 0);
  const byRest = exact
    .map((one, at) => ({ at, rest: one * parts - made[at] }))
    .sort((a, b) => b.rest - a.rest);
  for (const { at } of byRest) if (left-- > 0) made[at] += 1;
  return made.map((one) => one / parts);
}

const CURRENCIES: Record<string, string> = {
  $: "USD",
  "€": "EUR",
  "£": "GBP",
  "¥": "JPY",
};
const LONGEST_SHORT = 3;

/** Whether a unit stands at each number, rather than once above the chart. */
export const isShort = (unit: string) =>
  unit.length <= LONGEST_SHORT || currencyOf(unit) !== undefined;

const currencyOf = (unit: string): string | undefined =>
  CURRENCIES[unit] ??
  (/^(?:USD|EUR|GBP|JPY|CHF|CAD|AUD|SEK|NOK|DKK|PLN|CZK|INR|CNY)$/i.test(unit)
    ? unit.toUpperCase()
    : undefined);

const isLanguage = (language: string) => {
  try {
    return Intl.NumberFormat.supportedLocalesOf(language).length > 0;
  } catch {
    return false;
  }
};

function decimalsOf(value: number): number {
  const [digits, power = "0"] = String(value).split("e");
  const after = digits.split(".").at(1)?.length ?? 0;
  return Math.max(0, after - Number(power));
}

/** As many digits after the point as tell these apart, and no more. */
function decimalsFor(values: readonly number[]): number {
  const sizes = values.map(Math.abs);
  const spread = Math.max(...values) - Math.min(...values);
  const size = spread || Math.max(...sizes);
  const most =
    size >= 1000
      ? 0
      : size >= 10
        ? 1
        : size >= 1
          ? 2
          : size > 0
            ? Math.min(12, Math.ceil(-Math.log10(size)) + 2)
            : 0;
  return Math.min(most, Math.max(...values.map(decimalsOf)));
}

/**
 * Writes the numbers of a chart, all in one way: in the reader's language, a
 * short unit with each, large ones as 12.3M. Nothing but zero is written as 0.
 */
export function writerFor(
  values: readonly number[],
  {
    unit,
    language,
    shortFrom = 1e6,
  }: { unit: string; language: string; shortFrom?: number },
): (value: number) => string {
  const locale = isLanguage(language) ? language : "en";
  const currency = currencyOf(unit);
  const how: Intl.NumberFormatOptions = currency
    ? { style: "currency", currency, currencyDisplay: "narrowSymbol" }
    : unit === "%"
      ? { style: "unit", unit: "percent" }
      : {};
  const behind = !currency && unit !== "%" && isShort(unit) && unit;
  const format = (more: Intl.NumberFormatOptions) =>
    new Intl.NumberFormat(locale, { ...how, ...more });
  // Money has cents or none.
  const found = decimalsFor(values);
  const digits = currency && found > 0 ? Math.max(2, found) : found;
  const whole = format({
    minimumFractionDigits: currency ? digits : 0,
    maximumFractionDigits: digits,
  });
  const small = format({ maximumSignificantDigits: 2 });
  const tiny = format({ notation: "scientific", maximumSignificantDigits: 2 });
  const large = [...new Set(values)].filter((v) => Math.abs(v) >= shortFrom);
  let short = whole;
  // More digits only where different ones would look the same.
  for (const maximumSignificantDigits of [3, 4, 5, 6]) {
    short = format({ notation: "compact", maximumSignificantDigits });
    if (new Set(large.map((v) => short.format(v))).size === large.length) break;
  }
  return (value) => {
    const size = Math.abs(value);
    const made =
      size >= shortFrom
        ? short
        : size > 0 && size < 0.5 * 10 ** -digits
          ? size < 1e-6
            ? tiny
            : small
          : whole;
    const text = made.format(value).replace("-", "−");
    return behind ? `${text}\u00a0${behind}` : text;
  };
}

/** About how wide a text is, in pixels. Rather too much than too little. */
export function widthOf(text: string, size = 12): number {
  let width = 0;
  for (const sign of text) {
    width += /[\u1100-\uffdc\u{10000}-\u{10ffff}]/u.test(sign)
      ? 1.05
      : /[MWmw@%]/.test(sign)
        ? 0.9
        : /[.,:;'’!|ijl\s]/.test(sign)
          ? 0.32
          : 0.6;
  }
  return Math.ceil(width * size);
}
