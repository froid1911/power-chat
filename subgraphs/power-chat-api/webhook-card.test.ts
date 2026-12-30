import { expect, it } from "vitest";
import { MAX_MESSAGE_LENGTH } from "../../document-models/message-bucket/v1/modules/messages.js";
import { readDelivery } from "./webhook-formats.js";
import { asMessage } from "./webhook-mentions.js";
import {
  checkedCard,
  webhookCardIn,
  withCardDetails,
} from "../../editors/power-chat/lib/webhook-card.js";
import {
  forCopying,
  mentionsIn,
  plainText,
} from "../../editors/power-chat/lib/message-text.js";
import { noticeText } from "../../editors/power-chat/lib/notice-words.js";
import { linksIn } from "../../editors/power-chat/lib/links-in.js";
import { searchWords } from "../../editors/power-chat/lib/found.js";
import { formatForwardedMessage } from "../../editors/power-chat/lib/forward.js";
import { quoted } from "./messages/quoting.js";
import { short } from "./outgoing-request.js";

const url = "https://example.org/d/issues#/17";
const done = { mark: "Done", icon: "COMPLETED", color: "#0c0" };
const card = {
  line: [{ strong: "Ada" }, " moved ", { link: "IY-17", url }, " to ", done],
  facts: [{ name: "Status", value: [done] }],
  quotes: [{ name: "Comment", text: "Works now." }],
  open: { name: "Open in Issueyard", url },
};
async function read(body: unknown) {
  const result = await readDelivery({
    raw: Buffer.from(JSON.stringify(body)),
    headers: {},
  });
  if (result.is !== "message") throw Error(result.reason);
  return result;
}
it("takes the card with either fallback or alone, keeping the reply format", async () => {
  for (const extra of [{}, { content: "old" }, { text: "old" }]) {
    const result = await read({ card, ...extra });
    expect(result.answers).toBe("content" in extra ? "DISCORD" : "OK");
    expect(result.text.split("\n")[0]).toBe(
      "**Ada** moved [IY-17](<" + url + ">) to Done",
    );
    expect(webhookCardIn(result.text)).toEqual(card);
    expect(linksIn(result.text)).toEqual([]);
  }
  for (const line of [
    null,
    ["  "],
    {},
    [false, { x: "broken" }],
    Array(24).fill("a".repeat(200)),
  ]) {
    expect((await read({ text: "old", card: { line } })).text).toBe("old");
  }
  const { text } = await read({ card });
  expect(webhookCardIn(text.replace("**Ada**", "Someone"))).toBeNull();
  expect(
    webhookCardIn(text.replace("Works now.", "x".repeat(4000))),
  ).toBeNull();
  const tampered = text.replace(
    '"url":"' + url + '"',
    '"url":"javascript:alert(1)"',
  );
  expect(webhookCardIn(tampered)).toBeNull();
  expect(webhookCardIn("Hi\n```power-chat-card\n{\n```")).toBeNull();
});
it("reads a card with a path in its line in every version", async () => {
  const { text } = await read({ card: { line: ["Fix C:\\my_files"] } });
  // As it was always written: another line would show as code there.
  expect(text.split("\n")[0]).toBe("Fix C:\\my\\_files");
  expect(webhookCardIn(text)?.line).toEqual(["Fix C:\\my_files"]);
  expect(plainText(text)).toBe("Fix C:\\my_files");
});
it("only keeps known fields, short values and safe destinations", async () => {
  for (const url of [
    "javascript:alert(1)",
    "https://user:pass@bad.example",
    "https://example.org/" + "x".repeat(2000),
  ]) {
    const { text } = await read({
      card: {
        line: [
          { link: "Hi", url },
          { ...done, icon: "OTHER", color: "red", html: "<script>" },
        ],
        open: { name: "x", url },
      },
    });
    expect(webhookCardIn(text)?.line).toEqual(["Hi", { mark: "Done" }]);
    expect(text).not.toContain(url);
    expect(text).not.toContain("script");
  }
  const fact = { name: "n".repeat(55), value: Array(50).fill("a".repeat(300)) };
  const checked = checkedCard({
    line: Array(50).fill("x"),
    facts: Array(10000).fill(fact),
    quotes: Array(8).fill({ name: "q", text: "t".repeat(600) }),
  })!;
  expect(checked.line).toHaveLength(24);
  expect(checked.facts).toHaveLength(12);
  expect(checked.facts[0].name).toHaveLength(40);
  expect(checked.facts[0].value).toHaveLength(12);
  expect(checked.facts[0].value[0]).toHaveLength(200);
  expect(checked.quotes).toHaveLength(6);
  expect(checked.quotes[0].text).toHaveLength(500);
});
it("drops trailing quotes before facts, never half a block", async () => {
  for (const size of [100, 200]) {
    const facts = Array.from({ length: 12 }, (_, i) => ({
      name: String(i),
      value: ["x".repeat(size), "y".repeat(size)],
    }));
    const { text } = await read({
      card: {
        ...card,
        facts,
        quotes: Array(6).fill({ name: "Q", text: "x".repeat(500) }),
      },
    });
    expect(text.length).toBeLessThanOrEqual(MAX_MESSAGE_LENGTH);
    const kept = webhookCardIn(text)!;
    expect(kept.facts).toEqual(facts.slice(0, kept.facts.length));
    if (size === 100) {
      expect(kept.facts).toHaveLength(12);
      expect(kept.quotes.length).toBeLessThan(6);
    } else {
      expect(kept.facts.length).toBeLessThan(12);
      expect(kept.quotes).toHaveLength(0);
    }
  }
});
it("falls back if silencing mentions would cut through the card", async () => {
  const line = Array(9).fill("@Ada ".repeat(40));
  const { text, fallback } = await read({ text: "old", card: { line } });
  expect(webhookCardIn(text)).not.toBeNull();
  expect(asMessage(text, [{ name: "Ada" }], false, fallback)).toBe("old");
});

