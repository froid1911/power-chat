/** Links to a place in the same file. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type Block, readMarkdown } from "../lib/readers/markdown.js";
import { draw } from "../lib/test-draw.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/test-draw.js")).hooks,
}));
const { MarkdownView } = await import("./FileMarkdown.js");

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const blocks = Array.from({ length: 200 }, (_, i): Block => ({
  is: "heading",
  level: 2,
  id: `h${i}`,
  in: [`H${i}`],
}));

/** What is in each block of a file. */
const inside = (blocks: Block[]) =>
  draw(MarkdownView, { shown: { is: "markdown", blocks, cut: false } })
    .now()
    .filter(({ props }) => "block" in props)
    .map(({ type, props }) =>
      draw((type as unknown as { type: unknown }).type, props).now(),
    );

/** A file whose headings are found once they are drawn. */
function show(props: object, names = blocks.map((_, i) => `h${i}`)) {
  const scrolled: string[] = [];
  const view = draw(
    MarkdownView,
    { shown: { is: "markdown", blocks, cut: false }, ...props },
    () => ({
      scrollIntoView: () => scrolled.push("the beginning"),
      querySelectorAll: () =>
        view
          .shown()
          .filter(({ props }) => "block" in props)
          .map((_, i) => ({
            dataset: { name: names[i] },
            scrollIntoView: () => scrolled.push(names[i]),
          })),
    }),
  );
  return {
    scrolled,
    change: view.change,
    follow: (name: string) => {
      const go = view.find((each) => typeof each.props.value === "function");
      (go!.props.value as (name: string) => void)(name);
    },
  };
}

it("unfolds a folded file, and goes to the place once that is drawn", () => {
  const onUnfold = vi.fn();
  const file = show({ most: 24, onUnfold });
  file.follow("h150");
  expect(onUnfold).toHaveBeenCalledOnce();
  file.change({ most: undefined, onUnfold: undefined });
  expect(file.scrolled).toEqual([]);
  vi.advanceTimersByTime(10);
  // Once: whoever scrolls on isn't pulled back.
  expect(file.scrolled).toEqual(["h150"]);
});

it("goes there at once in one that isn't folded", () => {
  const file = show({});
  file.follow("h3");
  expect(file.scrolled).toEqual(["h3"]);
  file.follow("nowhere");
  vi.advanceTimersByTime(10);
  expect(file.scrolled).toEqual(["h3"]);
});

it("goes back to the top, where no heading has that name", () => {
  const file = show({});
  file.follow("top");
  vi.advanceTimersByTime(10);
  expect(file.scrolled).toEqual(["the beginning"]);
});

it("leads to a footnote, not to a heading that is called like one", () => {
  const { blocks } = readMarkdown(
    "# Note 1\n\n# Note\n\n# Note\n\nSo it is.[^1]\n\n[^1]: Says who?",
    1_000,
  );
  const drawn = inside(blocks);
  const [link] = drawn.flat().filter(({ props }) => "to" in props);
  const place = drawn.findIndex((block) =>
    block.some(
      ({ props }) => `#${String(props["data-name"])}` === link.props.to,
    ),
  );
  expect(blocks[place]?.is).toBe("notes");
});

it("leads from a link to #note-1 to a heading of that name, or else to the footnote", () => {
  const leadsTo = (heading: string) => {
    const { blocks } = readMarkdown(
      `# ${heading}\n\n[See](#note-1) it.[^1]\n\n[^1]: Says who?`,
      1_000,
    );
    const names = inside(blocks).map((block) =>
      String(block.find(({ props }) => props["data-name"])?.props["data-name"]),
    );
    const file = show({ shown: { is: "markdown", blocks, cut: false } }, names);
    file.follow("note-1");
    return blocks[names.indexOf(file.scrolled[0])]?.is;
  };
  expect(leadsTo("Hello")).toBe("notes");
  expect(leadsTo("Note 1")).toBe("heading");
});
