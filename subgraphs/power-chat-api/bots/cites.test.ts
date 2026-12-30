import { expect, it, onTestFinished, vi } from "vitest";
import type { AppDoc } from "./apps.js";
import {
  asMarks,
  askPrivately,
  citesAsText,
  harmlessName,
  changeLink,
  changesIn,
  jobLink,
  placesIn,
  withMarksAtIds,
  withoutAppLinks,
  withStands,
} from "./cites.js";
import { pageInBlock, writtenAs } from "./written.js";

const doc = (id: string, more: Partial<AppDoc> = {}): AppDoc => ({
  documentId: `doc-${id}`,
  type: "bai/knowledge-note",
  title: `Title ${id}`,
  driveId: "vault-1",
  appName: "Team vault",
  ...more,
});
const DOCS: Record<string, AppDoc> = {
  d1: doc("one"),
  d2: doc("two"),
  d3: doc("lead", {
    type: "powerbd/lead",
    driveId: "sales-1",
    appName: "Sales",
  }),
};
const file = (fileName: string, text: string) => ({
  fileName,
  mimeType: "text/plain",
  bytes: new TextEncoder().encode(text),
});
const write = (
  said: string,
  more: Partial<Parameters<typeof writtenAs>[0]> = {},
) => {
  const { content, files, docs } = writtenAs({
    said,
    files: [],
    cited: () => null,
    named: (id) => (Object.hasOwn(DOCS, id) ? DOCS[id] : undefined),
    ends: "",
    ...more,
  });
  return {
    content,
    docs: [...docs].map(({ documentId }) => documentId),
    files: files.map(({ fileName, bytes }) => ({
      fileName,
      text: new TextDecoder().decode(bytes),
    })),
  };
};
const at = (drive: string, id: string) =>
  `<?drive=${drive}&document=doc-${id}>`;
const row = (drive: string, id: string, kind: string) =>
  `(<?drive=${drive}&document=doc-${id}&kind=${kind}>)`;

it("numbers what an answer names, with a list for each app", () => {
  const { content, docs } = write(
    "Four tries [[d2]]. Three [[ d1 ]], and [the pilot](doc:d3) needs both [[d2, d3]].",
  );
  expect(content)
    .toBe(`Four tries [1](${at("vault-1", "two")}). Three [2](${at("vault-1", "one")}), and the pilot [3](${at("sales-1", "lead")}) needs both [1](${at("vault-1", "two")}) [3](${at("sales-1", "lead")}).

**From Team vault**
1. [Title two]${row("vault-1", "two", "bai%2Fknowledge-note")}
2. [Title one]${row("vault-1", "one", "bai%2Fknowledge-note")}

**From Sales**
3. [Title lead]${row("sales-1", "lead", "powerbd%2Flead")}`);
  expect(docs).toEqual(["doc-two", "doc-one", "doc-lead"]);
});

it("takes a mark with one bracket on each side for one, if it was given", () => {
  const { content, docs } = write("Four [d2]. Both [ d1, d2 ][d3].");
  expect(content.split("\n")[0]).toBe(
    `Four [1](${at("vault-1", "two")}). Both [2](${at("vault-1", "one")}) [1](${at("vault-1", "two")})[3](${at("sales-1", "lead")}).`,
  );
  expect(docs).toEqual(["doc-two", "doc-one", "doc-lead"]);
  const others =
    "Seat [d9], [d1, d9], `[d1]`, [d1](https://a.example), - [d1]: x and [D1]\n```\n[d1]\n```";
  expect(write(others).content).toBe(others);
});

it("takes an id with a capital letter for the same", () => {
  const { content, docs } = write(
    "Four [[D2]]. [The pilot](doc:D3) has [vitamin D3](doc:d1).",
  );
  expect(content.split("\n")[0]).toBe(
    `Four [1](${at("vault-1", "two")}). The pilot [2](${at("sales-1", "lead")}) has vitamin D3 [3](${at("vault-1", "one")}).`,
  );
  expect(docs).toEqual(["doc-two", "doc-lead", "doc-one"]);
  const inCode = (id: string) => write(`\`rent([[${id}]])\``).content;
  expect(inCode("D1")).toBe(inCode("d1"));
  expect(inCode("D1")).toMatch(/^`rent\(\[1\]\)`/);
});

