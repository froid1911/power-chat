import { expect, it } from "vitest";
import { iconsFor, PAGE_ICONS } from "./page-icons.js";
import { themeFor } from "./page-theme.js";

it("gives a page the icons that it names, and no others", () => {
  const looks = iconsFor(`<i class="icon clock"></i><i class='icon mail'></i>`);
  expect(looks).toContain(".icon.clock{");
  expect(looks).toContain(".icon.mail{");
  expect(looks).not.toContain(".icon.key{");
  expect(iconsFor("<p>icon clock</p>")).toBe("");
  expect(iconsFor(`<ul class="yes"><li>a</ul>`)).toMatch(/^<style>\.yes\{/);
  // A name that there isn't still gets a sign.
  expect(iconsFor(`<i class="icon unicorn"></i>`)).toContain("<style>.icon{");
});

it("draws them all from the page itself", () => {
  const all = iconsFor(`<i class="icon ${PAGE_ICONS.join(" ")}">`);
  for (const name of PAGE_ICONS) expect(all).toContain(`.icon.${name}{`);
  const addresses = [...all.matchAll(/url\("([^"]*)"\)/g)].map(([, to]) => to);
  expect(addresses.length).toBe(PAGE_ICONS.length + 1);
  for (const address of addresses) {
    expect(address).toMatch(/^data:image\/svg\+xml,%3Csvg[^"'()<>\s]*/);
    expect(decodeURIComponent(address)).toMatch(
      /<(?:path|circle|rect) .*<\/svg>$/,
    );
  }
  expect(all.match(/<\/?style>/g)).toEqual(["<style>", "</style>"]);
});

it("comes only with pages that have our parts", () => {
  const icon = `<i class="icon clock"></i>`;
  expect(themeFor(`<main class="pc-page">${icon}</main>`)).toContain(
    ".icon.clock{",
  );
  expect(themeFor(`<main class="mine">${icon}</main>`)).not.toContain(".icon");
});
