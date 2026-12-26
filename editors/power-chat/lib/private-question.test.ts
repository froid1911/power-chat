import { expect, it } from "vitest";
import { withoutMention } from "./private-question.js";

it("leaves out whom the question was for", () => {
  expect(withoutMention("@Ada how often?", "Ada")).toBe("how often?");
  expect(withoutMention(" @powbot, how often?", "Pow bot")).toBe("how often?");
  expect(withoutMention("Ask @Ada how often", "Ada")).toBe(
    "Ask @Ada how often",
  );
  expect(withoutMention("@Adam how often?", "Ada")).toBe("@Adam how often?");
  expect(withoutMention("@Ada-Lena, you?", "Ada")).toBe("@Ada-Lena, you?");
  // Nothing else was said.
  expect(withoutMention("@Ada", "Ada")).toBe("@Ada");
  expect(withoutMention("**How** often?", "")).toBe("**How** often?");
});
