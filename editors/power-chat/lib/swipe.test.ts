import { expect, it } from "vitest";
import { followFinger, pullAt, pulledBy, type Swipe } from "./swipe.js";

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

it("knows a sideways finger from the first a phone's browser tells of it", () => {
  // Let pass, the browser's own scroll would eat the tap after the swipe.
  const finger = followFinger();
  finger.start(20, 300, 0);
  finger.move(29, 298, 16);
  expect(finger.side()).toBe("right");
  // At a slant it isn't sure yet, and may still turn into a scroll.
  finger.start(20, 300, 0);
  finger.move(29, 292, 16);
  expect([finger.side(), finger.leans()]).toEqual([null, "right"]);
  finger.move(31, 270, 32);
  expect([finger.side(), finger.leans()]).toEqual([null, null]);
  finger.start(20, 300, 0);
  finger.move(22, 309, 16);
  expect(finger.side()).toBeNull();
});

it("ignores a tap that trembles and a finger that was held first", () => {
  expect(swipesOf([100, 300, 0], [106, 303, 40], [98, 299, 80])).toEqual([]);
  // The message's menu opened under it.
  expect(swipesOf([100, 300, 0], [102, 300, 480], [220, 300, 560])).toEqual([]);
});

it("knows a touch that goes sideways from one that scrolls, until it is lifted", () => {
  const finger = followFinger();
  finger.start(20, 300, 0);
  expect(finger.side()).toBeNull();
  finger.move(26, 302, 10);
  expect(finger.side()).toBeNull();
  finger.move(44, 306, 20);
  expect(finger.side()).toBe("right");
  expect(finger.move(120, 330, 40)).toBe("right");
  // It has swiped, and the finger is still down.
  finger.move(200, 380, 60);
  expect(finger.side()).toBe("right");
  finger.stop();
  expect(finger.side()).toBeNull();
  finger.start(200, 300, 100);
  finger.move(204, 340, 120);
  finger.move(160, 400, 140);
  expect(finger.side()).toBeNull();
});

it("ends with the touch", () => {
  const finger = followFinger();
  finger.start(20, 300, 0);
  finger.stop();
  expect(finger.move(200, 300, 40)).toBeNull();
});

it("replies to a pulled message, and edits your own when pulled further", () => {
  const steps = (canEdit: boolean) =>
    [0, -40, -80, -160, -400].map((dx) =>
      pullAt(pulledBy(dx, canEdit), canEdit),
    );
  expect(steps(true)).toEqual([null, null, "reply", "edit", "edit"]);
  expect(steps(false)).toEqual([null, null, "reply", "reply", "reply"]);
});

it("holds a pulled message back past its last step, and never to the right", () => {
  expect(pulledBy(-60, false)).toBe(50);
  expect(pulledBy(-400, false)).toBeLessThan(150);
  expect(pulledBy(-400, true)).toBeLessThan(220);
  expect(pulledBy(80, true)).toBe(0);
});
