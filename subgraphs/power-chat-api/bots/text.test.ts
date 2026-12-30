import { describe, expect, it } from "vitest";
import {
  beginningOf,
  isMereThanks,
  isStop,
  notifyingFew,
  speaksTo,
  asReferences,
  linkedIn,
  withReferences,
} from "./text.js";

const people = [
  { id: "bot:1", name: "Release Bot" },
  { id: "bot:2", name: "Rel" },
  { id: "ann", name: "Ann", former: ["Annie"] },
  { id: "anna", name: "Anna" },
];
const [release, rel] = people;

describe("who is spoken to", () => {
  it.each([
    ["@ReleaseBot hi", true, false],
    ["@releasebot, hi", true, false],
    ["hi @Release", true, false],
    ["@Rel hi", false, true],
    ["@Re hi", false, false],
    ["@everyone", false, false],
    ["ReleaseBot", false, false],
    ["`@ReleaseBot`", false, false],
  ])("%s", (text, first, second) => {
    expect(speaksTo(text, release, people)).toBe(first);
    expect(speaksTo(text, rel, people)).toBe(second);
  });

  it("is a bot whose name ends in a full stop, beside a longer name", () => {
    const ada = { id: "bot:3", name: "Ada L." };
    const both = [ada, { id: "lee", name: "Ada Lee" }];
    expect(speaksTo("@AdaL. hi", ada, both)).toBe(true);
    expect(speaksTo("@Ada hi", ada, both)).toBe(false);
  });

  it("knows a stop and mere thanks", () => {
    for (const text of ["stop", "Stop!", "@Fred stop", "STOP."]) {
      expect(isStop(text)).toBe(true);
    }
    for (const text of ["stop the server", "don't stop", "", "nonstop"]) {
      expect(isStop(text)).toBe(false);
    }
    for (const text of [
      "thanks",
      "Thank you so much!",
      "Many thanks again",
      "👍",
      "ok danke",
    ]) {
      expect(isMereThanks(text)).toBe(true);
    }
    for (const text of [
      "thanks, but why?",
      "ok and now?",
      "hello",
      "",
      "@Fred",
      "?",
      "@Fred ？",
      "؟",
      "again",
      "@Fred for that",
    ]) {
      expect(isMereThanks(text)).toBe(false);
    }
  });
});

describe("mentions", () => {
  it("counts only a name that is one person's, who can read it", () => {
    const readers = people.filter(({ id }) => id !== "anna");
    const made = (text: string) => notifyingFew(text, readers, people);
    expect(made("@Ann hi")).toBe("@Ann hi");
    expect(made("@Anna hi")).toBe("@\u200bAnna hi");
    expect(made("mail ann@example.com")).toBe("mail ann@example.com");
    expect(made("@Nobody hi")).toBe("@Nobody hi");
  });
});

