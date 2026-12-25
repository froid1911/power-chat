import { expect, it } from "vitest";
import { columnName, drawnCells, lefts, within } from "./grid.js";

it("draws the rows on the screen, and some more", () => {
  expect(within(0, 300, 30, 1000, 5)).toEqual({ from: 0, to: 15 });
  expect(within(3000, 300, 30, 1000, 5)).toEqual({ from: 95, to: 115 });
  expect(within(29_900, 300, 30, 1000, 5)).toEqual({ from: 991, to: 1000 });
  expect(within(0, 300, 30, 3, 5)).toEqual({ from: 0, to: 3 });
});

it("draws the columns on the screen, whatever their width", () => {
  const at = lefts([100, 50, 200, 100, 100]);
  expect(at).toEqual([0, 100, 150, 350, 450, 550]);
  expect(drawnCells(at, 0, 120, 0)).toEqual({ from: 0, to: 2 });
  expect(drawnCells(at, 160, 180, 0)).toEqual({ from: 2, to: 3 });
  expect(drawnCells(at, 160, 180, 1)).toEqual({ from: 1, to: 4 });
  expect(drawnCells(at, 400, 900, 0)).toEqual({ from: 3, to: 5 });
});

it("names columns as Excel does", () => {
  expect([0, 25, 26, 51, 52, 701, 702].map(columnName)).toEqual([
    "A",
    "Z",
    "AA",
    "AZ",
    "BA",
    "ZZ",
    "AAA",
  ]);
});
