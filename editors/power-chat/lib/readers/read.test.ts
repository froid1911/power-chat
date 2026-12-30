import { describe, expect, it, vi } from "vitest";
import { type Job, read, type Shown, take } from "./read.js";
import { makePptx, makeTar, makeXlsx, makeZip } from "./samples.js";
import { Unreadable } from "./unreadable.js";

const DOCX = makeZip({
  "word/document.xml":
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Dear all</w:t></w:r></w:p></w:body></w:document>',
});
const XLSX = makeXlsx({ sheets: { Sales: "<sheetData/>" } });
const PPTX = makePptx({ slides: [""] });

const job = (
  content: BlobPart,
  name: string,
  as: Job["as"],
  most?: number,
): Job => ({
  file: new Blob([content]),
  ...{ name, as, most },
});
const shown = async (...args: Parameters<typeof job>) =>
  (await read(job(...args))) as Shown;

describe("files", () => {
  it("are read as what they are for", async () => {
    const kinds = [
      await shown("# Title", "a.md", "markdown"),
      await shown("const a = 1;", "a.ts", "text"),
      await shown("a,b\n1,2", "a.csv", "table"),
      await shown(DOCX, "a.docx", "word"),
      await shown(XLSX, "a.xlsx", "sheets"),
      await shown(PPTX, "a.pptx", "slides"),
      await shown(DOCX, "a.zip", "archive"),
    ];
    expect(kinds.map(({ is }) => is)).toEqual([
      ...["markdown", "text", "sheets", "word", "sheets", "slides", "archive"],
    ]);
  });

  it("of Office are told apart by what is in them", async () => {
    expect((await shown(XLSX, "a.docx", "word")).is).toBe("sheets");
    expect((await shown(PPTX, "a.xlsx", "sheets")).is).toBe("slides");
    await expect(
      shown(makeZip({ "a.txt": "x" }), "a.docx", "word"),
    ).rejects.toThrow("This isn't an Office file");
    const old = Uint8Array.from([
      0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1,
    ]);
    await expect(shown(old, "a.xlsx", "sheets")).rejects.toThrow(
      "has a password, or",
    );
  });

  it("that pretend to be a text say what they are", async () => {
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0]);
    expect(await read(job("%PDF-1.7\n…", "notes.txt", "text"))).toEqual({
      ...{ is: "other", kind: "pdf" },
    });
    expect(await read(job(png, "a.md", "markdown"))).toEqual({
      ...{ is: "other", kind: "picture" },
    });
    expect(await read(job(DOCX, "a.csv", "table"))).toEqual({
      ...{ is: "other", kind: "archive" },
    });
    const noise = new Uint8Array(300).map((_, i) => (i * 7) % 11);
    await expect(shown(noise, "a.log", "text")).rejects.toThrow("isn't a text");
  });

  it("without anything in them say so", async () => {
    for (const as of ["text", "markdown", "table", "word", "archive"] as const)
      await expect(shown("", "a", as)).rejects.toThrow("This file is empty.");
  });

  it("fail with a sentence, never with an error of the program", async () => {
    const half = (whole: Uint8Array<ArrayBuffer>) =>
      whole.slice(0, whole.length / 2);
    for (const [content, as] of [
      [half(DOCX), "word"],
      [half(XLSX), "sheets"],
      [half(PPTX), "slides"],
      [half(DOCX), "archive"],
      ["PK\u0003\u0004 and no more", "archive"],
      [makeZip({ "word/document.xml": "<w:document" }), "word"],
      [makeZip({ "xl/workbook.xml": "" }), "sheets"],
      [makeZip({ "ppt/presentation.xml": "no" }), "slides"],
    ] as const)
      await expect(shown(content, `a.${as}`, as)).rejects.toBeInstanceOf(
        Unreadable,
      );
  });
});

