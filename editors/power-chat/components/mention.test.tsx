/** How an @name looks in a message, drawn without a browser. */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { MeansSomeone, renderMessage } from "../lib/format.js";
import { whomNamesMean } from "../lib/mentions.js";
import {
  candidatesFor,
  EVERYONE,
  HERE,
  MentionSuggestions,
} from "./MentionSuggestions.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  useSyncExternalStore: (_watch: unknown, now: () => unknown) => now(),
}));

const draw = (text: string) =>
  renderToStaticMarkup(
    <MeansSomeone value={whomNamesMean(["Ada", "Tom Reed"])}>
      {renderMessage(text, { name: "Ada" })}
    </MeansSomeone>,
  );
const CHIP = '<span class="pc-mention-chip">';
const OTHER = '<span class="font-medium text-[#ffd08a]">';

describe("an @name in a message", () => {
  it("is marked for you, and in color for others here", () => {
    expect(draw("hi @Ada")).toContain(`hi ${CHIP}@Ada</span>`);
    expect(draw("hi @TomReed")).toContain(`hi ${OTHER}@TomReed</span>`);
    expect(draw("hi @everyone")).toContain(`${CHIP}@everyone</span>`);
    expect(draw("hi @here")).toContain(`${CHIP}@here</span>`);
    // Also for who isn't a member, such as someone looking at a public chat.
    const said = (
      <MeansSomeone value={whomNamesMean([])}>
        {renderMessage("hi @here")}
      </MeansSomeone>
    );
    expect(renderToStaticMarkup(said)).toContain(`${OTHER}@here</span>`);
  });

  it("is only words when it means nobody here", () => {
    expect(draw("hi @nobody!")).toBe("<span>hi @nobody!</span>");
    expect(draw("@powerhousedao/issueyard 1.0.13 is out")).toBe(
      "<span>@powerhousedao/issueyard 1.0.13 is out</span>",
    );
    expect(draw("npm i @here/pkg")).toBe("<span>npm i @here/pkg</span>");
    expect(draw("`@here`")).not.toMatch(/pc-mention-chip|ffd08a/);
    expect(draw("**@nobody**")).toContain("<strong>@nobody</strong>");
  });
});

describe("@everyone and @here in the suggestions", () => {
  const members = [
    { id: "0x1", name: "Theresa", avatarColor: null },
    { id: "0x2", name: "Heremias", avatarColor: null },
  ];
  const offered = (query: string) =>
    candidatesFor(`@${query}`, { start: 0, query }, members, [], []);
  const ids = (query: string) => offered(query).map(({ id }) => id);

  it("come after the members, each for the beginning of its word", () => {
    expect(ids("")).toEqual(["0x2", "0x1", EVERYONE.id, HERE.id]);
    expect(ids("her")).toEqual(["0x2", "0x1", HERE.id]);
    expect(ids("ev")).toEqual([EVERYONE.id]);
    expect(ids("heret")).toEqual([]);
  });
  it("come first when written out, so that Enter takes them", () => {
    expect(ids("here")).toEqual([HERE.id, "0x2", "0x1"]);
    expect(ids("Everyone")).toEqual([EVERYONE.id]);
  });
  it("are not offered to who may not use them", () => {
    const at = { start: 0, query: "" };
    const all = candidatesFor("@", at, members, [], [], false);
    expect(all.map(({ id }) => id)).toEqual(["0x2", "0x1"]);
  });
  it("are only words from who may not use them", () => {
    const drawn = renderToStaticMarkup(
      <>
        {renderMessage("hi @everyone, @Ada", {
          name: "Ada",
          all: false,
        })}
      </>,
    );
    expect(drawn).toContain("hi @everyone, <span");
  });
  it("say whom they reach", () => {
    const html = renderToStaticMarkup(
      <MentionSuggestions
        query=""
        items={[EVERYONE, HERE]}
        selected={0}
        onHover={() => undefined}
        onChoose={() => undefined}
      />,
    );
    expect(html).toContain("Everyone who can see this channel");
    expect(html).toContain("Same as @everyone, online or not");
  });
});

it("has the letters in bold that were typed, also after an İ", () => {
  const bold = (name: string, query: string) =>
    /font-bold text-\[var\(--pc-text\)\]">([^<]*)</.exec(
      renderToStaticMarkup(
        <MentionSuggestions
          query={query}
          items={[{ id: "0x1", name, avatarColor: null }]}
          selected={0}
          onHover={() => undefined}
          onChoose={() => undefined}
        />,
      ),
    )?.[1];
  expect(bold("Ada Lee", "lE")).toBe("Le");
  expect(bold("İpek Ana", "ana")).toBe("Ana");
  expect(bold("İpek Ana", "i")).toBe("İ");
  expect(bold("Ada Lee", "x")).toBeUndefined();
});