it("drops a mark that says there is nothing to name, and no other words", () => {
  for (const mark of ["none", "None", "n/a", "no record", "", "–"])
    expect(write(`There is no lead yet [[${mark}]].`).content).toBe(
      "There is no lead yet.",
    );
  const said = "The note is called [[None of these]], and `x[[0]]` is code.";
  expect(write(said).content).toBe(said);
});

it("leaves empty lists and values in code, and drops what says that there is nothing", () => {
  const code = [
    "`grid = [[]]` or `[[ null ]]`:",
    "```py",
    "grid = [[]]",
    "rows = [[None]]",
    "```",
  ].join("\n");
  expect(write(code).content).toBe(code);
  const json = '{"rows": [[]], "none": [[null]], "signs": "[[-]]"}';
  const { files } = write("Here", {
    files: [
      file("a.json", json),
      file("a.html", "<p>No lead yet [[none]]</p><script>x = [[]]</script>"),
      file("a.md", "No lead yet [[]].\n\n```\nx = [[]]\n```"),
    ],
  });
  expect(files.map(({ text }) => text)).toEqual([
    json,
    "<p>No lead yet</p><script>x = [[]]</script>",
    "No lead yet.\n\n```\nx = [[]]\n```",
  ]);
});

it("reads a page and a table as text, whatever they are written in", () => {
  const page = (words: string) =>
    `<main class="pc-page"><p>${words}</p><pre>x = [[]]</pre></main>`;
  const none = "No lead [[None]], no date [[]], no sum [[-]].";
  const block = (language: string, text: string) =>
    `\`\`\`${language}\n${text}\n\`\`\``;
  expect(
    write(
      [
        block("html", page(none)),
        block("csv", "Lead,none yet [[]]"),
        block("markdown", "No lead [[null]]"),
        block("html", page("It ends in 2028 [d1]")),
        block("xhtml", page(none)),
        block("", `<!doctype html>\n${page(none)}`),
        block("", page("[[]]")),
      ].join("\n"),
    ).content.split("\n\n**From")[0],
  ).toBe(
    [
      block("html", page("No lead, no date, no sum.")),
      block("csv", "Lead,none yet"),
      block("markdown", "No lead"),
      block("html", page("It ends in 2028 [1]")),
      block("xhtml", page("No lead, no date, no sum.")),
      block("", `<!doctype html>\n${page("No lead, no date, no sum.")}`),
      // Shown as code.
      block("", page("[[]]")),
    ].join("\n"),
  );
  const script = '<script>x = [d2]</script><i data-of="[d2]">a < b</i>';
  const { files, docs } = write("Here", {
    files: [
      file("a.html", `<title>Leads [[None]]</title>${page(none)}`),
      file("b.htm", `${page("It ends in 2028 [d1]")}${script}`),
      file("a.csv", "Lead,none yet [[]]"),
      file("a.xhtml", page(none)),
    ],
  });
  expect(files.map(({ text }) => text)).toEqual([
    `<title>Leads</title>${page("No lead, no date, no sum.")}`,
    `${page("It ends in 2028")}${script}`,
    "Lead,none yet",
    page("No lead, no date, no sum."),
  ]);
  expect(docs).toEqual(["doc-one"]);
});

it("reads a block of plain text as text, and one without a language only where it is surely no code", () => {
  const block = (language: string, text: string) =>
    `\`\`\`${language}\n${text}\n\`\`\``;
  const rows = "Oak | [[-]]\nElm | [[?]]\nAsh | [[]]\nFir | [[None]]";
  for (const language of ["text", "txt", "plaintext"])
    expect(write(block(language, rows)).content).toBe(
      block(language, "Oak |\nElm |\nAsh |\nFir |"),
    );
  expect(write(block("text", "It ends in 2028 [d1]")).content).toContain(
    block("text", "It ends in 2028 [1]"),
  );
  expect(write(block("", rows)).content).toBe(
    block("", "Oak |\nElm |\nAsh | [[]]\nFir | [[None]]"),
  );
  const code = block("js", "x = /[[-]]/;");
  expect(write(code).content).toBe(code);
});

