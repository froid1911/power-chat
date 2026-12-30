import { describe, expect, it } from "vitest";
import {
  beginningOf,
  footnotesAfter,
  type Block,
  hasCode,
  type Inline,
  readMarkdown,
  wordsOf,
} from "./markdown.js";

const read = (text: string) => readMarkdown(text, 1_000_000).blocks;
const line = (text: string): Inline[] => {
  const [first] = read(text);
  return first.is === "text" || first.is === "heading" ? first.in : [];
};
/** Everything in a tree that could lead somewhere. */
const linksIn = (tree: unknown): string[] => {
  const found: string[] = [];
  JSON.stringify(tree, (key, value: unknown) => {
    if ((key === "to" || key === "own") && typeof value === "string")
      found.push(value);
    return value;
  });
  return found;
};

describe("Markdown", () => {
  it("reads headings, and names them as GitHub does", () => {
    const blocks = read("# Why *this* works!\n\n## Über uns\n\n## Über uns");
    expect(blocks).toMatchObject([
      { is: "heading", level: 1, id: "why-this-works" },
      { is: "heading", level: 2, id: "über-uns" },
      { is: "heading", level: 2, id: "über-uns-1" },
    ]);
  });

  it("reads what a line is made of", () => {
    expect(line("a **b *c*** ~~d~~ `e <f>`  \ng")).toEqual([
      "a ",
      { is: "b", in: ["b ", { is: "i", in: ["c"] }] },
      " ",
      { is: "s", in: ["d"] },
      " ",
      { is: "code", in: ["e <f>"] },
      { is: "br" },
      "g",
    ]);
    expect(line("AT&amp;T &copy; \\*no\\* &unknown; `&amp;`")).toEqual([
      "AT&T © *no* &unknown; ",
      { is: "code", in: ["&amp;"] },
    ]);
  });

  it("reads links, also bare ones and ones defined below", () => {
    const text =
      "[a](https://a.b/?x=1&amp;y=2) https://c.d [e][1] [f](#why)\n\n[1]: https://e.f";
    expect(linksIn(read(text))).toEqual([
      "https://a.b/?x=1&y=2",
      "https://c.d/",
      "https://e.f/",
      "#why",
    ]);
  });

  it("reads lists with tasks", () => {
    const [list] = read("3. one\n4. two\n   - [x] done\n   - [ ] open");
    expect(list).toMatchObject({ is: "list", start: 3 });
    const [, two] = (list as Extract<Block, { is: "list" }>).items;
    expect(two.in[1]).toMatchObject({
      is: "list",
      start: null,
      items: [
        { done: true, in: [{ is: "text", in: ["done"] }] },
        { done: false, in: [{ is: "text", in: ["open"] }] },
      ],
    });
  });

  it("reads tables with their sides", () => {
    const [table] = read("| a | b |\n|:-:|--:|\n| 1 \\| 2 | **3** |");
    expect(table).toEqual({
      is: "table",
      align: ["center", "right"],
      head: [["a"], ["b"]],
      rows: [[["1 | 2"], [{ is: "b", in: ["3"] }]]],
      more: false,
    });
  });

  it("reads code with its language", () => {
    const { blocks } = readMarkdown(
      "```ts title=x\nlet a\n```",
      1e6,
      (code, language) => [["keyword", `${language}:${code}`]],
    );
    expect(blocks).toEqual([
      { is: "code", language: "ts", pieces: [["keyword", "ts:let a"]] },
    ]);
  });

  it("knows GitHub's notes, footnotes, and settings at the start", () => {
    const blocks = read(
      "---\ntitle: Plan\n---\n\n> [!WARNING]\n> Mind *this*\n\nSee[^1].\n\n[^1]: The **source**\n    goes on.",
    );
    expect(blocks).toMatchObject([
      { is: "code", language: "yaml", pieces: ["title: Plan"] },
      { is: "quote", tone: "warning", in: [{ is: "text" }] },
      { is: "text", in: ["See", { is: "note", label: "1" }, "."] },
      { is: "notes", notes: [{ label: "1", in: [{ is: "text" }] }] },
    ]);
    const [, quote] = blocks as [Block, Extract<Block, { is: "quote" }>];
    expect(wordsOf((quote.in[0] as { in: Inline[] }).in)).toBe("Mind this");
    // A line at the start isn't settings.
    expect(read("---\n\nText\n\n---").map((b) => b.is)).toEqual([
      "line",
      "text",
      "line",
    ]);
  });

  it("raises only the mark of a footnote that the text has", () => {
    expect(line("Use [^a-z] and [^Note].\n\n[^note]: Yes")).toEqual([
      "Use [^a-z] and ",
      { is: "note", label: "Note" },
      ".",
    ]);
    // Another file's footnotes aren't this one's.
    expect(line("See [^note]")).toEqual(["See [^note]"]);
    // Also a mark in a footnote, of one that is defined below it.
    expect(read("a[^1]\n\n[^1]: b[^2]\n\n[^2]: c").at(-1)).toMatchObject({
      notes: [{ in: [{ in: ["b", { is: "note", label: "2" }] }] }, {}],
    });
  });

  it("knows a footnote that is defined after the beginning", () => {
    // Also where the beginning ends in a block of code, or in the name itself.
    const start = "See[^Name].\n\n```\n";
    for (const note of ["[^name]: d", "[^name]:\n    d", "  [^name]: d"])
      for (const length of [start.length + 4, start.length + 14]) {
        const text = `${start}code\n\`\`\`\n\n${note}`;
        const names = footnotesAfter(text, length);
        const { blocks } = readMarkdown(
          ...([beginningOf(text, length), 1_000, undefined, names] as const),
        );
        expect(blocks[0], `${note} ${length}`).toMatchObject({
          in: ["See", { is: "note", label: "Name" }, "."],
        });
      }
    expect([...footnotesAfter("a[^x]\n\nb[^y]: c", 3)]).toEqual([]);
  });

  it("knows a footnote that is moved in a little", () => {
    const text = "See[^1] and[^2].\n\n  [^1]: One\n    goes on\n  [^2]: Two";
    expect(read(text)).toEqual([
      {
        is: "text",
        in: [
          ...["See", { is: "note", label: "1" }],
          ...[" and", { is: "note", label: "2" }, "."],
        ],
      },
      {
        is: "notes",
        notes: [
          { label: "1", in: [{ is: "text", in: ["One\ngoes on"] }] },
          { label: "2", in: [{ is: "text", in: ["Two"] }] },
        ],
      },
    ]);
    // Also right below a paragraph. Further in, it is code.
    expect(read("a[^1]\n   [^1]: b").at(-1)).toMatchObject({ is: "notes" });
    expect(line("a[^1]\n\n    [^1]: b")).toEqual(["a[^1]"]);
  });

  it("begins a note of GitHub with its words, also after two spaces", () => {
    for (const mark of ["[!NOTE]", "[!NOTE] ", "[!NOTE]  "])
      expect(read(`> ${mark}\n> Mind *this*  \n> too`)).toEqual([
        {
          is: "quote",
          tone: "note",
          in: [
            {
              is: "text",
              in: ["Mind ", { is: "i", in: ["this"] }, { is: "br" }, "too"],
            },
          ],
        },
      ]);
  });

  it("takes only the first mark from a note of GitHub", () => {
    expect(read("> [!NOTE]\n> [!TIP] is for hints")).toEqual([
      {
        is: "quote",
        tone: "note",
        in: [{ is: "text", in: ["[!TIP] is for hints"] }],
      },
    ]);
  });

  it("finds code that needs colours, wherever it stands", () => {
    for (const text of [
      "```ts\na\n```",
      "- a\n  - b\n\n    ```ts\n    c\n    ```",
      "- ```ts\n  a\n  ```",
      "12. ~~~ ts\n    a\n    ~~~",
      "> ```ts\n> a\n> ```",
      "> - a\n>\n>   ```ts\n>   b\n>   ```",
      "---\na: b\n---",
    ])
      expect(hasCode(text), text).toBe(true);
    for (const text of ["```\na\n```", "- a ```ts``` b", "-```ts", "a"])
      expect(hasCode(text), text).toBe(false);
    const start = performance.now();
    for (const piece of [" ", "- ", "> ", "1. ", "\t", "-", "1", "- \n"])
      hasCode(piece.repeat(400_000 / piece.length));
    expect(performance.now() - start).toBeLessThan(1_000);
  });

  it("stops where there is enough, with what is defined further down", () => {
    const text = `[a][x]\n\n${"Some text.\n\n".repeat(500)}[x]: https://a.b`;
    const { blocks, cut } = readMarkdown(text, 1_000);
    expect(cut).toBe(true);
    expect(blocks.length).toBeLessThan(120);
    expect(linksIn(blocks)).toEqual(["https://a.b/"]);
  });
});

