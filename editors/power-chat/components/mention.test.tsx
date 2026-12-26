/** How an @name looks in a message, drawn without a browser. */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MeansSomeone, renderMessage } from "../lib/format.js";
import { whomNamesMean } from "../lib/mentions.js";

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
  });

  it("is only words when it means nobody here", () => {
    expect(draw("hi @nobody!")).toBe("<span>hi @nobody!</span>");
    expect(draw("@powerhousedao/issueyard 1.0.13 is out")).toBe(
      "<span>@powerhousedao/issueyard 1.0.13 is out</span>",
    );
    expect(draw("**@nobody**")).toContain("<strong>@nobody</strong>");
  });
});
