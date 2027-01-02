import { readdirSync, readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { renderMessage } from "./format.js";

const COMPONENTS = new URL("../components/", import.meta.url);

/**
 * In a deployed Connect, a package's styles rank below Connect's own
 * utilities: its plain `hidden` or `flex` beats our `group-hover:flex` or
 * `md:hidden`, whatever the selector. So a class that switches a style for a
 * screen size or on hover must be important (a trailing `!`). Built into
 * Connect, as in Vetra, the app looks right without it.
 */
it("marks every style that switches another one as important", () => {
  const switches =
    /(?<![\w-])(?:(?:max-)?md:|group-[\w-]+(?:\/\w+)?:|last:|(?:hover|focus|focus-visible):(?=opacity-|grayscale))[^\s"'`]+/g;
  const weak = readdirSync(COMPONENTS)
    .filter((file) => file.endsWith(".tsx"))
    .flatMap((file) =>
      [
        ...readFileSync(new URL(file, COMPONENTS), "utf-8").matchAll(switches),
      ].flatMap(([name]) => (name.endsWith("!") ? [] : [`${file}: ${name}`])),
    );
  expect(weak).toEqual([]);
});

it("joins no letters inside files, which Chromium takes minutes for", () => {
  const css = readFileSync(new URL("../files.css", COMPONENTS), "utf-8");
  expect(css).toMatch(
    /\[data-file-inside\] \{\s*font-variant-ligatures: none;/,
  );
});

const STYLE = readFileSync(new URL("../../../style.css", COMPONENTS), "utf-8");

it("has no empty space around a message that begins or ends with a heading", () => {
  const css = STYLE.replace(/\s+/g, " ");
  // These weigh more than the rule that gives a heading its space.
  expect(css).toContain(
    ':is(.pc-md[data-starts], .pc-md[data-starts] blockquote:first-child) > [role="heading"]:first-child { margin-top: 0; }',
  );
  expect(css).toContain(
    ':is(.pc-md[data-ends], .pc-md[data-ends] blockquote:last-child) > [role="heading"]:last-child { margin-bottom: 0; }',
  );
});

it("keeps the space of a heading that follows a block of code", () => {
  // Any other one keeps it, though it is the first in its part.
  const css = STYLE.replace(/\s+/g, " ");
  const at = (rule: string) => css.indexOf(` .pc-md ${rule} {`);
  expect(at("> :first-child")).toBeGreaterThan(0);
  expect(at('[role="heading"]')).toBeGreaterThan(at("> :first-child"));
  expect(at('[role="heading"]')).toBeGreaterThan(at("> :last-child"));

  const edges = (content: string) =>
    [
      ...renderToStaticMarkup(renderMessage(content)).matchAll(
        /<div class="pc-md"([^>]*)>/g,
      ),
    ].map(([, has]) => has.trim());
  const [starts, ends] = ['data-starts="true"', 'data-ends="true"'];
  expect(edges("# A\n\ntext")).toEqual([`${starts} ${ends}`]);
  expect(edges("> # A\n> text")).toEqual([`${starts} ${ends}`]);
  expect(edges("# A\n```\ncode\n```\n## B\n```\ncode\n```\n## C")).toEqual([
    starts,
    "",
    ends,
  ]);
  expect(edges("text\n```\ncode\n```\n## B\n\ntext")).toEqual([ends]);
  expect(edges("## B\n\ntext\n```\ncode\n```")).toEqual([starts]);
});

it("keeps each screen's heading sharp on an iPhone, and changes it nowhere else", () => {
  const plain = readdirSync(COMPONENTS)
    // A file opens in a box of its own, which is fixed.
    .filter((file) => file.endsWith(".tsx") && file !== "FileDialog.tsx")
    .flatMap((file) =>
      [
        ...readFileSync(new URL(file, COMPONENTS), "utf-8").matchAll(
          /<header className="([^"]*)"/g,
        ),
      ].flatMap(([, name]) =>
        name.split(" ").includes("pc-head") ? [] : [`${file}: ${name}`],
      ),
    );
  expect(plain).toEqual([]);

  const rules = STYLE.replace(/\s+/g, " ").split(".pc-head {");
  expect(rules).toHaveLength(2);
  expect(rules[0]).toMatch(/@supports \(-webkit-touch-callout: none\) \{ $/);
});

it("leaves room for a phone's own line in the colour of each screen", () => {
  // On .pc-root it is a strip of another colour under the message field.
  expect(STYLE).not.toMatch(/\.pc-root \{\s*padding-bottom/);
  for (const [file, times] of [
    ["ChatView.tsx", 1],
    ["Returning.tsx", 1],
    ["BotTaskRoom.tsx", 1],
    ["VoiceStage.tsx", 2],
  ] as const)
    expect(
      readFileSync(new URL(file, COMPONENTS), "utf-8").split('"pc-low '),
    ).toHaveLength(times + 1);
});

it("ends endless animations for those who asked for less motion", () => {
  const [, rules] =
    /\.pc-root \*::after \{([^}]*animation-duration: 1ms[^}]*)\}/.exec(STYLE) ??
    [];
  expect(rules).toContain("animation-iteration-count: 1 !important;");
});

it("has no margin and no fixed line numbers in a message only, not in the large view", () => {
  const css = readFileSync(new URL("../files.css", COMPONENTS), "utf-8");
  const rules = [...css.matchAll(/([^{}]*)\{([^{}]*)\}/g)].filter(
    ([, , body]) =>
      body.includes("--pc-edge: 0px") || body.includes("position: static"),
  );
  // In a message the text stands right in the box, and large in a part that zooms.
  expect(rules).toHaveLength(2);
  for (const [, selector] of rules)
    expect(selector).toContain("[data-file-inside] > .pc-code");
});

it("frames the name of a picture in a Markdown file, and not its icon", () => {
  const css = readFileSync(new URL("../files.css", COMPONENTS), "utf-8");
  expect(css).not.toMatch(/\.pc-doc-picture > \*/);
  expect(css).toContain(".pc-doc-picture > a,");
});
