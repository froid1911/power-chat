import { afterEach, expect, it, vi } from "vitest";
import { drawsItself } from "./code-block.js";
import {
  groupsIn,
  hasParts,
  PARTS,
  readyGroups,
  readyTables,
} from "./page-parts.js";
import { isDark, themeFor, toTake } from "./page-theme.js";

afterEach(() => vi.unstubAllGlobals());

/** Reads any page as one that has these tables, and else is as it was written. */
function readsPages(tables: { set: object }[] = []) {
  const read: string[] = [];
  vi.stubGlobal(
    "DOMParser",
    class {
      parseFromString = (html: string) => {
        read.push(html);
        return {
          querySelector: () => null,
          querySelectorAll: () => tables,
          documentElement: {
            get outerHTML() {
              return (
                html.replace(/^<!doctype[^>]*>/i, "") +
                tables.map((one) => JSON.stringify(one)).join("")
              );
            },
          },
        };
      };
    },
  );
  return read;
}

const OURS = `<main class="pc-page"><h2>Hi</h2></main>`;

it("gives its parts to a page that asks for them, and to no other", () => {
  for (const page of [
    OURS,
    "<main class=pc-page><p>",
    `<!doctype html><title>x</title>\n<main id="a" class='wide pc-page'>`,
    `<main class="pc-page"><svg fill="red"/></main>`,
  ]) {
    expect(hasParts(page), page).toBe(true);
    expect(themeFor(page), page).toContain(PARTS);
    // It is a page, though it has no styles of its own.
    expect(drawsItself(page), page).toBe(true);
    expect(isDark(page), page).toBe(true);
  }
  for (const page of [
    `<main class="page"><p style="color:red">`,
    `<main class="pc-page-2">`,
    `<main class="my-pc-page">`,
    `<div class="pc-page">`,
    `<main title="class=pc-page">`,
    `<p>pc-page</p>`,
    `<style>.pc-page{color:var(--card)}</style>`,
  ]) {
    expect(hasParts(page), page).toBe(false);
    expect(themeFor(page), page).not.toContain(PARTS);
  }
});

it("asks nothing from outside in its looks", () => {
  expect(PARTS).not.toMatch(/url\(|@import|image-set|https?:|<script/i);
  expect(PARTS.match(/<\/?style>/g)).toEqual(["<style>", "</style>"]);
});

it("takes its looks along in a file, on white paper too", async () => {
  const read = readsPages();
  const taken = async (html: string, name = "a.html") =>
    (await toTake(new Blob([html], { type: "text/html" }), name)).text();
  const file = await taken(`<!DOCTYPE html>${OURS}`);
  expect(file).toMatch(/^<!doctype html><meta charset="utf-8">/);
  expect(file.match(/<!doctype/gi)).toHaveLength(1);
  expect(file).toContain(PARTS);
  expect(file).toContain("color-scheme:light;--background:#ffffff");
  expect(file.endsWith(OURS)).toBe(true);
  // Read as the chat reads it: the doctype decides where a table belongs.
  expect(read).toEqual([`<!DOCTYPE html>${OURS}`]);
  // One that is too heavy to be read keeps its code, and has one doctype too.
  const heavy = `${OURS}${"<b>".repeat(500)}${"<p>".repeat(500)}`;
  const kept = await taken(`<!DOCTYPE html>${heavy}`);
  expect(kept.endsWith(heavy)).toBe(true);
  expect(kept.match(/<!doctype/gi)).toHaveLength(1);
  expect(read).toHaveLength(1);
  // All others are handed out as they are.
  expect(await taken("<p style='color:red'>x")).toBe("<p style='color:red'>x");
  expect(await taken(OURS, "a.txt")).toBe(OURS);
});

it("can be read on white paper, also where one part lies on another", async () => {
  readsPages();
  const file = await (await toTake(new Blob([OURS]), "a.html")).text();
  const paper = /color-scheme:light;([^}]*)/.exec(file)![1];
  const of = (name: string) => {
    const hex = new RegExp(`--${name}:#(\\w{6})`).exec(paper)?.[1] ?? "3a3150";
    return parseInt(hex.slice(2, 4), 16);
  };
  for (const ground of ["background", "card", "muted", "secondary"])
    expect(of(ground) - of("foreground"), ground).toBeGreaterThan(150);
  expect(of("secondary") - of("secondary-foreground")).toBeGreaterThan(150);
});