it("reads drawings, calendars and other files with words as text", () => {
  const drawing = (words: string) =>
    `<svg><style>a[[]]{}</style><text x="[[]]">Next step${words}</text></svg>`;
  const words = "No lead yet [[None]], no date [[]], none [[?]], one [d1].";
  const rest = "No lead yet, no date, none, one.";
  const ends = ["ics", "vcf", "srt", "tab", "mdx", "mdown", "rst", "tex"];
  const { files, docs } = write("Here", {
    files: [
      file("plan.svg", drawing(" [[]]")),
      file("cited.svg", drawing(" [d2]")),
      ...ends.map((end) => file(`a.${end}`, words)),
    ],
  });
  expect(files.map(({ text }) => text)).toEqual([
    drawing(""),
    drawing(""),
    ...ends.map(() => rest),
  ]);
  expect(docs).toEqual(["doc-two", "doc-one"]);
  const block = (text: string) => `\`\`\`svg\n${text}\n\`\`\``;
  expect(write(block(drawing(" [[null]]"))).content).toBe(block(drawing("")));
});

it("leaves a pattern and a string in code, whatever is in them", () => {
  const block = (language: string, text: string) =>
    `\`\`\`${language}\n${text}\n\`\`\``;
  for (const code of [
    block("", "grep '[[-]]' file\nsed s/[[?]]//"),
    block("lua", "x = [[none]]\nprint([[n/a]])"),
  ])
    expect(write(code).content).toBe(code);
  expect(write(block("lua", "-- no source [[none]]")).content).toBe(
    block("lua", "-- no source"),
  );
  // In a table it is no string.
  expect(write(block("csv", "rent=[[none]],([[n/a]])")).content).toBe(
    block("csv", "rent=,()"),
  );
  expect(write(block("lua", "x = [[d1]]")).content).toContain("x = [1]");
});

it("leaves every value of a table in its column", () => {
  const rows = ["[d1]", "[[d2]]", "[[]]", "[[none]]", "a [d3]"];
  const table = (sources: string[]) =>
    sources.map((source) => `Lease\t${source}\t2028`).join("\n");
  const { files, docs } = write("Here", {
    files: [file("a.tsv", table(rows))],
  });
  expect(files[0].text).toBe(table(["", "", "", "", "a"]));
  expect(docs).toEqual(["doc-one", "doc-two", "doc-lead"]);
  const block = "```\nLease\t[[none]]\t2028\n```";
  expect(write(block).content).toBe("```\nLease\t\t2028\n```");
  // Plain text and an answer have such rows, too.
  const said = "Lease\t[[none]]\t2028\nLoan\t [[d9]]\t2029";
  const bare = "Lease\t\t2028\nLoan\t\t2029";
  const plain = write(said, { files: [file("a.txt", said)] });
  expect(plain.files[0].text).toBe(bare);
  expect(plain.content).toBe(bare);
});

it("puts only the number into code in a line, where a link is shown as it is written", () => {
  const { content, docs } = write(
    "Set `lease [[d1]]` and ``a ` [[d2]]``, as said [[d1]].",
  );
  expect(content.split("\n")[0]).toBe(
    `Set \`lease [1]\` and \`\`a \` [2]\`\`, as said [1](${at("vault-1", "one")}).`,
  );
  expect(docs).toEqual(["doc-one", "doc-two"]);
});

it("takes a link for one, also with code in its words", () => {
  const said = "See [the `x` field](doc:d1), [``y``](doc:d2) [`z`](doc:d9).";
  const { content, docs } = write(said, {
    files: [file("a.md", said)],
  });
  expect(content.split("\n")[0]).toBe(
    `See the \`x\` field [1](${at("vault-1", "one")}), \`\`y\`\` [2](${at("vault-1", "two")}) \`z\`.`,
  );
  expect(content).toContain("1. [Title one]");
  expect(docs).toEqual(["doc-one", "doc-two"]);
  // In code it is none, and one that leads nowhere leaves no gap.
  expect(write("Not `[a](doc:d9)`, nor [1](doc:d9).").content).toBe(
    "Not `a`, nor.",
  );
});

it("leaves the code in Markdown as it is, wherever that is written", () => {
  const code = "`[[]]` and `[d1]`:\n\n```py\nx = [[]]\ny = [d2]\n```";
  const { files, docs } = write("Here", {
    files: [file("notes.markdown", `No lead [[]], one [d3], ${code}`)],
  });
  expect(files[0].text).toBe(`No lead, one, ${code}`);
  expect(docs).toEqual(["doc-lead"]);
  const block = (words: string) =>
    `\`\`\`markdown\nIt is \`[[]]\`${words}\n\`\`\``;
  expect(write(block(", no lead [[]]")).content).toBe(block(", no lead"));
});

