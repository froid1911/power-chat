import { expect, it } from "vitest";
import { ToldBook } from "./told.js";

const HOUR = 60 * 60 * 1000;

it("lets one tell on each device, a page or a push", () => {
  const told = new ToldBook();
  expect(told.byPage("bob", "m1", "desk", 0)).toBe(true);
  // Another tab of the same browser.
  expect(told.byPage("bob", "m1", "desk", 0)).toBe(false);
  expect(told.isTold("bob", "m1", "desk")).toBe(true);
  expect(told.isTold("bob", "m1", "phone")).toBe(false);
  expect(told.isTold("bob", "m1")).toBe(true);
  expect(told.isTold("cleo", "m1")).toBe(false);
  told.byPush("bob", "m1", "phone", 0, true);
  expect(told.byPage("bob", "m1", "phone", 0)).toBe(false);
  // A push isn't what makes the other devices wait.
  expect(told.isTold("bob", "m1", "phone")).toBe(false);
});

it("lets a page tell what the push service refused", () => {
  const told = new ToldBook();
  told.byPush("bob", "m1", "desk", 0, true);
  told.byPush("bob", "m1", "desk", 0, false);
  expect(told.byPage("bob", "m1", "desk", 0)).toBe(true);
});

it("forgets after half a day, and never grows without end", () => {
  const told = new ToldBook();
  told.byPage("bob", "m1", "desk", 0);
  told.byPage("bob", "m2", "desk", 11 * HOUR);
  expect(told.isTold("bob", "m1")).toBe(true);
  told.byPage("bob", "m3", "desk", 13 * HOUR);
  expect(told.isTold("bob", "m1")).toBe(false);
  expect(told.isTold("bob", "m2")).toBe(true);
  for (let i = 0; i < 20_001; i++) {
    told.byPage("bob", `x${i}`, "desk", 13 * HOUR);
  }
  expect(told.isTold("bob", "m3")).toBe(false);
  expect(told.isTold("bob", "x20000")).toBe(true);
});
