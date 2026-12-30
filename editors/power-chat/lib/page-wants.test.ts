import { expect, it } from "vitest";
import { wantsOf } from "./page-wants.js";

const part = (
  localName: string,
  attributes: Record<string, string> = {},
  textContent = "",
) => ({
  localName,
  textContent,
  attributes: Object.entries(attributes).map(([name, value]) => ({
    name,
    value,
  })),
});
const wants = (...parts: Parameters<typeof part>[]) => {
  const { scripts, internet } = wantsOf(parts.map((each) => part(...each)));
  return `${scripts ? "scripts" : ""} ${internet ? "internet" : ""}`.trim();
};

it("finds what acts", () => {
  expect(wants(["script", {}, "go()"])).toBe("scripts");
  expect(wants(["script", { type: "module" }, "go()"])).toBe("scripts");
  expect(wants(["script", { type: "text/JavaScript" }, "x"])).toBe("scripts");
  expect(wants(["h1", { onclick: "go()" }])).toBe("scripts");
  expect(wants(["a", { href: " javascript:go()" }])).toBe("scripts");
  // Nothing in these does anything.
  expect(wants(["script", {}, " "], ["p", { title: "on" }])).toBe("");
  expect(wants(["script", { type: "application/ld+json" }, "{}"])).toBe("");
});

it("finds what comes from the internet", () => {
  for (const each of [
    ["script", { src: "https://cdn.example/x.js" }],
    ["script", { type: "module" }, 'import x from "https://esm.sh/x"'],
  ] as Parameters<typeof part>[])
    expect(wants(each)).toBe("scripts internet");
  const module = ["script", { type: "module" }, 'import "x"'] as const;
  const map = (to: string) =>
    wants(
      ["script", { type: "importmap" }, `{"imports": {"x": "${to}"}}`],
      [...module],
    );
  expect(map("https://esm.sh/x")).toBe("scripts internet");
  expect(map("data:text/javascript,1")).toBe("scripts");
  for (const each of [
    ["img", { src: "//site.example/p.png" }],
    ["img", { srcset: "p.png 1x, https://site.example/p.png 2x" }],
    ["source", { srcset: "p.png 480w,//site.example/p.png 800w" }],
    ["link", { rel: "stylesheet", href: "https://fonts.example/css" }],
    ["style", {}, "@import 'https://site.example/a.css';"],
    ["style", {}, "@font-face{src: url( https://site.example/f.woff2)}"],
    ["div", { style: "background:url('https://site.example/b.png')" }],
  ] as Parameters<typeof part>[])
    expect(wants(each), each[0]).toBe("internet");
  // A link loads nothing, a frame never does, and the rest is in the file.
  expect(
    wants(
      ["a", { href: "https://site.example/" }],
      ["link", { rel: "canonical", href: "https://site.example/" }],
      ["iframe", { src: "https://site.example/" }],
      ["img", { src: "data:image/png;base64,AA" }],
      ["img", { src: "photo.png" }],
      ["img", { srcset: "p.png 1x, data:image/png;base64,//AA 2x" }],
      ["style", {}, "a{background:url(#b)}"],
    ),
  ).toBe("");
});

it("counts paths where the page says what they start from", () => {
  const base = part("base", { href: "https://site.example/" });
  const picture = (src: string) => wantsOf([base, part("img", { src })]);
  expect(picture("photo.png")).toMatchObject({ internet: true, base: true });
  expect(picture("data:image/png;base64,AA").internet).toBe(false);
  const map = (to: string, ...before: ReturnType<typeof part>[]) =>
    wantsOf([
      ...before,
      part(
        "script",
        { type: "importmap" },
        `{"imports": {"x": "${to}"}, "integrity": {"./x.js": "sha384-AA"}}`,
      ),
    ]).internet;
  for (const to of ["./x.js", "../x.js", "/x.js"]) {
    expect(map(to, base), to).toBe(true);
    expect(map(to), to).toBe(false);
  }
  expect(map("data:text/javascript,1", base)).toBe(false);
  expect(wantsOf([part("base", { target: "_blank" })]).base).toBe(false);
  // Such a path would lead to the server that the page runs on.
  for (const href of ["/", "./", ""]) {
    const own = part("base", { href });
    expect(wantsOf([own]).base, href).toBe(false);
    expect(wantsOf([own, base]).base, href).toBe(false);
  }
});
