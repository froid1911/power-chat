import { expect, it } from "vitest";
import { PAGE_ICONS } from "../../../editors/power-chat/lib/page-icons.js";
import { hasParts, PARTS } from "../../../editors/power-chat/lib/page-parts.js";
import { rulesFor } from "./prompt.js";

const rules = rulesFor({
  bot: { name: "Pip", purpose: "", instructions: "", examples: "[]" },
  chatName: "Farm",
  tools: new Set(),
});
const ICONS = new Set<string>(PAGE_ICONS);
const from = (all: string) => all.slice(all.indexOf("What the chat shows"));
const about = from(rules);
const withGuide = from(
  rulesFor({
    bot: { name: "Pip", purpose: "", instructions: "", examples: "[]" },
    chatName: "Farm",
    tools: new Set(["page_guide"]),
  }),
);

it("shows every bot how to write a page that the chat gives its looks", () => {
  expect(about).toContain("```html");
  expect(about).toContain("or an .html file");
  expect(hasParts(about)).toBe(true);
});

it("names only parts that there are", () => {
  const classes = [...about.matchAll(/class="([^"]*)"/g)]
    .flatMap(([, names]) => names.split(" "))
    .filter((name) => name !== "pc-page" && !ICONS.has(name));
  expect(classes).toContain("figures");
  for (const name of [...classes, "bad", "warn", "good", "info"])
    expect(PARTS, name).toMatch(new RegExp(String.raw`\.${name}[{>: ]`));
});

it("doesn't grow without anybody noticing: it goes along with every question", () => {
  expect(about.length).toBeLessThan(1_160);
  expect(withGuide.length).toBeLessThan(1_160);
});

it("sends a bot to the page guide only if it has one", () => {
  expect(about).not.toContain("page_guide");
  expect(withGuide).toContain("call page_guide first");
  expect(hasParts(withGuide)).toBe(true);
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

it("asks for one mark wherever a reader will see a time", () => {
  expect(rules).toContain("own clock");
  expect(rules).toContain("{{2027-01-11T09:00Z day}}");
  expect(rules).toContain("{{2027-01-11T09:00Z time}}");
  expect(rules).toContain("app's time zone");
});
