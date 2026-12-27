import { expect, it } from "vitest";
import { parseManageActions } from "./manage-rules.js";

const change = { type: "UPDATE_CHANNEL", input: { id: "general" } };
const times = (count: number, one: object = change) =>
  JSON.stringify(Array.from({ length: count }, () => one));

it("takes 500 changes at once, and no more", () => {
  expect(parseManageActions(times(500))).toHaveLength(500);
  expect(() => parseManageActions(times(501))).toThrow("too many changes");
});

it("refuses a text of more than a million characters unread", () => {
  const long = { type: "UPDATE_CHANNEL", input: { topic: "t".repeat(1e6) } };
  expect(() => parseManageActions(times(1, long))).toThrow("too many changes");
});