describe("references", () => {
  const cited = (id: string) =>
    id === "m1" ? { to: "?channel=c&message=x", by: "Tom" } : null;
  it.each([
    ["[Tom, Mon](message:m1)", "[Tom, Mon](<?channel=c&message=x>)"],
    ["[Tom](<message:m1>)", "[Tom](<?channel=c&message=x>)"],
    [
      "[Tom, {{2027-01-11T09:00Z time}}](message:m1)",
      "[Tom](<?channel=c&message=x>)",
    ],
    [
      "[Tom, Mon, 11 Jan 2027, 10:00 (Europe/Berlin)](message:m1)",
      "[Tom, Mon, 11 Jan 2027](<?channel=c&message=x>)",
    ],
    [
      "[Tom, Mon 26 Dec, 03:53](message:m1)",
      "[Tom, Mon 26 Dec](<?channel=c&message=x>)",
    ],
    // The id says nothing to those who read it.
    [
      "It is done [m1](message:m1).",
      "It is done [Tom](<?channel=c&message=x>).",
    ],
    ["[M1](message:m2)", ""],
    ["[m1 screws](message:m1)", "[m1 screws](<?channel=c&message=x>)"],
    ["[Tom](message:m2) said", "Tom said"],
    ["[Tom](message:)", "Tom"],
    ["He said so (message:m1, message:m2).", "He said so."],
    ["[Tom](?dm=x&message=y)", "Tom"],
    // One that it copied from an answer of its own, to a message that it read.
    [
      "[Tom, Mon, 03:53](<?channel=c&message=m1>)",
      "[Tom, Mon](<?channel=c&message=x>)",
    ],
    [
      "[a page](https://example.com/?q=1)",
      "[a page](https://example.com/?q=1)",
    ],
    // A page elsewhere, whose address has a channel as well.
    [
      "[Downloads](https://example.com/get?channel=stable)",
      "[Downloads](https://example.com/get?channel=stable)",
    ],
    [
      "[Plan](https://docs.example/document/d/abc/edit?channel=x)",
      "[Plan](https://docs.example/document/d/abc/edit?channel=x)",
    ],
    ["[Tom](https://chat.example/d/chat/doc?channel=c&message=y)", "Tom"],
    ["[general](https://chat.example/d/chat/?channel=c)", "general"],
    [
      "[general](https://chat.example/d/chat?channel=(c)&x=(1)) so",
      "general so",
    ],
    ["[general](https://chat.example/d/chat?channel=(c) so", "general so"],
    ["[general](https://chat.example/d/chat?channel=c)", "general"],
    ["[Tom](https://chat.example/d/chat?channel=c&message=y)", "Tom"],
    [
      "[Tom](https://x.example/?channel=c&message=m1)",
      "[Tom](<?channel=c&message=x>)",
    ],
  ])("%s", (text, made) => {
    expect(withReferences(text, cited)).toBe(made);
  });

  it("isn't slowed down by many times behind an open bracket", () => {
    const line = "[" + "{{2027-01-07T11:30Z}} ".repeat(400);
    const from = performance.now();
    expect(withReferences(line, () => null)).toBe(line);
    expect(performance.now() - from).toBeLessThan(500);
  });

  it("isn't slowed down by many brackets in an address", () => {
    const line = `[a](https://x.example/?channel=${"(b)(".repeat(1000)}`;
    const from = performance.now();
    expect(withReferences(line, () => null)).toBe(line);
    expect(performance.now() - from).toBeLessThan(500);
  });

  it("reads links as it writes them", () => {
    const known = (id: string) => (id === "x" ? "m7" : undefined);
    const text =
      "[Tom](<?channel=c&message=x>), see https://chat.example/d/chat?channel=c&message=x and [Ann](<?channel=c&message=z>), https://example.com/?message=q";
    expect(linkedIn(text)).toEqual(["x", "z", "x", "q"]);
    expect(asReferences(text, known)).toBe(
      "[Tom](message:m7), see message:m7 and [Ann](<?channel=c&message=z>), https://example.com/?message=q",
    );
  });
});

it("cuts a long text at a paragraph, and closes its code", () => {
  const text = `${"a".repeat(1200)}\n\n${"b".repeat(5000)}`;
  expect(beginningOf(text)).toBe("a".repeat(1200));
  const code = `Look:\n\`\`\`\n${"x\n".repeat(3000)}`;
  expect(beginningOf(code).split("```").length % 2).toBe(1);
});

it("links to messages in a page in the way of a page", () => {
  const cited = (id: string) =>
    id === "m1"
      ? { to: "https://x.io/?channel=c&message=1", by: "A & B" }
      : null;
  const block = (inside: string) =>
    `Look [Ann](message:m1)\n\`\`\`html\n${inside}\n\`\`\``;
  const link = `<a href="https://x.io/?channel=c&message=1">`;
  for (const [written, shown] of [
    ["<p>So [Ann, Monday](message:m1)</p>", `<p>So ${link}Ann, Monday</a></p>`],
    [`<p><a class="x" href="message:m1">Ann</a></p>`, `<p>${link}Ann</a></p>`],
    [`<a href='message:m1'>m1</a>`, `${link}A &#38; B</a>`],
    // One that there isn't is only its words.
    [`<a href="message:m9">Bo</a> [Cy](message:m8)`, "Bo Cy"],
    [`<a href="https://y.io">y</a>`, `<a href="https://y.io">y</a>`],
  ])
    expect(withReferences(block(written), cited)).toBe(
      block(shown).replace(
        "[Ann](message:m1)",
        "[Ann](<https://x.io/?channel=c&message=1>)",
      ),
    );
});
