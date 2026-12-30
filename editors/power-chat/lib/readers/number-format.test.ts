import { expect, it } from "vitest";
import { plainNumber, showBy } from "./number-format.js";

const shown = (value: number, code?: string, id = 164, locale = "en-US") =>
  // Between a number and its sign, some languages have spaces that don't break.
  showBy(id, code, false, locale)
    .show(value)
    .replace(/[\u00a0\u202f]/g, " ");

it("shows numbers without a format as they are", () => {
  expect(shown(0.1 + 0.2)).toBe("0.3");
  expect(shown(1234567.891)).toBe("1234567.891");
  expect(shown(-5)).toBe("-5");
  expect(shown(1.5e300)).toBe("1.5E+300");
  expect(plainNumber("de-DE")(1234.5)).toBe("1234,5");
});

it("shows thousands, decimals and currencies", () => {
  expect(shown(1234.5, "#,##0.00")).toBe("1,234.50");
  expect(shown(1234.5, "#,##0.00", 164, "de-DE")).toBe("1.234,50");
  expect(shown(1234.5, undefined, 4)).toBe("1,234.50");
  expect(shown(1234.5, '#,##0.00 "EUR"')).toBe("1,234.50 EUR");
  expect(shown(1234.5, "#,##0.00\\ [$€-407]")).toBe("1,234.50 €");
  expect(shown(99, "[$$-409]#,##0.00")).toBe("$99.00");
  expect(shown(7, "000")).toBe("007");
  expect(shown(1.005, "0.00")).toBe("1.01");
  expect(shown(3, "0.##")).toBe("3");
  expect(shown(1_250_000, '0.0,,"M"')).toBe("1.3M");
});

it("shows percent, and very large numbers", () => {
  expect(shown(0.256, undefined, 9)).toBe("26%");
  expect(shown(0.0725, "0.00%")).toBe("7.25%");
  expect(shown(123456, "0.00E+00")).toBe("1.23E+05");
});

it("shows what is below zero in its own way", () => {
  const money = '#,##0.00;[Red](#,##0.00);"-"';
  expect(shown(-1234.5, money)).toBe("(1,234.50)");
  expect(shown(0, money)).toBe("-");
  expect(shown(-1234.5, "#,##0")).toBe("-1,235");
  expect(shown(-0.001, "0.00")).toBe("0.00");
  expect(shown(0, "0;-0;;@")).toBe("");
});

it("shows days and times", () => {
  // 2 January 2026, a quarter past three in the afternoon.
  const day = 46024.63541666667;
  expect(shown(46024, undefined, 14)).toBe("2026-01-02");
  expect(shown(day, "dd/mm/yyyy hh:mm")).toBe("02/01/2026 15:15");
  expect(shown(day, "d. mmmm yyyy")).toBe("2. January 2026");
  expect(shown(day, "d. mmmm yyyy", 164, "de-DE")).toBe("2. Januar 2026");
  expect(shown(day, "ddd, mmm d")).toBe("Fri, Jan 2");
  expect(shown(day, "h:mm AM/PM")).toBe("3:15 PM");
  expect(shown(day, "[$-F800]dddd\\,\\ mmmm\\ dd\\,\\ yyyy")).toBe(
    "Friday, January 02, 2026",
  );
  expect(shown(1.5, "[h]:mm")).toBe("36:00");
  expect(shown(0.5 + 61 / 86_400, "mm:ss")).toBe("01:01");
  // The old Macs counted from 1904.
  expect(showBy(14, undefined, true, "en-US").show(44562)).toBe("2026-01-02");
});

it("isn't thrown off by a format that makes no sense", () => {
  for (const code of [
    "",
    ";",
    "[",
    '"',
    "\\",
    "?/?",
    "# ?/?",
    "@",
    "[>5]0",
    "x",
    "E+",
    ",",
    "0".repeat(300),
  ])
    expect(typeof shown(1234.5, code), code).toBe("string");
  expect(shown(0.5, "# ?/?")).toBe("0.5");
});