it("counts mentions only in the line, even with fences in the words", async () => {
  const { text } = await read({
    card: {
      ...card,
      line: ["@Ada ``` *hi*"],
      facts: [{ name: "@here", value: ["@Ada"] }],
      quotes: [{ name: "Q", text: "` ``` @everyone https://example.org/" }],
    },
  });
  expect(text.split("```")).toHaveLength(3);
  expect(text).toContain("\\u0060");
  expect(linksIn(text)).toEqual([]);
  for (const allowed of [true, false]) {
    const content = asMessage(text, [{ name: "Ada" }], allowed);
    expect(mentionsIn(content)).toEqual(allowed ? ["Ada"] : []);
    expect(webhookCardIn(content)?.quotes[0].text).toContain("``` @everyone");
  }
});
it("keeps literal Markdown in quotes away from notification formatting", async () => {
  const { text } = await read({
    card: {
      ...card,
      quotes: [{ name: "Note", text: "[news](<?drive=x&document=y>)" }],
    },
  });
  expect(noticeText(text, false)).toBe("Ada moved IY-17 to Done");
  expect(quoted(text)).toBe("Ada moved IY-17 to Done");
});
it("uses the sentence for previews and includes details for readers and matching searches", async () => {
  const { text } = await read({ card });
  const line = "Ada moved IY-17 to Done";
  for (const shown of [
    noticeText(text, false),
    plainText(text),
    quoted(text),
    searchWords(text, ["Ada"]),
  ])
    expect(shown).toBe(line);
  expect(searchWords(text, ["Works"])).toBe("Comment: Works now.");
  const forward = formatForwardedMessage({
    message: { content: text },
    authorName: "Issues",
    when: "Today",
    sourceLink: null,
    note: "",
  });
  expect(forward).toContain("IY-17");
  expect(forward).not.toMatch(/power-chat-card|Works/);
  for (const shown of [forCopying(text), short(text), withCardDetails(text)])
    expect(shown).toBe(line + "\nStatus: Done\nComment: Works now.");
});

it("notifies nobody by a name, a title or a status", async () => {
  const { text } = await read({
    card: {
      line: [
        { strong: "Gone @Ada" },
        " by @Bob, ",
        { link: "Ask @Ada", url },
        " ",
        { mark: "@here" },
      ],
    },
  });
  expect(mentionsIn(asMessage(text, [], true))).toEqual(["Bob"]);
  expect(plainText(text)).toBe("Gone @Ada by @Bob, Ask @Ada @here");
});

it("names labels that stand side by side one after the other", async () => {
  const labels = [{ mark: "bug" }, { mark: "phone" }];
  const { text } = await read({
    card: { line: ["Hi"], facts: [{ name: "Labels", value: labels }] },
  });
  expect(withCardDetails(text)).toBe("Hi\nLabels: bug, phone");
});

it("keeps the planned time in quotes, notifications, search, copying and outgoing replies", () => {
  const words = "Mon, 11 Jan 2027, 10:00 (Berlin)";
  const text =
    "Out [" + words + "](<?time=2027-01-11T09:00Z&zone=Europe%2FBerlin>)";
  for (const shown of [
    quoted(text),
    noticeText(text, false),
    searchWords(text, []),
    plainText(text),
    forCopying(text),
    short(text),
  ])
    expect(shown).toBe("Out " + words);
});
