import { describe, expect, it } from "vitest";
import { mentions } from "../../editors/power-chat/lib/mentions.js";
import { plainText } from "../../editors/power-chat/lib/message-text.js";
import { asMessage, harmless } from "./webhook-mentions.js";

const people = [
  { name: "Frank" },
  { name: "Ann Lee", former: ["Annika"] },
  { name: "🦊" },
];
const Z = "\u200b";

describe("a text that must not notify anyone", () => {
  it("has something behind each @ that would, and nowhere else", () => {
    for (const [text, made] of [
      ["@everyone look", `@${Z}everyone look`],
      ["@here, @Frank and @annika!", `@${Z}here, @${Z}Frank and @${Z}annika!`],
      // The app takes the beginning of a name for it too.
      ["@fra", `@${Z}fra`],
      ["@AnnLee @Ann", `@${Z}AnnLee @${Z}Ann`],
      ["**@everyone** _@Frank_", `**@${Z}everyone** _@${Z}Frank_`],
      [
        "[x](https://a.example) (@Frank)",
        `[x](https://a.example) (@${Z}Frank)`,
      ],
    ]) {
      expect(harmless(text, people)).toBe(made);
      expect(mentions(made, "Frank")).toBe(false);
      expect(plainText(made).replaceAll(Z, "")).toBe(plainText(text));
    }
  });

  it("stays as it is where nobody would be notified", () => {
    for (const text of [
      "ann@example.com and mail@everyone.example",
      "`@everyone` and\n```\n@Frank\n```",
      "https://social.example/@Frank",
      "@octocat @types/node @f @",
      "nobody",
    ]) {
      expect(harmless(text, people)).toBe(text);
    }
  });

  it("leaves nobody mentioned, whatever stands around it", () => {
    const parts = [
      "@",
      "everyone",
      "Frank",
      "*",
      "_",
      "`",
      "~~",
      "[",
      "](https://a.b)",
      " ",
      "\n",
      ".",
      "-",
      "a",
      "```",
      "<",
      ">",
      "\\",
      "q0q",
    ];
    let seed = 11;
    const next = () => (seed = (seed * 16807) % 2147483647);
    for (let i = 0; i < 3000; i++) {
      const text = Array.from(
        { length: 1 + (next() % 14) },
        () => parts[next() % parts.length],
      ).join("");
      const made = harmless(text, people);
      expect([text, mentions(made, "Frank")]).toEqual([text, false]);
      expect(made.replaceAll(Z, "")).toBe(text);
    }
  });

  it("fits into a message, also when cutting it leaves a name", () => {
    const full = "@everyone ".repeat(1000);
    expect(asMessage(full, people, true)).toHaveLength(4000);
    const made = asMessage(full, people, false);
    expect(made.length).toBeLessThanOrEqual(4000);
    expect(mentions(made, "Frank")).toBe(false);
    // "@Frankfurt" is nobody, until only "@Frank…" is left of it.
    const cutName = `${"x".repeat(3992)} @Frankfurt and more`;
    expect(asMessage(cutName, people, true)).toMatch(/ @Frank…$/);
    expect(mentions(asMessage(cutName, people, false), "Frank")).toBe(false);
  });

  it("is made so quickly", () => {
    const start = performance.now();
    const many = Array.from({ length: 2000 }, (_, i) => ({ name: `P ${i}` }));
    asMessage("@P1 @everyone ".repeat(300), many, false);
    asMessage("@".repeat(4000), many, false);
    asMessage("_@a*".repeat(1000), many, false);
    asMessage(
      Array.from({ length: 700 }, (_, i) => `@x${i}`).join(" "),
      many,
      false,
    );
    expect(performance.now() - start).toBeLessThan(3000);
  });
});
