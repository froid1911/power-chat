import { describe, expect, it } from "vitest";
import { linksIn } from "./links-in.js";
import {
  type Block,
  blocksOf,
  forCopying,
  isWholePage,
  type List,
  mentionsIn,
  partsOf,
  type Piece,
  piecesOf,
  plainText,
} from "./message-text.js";

/** A short way to write down what a line was read as. */
const short = (pieces: Piece[]): string =>
  pieces
    .map((piece) => {
      if (typeof piece === "string") return piece;
      if (piece.is === "code") return `[code ${piece.text}]`;
      if (piece.is === "mention") return `[@ ${piece.text}]`;
      if (piece.is === "link")
        return `[link ${piece.to}${piece.in ? ` as ${short(piece.in)}` : ""}${piece.quiet ? " quiet" : ""}]`;
      return `[${piece.is} ${short(piece.in)}]`;
    })
    .join("");
const line = (text: string) => short(piecesOf(text));

/** Blocks as an outline, with what is in them further in. */
const outline = (blocks: Block[], deep = ""): string[] =>
  blocks.flatMap((block): string[] => {
    switch (block.is) {
      case "text":
        return [`${deep}text ${JSON.stringify(block.text)}`];
      case "heading":
        return [`${deep}h${block.level} ${block.text}`];
      case "sources":
        return [
          `${deep}sources ${block.title}`,
          ...block.items.map(
            ({ number, title, to }) => `${deep}  ${number} ${title} ${to}`,
          ),
        ];
      case "job":
      case "change":
      case "offer":
        return [`${deep}${block.is} ${block.label} ${block.to}`];
      case "line":
        return [`${deep}line`];
      case "quote":
        return [`${deep}quote`, ...outline(block.in, `${deep}  `)];
      case "table":
        return [
          `${deep}table ${block.align.map((a) => a ?? "-").join(" ")}`,
          ...[block.head, ...block.rows].map(
            (row) => `${deep}  ${JSON.stringify(row)}`,
          ),
        ];
      case "list":
        return block.items.flatMap(({ number, done, text, in: inside }) => [
          `${deep}${number ?? "-"}${done === null ? "" : done ? " [x]" : " [ ]"} ${JSON.stringify(text)}`,
          ...outline(inside, `${deep}  `),
        ]);
    }
  });
const read = (...lines: string[]) => outline(blocksOf(lines.join("\n")));

describe("a line of a message", () => {
  it("reads marks, also in one another", () => {
    expect(line("a **b** c *d* ~~e~~ `f`")).toBe(
      "a [b b] c [i d] [s e] [code f]",
    );
    expect(line("**bold *it* and `code`**")).toBe(
      "[b bold [i it] and [code code]]",
    );
    expect(line("*it **bold** it*")).toBe("[i it [b bold] it]");
    expect(line("*it **bold***, **bold *it***")).toBe(
      "[i it [b bold]], [b bold [i it]]",
    );
    expect(line("*a *b*, **a **b**")).toBe("*a [i b], **a [b b]");
    expect(line("***both***")).toBe("[b [i both]]");
    expect(line("__bold__ and _it_")).toBe("[b bold] and [i it]");
    expect(line("_a_, _b_.")).toBe("[i a], [i b].");
    expect(line("**@ann** https://a.io/x_y_z.")).toBe(
      "[b [@ @ann]] [link https://a.io/x_y_z].",
    );
    expect(line("``a`b`` and `` `c` ``")).toBe("[code a`b] and [code `c`]");
  });

  it("leaves alone what only looks like marks", () => {
    for (const text of [
      ...["snake_case_name", "my_var and your_var", "__init__.py", "2 * 3 * 4"],
      ...["only *.ts and *.js files", "a ** b ** c", "**a ** b", "a ** b** c"],
      ...["a ** b", "/_next/static/_app", "5 < 6 > 4", "~ about", "_", "**"],
      ...["f(x)[0](y)", "[ ] open", "[a] (b)", "C:\\Users\\*.txt and *.md"],
      ...["ann@example.com", "Ann.Lee_x+chat@mail.example.org."],
      ...["@powerhousedao/issueyard 1.0.13", "npm i @a/b @x.y-z/q_r@^1.2"],
      ...["\\\\server\\share\\_old_", "¯\\_(ツ)_/¯", "a\\b"],
    ])
      expect(line(text), text).toBe(text);
  });

  it("takes a backslash for what it says", () => {
    expect(line("\\*not it\\*, my\\_var, \\[x\\]")).toBe(
      "*not it*, my_var, [x]",
    );
  });

  it("gives links their names, and says where a lying one leads", () => {
    expect(line("see [the **docs**](https://a.io/b_(c)) now")).toBe(
      "see [link https://a.io/b_(c) as the [b docs]] now",
    );
    expect(line('[a](https://a.io "Title") [b](<https://b.io>)')).toBe(
      "[link https://a.io as a] [link https://b.io as b quiet]",
    );
    expect(line("![chart](https://a.io/c.png)")).toBe(
      "[link https://a.io/c.png as chart]",
    );
    expect(line("[](https://a.io)")).toBe("[link https://a.io]");
    expect(line("[README.md](https://a.io/README.md)")).toBe(
      "[link https://a.io/README.md as README.md]",
    );
    expect(line("[www.a.io](https://docs.a.io)")).toBe(
      "[link https://docs.a.io as www.a.io]",
    );
    for (const lie of [
      ...["https://bank.com", "bank.com/login", "www.bank.com", " bank.com"],
    ])
      expect(line(`[${lie}](https://evil.io)`), lie).toBe(
        `[${lie}]([link https://evil.io])`,
      );
    // Neither marks around it nor brackets around the address hide that.
    for (const lie of [
      ...["**bank.com**", "*bank.com*", "_bank.com_", "~~bank.com~~"],
      ...["`bank.com`", "***bank.com***", "ba**nk**.com", "**`bank.com`**"],
      ...["<https://bank.com>", " **https://bank.com/login**"],
    ])
      expect(line(`[${lie}](https://evil.io)`), lie).toBe(
        `[${lie}]([link https://evil.io])`,
      );
    expect(line('[bank.com](<https://evil.io> "Hi") now')).toBe(
      '[bank.com](<[link https://evil.io quiet]> "Hi") now',
    );
    expect(line("[**a.io**](https://docs.a.io)")).toBe(
      "[link https://docs.a.io as [b a.io]]",
    );
    for (const no of ["javascript:alert(1)", "data:text/html,x", "/etc", "x"])
      expect(line(`[a](${no})`), no).toBe(`[a](${no})`);
  });
});

