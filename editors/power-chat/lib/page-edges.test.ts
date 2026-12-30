import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";
import { fitEdges } from "./page-edges.js";
import { themeFor } from "./page-theme.js";

/** As much of a browser as the rule asks: boxes with styles, one in another. */
const INITIAL = {
  backgroundColor: "rgba(0, 0, 0, 0)",
  backgroundImage: "none",
  boxShadow: "none",
  borderLeftWidth: "0px",
  borderRightWidth: "0px",
  borderTopWidth: "0px",
  borderBottomWidth: "0px",
  paddingLeft: "0px",
  paddingRight: "0px",
  paddingTop: "0px",
  marginLeft: "0px",
  marginRight: "0px",
  maxWidth: "none",
  display: "block",
  position: "static",
  float: "none",
  flexDirection: "row",
  color: "rgb(238, 234, 246)",
};
type Look = Partial<typeof INITIAL>;
type Box = {
  nodeType: 1;
  localName: string;
  look: typeof INITIAL;
  /** What the rule changed. */
  set: Record<string, string>;
  children: Box[];
  [others: string]: unknown;
};
const camel = (name: string) =>
  name.replace(/-(.)/g, (_, letter: string) => letter.toUpperCase());

function box(name: string, look: Look, ...inside: Array<Box | string>): Box {
  const set: Record<string, string> = {};
  return {
    nodeType: 1,
    localName: name,
    look: { ...INITIAL, ...look },
    set,
    style: { setProperty: (key: string, to: string) => void (set[key] = to) },
    children: inside.filter((one) => typeof one !== "string"),
    childNodes: inside.map((one) =>
      typeof one === "string" ? { nodeType: 3, textContent: one } : one,
    ),
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
  };
}

function fit(body: Box, root = box("html", {}, body)): Box {
  let run = () => {};
  const document = {
    ...{ documentElement: root, body, currentScript: null },
    addEventListener: (_: string, then: () => void) => (run = then),
  };
  const getComputedStyle = (of: Box) => ({
    ...of.look,
    ...Object.fromEntries(
      Object.entries(of.set).map(([name, value]) => [camel(name), value]),
    ),
  });
  // As the frame gets it: a text, with nothing around it.
  runInNewContext(`(${fitEdges.toString()})()`, { document, getComputedStyle });
  run();
  return root;
}

const CHAT = "rgb(40, 34, 58)";
const CARD = "rgb(33, 28, 46)";
const padded = { paddingLeft: "20px", paddingRight: "20px" };
const lined = {
  ...{ borderLeftWidth: "1px", borderRightWidth: "1px" },
  ...{ borderTopWidth: "1px", borderBottomWidth: "1px" },
};
const words = () => box("p", {}, "Words");
const FIXED = { position: "fixed" };

it("knows the chat's own colours", () => {
  const hex = (rgb: string) =>
    `#${rgb
      .match(/\d+/g)!
      .map((n) => Number(n).toString(16).padStart(2, "0"))
      .join("")}`;
  const theme = themeFor("<p style='color:var(--card)'>");
  expect(theme).toContain(`--background:${hex(CHAT)}`);
  expect(theme).toContain(`--card:${hex(CARD)}`);
  for (const colour of [CHAT, CARD])
    expect(fitEdges.toString()).toContain(colour);
});

it("takes what a page on the chat keeps free around itself", () => {
  const wrap = box("div", { ...padded, maxWidth: "900px" }, words(), words());
  const body = box("body", { ...padded, backgroundColor: CHAT }, wrap);
  const root = fit(body);
  expect(root.set.background).toBe("transparent");
  for (const { set } of [body, wrap])
    expect(set).toMatchObject({
      padding: "0",
      margin: "0",
      "max-width": "none",
    });
});

it("takes away a card or a line around everything", () => {
  for (const look of [{ ...lined, backgroundColor: CARD }, lined]) {
    const card = box("div", { ...look, ...padded }, words(), words());
    fit(box("body", {}, card));
    expect(card.set).toMatchObject({
      ...{ border: "0", padding: "0", background: "transparent" },
    });
  }
});

it("leaves a card alone that isn't around everything, or that says something", () => {
  const one = box("div", { ...lined, ...padded, backgroundColor: CARD }, "39");
  const two = box("div", { ...lined, ...padded }, "24");
  fit(box("body", {}, words(), one, two));
  for (const { set } of [one, two]) {
    expect(set.border).toBeUndefined();
    expect(set["padding-left"]).toBeUndefined();
  }
  const warning = box(
    "div",
    { ...padded, backgroundColor: "rgb(61, 48, 52)" },
    words(),
  );
  const quote = box("div", { ...padded, borderLeftWidth: "4px" }, words());
  for (const said of [warning, quote]) {
    fit(box("body", {}, said));
    expect(said.set.padding).toBeUndefined();
    expect(said.set["max-width"]).toBe("none");
  }
});