describe("HTML in Markdown", () => {
  it("gives its text, and plain things such as bold and links", () => {
    expect(
      line("a <b>b</b> <kbd>Ctrl</kbd><br/>c <a href='https://a.b'>d</a>"),
    ).toEqual([
      "a ",
      { is: "b", in: ["b"] },
      " ",
      { is: "kbd", in: ["Ctrl"] },
      { is: "br" },
      "c ",
      { is: "link", to: "https://a.b/", in: ["d"] },
    ]);
  });

  it("reads the head of a usual README", () => {
    const blocks = read(
      '<p align="center">\n  <img src="https://a.b/logo.png" alt="Logo" width="200">\n</p>\n<h1 align="center">Power &amp; Chat</h1>\n\n<details>\n<summary>More</summary>\n\nHidden **text**\n\n</details>',
    );
    expect(blocks).toMatchObject([
      {
        is: "text",
        align: "center",
        in: [
          {
            is: "picture",
            name: "Logo",
            to: "https://a.b/logo.png",
            own: null,
          },
        ],
      },
      { is: "heading", level: 1, align: "center", in: ["Power & Chat"] },
      { is: "text", in: [{ is: "b", in: ["More"] }] },
      { is: "text" },
    ]);
  });

  it("reads a table", () => {
    const [table] = read(
      "<table><tr><th>a</th><th></th></tr><tr><td>1</td><td><b>2</b></td></tr></table>",
    );
    expect(table).toMatchObject({
      is: "table",
      head: [["a"], []],
      rows: [[["1"], [{ is: "b", in: ["2"] }]]],
    });
  });
});

