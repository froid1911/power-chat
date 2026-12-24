import { expect, it } from "vitest";
import { followFinger, type Swipe } from "./swipe.js";

/** Moves a finger through points `[x, y, ms]` and lists the swipes seen. */
function swipesOf(...points: Array<[number, number, number]>): Swipe[] {
  const finger = followFinger();
  const [[x, y, at], ...moves] = points;
  finger.start(x, y, at);
  return moves.flatMap(([mx, my, mt]) => finger.move(mx, my, mt) ?? []);
}

it("sees a swipe to either side, once per touch", () => {
  expect(swipesOf([20, 300, 0], [60, 304, 30], [120, 310, 60])).toEqual([
    "right",
  ]);
  expect(swipesOf([300, 300, 0], [260, 296, 30], [200, 290, 60])).toEqual([
    "left",
  ]);
  expect(
    swipesOf([20, 300, 0], [120, 300, 40], [220, 300, 80], [20, 300, 160]),
  ).toEqual(["right"]);
});

it("takes a slow swipe too, once it has begun", () => {
  expect(
    swipesOf([20, 300, 0], [40, 300, 200], [60, 300, 700], [90, 300, 1200]),
  ).toEqual(["right"]);
});

it("leaves scrolling alone, also when it drifts sideways later", () => {
  expect(swipesOf([100, 300, 0], [104, 260, 30], [108, 100, 90])).toEqual([]);
  expect(swipesOf([100, 300, 0], [104, 270, 30], [240, 268, 90])).toEqual([]);
  expect(swipesOf([100, 300, 0], [130, 330, 30], [200, 400, 90])).toEqual([]);
});

it("ignores a tap that trembles and a finger that was held first", () => {
  expect(swipesOf([100, 300, 0], [106, 303, 40], [98, 299, 80])).toEqual([]);
  // The message's menu opened under it.
  expect(swipesOf([100, 300, 0], [102, 300, 480], [220, 300, 560])).toEqual([]);
});

it("ends with the touch", () => {
  const finger = followFinger();
  finger.start(20, 300, 0);
  finger.stop();
  expect(finger.move(200, 300, 40)).toBeNull();
});
