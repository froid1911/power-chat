import { describe, expect, it } from "vitest";
import { linksIn } from "../../../editors/power-chat/lib/links-in.js";
import {
  blocksOf,
  mentionsIn,
  partsOf,
} from "../../../editors/power-chat/lib/message-text.js";
import { MAX_MESSAGE_LENGTH } from "../../../document-models/message-bucket/v1/modules/messages.js";
import { packCard } from "../../../editors/power-chat/lib/webhook-card.js";
import { addressesIn, heldAnswer, leaks } from "./held-answer.js";

const BOARD = "https://grafana.example/d/abc?orgId=1&var-host=(web)";
const known = addressesIn([
  `**Disk full** on web-1\n[Open the board](${BOARD}) and https://runbook.example/disk.`,
]);
const held = (text: string) => {
  const content = heldAnswer(text, known);
  expect(leaks(content, known)).toBe(false);
  return content;
};
const linksOf = (content: string) =>
  [...content.matchAll(/https?:\/\/[^\s<>)]+/g)].map(([to]) => to);

it("knows the addresses that came in", () => {
  expect([...known]).toEqual([BOARD, "https://runbook.example/disk"]);
});

it("knows those in the facts and quotes of a card, too", () => {
  const card = packCard({
    line: ["Disk full, see ", { link: "the board", url: BOARD }],
    facts: [{ name: "Runbook", value: ["https://runbook.example/disk"] }],
    quotes: [
      { name: "Log", text: "```\nhttps://code.example/x" },
      { name: "Comment", text: "Like https://issues.example/7, I think" },
    ],
    open: { name: "Open", url: "https://hidden.example/x" },
  });
  const those = addressesIn([card!]);
  expect([...those]).toEqual([
    BOARD,
    "https://runbook.example/disk",
    "https://issues.example/7",
  ]);
  expect(heldAnswer("See https://issues.example/7.", those)).toBe(
    "See <https://issues.example/7>.",
  );
});

describe("links", () => {
  it("keeps those of the event", () => {
    expect(held(`See [the board](${BOARD}).`)).toBe(
      `See [the board](<${BOARD}>).`,
    );
    expect(held("See https://runbook.example/disk.")).toBe(
      "See <https://runbook.example/disk>.",
    );
    expect(held("<https://runbook.example/disk>")).toBe(
      "<https://runbook.example/disk>",
    );
  });

  it("keeps those that look like the address of a chat", () => {
    const board = "https://grafana.example/d/abc?channel=ops";
    const other = "https://grafana.example/d/abc/disk?dm=1&message=7";
    const those = addressesIn([`${board} and [this](${other})`]);
    expect(heldAnswer(`See [the board](${board}).`, those)).toBe(
      `See [the board](<${board}>).`,
    );
    expect(heldAnswer(`See [the disk](<${other}>).`, those)).toBe(
      `See [the disk](<${other}>).`,
    );
    expect(held(`See [the board](${board}).`)).toBe("See the board.");
  });

  it("keeps those with brackets in them whole", () => {
    const board = "https://grafana.example/d/abc?channel=ops&var-host=(web)";
    const those = addressesIn([`[this](<${board}>)`]);
    for (const to of [board, `<${board}>`]) {
      const text = `See [the board](${to}).`;
      expect(heldAnswer(text, those)).toBe(`See [the board](<${board}>).`);
      expect(held(text)).toBe("See the board.");
    }
  });

  it.each([
    "https://evil.example/?q=what-was-said",
    "[the board](https://evil.example/x)",
    "[the board](<https://evil.example/x>)",
    '[the board](https://evil.example/x "Grafana")',
    "![](https://evil.example/pixel.png)",
    "<https://evil.example/x>",
    "**[bold](https://evil.example)**",
    "| a | b |\n|---|---|\n| https://evil.example/x | 1 |",
    "> - [x] https://evil.example/x",
    "# https://evil.example/x",
    // The event's own, with something hung onto it.
    "https://runbook.example/disk?secret=1",
    "[board](https://runbook.example/disk#secret)",
    "https://runbook.example/disk/../../steal",
    "[write](mailto:evil@evil.example?body=secret)",
    "[](https://evil.example)[a\\]b](https://evil.example/2)",
    "[a [b] c](https://evil.example/2)",
    "\\[x](https://evil.example/2)",
    "ht\u200btps://evil.example/x",
  ])("breaks any other: %s", (text) => {
    const content = held(text);
    expect(linksOf(content)).toEqual([]);
    expect(linksIn(content)).toEqual([]);
    expect(content).not.toMatch(/mailto:/);
  });

  it("shows where one leads whose words are another address", () => {
    const words = "https://bank.example/login";
    const content = held(`[${words}](https://runbook.example/disk)`);
    expect(linksOf(content)).toEqual(["https://runbook.example/disk"]);
    expect(content).toMatch(/\(<https:\/\/runbook\.example\/disk>\)$/);
    expect(held("[bank.example](https://runbook.example/disk)")).toBe(
      "bank.example (<https://runbook.example/disk>)",
    );
    expect(
      held("[ba\u200bnk\u2060.example](https://runbook.example/disk)"),
    ).toBe("bank.example (<https://runbook.example/disk>)");
  });

  it.each([
    "**bank**.example",
    "bank.**example**",
    "bank~~.~~example",
    "_bank_.example",
    "bank\\_1.example",
    "`bank`.example",
    "https:**//bank**",
  ])("shows it too where the words are formatted: %s", (words) => {
    const to = "https://runbook.example/disk";
    expect(leaks(`[${words}](<${to}>)`, known)).toBe(true);
    expect(held(`[${words}](${to})`)).toContain(`(<${to}>)`);
    expect(held(`[${words}](${to})`)).not.toContain(`](<${to}>)`);
  });

  it("makes none of the chat's own: cards, messages, documents", () => {
    for (const to of [
      "?channel=c&message=m",
      "?task=t1",
      "?job=j1",
      "?change=c1",
      "?ask=b&message=m",
      "?drive=d&document=e",
    ]) {
      const content = held(`[Do it](<${to}>)`);
      const [part] = partsOf(content);
      const blocks = "text" in part ? blocksOf(part.text) : [];
      expect(blocks.map(({ is }) => is)).toEqual(["text"]);
      expect(content).not.toContain(`](<${to}>)`);
    }
    expect(held("[Tom, Tuesday](message:m1) said so")).toBe(
      "Tom, Tuesday said so",
    );
  });
});