it("fills several groups of digits from the right", () => {
  expect(shown(21340001, "00000-0000")).toBe("02134-0001");
  expect(shown(12345678, "000\\-00\\-0000")).toBe("012-34-5678");
  const phone = "[<=9999999]###\\-####;\\(###\\)\\ ###\\-####";
  expect(shown(5551234, phone)).toBe("555-1234");
  expect(shown(2125551234, phone)).toBe("(212) 555-1234");
  expect(shown(612345678, '0#" "##" "##" "##" "##')).toBe("06 12 34 56 78");
  // The first group has what is too much for the others.
  expect(shown(1234567, "00-00")).toBe("12345-67");
  expect(shown(1234567.5, "# ##0.00")).toBe("1234 567.50");
  expect(shown(1234567.5, "# ##0.00", 164, "de-DE")).toBe("1234 567,50");
  expect(shown(-1234, "0-00")).toBe("-12-34");
  expect(shown(1230, "00\\:00")).toBe("12:30");
  expect(shown(202600012, '0000"/"00000')).toBe("2026/00012");
});

it("still shows fractions as decimals", () => {
  for (const code of ["# ?/?", "# ??/??", "?/?", "# ?/8", "# ??/100"])
    expect(shown(1234.5, code), code).toBe("1234.5");
});

it("counts hundredths only for a sign that isn't a text", () => {
  expect(shown(12, '0"%"')).toBe("12%");
  expect(shown(12, "0\\%")).toBe("12%");
  expect(shown(0.12, "0%")).toBe("12%");
});

it("chooses a section by its condition", () => {
  const short = '[>=1000000]0.0,,"M";[>=1000]0.0,"K";0';
  expect(shown(2_500_000, short)).toBe("2.5M");
  expect(shown(5000, short)).toBe("5.0K");
  expect(shown(500, short)).toBe("500");
  expect(shown(-20, short)).toBe("-20");
  expect(shown(0.5, "[<1]0.0%;0.0")).toBe("50.0%");
  expect(shown(12, "[<1]0.0%;0.0")).toBe("12.0");
  expect(shown(1, '[=1]0" day";0" days"')).toBe("1 day");
  expect(shown(3, '[=1]0" day";0" days"')).toBe("3 days");
});

it("shows a number in a cell for text as it is", () => {
  expect(shown(42, "@")).toBe("42");
  expect(shown(-1.5, "@")).toBe("-1.5");
  expect(shown(7, "0.0;@")).toBe("7.0");
});

it("shows a zero as accountants write it", () => {
  const money =
    '_-* #,##0.00\\ "€"_-;\\-* #,##0.00\\ "€"_-;_-* "-"??\\ "€"_-;_-@_-';
  expect(shown(0, money)).toBe("- €");
  expect(shown(1234.5, money)).toBe("1,234.50 €");
  expect(shown(-1234.5, money)).toBe("-1,234.50 €");
  expect(shown(0, "#")).toBe("");
  expect(shown(0.5, "#.0")).toBe(".5");
  expect(shown(12, "#,###")).toBe("12");
});

it("keeps the minus of what is only red in Excel", () => {
  expect(shown(-1234, "0.00;[Red]0.00")).toBe("-1234.00");
  expect(shown(-1234, "0.00;[Red]-0.00")).toBe("-1234.00");
  expect(shown(-1234, "0.00;[Red](0.00)")).toBe("(1234.00)");
  expect(shown(-5, ";[Red]-0")).toBe("-5");
  expect(shown(5, ";[Red]-0")).toBe("");
});

