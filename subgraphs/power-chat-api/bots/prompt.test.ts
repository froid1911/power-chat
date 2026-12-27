import { expect, it } from "vitest";
import { rulesFor } from "./prompt.js";

it("tells every bot how to write a page that fills the message", () => {
  const rules = rulesFor({
    bot: { name: "Pip", purpose: "", instructions: "", examples: "[]" },
    chatName: "Farm",
    tools: new Set(),
  });
  const [about] = rules.split("\n\n").slice(-1);
  expect(about).toContain("```html");
  // Files as well, and nothing around the page: the message is there already.
  expect(about).toMatch(/An \.html file .* in the same way/);
  expect(about).toMatch(/from about 320 to 1,400 pixels/);
  expect(about).toMatch(/no padding, border, background or max-width/);
  expect(about).toContain("minmax(min(100%,220px),1fr)");
  expect(about).toMatch(/nothing need scrolling sideways/);
});