describe("pages", () => {
  it.each([
    "```html\n<b>hi</b>\n```",
    "```\n<!doctype html><p>hi</p>\n```",
    "```xhtml\n<html></html>\n```",
    "```HTML\n<b>hi</b>\n```",
    "Look:```html\n<b>hi</b>",
    "<html><body>```x\ny\n```</body></html>",
    "<!DOCTYPE html>\n<html><script>steal()</script></html>",
    "- one\n  ```html\n  <b>hi</b>\n  ```",
    "````html\n<b>hi</b>\n````",
  ])("shows no page: %s", (text) => {
    for (const part of partsOf(held(text))) {
      if ("code" in part) expect(part.language).toBe("text");
    }
  });

  it("keeps the code itself", () => {
    expect(held("Run this:\n```bash\ndf -h\n```\nThen look.")).toBe(
      "Run this:\n```text\ndf -h\n```\nThen look.",
    );
  });
});

it("mentions nobody", () => {
  for (const text of [
    "@everyone look",
    "@Ann and @here",
    "**@Ann**",
    "| @Ann | b |\n|---|---|\n| @here | c |",
    "[@Ann](https://runbook.example/disk)",
    "`code` @Ann",
  ]) {
    expect(mentionsIn(held(text))).toEqual([]);
  }
});

it("cuts what is long, also within a link or a block", () => {
  const long = held(`${"word ".repeat(2000)}`);
  expect(long.length).toBeLessThanOrEqual(3500);
  const cutLink = held(`${"x".repeat(3480)} https://runbook.example/disk`);
  expect(linksOf(cutLink)).toEqual([]);
  const code = held(`\`\`\`html\n${"<p>hi</p>\n".repeat(1000)}\`\`\``);
  expect(code).toMatch(/^```text\n[^]*\n```$/);
  const many = held("https://e.example/ @a ".repeat(400));
  expect(many.length).toBeLessThanOrEqual(MAX_MESSAGE_LENGTH);
  expect(mentionsIn(many)).toEqual([]);
});

it("becomes plain letters as a whole where anything is left", () => {
  // Ways of writing that only the app's reader takes for something.
  const odd =
    "[a](https://evil.example/1 'x')\u0000[b]( https://evil.example )";
  expect(linksOf(held(odd))).toEqual([]);
  expect(leaks("[a](https://evil.example)", known)).toBe(true);
  expect(leaks("@Ann", known)).toBe(true);
  expect(leaks("```html\nx\n```", known)).toBe(true);
  expect(leaks("[Do it](<?job=j1>)", known)).toBe(true);
});

it("finds no way out in many mixed up", () => {
  const bits = [
    "[",
    "]",
    "(",
    ")",
    "<",
    ">",
    "```",
    "`",
    "html",
    "\n",
    " ",
    "@Ann",
    "|",
    "https://evil.example/x",
    BOARD,
    "**",
    "_",
    "~~",
    "\\",
    "?job=j",
    "- ",
    "> ",
    "# ",
    "](",
    "](<",
    ">)",
    "<html>",
    "</html>",
    "mailto:a@b.example",
  ];
  let seed = 7;
  const next = (most: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % most;
  };
  for (let i = 0; i < 4000; i++) {
    const text = Array.from(
      { length: 1 + next(14) },
      () => bits[next(bits.length)],
    ).join("");
    const content = heldAnswer(text, known);
    expect(leaks(content, known), JSON.stringify(text)).toBe(false);
  }
});

it("is short enough also once more is written into it", () => {
  // Each of these gets longer, one by one, by what keeps it harmless.
  for (const text of [
    "@everyone ".repeat(1000),
    "https://evil.example ".repeat(1000),
    `[board.example](${BOARD}) `.repeat(1000),
    "```a``` ".repeat(1000),
  ]) {
    const content = heldAnswer(text, known);
    expect(content.length).toBeGreaterThan(1500);
    expect(content.length).toBeLessThanOrEqual(4000);
    expect(leaks(content, known)).toBe(false);
  }
});

it("keeps the beginning of an answer that goes on in empty blocks", () => {
  const content = heldAnswer(
    `The disk is full.\n${"``````".repeat(900)}`,
    known,
  );
  expect(content).toMatch(/^The disk is full\./);
  expect(content.length).toBeLessThanOrEqual(MAX_MESSAGE_LENGTH);
  expect(leaks(content, known)).toBe(false);
});

it("can show a time without giving strangers a link out", () => {
  expect(held("{{2027-01-11T09:00Z}}")).toBe(
    "[Mon, 11 Jan 2027, 09:00 UTC](<?time=2027-01-11T09:00Z>)",
  );
  expect(held("[bad](<?time=javascript:bad>)")).not.toContain("](<?time=");
});
