import { expect, it } from "vitest";
import { handsIn } from "./hands.js";

const person = (
  userId: string,
  handSince: string | null,
  voiceChannelId = "v1",
) => ({ userId, handSince, voiceChannelId });

it("lists raised hands in the order to speak, of this room only", () => {
  const people = [
    person("cleo", "2026-12-22T10:00:09.000Z"),
    person("ann", null),
    person("bob", "2026-12-22T10:00:01.000Z"),
    person("dan", "2026-12-22T09:00:00.000Z", "v2"),
  ];
  expect(handsIn(people, "v1")).toEqual(["bob", "cleo"]);
});