describe("the blocks of a message", () => {
  it("leaves a message without Markdown as it is", () => {
    for (const text of [
      ...["Hello", "a\n\nb\n", "\n a", "#general is new", ">100 people", ">:("],
      ...["---", "***", "-5 degrees", "1.5 hours", "10:30", "a | b", "+ Ann"],
      ...["-", "1.", "#", ">", "> ", "- ", "*it* works", "**bold** first"],
    ])
      expect(blocksOf(text), text).toEqual([{ is: "text", text }]);
  });

  it("reads headings, text and lines", () => {
    expect(
      read("# One #", "", "Words", "more", "", "", "### Two", "---", "End"),
    ).toEqual([
      "h1 One",
      'text "Words\\nmore"',
      "h3 Two",
      "line",
      'text "End"',
    ]);
  });

  it("reads lists in lists, with tasks, and what goes on under an item", () => {
    expect(
      read(
        ...["Buy:", "- milk", "  - oat", "  - soy", "    1. big", "- bread"],
        ...["  from the baker", "- [ ] ask", "- [x] pay", "Thanks"],
      ),
    ).toEqual([
      'text "Buy:"',
      '- "milk"',
      '  - "oat"',
      '  - "soy"',
      '    1 "big"',
      '- "bread\\nfrom the baker"',
      '- [ ] "ask"',
      '- [x] "pay"',
      'text "Thanks"',
    ]);
  });

  it("keeps the numbers that someone wrote", () => {
    expect(read("1. yes", "3. no")).toEqual(['1 "yes"', '3 "no"']);
    expect(read("3. bronze", "2. silver", "1. gold")).toEqual([
      ...['3 "bronze"', '2 "silver"', '1 "gold"'],
    ]);
    expect(read("1. a", "1. b", "1. c")).toEqual(['1 "a"', '2 "b"', '3 "c"']);
    expect(read("2) x")).toEqual(['2 "x"']);
    expect(blocksOf("1. a\n\n2. b")).toMatchObject([
      { is: "list", ordered: true, loose: true },
    ]);
  });

  it("gives more room only to a list with blank lines between its items", () => {
    const loose = (text: string) =>
      blocksOf(text).map((block) => block.is === "list" && block.loose);
    expect(loose("- a\n- b\n\n1. c\n2. d\n\nEnd")).toEqual([
      ...[false, false, false],
    ]);
    expect(loose("- a\n  - x\n  - y\n\n- b")).toEqual([true]);
    const [list] = blocksOf("- a\n  - x\n\n  - y\n- b") as List[];
    expect([list.loose, (list.items[0].in[0] as List).loose]).toEqual([
      ...[false, true],
    ]);
  });

  it("starts a new list where bullets become numbers", () => {
    const [first, second] = blocksOf("- a\n1. b") as List[];
    expect([first.ordered, second.ordered]).toEqual([false, true]);
  });

  it("reads quotes, with blocks and quotes in them", () => {
    expect(read("> # A", "> - b", ">", ">> deep", "", "No")).toEqual([
      ...["quote", "  h1 A", '  - "b"', "  quote", '    text "deep"'],
      'text "No"',
    ]);
  });

  it("reads a quote with a line end of another kind in it", () => {
    for (const end of ["\r", "\u2028", "\u2029"])
      expect(read(`> a${end}b`, "> c", "No")).toEqual([
        ...["quote", `  text ${JSON.stringify(`a${end}b\nc`)}`, 'text "No"'],
      ]);
  });

  it("reads tables", () => {
    expect(
      read(
        "| Name | Sum | |",
        "|:--|--:|:-:|",
        "| a \\| b | 1<br>2 | c | too much |",
        "x | y",
        "After",
      ),
    ).toEqual([
      "table left right center",
      '  ["Name","Sum",""]',
      '  ["a | b","1\\n2","c"]',
      '  ["x","y"]',
      'text "After"',
    ]);
    // Without its second line, or with another number of cells, it is text.
    expect(read("a | b", "c | d")).toEqual(['text "a | b\\nc | d"']);
    expect(read("a | b", "|---|", "c | d")[0]).toContain("text");
  });

  it("takes a mark at the beginning of a line for itself after a backslash", () => {
    expect(read("\\# no heading", "1\\. no list", "\\- nor this")).toEqual([
      'text "# no heading\\n1. no list\\n- nor this"',
    ]);
  });

  it("has code between its lists, without the blanks before it", () => {
    expect(
      partsOf("1. Run\n   ```bash\n   npm i\n     npm t\n   ```\n2. Look"),
    ).toEqual([
      { text: "1. Run\n   " },
      { language: "bash", code: "npm i\n  npm t" },
      { text: "2. Look" },
    ]);
    expect(partsOf("a ```b``` c")).toEqual([
      ...[{ text: "a " }, { language: "", code: "b" }, { text: " c" }],
    ]);
  });
});

