import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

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
  // All three weigh the same, so the last one counts.
  const at = (rule: string) => STYLE.indexOf(`  .pc-md ${rule} {`);
  const heading = at('[role="heading"]');
  expect(heading).toBeGreaterThan(0);
  expect(at("> :first-child")).toBeGreaterThan(heading);
  expect(at("> :last-child")).toBeGreaterThan(heading);
  expect(at(".pc-sources")).toBeGreaterThan(at("> :first-child"));
});

it("ends endless animations for those who asked for less motion", () => {
  const [, rules] =
    /\.pc-root \*::after \{([^}]*animation-duration: 1ms[^}]*)\}/.exec(STYLE) ??
    [];
  expect(rules).toContain("animation-iteration-count: 1 !important;");
});