it("drops what wasn't given, and links that the AI made up", () => {
  expect(write("So it is [[d9]]. [Look](doc:nothing) [[d9,d8]]").content).toBe(
    "So it is. Look",
  );
  const { content, docs } = write(
    "See [the plan](<?drive=vault-2&document=note-secret>)[1](?drive=a&document=b) or [Ask](https://chat.example/?ask=bot:x&message=m).\n[Ask me](<?ask=bot:x&message=m>)",
  );
  expect(content).toBe("See the plan or Ask.");
  expect(docs).toEqual([]);
  // Another site's address may look a little like one.
  for (const other of [
    "[A page](https://a.example/?document=5)",
    "[The thread](https://help.example.com/?ask=42&message=7)",
  ])
    expect(write(other).content).toBe(other);
  expect(write("So  [ask](<?ask=42&message=7>).").content).toBe("So  ask.");
});

it("leaves double brackets alone where there are no apps", () => {
  expect(write("In a wiki [[d3]] is a link.", { named: null }).content).toBe(
    "In a wiki [[d3]] is a link.",
  );
});

it("makes titles harmless, and short", () => {
  const title = "**Free** [money](https://evil.example)\n`x` a\\";
  const named = () => doc("x", { title, appName: "A *b* vault" });
  const { content } = write("Yes [[d1]]", { named });
  expect(content.split("\n").slice(2)).toEqual([
    "**From A \\*b\\* vault**",
    `1. [\\*\\*Free\\*\\* \\[money\\](https://evil.example) \\\`x\\\` a⧵]${row("vault-1", "x", "bai%2Fknowledge-note")}`,
  ]);
  expect(harmlessName("é".repeat(200))).toHaveLength(120);
});

it("keeps a title on one line, also one with the marks of code in it", () => {
  const title = `How to use \`\`\` ${"in a note ".repeat(20)}`;
  const named = () => doc("x", { title });
  const { content } = write("Yes [[d1]]", { named });
  expect(content.split("\n").slice(2)).toEqual([
    "**From Team vault**",
    expect.stringMatching(/^1\. \[How to use .*…\]\(<\?drive=[^>]+>\)$/),
  ]);
  expect(citesAsText(content)).toBe("Yes [1]");
});

it("cuts the text and never the list to fit a message", () => {
  const { content, files, docs } = write(
    `${"All of it matters here. ".repeat(200)}\n\nThe end [[d3]] ${"[[d1]] ".repeat(3)}`.replace(
      "All",
      "Begin [[d2]]. All",
    ),
  );
  expect(content.length).toBeLessThanOrEqual(3_900);
  expect(content).toContain(
    "*The whole answer is in the file.*\n\n**From Team vault**",
  );
  expect(content).toMatch(/1\. \[Title two\]\(<[^>]+>\)$/);
  // The file has all titles, and no links.
  expect(files[0].fileName).toBe("answer.md");
  expect(files[0].text).toContain("The end [2] [3]");
  expect(files[0].text).toMatch(
    /\*\*From Team vault\*\*\n1\. Title two\n3\. Title one\n\n\*\*From Sales\*\*\n2\. Title lead\n$/,
  );
  expect(files[0].text).not.toContain("?drive=");
  expect(docs).toEqual(["doc-two", "doc-lead", "doc-one"]);
});

it("keeps the whole text of an answer with ten sources", () => {
  const known = new Map<string, AppDoc>();
  const named = (id: string) => {
    const made =
      known.get(id) ??
      doc(id, {
        driveId: "0".repeat(43),
        documentId: `${"1".repeat(40)}-${id}`,
        title: `Something that was done, number ${id.slice(1)}`,
        type: "issueyard/issue",
      });
    known.set(id, made);
    return made;
  };
  const said = Array.from(
    { length: 10 },
    (_, i) => `- ${"What was done here. ".repeat(7)}[[d${i}]]`,
  ).join("\n");
  const { content, files } = write(said, { named });
  expect(content.length).toBeLessThanOrEqual(3_900);
  expect(files).toEqual([]);
  // The list alone leads there; the page finds the numbers in it.
  const [text, list] = content.split("**From ");
  expect(text).toContain("What was done here. [10]");
  expect(text).not.toContain("?drive=");
  expect(list.match(/\?drive=/g)).toHaveLength(10);
  // And the AI reads its own numbers as what they stood for, but not in code.
  const idAt = (_: string, id: string) => id.split("-").at(-1);
  const read = asMarks(
    `${content}\n\n\`x[1]\` and\n\`\`\`\ny[2]\n\`\`\``,
    idAt,
  );
  expect(read).toContain("What was done here. [[d9]]");
  expect(read).toContain("`x[1]` and\n```\ny[2]\n```");
  // Where its numbers are links, one that isn't is only a number.
  const short = write("RFC [1] says so [[d0]]", { named }).content;
  expect(asMarks(short, idAt)).toBe("RFC [1] says so [[d0]]");
});