describe("a message in words alone", () => {
  it("has none of the marks", () => {
    expect(
      plainText(
        "# Plan\n**Now** [docs](https://a.io)\n- a\n  1. b\n- [x] c\n> d\n\n|A|B|\n|-|-|\n|1|`2`|\n```ts\nlet x\n```",
      ),
    ).toBe("Plan\nNow docs\n• a\n1. b\n☑ c\nd\nA · B\n1 · 2\nlet x");
    expect(plainText("Just words.\n\nTwo lines")).toBe(
      "Just words.\n\nTwo lines",
    );
  });

  it("is the title of a web page, not its code", () => {
    const page =
      "<!doctype html><html><title>Power Chat &amp; you</title><p>x</p></html>";
    expect(plainText(page)).toBe("Power Chat & you");
    expect(plainText("<html><p>x</p></html>")).toBe("A web page");
    const named = (title: string) =>
      plainText(`<html><title>${title}</title></html>`);
    expect(named("What&#39;s new &ndash; today&nbsp;")).toBe(
      "What's new – today",
    );
    expect(named("AT&amp;T; news and &amp;lt;")).toBe("AT&T; news and &lt;");
    expect(
      named("Log In &lsaquo; My Site &rarr; 5&nbsp;&minus;&thinsp;2"),
    ).toBe("Log In ‹ My Site → 5 − 2");
    // Rare ones never show as code.
    expect(named("Tea&ensp;&&ensp;cake &sung; today")).toBe("Tea & cake today");
    expect(named("M&uuml;nchen, &Eacute;t&eacute;, Espa&ntilde;a")).toBe(
      "München, Été, España",
    );
    expect(named("Fran&ccedil;ais &bdquo;Gr&ouml;&szlig;e&ldquo;")).toBe(
      "Français „Größe“",
    );
    // No sign, though every object has something of that name.
    expect(named("The &constructor; and &quml; signs")).toBe("The and signs");
    expect(plainText(`Look:\n\`\`\`html\n${page}\n\`\`\``)).toBe(
      "Look:\nPower Chat & you",
    );
  });
});