describe("texts", () => {
  it("are coloured as their name says, and count their lines", async () => {
    const code = await shown("const a = 1;\nlet b;", "a.ts", "text");
    expect(code).toMatchObject({
      is: "text",
      lines: 2,
      prose: false,
      cut: false,
    });
    expect(code.is === "text" && code.pieces.length).toBeGreaterThan(2);
    const notes = await shown("Some words", "notes.txt", "text");
    expect(notes).toMatchObject({ pieces: ["Some words"], prose: true });
  });

  it("spread JSON that is written in one line, but not its source", async () => {
    const one = JSON.stringify({ names: Array(40).fill("someone") });
    expect(await shown(one, "a.json", "text")).toMatchObject({
      spread: true,
      lines: 44,
    });
    expect(await shown(one, "a.json", "source")).toMatchObject({
      spread: false,
      lines: 1,
    });
  });

  it("spread large JSON in one line, whatever its name ends in", async () => {
    const large = JSON.stringify({ names: Array(200_000).fill("someone") });
    expect(large.length).toBeGreaterThan(1_600_000);
    for (const ending of [
      ...["json", "geojson", "webmanifest", "map", "har", "ipynb"],
    ])
      expect(
        await shown(large, `a.${ending}`, "text", 2_000),
        ending,
      ).toMatchObject({ spread: true, cut: true });
  });

  it("read only the beginning of JSON that is too large to spread", async () => {
    const readOf = async (size: number) => {
      const file = new Blob(["[1", " ".repeat(size - 3), "]"]);
      const slice = vi.spyOn(file, "slice");
      await read({ file, name: "a.map", as: "text", most: 2_000 });
      return slice.mock.calls[0][1];
    };
    expect(await readOf(2_000_000)).toBe(32_000_000);
    expect(await readOf(32_000_001)).toBe(1_600_000);
  });

  it("keep their longest lines whole for the clipboard", async () => {
    const json = JSON.stringify({ names: Array(9_000).fill("someone") });
    for (const [name, text] of [
      ["one.min.js", "a".repeat(6_000)],
      ["a.json", json],
      ["a.txt", "word ".repeat(12_000)],
      ["a.md", "word ".repeat(12_000)],
    ])
      expect(await shown(text, name, "copy"), name).toMatchObject({
        ...{ is: "text", pieces: [text], cut: false, spread: false },
      });
    const long = await shown("a".repeat(500_000), "one.min.js", "copy");
    expect(long).toMatchObject({ pieces: ["a".repeat(400_000)], cut: true });
  });

  it("end where only their beginning is wanted", async () => {
    const long = "A line of text\n".repeat(1000);
    const start = await shown(long, "a.txt", "text", 200);
    expect(start).toMatchObject({ is: "text", cut: true });
    expect(
      start.is === "text" && start.pieces.join("").length,
    ).toBeLessThanOrEqual(220);
    const parts = "Some words.\n\n".repeat(1000);
    expect(await shown(parts, "a.md", "markdown", 200)).toMatchObject({
      cut: true,
    });
    const table = await shown("a,b\n".repeat(1000), "a.csv", "table", 200);
    expect(table.is === "sheets" && table.sheets[0].cut).toBe(true);
  });

  it("show the marks of footnotes in the beginning of a long text", async () => {
    const code = `\`\`\`\n${"a line of code\n".repeat(40_000)}\`\`\``;
    const text = `See[^1] and [^a-z].\n\n${code}\n\n[^1]: Source\n`;
    for (const most of [40_000, undefined])
      expect(await shown(text, "a.md", "markdown", most)).toMatchObject({
        blocks: [
          { in: ["See", { is: "note", label: "1" }, " and [^a-z]."] },
          { is: "code" },
        ],
        cut: true,
      });
  });

  it("read no more of a long text for its beginning than before", async () => {
    const text = `a[^x]\n\n${"[Name]: some words\n".repeat(80_000)}\n[^x]: b`;
    const start = performance.now();
    await shown(text, "a.md", "markdown", 40_000);
    expect(performance.now() - start).toBeLessThan(5_000);
  });

  it("show Markdown with too many levels as it is written", async () => {
    const deep = await shown(`${">".repeat(30_000)} deep`, "a.md", "markdown");
    expect(["markdown", "text"]).toContain(deep.is);
  });
});

describe("archives", () => {
  it("hand out one of their files", async () => {
    const file = new Blob([makeTar({ "docs/a.md": "# A", "b.txt": "B" })]);
    const { entries } = (await read({
      file,
      name: "a.tar",
      as: "archive",
    })) as Extract<Shown, { is: "archive" }>;
    expect(entries.map(({ path }) => path)).toEqual(["docs/a.md", "b.txt"]);
    const taken = await take({
      file,
      name: "a.tar",
      path: "docs/a.md",
      as: "entry",
    });
    expect(await taken.text()).toBe("# A");
    await expect(
      take({ file, name: "a.tar", path: "docs/none", as: "entry" }),
    ).rejects.toBeInstanceOf(Unreadable);
  });
});

it("never leaves the box blank", async () => {
  for (const [name, as] of [
    ["a.md", "markdown"],
    ["a.txt", "text"],
    ["a.csv", "table"],
    ["a.md", "source"],
  ] as const)
    await expect(shown("\n\n  \n", name, as), name).rejects.toThrow(
      "only empty lines",
    );
  expect(await shown("<!-- to do -->\n", "a.md", "markdown")).toMatchObject({
    is: "text",
    lines: 2,
  });
});