describe("a cell of a table in HTML", () => {
  const rowOf = (cells: string): Inline[][] => {
    const [table] = read(`<table><tr>${cells}</tr></table>`);
    return table.is === "table" ? table.head : [];
  };
  const br = { is: "br" };

  it("stays one cell, whatever its text stands in", () => {
    for (const cell of [
      "<p>a</p>",
      "\n  <div>\n    <div>a</div>\n  </div>\n",
      "<h3>a</h3>",
      "<span>a</span>",
      "<p>a",
    ])
      expect(rowOf(`<td>${cell}</td><td>b</td>`), cell).toEqual([["a"], ["b"]]);
    expect(rowOf("<td><p></p></td><td><div>b</div></td>")).toEqual([[], ["b"]]);
    expect(rowOf("<td><p>a<td><p>b")).toEqual([["a"], ["b"]]);
  });

  it("keeps its lines, and links around them", () => {
    expect(rowOf("<td><p>a</p>\n<p>b</p>c <i>d</i></td><td>e</td>")).toEqual([
      ["a", br, "b", br, "c ", { is: "i", in: ["d"] }],
      ["e"],
    ]);
    expect(
      rowOf("<td>a<ul>\n<li>b</li>\n<li><p>c</p></li>\n</ul></td>"),
    ).toEqual([["a", br, "•\u00a0b", br, "•\u00a0c"]]);
    expect(rowOf("<td><li></li><li>b</li><p>c</p></td>")).toEqual([
      ["•\u00a0", br, "•\u00a0b", br, "c"],
    ]);
    expect(
      rowOf('<td><a href="https://a.b"><h1>a</h1></a></td><td>b</td>'),
    ).toEqual([[{ is: "link", to: "https://a.b/", in: ["a"] }], ["b"]]);
  });

  it("begins a line at every kind of block", () => {
    for (const tag of [
      ...["aside", "main", "nav", "form", "fieldset", "legend", "search"],
      ...["hgroup", "dialog", "menu", "section", "blockquote"],
    ])
      expect(
        rowOf(`<td><${tag}>a</${tag}><${tag}>b</${tag}></td><td>c</td>`),
        tag,
      ).toEqual([["a", br, "b"], ["c"]]);
  });

  it("keeps its code, with the lines as they are", () => {
    expect(rowOf("<td><pre>x</pre></td><td>b</td>")).toEqual([
      [{ is: "code", in: ["x"] }],
      ["b"],
    ]);
    expect(
      rowOf(
        "<td>a<pre><code>\nif (a &lt; b) {\n  c\n}\n</code></pre>d</td><td>b</td>",
      ),
    ).toEqual([
      ["a", br, { is: "code", in: ["if (a < b) {\n  c\n}"] }, br, "d"],
      ["b"],
    ]);
    expect(rowOf("<td><pre></pre></td><td>b</td>")).toEqual([[], ["b"]]);
    // An empty line ends HTML in Markdown, also within code.
    expect(read("<table><tr><td>a</td><td><pre>x\n\ny")).toMatchObject([
      { is: "table", head: [["a"], [{ is: "code", in: ["x"] }]] },
      { is: "text", in: ["y"] },
    ]);
    // Elsewhere it stays a block of its own.
    expect(read("<pre>\nx\n  y\n</pre>")).toMatchObject([
      { is: "code", pieces: ["x\n  y"] },
    ]);
  });

  it("takes little time with thousands of lines", () => {
    const start = performance.now();
    for (const piece of ["a<p>", "<b></b><p>", "<li>", "<p> ", "<pre>a</pre>"])
      rowOf(`<td>${piece.repeat(300_000 / piece.length)}</td>`);
    expect(performance.now() - start).toBeLessThan(3_000);
  });
});