describe("links to preview", () => {
  it("finds them in lists, tables, bold, and behind a name", () => {
    expect(
      linksIn(
        "- **https://a.io/1**\n- [two](https://a.io/2)\n\n|x|\n|-|\n|https://a.io/3|\n<https://a.io/4> `https://a.io/5`",
      ),
    ).toEqual(["https://a.io/1", "https://a.io/2", "https://a.io/3"]);
  });

  it("finds none in a web page, whose links are its own affair", () => {
    const page = '<!doctype html><html><a href="https://a.io">x</a></html>';
    expect(isWholePage(page)).toBe(true);
    expect(linksIn(page)).toEqual([]);
    expect(linksIn(`\`\`\`html\n${page}\n\`\`\``)).toEqual([]);
  });
});

it("reads any 4,000 letters in no time", () => {
  const long = (piece: string) =>
    piece.repeat(Math.ceil(4000 / piece.length)).slice(0, 4000);
  for (const piece of [
    ...[
      "*",
      "**",
      "** ",
      "*a",
      "**a*",
      "_",
      "_a",
      "__a",
      "a_",
      "~~",
      "`",
      "``",
    ],
    ...[
      "`a``",
      "[",
      "[a](",
      "![[a]",
      "[a](https://",
      "[\\",
      "[a](<?drive=",
      "[1](<?drive=a&document=b>)",
      "**[1](<?drive=a&document=b>)\n1. ",
      "[a](<?ask=b&message=c>)\n",
      "(https://a(",
      "\\*",
      "@",
    ],
    ...["> ", ">", "- ", "- - ", "  - a\n", "1. a\n", "|", "|-", "a|b\n-|-\n"],
    ...["# ", "#", "\n", " \n", "<https://", "https://a(b)", "¯\\_(", "C:\\_"],
    ...["*a **b** ", "_a_b", "***a", "- a\n    ", ">> a\n", "|a|\n|-|\n"],
  ]) {
    const text = long(piece);
    const started = performance.now();
    partsOf(text).forEach((part) => "text" in part && blocksOf(part.text));
    piecesOf(text);
    plainText(text);
    linksIn(`https://${text}`);
    expect(performance.now() - started, JSON.stringify(piece)).toBeLessThan(
      400,
    );
  }
  // Nor does a wide head fill a table with cells.
  const [table] = blocksOf(
    `${"|a".repeat(500)}|\n${"|-".repeat(500)}|\n${"|\n".repeat(900)}`,
  );
  expect(
    table.is === "table" && table.rows.reduce((n, row) => n + row.length, 0),
  ).toBeLessThan(2000);
});

describe("a link to a message of this chat", () => {
  it("is one, as the server writes it for bots", () => {
    expect(line("See [Tom, Tuesday](<?channel=a-1&message=m:2>).")).toBe(
      "See [link ?channel=a-1&message=m:2 as Tom, Tuesday quiet].",
    );
    expect(plainText("[Tom](<?channel=a&message=b>)")).toBe("Tom");
    expect(line("[Tom](<?dm=a-1&message=b>)")).toBe(
      "[link ?dm=a-1&message=b as Tom quiet]",
    );
    // It leads nowhere else, whatever its name looks like.
    expect(line("[notes.md](<?channel=a&message=b>)")).toBe(
      "[link ?channel=a&message=b as notes.md quiet]",
    );
  });
  it("is the only address without a site", () => {
    for (const not of [
      "[Tom](?channel=a&message=b)",
      "[Tom](<?channel=a>)",
      "[Tom](<?channel=a&message=b&user=c>)",
      "[Tom](<?message=b&channel=a>)",
      "[Tom](</d/other?channel=a&message=b>)",
      "[Tom](<javascript:alert(1)>)",
    ])
      expect(line(not)).not.toContain("[link");
  });
  it("gets no preview", () => {
    expect(linksIn("[Tom](<?channel=a&message=b>)")).toEqual([]);
  });
});

