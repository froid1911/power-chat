import { expect, it } from "vitest";
import { after, createPrompts } from "./prompts.js";

it("lands in the box that shows, and in none where nobody can write", () => {
  const prompts = createPrompts();
  const got: string[] = [];
  expect(prompts.put("a")).toBe(false);
  const leave = prompts.listen((words) => got.push(words));
  expect(prompts.put("b")).toBe(true);
  // Another box shows before the first one is gone.
  const other = prompts.listen(() => got.push("other"));
  leave();
  prompts.put("c");
  other();
  expect(prompts.ready()).toBe(false);
  expect(got).toEqual(["b", "other"]);
});

it("keeps what someone wrote already", () => {
  expect(after("", "@Ada hi")).toBe("@Ada hi");
  expect(after("Hello ", "@Ada hi")).toBe("Hello @Ada hi");
});

it("waits for the box of the chat it is meant for", () => {
  const prompts = createPrompts();
  const got: string[] = [];
  prompts.putIn("talk", "Hi");
  prompts.listen((words) => got.push(`channel ${words}`), "channel");
  expect(got).toEqual([]);
  prompts.listen((words) => got.push(`talk ${words}`), "talk");
  prompts.listen((words) => got.push(`again ${words}`), "talk");
  expect(got).toEqual(["talk Hi"]);
});