describe("hostile Markdown", () => {
  it("runs nothing", () => {
    const blocks = read(
      [
        "<script>alert(1)</script>",
        "<img src=x onerror=alert(1)>",
        "text <img src=x onerror=alert(1)> <svg onload=alert(1)><script>x</script></svg>",
        "[a](javascript:alert(1)) [b](JaVaScRiPt:alert(1)) [c](data:text/html,x)",
        "[d](vbscript:x) [e](file:///etc/passwd) [f](//evil.example) [g](../../x)",
        "<a href='javascript:alert(1)'>h</a> <a href=' java\nscript:alert(1)'>i</a>",
        "[j](&#106;avascript:alert(1)) <javascript:alert(1)>",
        "![k](javascript:alert(1)) ![l](data:text/html;base64,PHN2Zz4=)",
        "<iframe src='https://evil.example'></iframe>",
        "<style>*{display:none}</style>",
      ].join("\n\n"),
    );
    expect(linksIn(blocks)).toEqual([]);
    const all = JSON.stringify(blocks);
    expect(all).not.toMatch(/<script|onerror|<iframe|display:none/);
    // Its words are still there.
    expect(all).toContain('"a b c"');
  });

  it("loads no picture: one from elsewhere is a link, one of its own is shown", () => {
    const own = "data:image/png;base64,iVBORw0KGgo=";
    expect(line(`![A chart](https://a.b/c.png) ![](${own})`)).toEqual([
      { is: "picture", name: "A chart", to: "https://a.b/c.png", own: null },
      " ",
      { is: "picture", name: "Picture", to: null, own },
    ]);
    // A badge leads where its author says; it can't be two links at once.
    expect(line("[![Build](https://a.b/x.svg)](https://a.b/ci)")).toEqual([
      { is: "link", to: "https://a.b/ci", in: ["Build"] },
    ]);
  });

  it("isn't stopped by depth", () => {
    const deep = read(`${"> ".repeat(200)}deep`);
    expect(JSON.stringify(deep)).toContain("deep");
    const list = Array.from({ length: 200 }, (_, i) => `${"  ".repeat(i)}- a`);
    expect(JSON.stringify(read(list.join("\n"))).length).toBeLessThan(90_000);
    expect(JSON.stringify(read("<b>".repeat(5_000))).length).toBeLessThan(
      2_000,
    );
  });

  it("takes little time for nonsense", () => {
    const start = performance.now();
    for (const piece of [
      "<",
      "<a ",
      "<!--",
      "[^",
      "[^a]: ",
      "&#",
      "`",
      "<b x='",
    ])
      read(piece.repeat(100_000 / piece.length));
    expect(performance.now() - start).toBeLessThan(4_000);
  });

  it("takes little time for a long file of short paragraphs", () => {
    const start = performance.now();
    expect(read("ab\n\n".repeat(60_000))).toHaveLength(60_000);
    expect(performance.now() - start).toBeLessThan(1_500);
  });

  it("finds a footnote right below a paragraph, and one far below", () => {
    expect(read("a[^1]\n[^1]: b\n\nc[^2]\n\nd\n\n[^2]: e").at(-1)).toEqual({
      is: "notes",
      notes: [
        { label: "1", in: [{ is: "text", in: ["b"] }] },
        { label: "2", in: [{ is: "text", in: ["e"] }] },
      ],
    });
  });

  it("reads a table in HTML that is never closed", () => {
    expect(read("<table><tr><td>a<td>b<tr><td>c<td>d")).toMatchObject([
      {
        is: "table",
        head: [["a"], ["b"]],
        rows: [[["c"], ["d"]]],
        more: false,
      },
    ]);
  });

  it("reads only so many cells of a table", () => {
    const line = `|${"a|".repeat(40)}\n`;
    const text = `${line}|${"-|".repeat(40)}\n${line.repeat(900)}`;
    const rowsOf = (most: number) => {
      const [table] = readMarkdown(text, most).blocks;
      return table.is === "table" && [table.rows.length, table.more];
    };
    expect(rowsOf(400_000)).toEqual([300, true]);
    expect(rowsOf(40_000)).toEqual([50, true]);
  });

  it("finds the links that a text defines after its beginning", () => {
    const text = `[a][x] ${"b".repeat(50)}\n\n${"c\n".repeat(50)}\n[x]: https://a.b/c "T"\nd`;
    const beginning = beginningOf(text, 60);
    expect(beginning.length).toBeLessThan(100);
    expect(linksIn(read(beginning))).toEqual(["https://a.b/c"]);
  });

  it("draws only so many columns of a table in HTML", () => {
    const [table] = read(
      `<table><tr>${"<td>a</td><td></td>".repeat(500)}</tr></table>`,
    );
    expect(table.is === "table" && table.head.length).toBe(60);
  });
});

