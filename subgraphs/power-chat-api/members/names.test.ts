import { expect, it } from "vitest";
import { Names, type NamesDeps } from "./names.js";

it("cuts what a guest says of themselves to what the index can hold", async () => {
  const names = new Names({
    callers: { vouched: () => false },
  } as unknown as NamesDeps);
  const { name, color } = await names.shownAs(
    { clients: {} } as Parameters<Names["shownAs"]>[0],
    "team",
    "guest",
    { name: "n".repeat(300), color: "c".repeat(40) },
  );
  expect(name).toHaveLength(255);
  expect(color).toHaveLength(32);
});
