/** Where a bot's answer comes from, as it is drawn in a message. */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { renderMessage } from "../lib/format.js";
import { SourceDoor } from "../lib/open-source.js";
import { AskAlone, MyQuestion } from "../lib/private-question.js";

const here = vi.hoisted(() => ({ drives: ["d1"] }));
vi.mock("@powerhousedao/reactor-browser", async (real) => ({
  ...(await real<object>()),
  useDrives: () => here.drives.map((id) => ({ header: { id } })),
  useLinkProps: ({ driveSlug, nodeSlug }: Record<string, string>) => ({
    href: `/d/${driveSlug}${nodeSlug ? `/${nodeSlug}` : ""}`,
  }),
}));

const ANSWER = `Three times [1](<?drive=d1&document=n1>), or four [2](<?drive=d1&document=n2>).

**From Team vault**
1. [Orvane & "three"](<?drive=d1&document=n1&kind=bai/knowledge-note>)
2. [Why four](<?drive=d1&document=n2&kind=bai/tension>)`;

const door = {
  open: () => undefined,
  driveUrl: (id: string) => `https://sb.example/d/${id}`,
};
const draw = (content: string, inChat = true) =>
  renderToStaticMarkup(
    inChat ? (
      <SourceDoor value={door}>{renderMessage(content)}</SourceDoor>
    ) : (
      <>{renderMessage(content)}</>
    ),
  );

describe("an answer with sources", () => {
  it("has numbers that say what they stand for", () => {
    const html = draw(ANSWER);
    expect(html).toContain(
      'aria-label="Source 1: Orvane &amp; &quot;three&quot;"',
    );
    expect(html).toContain('aria-label="Source 2: Why four"');
    // It stays on the line of the word before it.
    expect(html).toContain("times\u00a0<a");
    expect(html).not.toContain("target=");
  });

  it("finds bare numbers in its list, and leaves others as they are", () => {
    const bare = ANSWER.replace(/ \[(\d)\]\(<\?[^>]+>\)/g, " [$1]");
    expect(bare).toContain("Three times [1], or four [2].");
    expect(draw(bare)).toBe(draw(ANSWER));
    const html = draw(bare.replace("four [2]", "four[7] `[2]`"));
    expect(html).toContain("or four[7] ");
    expect(html).toContain("[2]</code>");
    // Where its numbers are links, one that isn't is only a number.
    expect(draw(ANSWER.replace("or four", "RFC [2] or four"))).toContain(
      "RFC [2] or four",
    );
    // Without a list a number is only a number.
    expect(draw("See [1].")).not.toContain("pc-source");
  });

  it("lists them by app, with their kind in words", () => {
    const html = draw(ANSWER);
    expect(html).toContain('aria-label="From Team vault"');
    expect(html).toMatch(/Why four<.*Contradiction/);
    expect(html).toContain('href="/d/d1/n1"');
    expect(html).not.toContain("driveUrl");
    expect(html).not.toContain("**");
  });

  it("brings the drive along into a new tab, where it is missing", () => {
    here.drives = [];
    expect(draw(ANSWER)).toContain(
      'href="/d/d1/n1?driveUrl=https%3A%2F%2Fsb.example%2Fd%2Fd1"',
    );
    here.drives = ["d1"];
  });

  it("leads to the screen of an app that shows its documents itself", () => {
    const grants = ANSWER.replaceAll("bai/tension", "grant-management/call");
    // The number doesn't say what kind it is; the list does.
    const links = draw(grants).split("/d/d1?gm=call&amp;gmCall=n2");
    expect(links).toHaveLength(3);
    here.drives = [];
    expect(draw(grants)).toContain(
      'href="/d/d1?gm=call&amp;gmCall=n2&amp;driveUrl=https%3A%2F%2Fsb.example%2Fd%2Fd1"',
    );
    here.drives = ["d1"];
  });

  it("is only words outside of a chat", () => {
    const html = draw(ANSWER, false);
    expect(html).not.toContain("<a");
    expect(html).toContain("Why four");
  });
});

describe("the offer of a private answer", () => {
  const offer = "Not here.\n\n[Ask me privately](<?ask=bot:1&message=q1>)";
  const shown = (question: { id: string; botId: string } | null, can = true) =>
    renderToStaticMarkup(
      <AskAlone value={can ? () => Promise.resolve() : null}>
        <MyQuestion value={question && { ...question, words: "Hi" }}>
          {renderMessage(offer)}
        </MyQuestion>
      </AskAlone>,
    );
  it("is a button for whoever asked, and nothing for others", () => {
    expect(shown({ id: "q1", botId: "bot:1" })).toMatch(
      /<button[^>]*>Ask me privately<\/button>/,
    );
    for (const html of [
      shown(null),
      shown({ id: "q2", botId: "bot:1" }),
      shown({ id: "q1", botId: "bot:2" }),
      shown({ id: "q1", botId: "bot:1" }, false),
    ]) {
      expect(html).toContain("Not here.");
      expect(html).not.toContain("Ask me privately");
    }
  });
});
