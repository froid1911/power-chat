import { expect, it } from "vitest";
import { placeCard, placeTip } from "./place.js";

const ROOM = { width: 1280, height: 800 };
const CARD = { width: 340, height: 420 };
const box = (left: number, top: number, width = 40) => ({
  left,
  right: left + width,
  top,
  bottom: top + 26,
});

it("puts a card on the right of what it belongs to", () => {
  expect(placeCard(box(300, 100), "beside", CARD, ROOM)).toEqual({
    left: 352,
    top: 100,
  });
});

it("puts it on the left where the right has no room, as at the member list", () => {
  expect(placeCard(box(1040, 100, 232), "beside", CARD, ROOM)).toEqual({
    left: 688,
    top: 100,
  });
});

it("keeps it inside the window", () => {
  expect(placeCard(box(300, 760), "beside", CARD, ROOM).top).toBe(372);
  // Room on neither side, and higher than the window.
  const small = { width: 380, height: 300 };
  expect(placeCard(box(200, 50), "beside", CARD, small)).toEqual({
    left: 8,
    top: 8,
  });
});

it("puts it above one's own corner", () => {
  expect(placeCard(box(90, 748, 150), "above", CARD, ROOM)).toEqual({
    left: 90,
    top: 316,
  });
});

it("puts a tip over the middle of its anchor, and under it at the top", () => {
  const tip = { width: 200, height: 50 };
  expect(placeTip(box(600, 400), tip, ROOM)).toEqual({ left: 520, top: 342 });
  expect(placeTip(box(600, 40), tip, ROOM)).toEqual({ left: 520, top: 74 });
  // Half of it would be outside.
  expect(placeTip(box(10, 400), tip, ROOM).left).toBe(8);
  expect(placeTip(box(1230, 400), tip, ROOM).left).toBe(1072);
});