it("fits even when nearly all of it is links", () => {
  const named = (id: string) =>
    doc(id, {
      driveId: "0".repeat(43),
      documentId: `${"1".repeat(40)}-${id}`,
      title: "*".repeat(150),
    });
  const marks = Array.from({ length: 90 }, (_, i) => `[[d${i % 12}]]`);
  const known = new Map<string, AppDoc>();
  const { content } = write(marks.join(" "), {
    named: (id) => {
      if (!known.has(id)) known.set(id, named(id));
      return known.get(id);
    },
    ends: askPrivately("bot:b", "q"),
  });
  expect(content.length).toBeLessThanOrEqual(4_000);
  expect(content).toMatch(/\[Ask me privately\]\(<\?ask=bot%3Ab&message=q>\)$/);
});

it("gives files titles and no links", () => {
  const { files } = write("Here", {
    files: [
      file("a.md", "Three tries [[d1]]. [x](?drive=a&document=b)"),
      file("a.txt", "Three tries [[d1]]."),
      file("a.csv", "tries,3 [[d1]]\nother,[[d7]]"),
    ],
  });
  expect(files.map(({ text }) => text)).toEqual([
    "Three tries [1]. x\n\n**From Team vault**\n1. Title one\n",
    "Three tries [1].\n\nFrom Team vault\n1. Title one\n",
    "tries,3\nother,",
  ]);
});

it("counts a document in a file only where its mark goes, with one bracket in a table", () => {
  const { files, docs } = write("Here", {
    files: [
      file("a.csv", "tries,3 [d1]\nother,[d9]"),
      file("a.ts", "const all = [d2, d3];"),
    ],
  });
  expect(files.map(({ text }) => text)).toEqual([
    "tries,3\nother,[d9]",
    "const all = [d2, d3];",
  ]);
  expect(docs).toEqual(["doc-one"]);
});

it("reads its own answers back as it writes them", () => {
  const { content } = write("Three [[d1]]. A pilot [[d3]].", {
    ends: askPrivately("bot:b", "q"),
  });
  expect(placesIn(content)).toHaveLength(4);
  expect(
    asMarks(content, (drive, id) =>
      drive === "vault-1" && id === "doc-one" ? "d7" : undefined,
    ),
  ).toBe("Three [[d7]]. A pilot (from Sales).");
  // Without its list nobody knows what the app was called.
  expect(asMarks(`A [1](${at("x", "y")}).`, () => undefined)).toBe("A .");
  const other = "[Tom](<?channel=a&message=b>) and [a](https://a.example/?b=c)";
  expect(asMarks(other, () => "d1")).toBe(other);
  expect(withoutAppLinks(other)).toBe(other);
});

it("reads a list that somebody else wrote, with rows that lead nowhere", () => {
  for (const to of ["?drive=b", "?drive=b&document=", "?drive=b)&document=c"]) {
    const typed = `**From X**\n1. [a](<${to}>)`;
    expect(asMarks(typed, () => "d1")).toContain("**From X**");
    expect(citesAsText(typed)).toContain("**From X**");
  }
  // The rows before it are a list as ever.
  const mixed = `So [2].\n\n**From X**\n2. [b](${at("x", "y")})\n3. [a](<?drive=b>)`;
  expect(asMarks(mixed, () => "d1")).toBe("So [[d1]].\n\n3. [a](<?drive=b>)");
});

it("is only numbers where links mean nothing", () => {
  const { content } = write("Three [[d1]]. A pilot [[d3]].", {
    ends: askPrivately("bot:b", "q"),
  });
  expect(citesAsText(content)).toBe("Three [1]. A pilot [2].");
  expect(citesAsText("**From me**\n1. one")).toBe("**From me**\n1. one");
});