it("takes no other dash or parenthesis for a sign", () => {
  const usd = '0.0" (USD)"';
  expect(shown(-5, `[Red][<0]${usd};${usd}`)).toBe("-5.0 (USD)");
  expect(shown(-5, `${usd};[Red]${usd}`)).toBe("-5.0 (USD)");
  expect(shown(-20_000_000, "[<0]000-0000;000-0000")).toBe("-2000-0000");
  expect(shown(-5, "[<0]0.00E-00;0")).toMatch(/^-5\.00E/);
  expect(shown(-5, '[<0]"Non-GAAP "0;0')).toBe("-Non-GAAP 5");
  expect(shown(-5, '[<0]"(net) "0;0')).toBe("-(net) 5");
  expect(shown(-5, '0;[Red]0".--"')).toBe("-5.--");
  // These are signs, in quotes or not.
  for (const [code, as] of [
    ['"-"0', "-5"],
    ['\\-\\ "€"\\ 0', "- € 5"],
    ["[$€-407]-0", "€-5"],
    ['"USD -"0', "USD -5"],
    ["\\−0", "−5"],
    ["0-", "5-"],
    ['0-\\ "€"', "5- €"],
    ['(0" USD")', "(5 USD)"],
    ['(0" (USD)")', "(5 (USD))"],
    ['"("0.0")"', "(5.0)"],
  ]) {
    expect(shown(-5, `[<0]${code};0`), code).toBe(as);
    expect(shown(-5, `0;[Red]${code}`), code).toBe(as);
  }
});

it("keeps parts of a second, and the days that only Excel has", () => {
  expect(shown(0.0123456, "mm:ss.00")).toBe("17:46.66");
  expect(shown(0.0123456, "mm:ss.0", 164, "de-DE")).toBe("17:46,7");
  expect(shown(1, "d/m/yyyy")).toBe("1/1/1900");
  expect(shown(59, "d/m/yyyy")).toBe("28/2/1900");
  expect(shown(61, "d/m/yyyy")).toBe("1/3/1900");
});

it("writes an exponent as the format and the language have it", () => {
  expect(shown(123456, "0E+0")).toBe("1E+5");
  expect(shown(123456, undefined, 48)).toBe("1.2E+5");
  expect(shown(1.5e120, "0.0E+00")).toBe("1.5E+120");
  expect(shown(0.000012, "0.00E+000")).toBe("1.20E-005");
  expect(shown(123456, "0.00E+00", 164, "de-DE")).toBe("1,23E+05");
  expect(shown(-1.5e300, undefined, 0, "de-DE")).toBe("-1,5E+300");
});

it("keeps the minus and the zeros in languages with their own digits", () => {
  for (const locale of ["ar-EG", "fa-IR"]) {
    const as = (value: number, code?: string) =>
      shown(value, code, 164, locale);
    for (const code of [undefined, "0", "#,##0.00", "#,###"])
      expect(as(-1234, code), `${locale} ${code}`).toBe(`-${as(1234, code)}`);
    expect(as(1234, "#,###")).toBe(as(1234, "#,##0"));
    expect(as(-0.001, "0.00")).toBe(as(0, "0.00"));
    // As in English: a zero that `#` leaves out, and one that it keeps.
    expect(as(0, "#")).toBe("");
    expect(as(0.5, "#.0")).toBe(as(0.5, "0.0").slice(1));
  }
});

it("makes up no day for a number below zero", () => {
  expect(shown(-5, undefined, 14)).toBe("-5");
  expect(shown(-5.25, "d/m h:mm")).toBe("-5.25");
  expect(shown(-5, "mmmm")).toBe("-5");
  expect(shown(-5, "dd/mm/yyyy;dd/mm/yyyy")).toBe("-5");
  expect(shown(-5, "[>0]yyyy;yyyy")).toBe("-5");
  // How long something took still makes sense.
  expect(shown(-1.5, "[h]:mm")).toBe("-36:00");
  expect(shown(-0.0625, "h:mm")).toBe("-1:30");
  expect(shown(-0.0625, "[h]:mm;(h:mm)")).toBe("(1:30)");
  expect(shown(-1.5, 'd" days "h:mm')).toBe("-1 days 12:00");
  expect(shown(-61 / 86_400, "mm:ss")).toBe("-01:01");
  // And with 1904 as the first year, Excel shows them.
  expect(showBy(14, undefined, true, "en-US").show(-1)).toBe("-1904-01-02");
  expect(showBy(17, undefined, true, "en-US").show(-1)).toBe("-Jan-04");
});