/** As much of a table as the rule asks. */
function rawTable(...lines: string[][]) {
  const made = () => {
    const set: Record<string, string> = {};
    return {
      set,
      setAttribute: (name: string, to: string) => void (set[name] = to),
    };
  };
  const rows = lines.map((cells, at) => ({
    ...made(),
    cells: cells.map((textContent) => ({
      ...made(),
      textContent,
      localName: at === 0 ? "th" : "td",
    })),
  }));
  return { ...made(), rows };
}
function table(...lines: string[][]) {
  const it = rawTable(...lines);
  readyTables({ querySelectorAll: () => [it] } as unknown as ParentNode);
  return it;
}

it("takes its tables along as they are in the chat", async () => {
  const wide = rawTable(["Who", "a", "b", "c"], ["Ann", "51 %", "x", "y"]);
  readsPages([wide]);
  const file = await toTake(new Blob([OURS]), "a.html");
  expect(await file.text()).toContain(
    '"set":{"data-num":"","role":"cell","data-label":"a"}',
  );
  expect(wide.set).toEqual({ "data-wide": "", role: "table" });
});

it("knows amounts, which stand to the right, from days and words", () => {
  const { rows } = table(
    ["Who", "a", "b", "c", "d", "e"],
    ["Ann", "EUR 1,190.00", "€84,000", "51 %", "2026-12-29", "3 h of work"],
    ["Bo", "USD 9,200 [2]", "–", "45 EUR", "2026-12-30", "7"],
  );
  for (const { cells } of rows)
    expect(cells.map(({ set }) => "data-num" in set)).toEqual([
      ...[false, true, true, true, false, false],
    ]);
});

it("names the cells of a table that is too wide for a phone", () => {
  const { set, rows } = table(
    ["Deal", " Next\n step ", "Owner", "Due"],
    ["Orbital", "Call", "Mara", "Monday"],
  );
  expect(set).toEqual({ "data-wide": "", role: "table" });
  expect(rows[0].set).toEqual({ "data-head": "", role: "row" });
  expect(rows[0].cells[1].set).toEqual({ role: "columnheader" });
  expect(rows[1].cells[1].set).toEqual({
    "data-label": "Next step",
    role: "cell",
  });
  // A small one fits, and one with joined cells would get wrong names.
  expect(table(["A", "B"], ["x", "y"]).set).toEqual({});
  expect(table(["A", "B", "C", "D"], ["x", "y"]).set).toEqual({});
});

/** `h3`, `p:120` for its letters, `p.warn` for one with a class. */
const pieces = (...those: string[]) =>
  those.map((one) => {
    const [name, letters = "40"] = one.split(":");
    const [tag, className] = name.split(".");
    return { tag, letters: Number(letters), isPlain: !className };
  });

it("finds the groups of a page that is only headings and lists", () => {
  const page = pieces("h2", "p", "h3", "p", "ul", "h3", "ul", "aside.warn");
  expect(groupsIn(page)).toEqual({
    lead: 2,
    groups: [
      [2, 5],
      [5, 7],
    ],
  });
  // Without a title, and with a lead that is a text by itself.
  expect(groupsIn(pieces("h3", "p", "h3", "p"))?.lead).toBe(0);
  expect(groupsIn(pieces("h2", "p:900", "h3", "p", "h3", "p"))).toEqual({
    lead: 0,
    groups: [
      [2, 4],
      [4, 6],
    ],
  });
});