describe("Markdown that is short to write and long to draw", () => {
  const pieces = (value: unknown): number =>
    typeof value !== "object" || value === null
      ? 0
      : 1 + Object.values(value).reduce((sum: number, v) => sum + pieces(v), 0);

  it("doesn't fill up a table of thousands of columns", () => {
    const wide = `${"|a".repeat(2000)}|\n${"|-".repeat(2000)}|\n${"|a\n".repeat(22_000)}`;
    const start = performance.now();
    expect(() => readMarkdown(wide, 400_000)).toThrow(RangeError);
    expect(performance.now() - start).toBeLessThan(500);
    // The same in a quote, or in the item of a list.
    for (const [first, other] of [
      ["> ", "> "],
      ["- ", "  "],
    ]) {
      const [head, ...rest] = wide.trim().split("\n");
      const inside = [first + head, ...rest.map((row) => other + row)];
      expect(() => readMarkdown(inside.join("\n"), 400_000)).toThrow(
        RangeError,
      );
    }
  });

  it("still reads a long table, and lines that only look like one", () => {
    const table = `|a|b|c|\n|-|-|-|\n${"|1|2|3|\n".repeat(20_000)}`;
    expect(readMarkdown(table, 400_000).blocks[0]).toMatchObject({
      is: "table",
      more: true,
    });
    expect(
      readMarkdown(`${"- a\n".repeat(50)}\n---\n\n${"word ".repeat(9)}`, 9_000)
        .cut,
    ).toBe(false);
  });

  it("stops in a list, a paragraph or a quote that has no end", () => {
    for (const text of [
      "- a\n".repeat(99_000),
      "a<br>".repeat(80_000),
      "*a* ".repeat(99_000),
      `> ${"*a* ".repeat(99_000)}`,
      `|a|\n|-|\n|${"*a* ".repeat(50_000)}|`,
    ]) {
      const large = readMarkdown(text, 400_000);
      expect(pieces(large.blocks), text.slice(0, 9)).toBeLessThan(160_000);
      const small = readMarkdown(text.slice(0, 80_000), 40_000);
      expect(pieces(small.blocks), text.slice(0, 9)).toBeLessThan(16_000);
    }
    expect(readMarkdown("- a\n".repeat(99_000), 400_000).cut).toBe(true);
  });

  it("leaves nothing out of a long file of usual blocks", () => {
    const text = "Some *words* here.\n\n- one\n- two\n\n".repeat(5_000);
    const { blocks, cut } = readMarkdown(text, 400_000);
    expect(blocks).toHaveLength(10_000);
    expect(cut).toBe(false);
  });
});