it("keeps the padding of a page with a background of its own", () => {
  const wrap = box("div", { maxWidth: "900px" }, words(), words());
  const body = box(
    "body",
    { ...padded, backgroundColor: "rgb(9, 9, 9)" },
    wrap,
  );
  const root = fit(body);
  expect(root.set.background).toBeUndefined();
  expect(body.set.padding).toBeUndefined();
  expect(wrap.set["max-width"]).toBe("none");
});

it("lets no word stick to the edge that only a width kept away from it", () => {
  const body = (look: Look) =>
    box(
      "body",
      { backgroundColor: "rgb(9, 9, 9)" },
      box("div", { maxWidth: "900px", ...look }, words(), words()),
    );
  const bare = body({});
  fit(bare);
  expect(bare.set["padding-left"]).toBe("16px");
  const own = body(padded);
  fit(own);
  expect(own.set["padding-left"]).toBeUndefined();
});

it("puts dark words without a background on white paper", () => {
  const body = box("body", { ...padded, color: "rgb(34, 34, 34)" }, words());
  expect(fit(body).set.background).toBe("#fff");
  expect(body.set.padding).toBeUndefined();
});

it("takes the padding of parts below each other, but no indent", () => {
  const head = box("header", { ...padded, borderBottomWidth: "1px" }, "Head");
  const main = box("main", { ...padded, maxWidth: "800px" }, "Main");
  const child = box("div", { paddingLeft: "24px" }, "Child");
  fit(box("body", {}, head, main, child));
  for (const { set } of [head, main]) expect(set["padding-left"]).toBe("0");
  expect(main.set["max-width"]).toBe("none");
  expect(child.set["padding-left"]).toBeUndefined();
});

it("puts in the middle what can't fill the width", () => {
  const svg = box("svg", { display: "inline" });
  fit(box("body", {}, svg));
  expect(svg.set).toMatchObject({ display: "block", "margin-left": "auto" });
});

it("leaves a bar as long as it is, and widens what only had room around it", () => {
  const part = (width: string, look: Look, ...inside: string[]) => {
    const made = box("div", look, ...inside);
    Object.assign(made.style as object, { width });
    fit(box("body", {}, "Won", made));
    return made.set;
  };
  const colour = { backgroundColor: "rgb(140, 120, 240)" };
  expect(part("", colour)).not.toHaveProperty("width");
  expect(part("51%", colour, "51 %")).not.toHaveProperty("width");
  expect(part("90%", {}, "Words")).toHaveProperty("width", "auto");
  expect(part("100%", colour, "Words")).toHaveProperty("width", "auto");
});

it("tells light words from dark ones however a browser writes the colour", () => {
  const ground = (color: string) =>
    fit(box("body", { color }, words())).set.background;
  for (const pale of [
    "oklch(0.93 0.02 300)",
    "oklab(0.884884 0.0450105 0.0251871)",
    "lab(93 1 -4)",
    "color(srgb 0.9 0.9 0.9)",
    "rgba(238, 234, 246, 0.9)",
  ])
    expect(ground(pale), pale).toBe("transparent");
  for (const dark of [
    "oklch(0.3 0.02 300)",
    "oklch(none 0 0)",
    "lch(30 5 300)",
    "color(srgb 0 0 0 / 0.6)",
    "rgb(34, 34, 34)",
  ])
    expect(ground(dark), dark).toBe("#fff");
});

it("leaves its height to a box that only holds what is placed by hand", () => {
  const part = () => box("div", { position: "absolute" }, "Here");
  const stage = box("div", { position: "relative" }, part(), part());
  fit(box("body", {}, stage));
  // One is as high as its padding makes it, another has a least height.
  expect(stage.set).not.toHaveProperty("min-height");
  expect(stage.set).not.toHaveProperty("padding");
  // Words hold a box open, whatever is placed behind them.
  const page = box("div", { position: "relative" }, part(), words());
  fit(box("body", {}, page));
  expect(page.set).toMatchObject({ "min-height": "0", padding: "0" });
  // These parts go by the page, not by the box: a height as of a whole window
  // would only be empty.
  const body = box("body", {}, part());
  fit(body);
  const over = box("div", { position: "relative" }, box("div", FIXED, "Here"));
  fit(box("body", {}, over));
  for (const { set } of [body, over])
    expect(set).toMatchObject({ "min-height": "0", padding: "0" });
});
