import { expect, it } from "vitest";
import { PAGE_ICONS } from "../../../editors/power-chat/lib/page-icons.js";
import { hasParts, PARTS } from "../../../editors/power-chat/lib/page-parts.js";
import { PAGE_WORLDS } from "../../../editors/power-chat/lib/page-worlds.js";
import { appIn, guideFor, PAGE_GUIDE } from "./page-guide.js";

const GROUNDS = new Set<string>(["pc-page", ...PAGE_WORLDS]);
const example = /```html\n([\s\S]*?)\n```/.exec(PAGE_GUIDE)?.[1] ?? "";

it("shows an example that the chat gives its looks", () => {
  expect(hasParts(example)).toBe(true);
  expect(example).not.toMatch(/<style|<script|https?:/i);
});

it("names only parts and icons that there are", () => {
  const icons = new Set<string>(PAGE_ICONS);
  const classes = [...example.matchAll(/class="([^"]*)"/g)]
    .flatMap(([, names]) => names.split(" "))
    .filter((name) => !icons.has(name) && !GROUNDS.has(name));
  for (const name of ["flow", "timeline", "ring", "asks", "yes", "no", "wide"])
    expect(classes).toContain(name);
  for (const name of [...classes, "bad", "warn", "good", "info"])
    expect(PARTS, name).toMatch(new RegExp(String.raw`\.${name}[{>: ,)]`));
  for (const [, name] of example.matchAll(/class="icon ([a-z]+)"/g))
    expect(icons, name).toContain(name);
});

it("stays short enough to be read with each page", () => {
  expect(PAGE_GUIDE.length).toBeLessThan(8_500);
});

it("tells of every ground that there is", () => {
  for (const name of PAGE_WORLDS)
    expect(PAGE_GUIDE).toMatch(new RegExp(String.raw`\b${name} \(`));
});

it("begins a page about an app in the looks of that app", () => {
  for (const [question, app] of [
    ["what can you do with Masthead app? Make a nice HTML", "masthead"],
    ["show my open issues in IssueYard as html", "issueyard"],
    ["what is in our calendar next week? as a page", "calendar"],
    ["how is Power BD doing", "power-bd"],
    ["html about my hours in Time Tracking", "time-tracking"],
    ["compare Billing and Grants", null],
    ["I vaulted over it, granted. A calendar for 2027 please", null],
  ] as const)
    expect(appIn(question), question).toBe(app);
  expect(guideFor("html about masthead")).toContain(
    `begin with <main class="pc-page masthead">`,
  );
  expect(guideFor("html about bread")).toBe(PAGE_GUIDE);
});

it("puts marks inside time in a timeline and a table", () => {
  for (const element of ["table", "ol"])
    expect(example).toMatch(
      new RegExp(
        "<" +
          element +
          "[^>]*>[^]*?<time>\\{\\{.*?\\}\\}</time>[^]*?</" +
          element +
          ">",
      ),
    );
});
