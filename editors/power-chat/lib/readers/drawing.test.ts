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

it("doesn't trust names that stand for shapes", () => {
  const hidden = `<!DOCTYPE svg [<!ENTITY a "<use href='#l8'/>">]><svg>&a;</svg>`;
  expect(isTooMuch(hidden)).toBe(true);
});

it("reads the drawing in an address", () => {
  expect(drawingIn("data:image/svg+xml,%3Csvg/%3E")).toBe("<svg/>");
  expect(drawingIn("data:image/svg+xml;utf8,<svg id='a'/>")).toBe(
    "<svg id='a'/>",
  );
  expect(drawingIn(`data:image/svg+xml;base64,${btoa("<svg/>")}`)).toBe(
    "<svg/>",
  );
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
