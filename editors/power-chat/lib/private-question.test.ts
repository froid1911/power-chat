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
  // A bot also answers to the beginning of its name, while it is nobody else's.
  const others = ["Ada", "Release bot", "Powell"];
  expect(withoutMention("@powb, how often?", "Pow bot", others)).toBe(
    "how often?",
  );
  expect(withoutMention("@pow how often?", "Pow bot", others)).toBe(
    "@pow how often?",
  );
  expect(withoutMention("@here how often?", "Here bot")).toBe(
    "@here how often?",
  );
  expect(withoutMention("@p how often?", "Pow bot")).toBe("@p how often?");
  // The full stop at the end of a name can be left out.
  for (const said of ["@AdaL. how often?", "@AdaL how often?"])
    expect(withoutMention(said, "Ada L.", ["Ada Lee"])).toBe("how often?");
  // Nothing else was said.
  expect(withoutMention("@Ada", "Ada")).toBe("@Ada");
  expect(withoutMention("**How** often?", "")).toBe("**How** often?");
});