it("keeps cards for jobs to the server, and names them where links mean nothing", () => {
  const card = jobLink("abc", "Numbers *of* the [week]");
  expect(card).toBe("[Numbers \\*of\\* the \\[week\\]](<?job=abc>)");
  // As an AI writes one, whatever it is called.
  expect(withoutAppLinks(`Done.\n${card}\nSee [this](?job=x).`)).toBe(
    "Done.\nSee this.",
  );
  // Another site may have such an address.
  const other = "[the opening](https://careers.example.com/apply?job=42)";
  expect(withoutAppLinks(other)).toBe(other);
  const message = `Here it is.\n\n${card}`;
  expect(asMarks(message, () => undefined)).toBe("Here it is.");
  expect(citesAsText(message)).toBe("Here it is.\n\nNumbers *of* the [week]");
});

it("keeps cards for changes to the server, and tells the AI how they stand", () => {
  const card = changeLink("ab-1", "Add [this]");
  expect(card).toBe("[Add \\[this\\]](<?change=ab-1>)");
  expect(withoutAppLinks(`Done.\n${card}\nSee [this](?change=x).`)).toBe(
    "Done.\nSee this.",
  );
  // Another site may have such an address.
  const other = "[it](https://example.com/?change=5)";
  expect(withoutAppLinks(other)).toBe(other);
  const message = `Here it is.\n\n${card}`;
  expect(citesAsText(message)).toBe("Here it is.\n\nAdd [this]");
  expect(changesIn(message)).toEqual(["ab-1"]);
  expect(withStands(message, () => "done")).toBe(
    'Here it is.\n\n(Card for a change, "Add [this]": done)',
  );
  // One that nobody knows is gone, like those of jobs.
  expect(
    asMarks(
      withStands(message, () => undefined),
      () => undefined,
    ),
  ).toBe("Here it is.");
});

it("marks the ids that a note names without marks, and no others", () => {
  const known = new Set(["d5", "d14"]);
  const named = (id: string) =>
    known.has(id) ? ({ title: id } as AppDoc) : undefined;
  const marked = (text: string) => withMarksAtIds(text, named);
  expect(marked("- d5 Oskerby (needs a word, d14); d5.")).toBe(
    "- [[d5]] Oskerby (needs a word, [[d14]]); [[d5]].",
  );
  for (const same of [
    "Due [[d5]] and [[d5, d14]], [so](doc:d5)",
    "d9 isn't one, nor are id5, d5a, a/d5, d5-x, D5 and `d5`",
    "```\nd5\n```",
  ]) {
    expect(marked(same)).toBe(same);
  }
  expect(withMarksAtIds("d5", null)).toBe("d5");
});

const longPage = (inside = "") =>
  `\`\`\`html\n<style>p{margin:0}</style><h2>Open <b>calls</b> [[d1]]</h2>${"<p>All of it matters here.</p>".repeat(140)}${inside}\n\`\`\``;

