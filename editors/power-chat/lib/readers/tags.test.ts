import { expect, it } from "vitest";
import { piecesOf } from "./tags.js";

it("finds the tags in a text, and leaves what is none", () => {
  expect(
    piecesOf('1 < 2 <a href="x>y">b</a> &amp; <script>no()</script>c'),
  ).toEqual([
    "1 < 2 ",
    { tag: "a", end: false, attributes: { href: "x>y" } },
    "b",
    { tag: "a", end: true, attributes: {} },
    " & c",
  ]);
});

it("still finds the tags after one that never ends", () => {
  expect(piecesOf('<a title="b <b>c</b>')).toContainEqual({
    tag: "b",
    end: false,
    attributes: {},
  });
});

it("reads a value that stands after a space", () => {
  const picture = {
    tag: "img",
    end: false,
    attributes: { alt: "a > b", src: "c.png" },
  };
  expect(piecesOf('<img alt = "a > b" src=\n"c.png">d')).toEqual([
    picture,
    "d",
  ]);
  // A quote that belongs to no value still opens none.
  expect(piecesOf('<b title="=" ">c')).toHaveLength(2);
});

it("keeps the text after a drawing, whatever letters come before it", () => {
  const before = "İ".repeat(20);
  expect(piecesOf(`${before}<svg><path/></SVG>after<b>c`)).toEqual([
    before + "after",
    { tag: "b", end: false, attributes: {} },
    "c",
  ]);
});

it("takes little time for thousands that never end", () => {
  const start = performance.now();
  for (const piece of ["<a ", '<a ="', '<a = "', "<b"]) {
    const text = piece.repeat(80_000);
    expect(piecesOf(text)).toEqual([text]);
  }
  expect(performance.now() - start).toBeLessThan(2_000);
});