it("takes the first section where only the second has a condition", () => {
  expect(shown(5, '0;[=0]"-"')).toBe("5");
  expect(shown(-5, '0;[=0]"-"')).toBe("-5");
  expect(shown(0, '0;[=0]"-"')).toBe("-");
  expect(shown(5, "0;[<0]-0")).toBe("5");
  expect(shown(5, '0;[<0]-0;"none"')).toBe("5");
  expect(shown(0, '0;[<0]-0;"none"')).toBe("none");
});

it("adds no minus where a section for less than zero has its own sign", () => {
  expect(shown(-5, "[<0]-0.0;0.0")).toBe("-5.0");
  expect(shown(-5, "[<0](0);0")).toBe("(5)");
  expect(shown(-5, "[>=0]0;(0)")).toBe("(5)");
  expect(shown(-5, '[>0]0;[=0]"-";(0)')).toBe("(5)");
  expect(shown(-500, "[>100]0;[<-100]-0;0.0")).toBe("-500");
  expect(shown(-5, "0;[<0]-0")).toBe("-5");
  // Zero may have the same look.
  expect(shown(-5, "[>0]0;-0")).toBe("-5");
  expect(shown(-5, "[>0]0;(0)")).toBe("(5)");
  expect(shown(-5, "[<=0]-0;0")).toBe("-5");
  // Red is not to be seen here, and a hyphen between digits is no sign.
  expect(shown(-5, "[Red][<0]0;0")).toBe("-5");
  expect(shown(-20_000_000, "[<=9999999]###-####;(###) ###-####")).toBe(
    "-2000-0000",
  );
  expect(shown(-20_000_000, '[=0]0;[>=10000000]0" M";###-####')).toBe(
    "-2000-0000",
  );
});

it("keeps the minus where the look of a section can't be shown", () => {
  for (const code of [
    "[<0]-# ?/?;# ?/?",
    "[<0](# ?/?);# ?/?",
    "[>=0]# ?/?;-# ?/?",
    "# ?/?;-# ?/?",
    "# ?/?;[Red](# ?/?)",
    "# ?/?;[Red]# ?/?",
  ]) {
    expect(shown(-0.5, code), code).toBe("-0.5");
    expect(shown(0.5, code), code).toBe("0.5");
  }
  // Longer than a calendar goes.
  expect(shown(-1e12, "[h]:mm;-[h]:mm")).toBe("-1000000000000");
  expect(shown(-1e12, "[h]:mm")).toBe("-1000000000000");
});

it("keeps the minus of days, which have no zero", () => {
  const days = 'd" days "h:mm';
  expect(shown(-30, days)).toBe("-30 days 0:00");
  expect(shown(-30, `[<0]${days};${days}`)).toBe("-30 days 0:00");
  expect(shown(-30.25, "d")).toBe("-30");
  // Less than a minute is nothing where only minutes show.
  expect(shown(-0.00001, "h:mm")).toBe("0:00");
});

it("knows a minus that stands between the number and a word", () => {
  for (const [code, as] of [
    ['0-" EUR"', "5- EUR"],
    ['0"- EUR"', "5- EUR"],
    ["0-\ [$EUR]", "5- EUR"],
    ["0-[$CHF]", "5-CHF"],
    ['0%-" net"', "500%- net"],
  ]) {
    expect(shown(-5, `0;[Red]${code}`), code).toBe(as);
    expect(shown(-5, `[<0]${code};0`), code).toBe(as);
  }
  // These are no signs.
  expect(shown(-5, '0;[Red]0"-day"')).toBe("-5-day");
  expect(shown(-5, '0;[Red]0".- EUR"')).toBe("-5.- EUR");
  expect(shown(-5, '0;[Red]0" EUR - net"')).toBe("-5 EUR - net");
});
