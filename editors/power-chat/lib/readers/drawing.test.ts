import { expect, it } from "vitest";
import { drawingIn, isTooMuch } from "./drawing.js";
import { ownPicture } from "./links.js";
import { readMarkdown } from "./markdown.js";

/** Each level shows the one before it ten times: 10 to the power of `levels`. */
const laugh = (levels: number, link = "href") =>
  `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><defs><path id="l0" d="M0 0h1"/>${Array.from(
    { length: levels },
    (_, i) => `<g id="l${i + 1}">${`<use ${link}="#l${i}"/>`.repeat(10)}</g>`,
  ).join("")}</defs><use ${link}="#l${levels}"/></svg>`;

it("counts what a drawing draws, not what is written in it", () => {
  expect(isTooMuch(laugh(3))).toBe(false);
  expect(isTooMuch(laugh(8))).toBe(true);
  expect(isTooMuch(laugh(60, "xlink:href"))).toBe(true);
  const patterns = Array.from(
    { length: 9 },
    (_, i) =>
      `<pattern id="p${i + 1}">${`<rect fill="url(#p${i})"/>`.repeat(10)}</pattern>`,
  ).join("");
  expect(isTooMuch(`<svg>${patterns}<rect fill="url('#p9')"/></svg>`)).toBe(
    true,
  );
});

it("lets usual drawings through, also a large one and one that uses itself", () => {
  expect(isTooMuch(`<svg>${`<path d="M0 0"/>`.repeat(50_000)}</svg>`)).toBe(
    false,
  );
  expect(isTooMuch(`<svg><g id="a"><use href="#a"/></g></svg>`)).toBe(false);
  expect(isTooMuch(`<svg><a href="#a"><g id="a"/></a></svg>`)).toBe(false);
  const illustrator = `<!DOCTYPE svg [<!ENTITY ns_svg "http://www.w3.org/2000/svg">]><svg xmlns="&ns_svg;"/>`;
  expect(isTooMuch(illustrator)).toBe(false);
});

it("counts a part once that is used in the older way", () => {
  const uses = (attributes: string) =>
    `<svg><path id="a"/>${`<use ${attributes}/>`.repeat(70_000)}</svg>`;
  expect(isTooMuch(uses('xlink:href="#a"'))).toBe(false);
  expect(isTooMuch(uses('href="#a" xlink:href="#a"'))).toBe(false);
  // Two names for two parts: which one is drawn is up to the browser.
  const two = laugh(8, 'x:href="#none" xlink:href').replaceAll(
    /(x:href="#none") (xlink:href="[^"]*")/g,
    "$2 $1",
  );
  expect(isTooMuch(two)).toBe(true);
});

it("counts parts that are deep in one another where they are", () => {
  const nested = (levels: number, inside: string) =>
    `<svg>${"<a>".repeat(levels)}${inside}${"</a>".repeat(levels)}</svg>`;
  expect(isTooMuch(nested(148, laugh(8)))).toBe(true);
  expect(isTooMuch(nested(300, laugh(8)))).toBe(true);
  expect(isTooMuch(nested(300, laugh(3)))).toBe(false);
  expect(isTooMuch(nested(2000, laugh(8)))).toBe(true);
});

it("lets nothing through because there is too much of it to count", () => {
  const beside = (count: number, levels: number) =>
    `<svg>${laugh(levels)}${"<a/>".repeat(count)}</svg>`;
  expect(isTooMuch(beside(150_000, 3))).toBe(false);
  expect(isTooMuch(beside(150_000, 8))).toBe(true);
  expect(isTooMuch(beside(2_000_001, 8))).toBe(true);
});

it("doesn't trust names that stand for shapes", () => {
  const hidden = `<!DOCTYPE svg [<!ENTITY a "<use href='#l8'/>">]><svg>&a;</svg>`;
  expect(isTooMuch(hidden)).toBe(true);
});

it("counts what is used by a name of the file's own", () => {
  // Without what the name stands for, the fifth level holds nothing.
  const named = (names: string, link: string) =>
    `<!DOCTYPE svg [${names}]>${laugh(8).replaceAll('href="#l4"', link)}`;
  expect(isTooMuch(named("", 'href="&h;4"'))).toBe(false);
  expect(isTooMuch(named('<!ENTITY h "#l">', 'href="&h;4"'))).toBe(true);
  expect(isTooMuch(named("<!ENTITY h '4'>", 'href="#l&h;"'))).toBe(true);
  expect(isTooMuch(named('<!ENTITY h "url(#l4)">', 'fill="&h;"'))).toBe(true);
  // Which of the two a browser takes can't be told for certain.
  const two = '<!-- <!ENTITY h "#l1"> --><!ENTITY h "#l4">';
  expect(isTooMuch(named(two, 'href="&h;"'))).toBe(true);
  const long = `<!DOCTYPE svg [<!ENTITY h "${"x".repeat(1e6)}">]>`;
  const ids = (count: number) => `${long}<svg id="${"&h;".repeat(count)}"/>`;
  expect(isTooMuch(ids(1))).toBe(false);
  expect(isTooMuch(ids(1000))).toBe(true);
});

it("shows an old drawing whose styles have names", () => {
  const old = `<!DOCTYPE svg [
    <!ENTITY ns_svg "http://www.w3.org/2000/svg">
    <!ENTITY st0 "fill:#FFFFFF;stroke:#000000;">
    <!ENTITY st1 "fill:url(#XMLID_1_);">
  ]><svg xmlns="&ns_svg;"><linearGradient id="XMLID_1_"><stop style="&st0;"/></linearGradient>${'<path style="&st1;"/><path style="&st0;"/>'.repeat(20_000)}</svg>`;
  expect(isTooMuch(old)).toBe(false);
});

it("reads the drawing in an address", () => {
  expect(drawingIn("data:image/svg+xml,%3Csvg/%3E")).toBe("<svg/>");
  expect(drawingIn("data:image/svg+xml;utf8,<svg id='a'/>")).toBe(
    "<svg id='a'/>",
  );
  expect(drawingIn(`data:image/svg+xml;base64,${btoa("<svg/>")}`)).toBe(
    "<svg/>",
  );
  expect(
    drawingIn("data:image/svg+xml;utf8,<svg width='100%' height='5%25'/>"),
  ).toBe("<svg width='100%' height='5%'/>");
  expect(drawingIn("data:image/svg+xml,%3Csvg/%3E%FF")).toBeNull();
  // Whether a browser leaves out the line breaks or not, this is no letter.
  expect(drawingIn("data:image/svg+xml,<b>5%\n}5%\t\r\n 5%a\n</b>")).toBe(
    "<b>5%\n}5%\t\r\n 5%a\n</b>",
  );
  // Some browsers take the line breaks out first, and then read %3C.
  expect(drawingIn("data:image/svg+xml,%\n3Csvg/%3E")).toBeNull();
  expect(drawingIn("data:image/svg+xml,%3\r\nCsvg/%3E")).toBeNull();
  expect(drawingIn("data:image/svg+xml;base64,%%%")).toBeNull();
  expect(drawingIn("data:image/png;base64,AAAA")).toBeNull();
});

it("shows no drawing in a Markdown file by itself, which nobody could close", () => {
  expect(ownPicture("data:image/png;base64,AAAA")).not.toBeNull();
  const [block] = readMarkdown(
    `![Logo](data:image/svg+xml;base64,${btoa(laugh(8))})`,
    10_000,
  ).blocks;
  expect(block).toEqual({
    is: "text",
    in: [{ is: "picture", name: "Logo", to: null, own: null }],
    align: undefined,
  });
});