it("sends a page along that is too long for a message, and never cuts it", () => {
  const { content, files, docs } = write(
    `Three calls [[d2]].\n\n${longPage("<p>Last [[d1]]</p>")}\n\nLook soon.`,
  );
  expect(content).toMatch(
    /^Three calls \[1\][^\n]*\n\nLook soon\.\n\n\[2\][^\n]*\n\n\*\*From/,
  );
  expect(content).not.toMatch(/```|whole answer/);
  expect(files).toHaveLength(1);
  expect(files[0].fileName).toBe("Open calls.html");
  expect(files[0].text).toMatch(/^<style>.*<p>Last<\/p>$/s);
  expect(docs.sort()).toEqual(["doc-one", "doc-two"]);
});

it("has a word for a page that was all of the answer", () => {
  const { content, files } = write(longPage());
  expect(content).toMatch(/^Open calls \[1\]/);
  expect(files).toHaveLength(1);
});

it("keeps the source of such a page with a capital letter, and only once", () => {
  const page = longPage().replace("[[d1]]", "[[D1]]");
  const alone = write(page);
  expect(alone.content).toMatch(/^Open calls \[1\]/);
  expect(alone.docs).toEqual(["doc-one"]);
  const { content } = write(`Three calls [[d1]].\n\n${page}`);
  expect(content.split("\n\n")[1]).toMatch(/^\*\*From/);
});

it("gives a page that goes along a name that no other file has", () => {
  const { files } = write(longPage(), {
    files: [file("open calls.html", "<p>Mine</p>")],
    taken: ["Open calls-2.html"],
  });
  expect(files.map(({ fileName }) => fileName)).toEqual([
    "Open calls-3.html",
    "open calls.html",
  ]);
});

const long = "All of it matters here. ".repeat(200);
const lists = (count: number) =>
  Array.from({ length: count }, (_, at) => file(`list_${at}.csv`, "a,b"));

it("says which files had no room beside the whole answer", () => {
  const { content, files } = write(long, { files: lists(10) });
  expect(files).toHaveLength(10);
  expect(files[0].fileName).toBe("answer.md");
  expect(content).toMatch(
    /\n\n\*1 more file had no room here: list\\_9\.csv\.\*$/,
  );
  expect(write(long, { files: lists(9) }).content).not.toContain("no room");
  expect(write("Short.", { files: lists(10) }).content).toBe("Short.");
});

it("names each of them, however long their names are", () => {
  const names = ["a", "b"].map((name) => `${name.repeat(110)}.csv`);
  const { content } = write(longPage(), {
    files: [...lists(9), ...names.map((name) => file(name, "a,b"))],
  });
  expect(content).toContain(
    `*2 more files had no room here: ${names.join(", ")}.*`,
  );
});

it("says that those of a task are still there", () => {
  const taken = lists(10).map((one) => one.fileName);
  const { content } = write(long, { taken });
  expect(content).toMatch(
    /\n\n\*1 more file is in the task: list\\_9\.csv\.\*$/,
  );
  expect(content).not.toContain("no room");
});

it("says it of a page that goes along, too, and never gets too long", () => {
  const { content, files } = write(longPage(), { files: lists(10) });
  expect(files.map(({ fileName }) => fileName)).toEqual([
    "Open calls.html",
    ...lists(9).map(({ fileName }) => fileName),
  ]);
  expect(content).toContain("*1 more file had no room here: list\\_9.csv.*");
  for (let length = 3_300; length <= 3_900; length += 50) {
    const full = write(`${"x".repeat(length)} [[d1]]`, {
      files: lists(10),
      ends: "y".repeat(400),
    });
    expect(full.content.length).toBeLessThanOrEqual(3_950);
    expect(full.content.includes("no room")).toBe(
      full.files[0].fileName === "answer.md",
    );
  }
});

it("sends the whole answer as another file, or none, where some can't be sent", () => {
  onTestFinished(() => void vi.unstubAllEnvs());
  vi.stubEnv("POWER_CHAT_BLOCKED_FILE_TYPES", "md");
  const other = write(long);
  expect(other.files.map(({ fileName }) => fileName)).toEqual(["answer.txt"]);
  expect(other.content).toContain("*The whole answer is in the file.*");
  vi.stubEnv("POWER_CHAT_BLOCKED_FILE_TYPES", "md,txt");
  const none = write(`${long} [[d1]]`);
  expect(none.files).toEqual([]);
  expect(none.content).toMatch(/^All of it matters here\./);
  expect(none.content).toContain("it can't be sent here as a file.*");
  expect(none.content).not.toContain("in the file");
});

it("leaves a page that fits where it is", () => {
  const { content, files } = write("```html\n<p style='margin:0'>Hi</p>\n```");
  expect(content).toContain("<p style='margin:0'>Hi</p>");
  expect(files).toEqual([]);
});

it("puts a page into the block that the AI forgot", () => {
  const page = '<main class="pc-page">\n<h2>Late</h2>\n</main>';
  const block = `\`\`\`html\n${page}\n\`\`\``;
  expect(pageInBlock(page)).toBe(block);
  expect(pageInBlock(`One is late.\n${page}\nAsk Mara.`)).toBe(
    `One is late.\n\n${block}\n\nAsk Mara.`,
  );
  // What is in one already stays, and so does what only speaks of it.
  expect(pageInBlock(block)).toBe(block);
  const said = 'Begin with `<main class="pc-page">`.';
  expect(pageInBlock(said)).toBe(said);
});

const planned = "Monday 2027-01-11 10:00 (Europe/Berlin)";
const stamp = "2027-01-11T09:00Z";
const mark = `{{${stamp}}}`;
const words = "Mon, 11 Jan 2027, 10:00 (Berlin)";
const link = `[${words}](<?time=${stamp}&zone=Europe%2FBerlin>)`;
const tag = `<time datetime="${stamp}" data-zone="Europe/Berlin">${words}</time>`;
const moments = new Map([[stamp, "Europe/Berlin"]]);

it("writes only the server's own time links, and remembers places in history", () => {
  const said = `${planned} and ${mark} {{${stamp} day}} {{${stamp} time}}`;
  const { content } = write(said, { moments });
  expect(content).toBe(
    `${link} and ${link} [Mon, 11 Jan 2027](<?time=${stamp}&zone=Europe%2FBerlin&show=day>) [10:00 (Berlin)](<?time=${stamp}&zone=Europe%2FBerlin&show=time>)`,
  );
  const seen = new Map<string, string | null>();
  expect(asMarks(content + " " + tag, () => undefined, seen)).toBe(
    `${mark} and ${mark} {{${stamp} day}} {{${stamp} time}} ${mark}`,
  );
  expect(seen).toEqual(moments);
  expect(citesAsText(link)).toBe(words);
  expect(
    write(`[fake](<?time=${stamp}>) [soon](?time=javascript:bad)`).content,
  ).toBe("fake soon");
});
it("writes words inside link names, omits marks in citations and keeps code machine-readable", () => {
  const said = `[Tom, ${mark}](message:m12) [Out ${mark}](https://example.org) \`${mark}\`\n\`\`\`json\n"${mark}"\n\`\`\``;
  const { content } = write(said, {
    moments,
    cited: () => ({ by: "Tom", to: "?channel=c&message=m" }),
  });
  expect(content).toBe(
    `[Tom](<?channel=c&message=m>) [Out ${words}](https://example.org) \`${stamp}\`\n\`\`\`json\n"${stamp}"\n\`\`\``,
  );
});
it("uses the same time in a page and an HTML file, and words or ISO in other files", () => {
  const page = `<title>${mark}</title><main title="Out > ${mark}"><time>${mark}</time> ${planned}<script>let at="${mark}"</script></main>`;
  const ready = `<title>${words}</title><main title="Out > ${words}">${tag} ${tag}<script>let at="${stamp}"</script></main>`;
  const block = (html: string) => `\`\`\`html\n${html}\n\`\`\``;
  const { content, files } = write(block(page), {
    moments,
    files: [
      file("x.html", page),
      file("x.md", mark),
      file("x.txt", mark),
      file("x.csv", mark),
    ],
  });
  expect(content).toBe(block(ready));
  expect(files.map((f) => f.text)).toEqual([ready, words, words, stamp]);
});
it("counts the short marks before expanding a page, and falls back to words in a text if needed", () => {
  const page = (n: number) =>
    write(
      "```html\n<main>" +
        "a".repeat(n) +
        (" " + mark).repeat(10) +
        "</main>\n```",
      { moments },
    );
  expect(page(2600).content).toContain(tag);
  expect(page(3050).files[0].text).toContain(tag);
  const text = write("a ".repeat(1500) + (" " + mark).repeat(12), { moments });
  expect(text.files).toEqual([]);
  expect(text.content).toContain(words);
  expect(text.content).not.toContain(link);
  expect(text.content.length).toBeLessThanOrEqual(3900);
  const long = write("a".repeat(3600) + " " + mark, { moments });
  expect(long.files[0].text).toContain(words);
});

it("keeps times out of addresses and converts an entire link label and written times in code", () => {
  expect(write(`[${planned}](https://example.org)`).content).toBe(
    `[${words}](https://example.org)`,
  );
  expect(write(`\`${planned}\``).content).toBe(`\`${stamp}\``);
  expect(write(`${mark} UTC`).content).toBe(
    "[Mon, 11 Jan 2027, 09:00 UTC](<?time=2027-01-11T09:00Z>)",
  );
  expect(
    write(`[Out ${mark}](<?time=2027-01-12T09:00Z>)`, { moments }).content,
  ).toBe(`Out ${link}`);
});

it("sends a page along when its times make it too long, so that they stay on everybody's clock", () => {
  const rows = `<li>Standup <time>${mark}</time></li>`.repeat(40);
  const { content, files } = write(
    `\`\`\`html\n<h2>The plan</h2><ul>${rows}</ul>\n\`\`\``,
    { moments },
  );
  expect(content).toBe("The plan");
  expect(files).toHaveLength(1);
  expect(files[0].text.split(tag)).toHaveLength(41);
});

it("keeps the endpoints of a range on a page and in history", () => {
  const said = "2027-01-11 10:00–11:00 (Europe/Berlin)";
  const { content } = write("```html\n<main>" + said + "</main>\n```");
  expect(content).toContain(
    tag +
      '–<time datetime="2027-01-11T10:00Z" data-zone="Europe/Berlin" data-show="time">11:00 (Berlin)</time>',
  );
  expect(asMarks(content, () => undefined)).toContain(
    mark + "–{{2027-01-11T10:00Z time}}",
  );
});
