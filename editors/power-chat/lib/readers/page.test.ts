import { expect, it } from "vitest";
import { decodePage } from "./page.js";

const page = (charset: string, ...letters: number[]) =>
  new Uint8Array([
    ...new TextEncoder().encode(`<meta charset="${charset}"><p>`),
    ...letters,
  ]);

it("reads a page in the encoding that it names", () => {
  // "Привет" and "日本", as old pages were saved.
  expect(
    decodePage(page("windows-1251", 0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2)),
  ).toContain("<p>Привет");
  expect(decodePage(page("Shift_JIS", 0x93, 0xfa, 0x96, 0x7b))).toContain(
    "日本",
  );
});

it("believes good UTF-8 more than the page, and guesses otherwise", () => {
  const utf8 = new TextEncoder().encode('<meta charset="iso-8859-1"><p>Zoë');
  expect(decodePage(utf8)).toContain("Zoë");
  expect(decodePage(page("made-up", 0x5a, 0x6f, 0xeb, 0x21))).toContain("Zoë");
});

it("doesn't believe a page with one byte per letter that it is in UTF-16", () => {
  for (const name of ["utf-16", "UTF-16BE", "unicode"])
    expect(decodePage(page(name, 0x5a, 0x6f, 0xeb, 0x21))).toContain("<p>Zoë!");
});