it("ends a link's name only at a bracket that isn't marked as harmless", () => {
  const to = "?drive=team&document=one";
  // As the server writes a document whose title is a](https://…) [b
  const named = String.raw`[a\](https://evil.example) \[b](<${to}>)`;
  const [link, ...more] = piecesOf(named);
  expect(more).toEqual([]);
  expect(JSON.stringify(link)).toContain(to);
  expect(JSON.stringify(link)).not.toMatch(/"(?:url|to|href)":"https/);
  const own = piecesOf(String.raw`[a \] b](https://example.com/x)`);
  expect(own).toHaveLength(1);
  expect(JSON.stringify(own)).toContain('"https://example.com/x"');
});

describe("where a bot's answer comes from", () => {
  const vault = "?drive=d-1&document=n_1";
  const lead = "?drive=d-2&document=l-9";
  const ANSWER = `A company may apply three times [1](<${vault}>). Ask for less [2](<${lead}>).

**From Team vault**
1. [Orvane bars a company \\[after\\] three \\*failed\\* applications](<${vault}&kind=bai/knowledge-note>)

**From Sales \\#1**
2. [Orvane pilot](<${lead}&kind=powerbd/lead>)`;

  it("is a number in the text, and a list for each app after it", () => {
    expect(line(`Three times [1](<${vault}>).`)).toBe(
      `Three times [link ${vault} as 1 quiet].`,
    );
    expect(outline(blocksOf(ANSWER))).toEqual([
      `text "A company may apply three times [1](<${vault}>). Ask for less [2](<${lead}>)."`,
      "sources From Team vault",
      `  1 Orvane bars a company [after] three *failed* applications ${vault}&kind=bai/knowledge-note`,
      "sources From Sales #1",
      `  2 Orvane pilot ${lead}&kind=powerbd/lead`,
    ]);
  });

  it("follows whatever the answer ends with", () => {
    const block = `**From Team vault**\n1. [A](<${vault}&kind=bai/moc>)`;
    const last = (text: string) =>
      outline(blocksOf(`${text}\n\n${block}`)).slice(-2);
    for (const text of [
      ...["Yes", "- one\n- two", "1. one\n2. two", "> said", "---\nx"],
      ...["| a | b |\n|---|---|\n| 1 | 2 |", "# Head", ""],
    ])
      expect(last(text), text).toEqual([
        "sources From Team vault",
        `  1 A ${vault}&kind=bai/moc`,
      ]);
  });

  it("isn't taken for one where something else is listed", () => {
    for (const text of [
      `**From Team vault**\n1. [A](<${vault}>) and more`,
      `**From Team vault**\n- [A](<${vault}>)`,
      `**From Team vault**\n1. [A](https://a.example)\n2. [B](<${vault}>)`,
      `From Team vault\n1. [A](<${vault}>)`,
    ])
      expect(
        blocksOf(text).some(({ is }) => is === "sources"),
        text,
      ).toBe(false);
  });

  it("is only numbers in a notification, a quote or a search result", () => {
    expect(plainText(ANSWER)).toBe(
      "A company may apply three times [1]. Ask for less [2].",
    );
    // Without a preview, nor someone who is told of a title with an @.
    expect(linksIn(`https://a.example ${ANSWER}`)).toEqual([
      "https://a.example",
    ]);
    expect(
      mentionsIn(`Hi\n\n**From V**\n1. [@everyone in](<${vault}>)`),
    ).toEqual([]);
    expect(mentionsIn(`Hi\n\n**From V**\n1. [@here in](<${vault}>)`)).toEqual(
      [],
    );
  });

  it("is copied without the links", () => {
    expect(forCopying(ANSWER))
      .toBe(`A company may apply three times [1]. Ask for less [2].

**From Team vault**
1. Orvane bars a company \\[after\\] three \\*failed\\* applications

**From Sales \\#1**
2. Orvane pilot`);
    // Code is copied as it is, and so is every other message.
    const code = `\`\`\`\n[1](<${vault}>)\n\`\`\``;
    expect(forCopying(code)).toBe(code);
    const other = "**Hi** [Tom](<?channel=a&message=b>)\n";
    expect(forCopying(other)).toBe(other);
  });

  it("only leads to a drive and a document", () => {
    for (const not of [
      "[1](?drive=a&document=b)",
      "[1](<?drive=a>)",
      "[1](<?drive=a&document=../../x>)",
      "[1](<?drive=a&document=b&kind=c d>)",
      "[1](<?document=b&drive=a>)",
      "[1](<?drive=a&document=b&url=https://x>)",
    ])
      expect(line(not), not).not.toContain("[link ?");
  });
});

describe("the offer of a private answer", () => {
  const offer = "[Ask me privately](<?ask=bot:b-1&message=m-1>)";
  it("is a line of its own, and says nothing elsewhere", () => {
    const text = `I can't use Team vault here.\n\n${offer}`;
    expect(outline(blocksOf(text))).toEqual([
      `text "I can't use Team vault here."`,
      "offer Ask me privately ?ask=bot:b-1&message=m-1",
    ]);
    expect(plainText(text)).toBe("I can't use Team vault here.");
    expect(forCopying(text)).toBe("I can't use Team vault here.");
    expect(plainText(`No. ${offer}`)).toBe("No.");
  });
});
