import { expect, it } from "vitest";
import { middleOf, shortEnough } from "./webhook-picture.js";

it("cuts the square out of the middle", () => {
  expect(middleOf(400, 200)).toEqual({ x: 100, y: 0, side: 200 });
  expect(middleOf(200, 400)).toEqual({ x: 0, y: 100, side: 200 });
  expect(middleOf(64, 64)).toEqual({ x: 0, y: 0, side: 64 });
});

it("takes the first way of writing it that is below 48 KB", () => {
  const written = (long: string[]) => (type: string) =>
    `data:${type};base64,${"A".repeat(long.includes(type) ? 49_152 : 100)}`;
  expect(shortEnough(written([]))).toMatch(/^data:image\/webp/);
  expect(shortEnough(written(["image/webp"]))).toMatch(/^data:image\/png/);
  expect(shortEnough(written(["image/webp", "image/png"]))).toMatch(
    /^data:image\/jpeg/,
  );
  expect(
    shortEnough(written(["image/webp", "image/png", "image/jpeg"])),
  ).toBeNull();
});