it("leaves a page alone that has parts of its own or much to say", () => {
  for (const those of [
    ["h2", "p", "div.cards", "h3", "ul", "h3", "ul"],
    ["h2", "h3", "ul", "h3", "table"],
    ["header", "h3", "ul", "h3", "ul"],
    ["h2", "h3", "ul.yes", "h3", "ul.no"],
    ["h2", "h3", "ul:700", "h3", "ul"],
    ["h2", "h3", "h3", "ul"],
    ["h2", "h3", "ul"],
    ["h2", ...Array<string[]>(7).fill(["h3", "p"]).flat()],
    ["p"],
    [],
  ])
    expect(groupsIn(pieces(...those)), those.join()).toBeNull();
});

/** As much of a page as moving its parts asks: `h3 One`, or loose words. */
type Leaf = {
  nodeType: number;
  textContent: string;
  localName?: string;
  classList?: object;
  before: (box: Box) => void;
};
type Box = { name: string; className: string; childNodes: (Leaf | Box)[] };
function mainOf(...those: string[]) {
  const take = (one: Leaf | Box) => {
    for (const box of [main, ...made])
      box.childNodes = box.childNodes.filter((other) => other !== one);
  };
  const place = (one: Leaf | Box) => (box: Box) => {
    const { childNodes } = main;
    main.childNodes = childNodes.toSpliced(childNodes.indexOf(one), 0, box);
  };
  const made: Box[] = [];
  const main = {
    ...{ name: "main", className: "" },
    childNodes: [] as (Leaf | Box)[],
    get children(): (Leaf | Box)[] {
      return this.childNodes.filter((one) => "localName" in one);
    },
  };
  main.childNodes = those.map((text) => {
    const [, localName, said] = /^(?:(h\d|p|ul|b) )?([^]*)$/.exec(text)!;
    const leaf: Leaf = {
      ...{ nodeType: localName ? 1 : 3, textContent: said },
      ...(localName && { localName, classList: [] }),
      before: (box) => place(leaf)(box),
    };
    return leaf;
  });
  readyGroups({
    querySelector: () => main,
    querySelectorAll: () => [],
    createElement(name: string) {
      const box: Box & Record<string, unknown> = {
        ...{ name, className: "", childNodes: [] },
        before: (other: Box) => place(box)(other),
        append(...parts: (Leaf | Box)[]) {
          parts.forEach(take);
          box.childNodes.push(...parts);
        },
      };
      made.push(box);
      return box;
    },
  } as unknown as Document);
  const write = (one: Leaf | Box): string =>
    "name" in one
      ? `${one.className || one.name}(${one.childNodes.map(write).join(", ")})`
      : one.textContent.trim();
  return main.childNodes.map(write).filter(Boolean).join(", ");
}

it("keeps words that stand right in the page under their heading", () => {
  expect(mainOf("h2 Hi", "p Lead", "h3 One", "ul a", "h3 Two", "p b")).toBe(
    "header(Hi, Lead), cards(article(One, a), article(Two, b))",
  );
  expect(
    mainOf("h2 Hi", "\n", "Lead", "h3 One", "loose", "h3 Two", "p b", "more"),
  ).toBe("header(Hi, Lead), cards(article(One, loose), article(Two, b, more))");
  expect(mainOf("h3 One", "ul a", "loose", "h3 Two", "p b")).toBe(
    "cards(article(One, a, loose), article(Two, b))",
  );
  // Before the first heading and after the last card they stand well already.
  expect(mainOf("Intro", "h3 One", "p a", "h3 Two", "p b")).toBe(
    "Intro, cards(article(One, a), article(Two, b))",
  );
  expect(mainOf("Intro", "h2 Hi", "h3 One", "p a", "h3 Two", "p b")).toBe(
    "Intro, header(Hi), cards(article(One, a), article(Two, b))",
  );
  const long = "word ".repeat(100).trim();
  expect(mainOf("h3 One", "p a", "h3 Two", "p b", long)).toBe(
    `cards(article(One, a), article(Two, b)), ${long}`,
  );
  // Words with a bold one among them are one sentence, and stay it.
  expect(mainOf("h3 One", "so", "b very", "good", "h3 Two", "p b")).toBe(
    "One, so, very, good, Two, b",
  );
});
