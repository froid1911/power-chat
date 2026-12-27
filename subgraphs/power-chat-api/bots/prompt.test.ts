import { expect, it } from "vitest";
import { hasParts, PARTS } from "../../../editors/power-chat/lib/page-parts.js";
import { rulesFor } from "./prompt.js";

const rules = rulesFor({
  bot: { name: "Pip", purpose: "", instructions: "", examples: "[]" },
  chatName: "Farm",
  tools: new Set(),
});
const about = rules.slice(rules.indexOf("What the chat shows"));

it("shows every bot how to write a page that the chat gives its looks", () => {
  expect(about).toContain("```html");
  expect(about).toContain("or an .html file");
  expect(hasParts(about)).toBe(true);
});

it("names only parts that there are", () => {
  const classes = [...about.matchAll(/class="([^"]*)"/g)]
    .flatMap(([, names]) => names.split(" "))
    .filter((name) => name !== "pc-page");
  expect(classes).toContain("figures");
  for (const name of [...classes, "bad", "warn", "good", "info"])
    expect(PARTS, name).toMatch(new RegExp(String.raw`\.${name}[{>: ]`));
});

it("doesn't grow without anybody noticing: it goes along with every question", () => {
  expect(about.length).toBeLessThan(1_160);
});

it("only tells a bot how to catch up if it can", () => {
  const withTool = rulesFor({
    bot: { name: "Pip", purpose: "", instructions: "", examples: "[]" },
    chatName: "Farm",
    tools: new Set(["catch_up"]),
  });
  for (const part of [
    "Call catch_up before you answer",
    "hello",
    "at most six",
    "solved",
    "promised",
  ]) {
    expect(withTool).toContain(part);
    expect(rules).not.toContain(part);
  }
});
