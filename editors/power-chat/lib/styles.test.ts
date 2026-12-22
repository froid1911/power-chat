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
