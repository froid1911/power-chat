/** Carried over from grant-management with the reader it tests. */
import { describe, expect, it } from "vitest";
import {
  DOCX_MOST_BLOCKS,
  DOCX_MOST_PARTS,
  type DocxBlock,
  type DocxInline,
  type DocxLayout,
  type DocxParagraph,
  type DocxTable,
  readDocx,
} from "./docx.js";
import { makeZip, relations } from "./samples.js";
import { openZip } from "./zip.js";

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
  'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" ' +
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ' +
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:v="urn:schemas-microsoft-com:vml" ' +
  'xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"';

const bytes = (text: string) => new TextEncoder().encode(text);

type DocxOptions = {
  body: string | string[];
  styles?: string;
  numbering?: string;
  rels?: string;
  footnotes?: string;
  endnotes?: string;
  header?: string;
  footer?: string;
  parts?: Record<string, string | Uint8Array>;
};

function makeDocxFile(options: DocxOptions): Uint8Array {
  const files = new Map<string, Uint8Array>();
  const setBytes = (path: string, content: Uint8Array) =>
    files.set(path, content);
  const add = (path: string, inner: string) =>
    setBytes(path, bytes(`${XML}${inner}`));
  setBytes(
    "[Content_Types].xml",
    bytes(
      `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>`,
    ),
  );
  const body = Array.isArray(options.body)
    ? options.body.join("")
    : options.body;
  setBytes(
    "word/document.xml",
    bytes(`${XML}<w:document ${NS}><w:body>${body}</w:body></w:document>`),
  );
  if (options.styles !== undefined)
    add("word/styles.xml", `<w:styles ${NS}>${options.styles}</w:styles>`);
  if (options.numbering !== undefined)
    add(
      "word/numbering.xml",
      `<w:numbering ${NS}>${options.numbering}</w:numbering>`,
    );
  if (options.rels !== undefined)
    add(
      "word/_rels/document.xml.rels",
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${options.rels}</Relationships>`,
    );
  if (options.footnotes !== undefined)
    add(
      "word/footnotes.xml",
      `<w:footnotes ${NS}>${options.footnotes}</w:footnotes>`,
    );
  if (options.endnotes !== undefined)
    add(
      "word/endnotes.xml",
      `<w:endnotes ${NS}>${options.endnotes}</w:endnotes>`,
    );
  if (options.header !== undefined)
    add("word/header1.xml", `<w:hdr ${NS}>${options.header}</w:hdr>`);
  if (options.footer !== undefined)
    add("word/footer1.xml", `<w:ftr ${NS}>${options.footer}</w:ftr>`);
  for (const [path, content] of Object.entries(options.parts ?? {}))
    setBytes(path, typeof content === "string" ? bytes(content) : content);
  return makeZip(Object.fromEntries(files));
}

const laidOut = (file: Uint8Array): Promise<DocxLayout> =>
  readDocx(openZip(file));

const layoutOf = (options: DocxOptions): Promise<DocxLayout> =>
  laidOut(makeDocxFile(options));

function paragraphs(layout: DocxLayout, page = 0): DocxParagraph[] {
  return (layout.pages[page]?.blocks ?? []).filter(
    (block): block is DocxParagraph => block.kind === "PARAGRAPH",
  );
}

function tables(layout: DocxLayout, page = 0): DocxTable[] {
  return (layout.pages[page]?.blocks ?? []).filter(
    (block): block is DocxTable => block.kind === "TABLE",
  );
}

function firstParagraph(layout: DocxLayout, page = 0): DocxParagraph {
  const paragraph = paragraphs(layout, page).at(0);
  if (!paragraph) throw new Error("no paragraph on that page");
  return paragraph;
}

function textInlines(
  block: DocxBlock | undefined,
): Extract<DocxInline, { kind: "TEXT" }>[] {
  if (!block || block.kind !== "PARAGRAPH") return [];
  return block.inlines.filter(
    (inline): inline is Extract<DocxInline, { kind: "TEXT" }> =>
      inline.kind === "TEXT",
  );
}

const wp = (text: string) =>
  `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;

const run = (text: string, rPr = "") =>
  `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ""}<w:t xml:space="preserve">${text}</w:t></w:r>`;

const para = (runs: string, pPr = "") =>
  `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ""}${runs}</w:p>`;

const drawingPicture = (
  rId: string,
  cx = "952500",
  cy = "476250",
  docPr = "",
) =>
  `<w:drawing><wp:inline><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="1" name="Picture" ${docPr}/><a:graphic><a:graphicData><a:blip r:embed="${rId}"/></a:graphicData></a:graphic></wp:inline></w:drawing>`;

describe("a Word file's layout", () => {
  it("lays out a minimal file with A4, base 11 pt and empty optional parts", async () => {
    const layout = await layoutOf({ body: wp("  Harbour plan  ") });
    expect(layout.page).toEqual({
      widthPt: 595.3,
      heightPt: 841.9,
      marginTopPt: 70.9,
      marginRightPt: 70.9,
      marginBottomPt: 70.9,
      marginLeftPt: 70.9,
    });
    expect(layout.baseSizePt).toBe(11);
    expect(layout.font).toBeNull();
    expect(layout.header).toEqual([]);
    expect(layout.footer).toEqual([]);
    expect(layout.notes).toEqual([]);
    expect(layout.pictures).toEqual({});
    expect(layout.cut).toBe(false);
    expect(layout.pages).toHaveLength(1);
    const paragraph = firstParagraph(layout);
    expect(paragraph.align).toBe("left");
    expect(paragraph.heading).toBeNull();
    expect(paragraph.label).toBeNull();
    expect(paragraph.indentPt).toBe(0);
    expect(paragraph.firstLinePt).toBe(0);
    expect(paragraph.spaceBeforePt).toBe(0);
    expect(paragraph.spaceAfterPt).toBe(0);
    expect(paragraph.background).toBeNull();
    expect(paragraph.boxes).toEqual([]);
    expect(paragraph.inlines).toStrictEqual([
      {
        kind: "TEXT",
        text: "  Harbour plan  ",
        style: {
          bold: false,
          italic: false,
          underline: false,
          strike: false,
          position: "baseline",
          sizePt: null,
          color: null,
          background: null,
          caps: "none",
          prompt: false,
        },
        href: null,
      },
    ]);
  });

  it("says what is wrong with a file that isn't one", async () => {
    const word = (parts: Record<string, string>) => laidOut(makeZip(parts));
    expect(() => openZip(bytes("not a zip at all"))).toThrow(/damaged/);
    await expect(word({ "notes.txt": "hello" })).rejects.toThrow(
      /isn't a Word file/,
    );
    await expect(
      word({ "word/styles.xml": `${XML}<w:styles ${NS}/>` }),
    ).rejects.toThrow(/isn't a Word file/);
    await expect(
      word({
        "word/document.xml": `${XML}<w:document ${NS}><w:notBody/></w:document>`,
      }),
    ).rejects.toThrow(/isn't a Word file/);
  });

  it("finds the document under another name", async () => {
    const layout = await laidOut(
      makeZip({
        "_rels/.rels": relations([
          "r1",
          "officeDocument",
          "word/document2.xml",
        ]),
        "word/document2.xml": `${XML}<w:document ${NS}><w:body>${wp("here")}</w:body></w:document>`,
      }),
    );
    expect(textInlines(layout.pages[0].blocks[0])[0].text).toBe("here");
  });

  it("reads document defaults: base size, sanitised font, pPr defaults", async () => {
    const layout = await layoutOf({
      body: wp("Body text"),
      styles: `
        <w:docDefaults>
          <w:rPrDefault><w:rPr><w:rFonts w:ascii="Aptos-Display 2!&amp;"/><w:sz w:val="26"/></w:rPr></w:rPrDefault>
          <w:pPrDefault><w:pPr><w:spacing w:before="120" w:after="240"/><w:jc w:val="both"/></w:pPr></w:pPrDefault>
        </w:docDefaults>`,
    });
    expect(layout.baseSizePt).toBe(13);
    expect(layout.font).toBe("Aptos-Display 2");
    const paragraph = firstParagraph(layout);
    expect(paragraph.align).toBe("justify");
    expect(paragraph.spaceBeforePt).toBe(6);
    expect(paragraph.spaceAfterPt).toBe(12);
    expect(textInlines(paragraph)[0]?.style.sizePt).toBe(13);

    const emptyFont = await layoutOf({
      body: wp("x"),
      styles: `<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="***"/></w:rPr></w:rPrDefault></w:docDefaults>`,
    });
    expect(emptyFont.font).toBeNull();
    expect(emptyFont.baseSizePt).toBe(11);
  });
});

describe("paragraph and run styles", () => {
  it("resolves paragraph and character styles through basedOn chains and guards loops", async () => {
    const layout = await layoutOf({
      body: [
        para(
          `<w:r><w:rPr><w:rStyle w:val="Off"/></w:rPr><w:t>Not bold</w:t></w:r>` +
            `<w:r><w:rPr><w:rStyle w:val="CharChild"/></w:rPr><w:t>Styled</w:t></w:r>`,
          `<w:pStyle w:val="Child"/>`,
        ),
        para(`<w:r><w:t>Loop</w:t></w:r>`, `<w:pStyle w:val="LoopA"/>`),
      ],
      styles: `
        <w:style w:type="paragraph" w:styleId="Base">
          <w:name w:val="Base"/>
          <w:pPr><w:ind w:left="720"/><w:shd w:fill="ABCDEF"/></w:pPr>
          <w:rPr><w:b/><w:i/></w:rPr>
        </w:style>
        <w:style w:type="paragraph" w:styleId="Child">
          <w:name w:val="Child"/>
          <w:basedOn w:val="Base"/>
          <w:pPr><w:spacing w:before="200"/></w:pPr>
          <w:rPr><w:color w:val="FF0000"/></w:rPr>
        </w:style>
        <w:style w:type="paragraph" w:styleId="LoopA">
          <w:name w:val="Loop A"/>
          <w:basedOn w:val="LoopB"/>
          <w:rPr><w:b w:val="false"/></w:rPr>
        </w:style>
        <w:style w:type="paragraph" w:styleId="LoopB">
          <w:name w:val="Loop B"/>
          <w:basedOn w:val="LoopA"/>
          <w:rPr><w:i/></w:rPr>
        </w:style>
        <w:style w:type="character" w:styleId="Off">
          <w:name w:val="Off"/>
          <w:rPr><w:b w:val="0"/></w:rPr>
        </w:style>
        <w:style w:type="character" w:styleId="CharBase">
          <w:name w:val="CharBase"/>
          <w:rPr><w:u/><w:strike/></w:rPr>
        </w:style>
        <w:style w:type="character" w:styleId="CharChild">
          <w:name w:val="CharChild"/>
          <w:basedOn w:val="CharBase"/>
          <w:rPr><w:dstrike w:val="0"/><w:highlight w:val="yellow"/><w:caps/></w:rPr>
        </w:style>
        <w:style w:type="character" w:styleId="EmptyChar"><w:name w:val="Empty"/></w:style>`,
    });
    const first = paragraphs(layout).at(0);
    const second = paragraphs(layout).at(1);
    if (!first || !second) throw new Error("expected two paragraphs");
    expect(first.indentPt).toBe(36);
    expect(first.background).toBe("ABCDEF");
    expect(first.spaceBeforePt).toBe(10);
    const notBold = textInlines(first).at(0);
    const styled = textInlines(first).at(1);
    if (!notBold || !styled) throw new Error("expected two runs");
    expect(notBold.style.bold).toBe(false);
    expect(notBold.style.italic).toBe(true);
    expect(notBold.style.color).toBe("FF0000");
    expect(styled.style.bold).toBe(true);
    expect(styled.style.underline).toBe(true);
    expect(styled.style.strike).toBe(true);
    expect(styled.style.background).toBe("FFFF00");
    expect(styled.style.caps).toBe("all");
    expect(textInlines(second)[0]?.style.italic).toBe(true);
    expect(textInlines(second)[0]?.style.bold).toBe(false);

    const emptyChar = await layoutOf({
      body: para(
        `<w:r><w:rPr><w:rStyle w:val="EmptyChar"/></w:rPr><w:t>Plain</w:t></w:r>`,
      ),
      styles: `<w:style w:type="character" w:styleId="EmptyChar"><w:name w:val="Empty"/></w:style>`,
    });
    expect(textInlines(firstParagraph(emptyChar))[0]?.text).toBe("Plain");
  });

  it("maps run formatting, toggles and hidden text", async () => {
    const layout = await layoutOf({
      body: [
        para(
          `<w:r><w:rPr><w:b/><w:i/><w:u w:val="single"/><w:strike/><w:vertAlign w:val="superscript"/><w:sz w:val="28"/><w:color w:val="00AAFF"/><w:shd w:fill="EEEEEE"/><w:smallCaps/><w:caps/></w:rPr><w:t>Rich</w:t></w:r>` +
            `<w:r><w:rPr><w:b w:val="false"/><w:i w:val="0"/><w:u w:val="none"/><w:strike w:val="0"/><w:dstrike/><w:vertAlign w:val="subscript"/><w:color w:val="auto"/><w:highlight w:val="darkBlue"/><w:caps w:val="0"/><w:smallCaps w:val="false"/></w:rPr><w:t>Second</w:t></w:r>` +
            `<w:r><w:rPr><w:color w:val="12"/><w:highlight w:val="none"/><w:vanish/></w:rPr><w:t>Hidden</w:t></w:r>` +
            `<w:r><w:rPr><w:vanish w:val="0"/><w:vertAlign w:val="baseline"/></w:rPr><w:t>Shown</w:t></w:r>`,
        ),
      ],
    });
    const rich = textInlines(firstParagraph(layout)).at(0);
    const second = textInlines(firstParagraph(layout)).at(1);
    const shown = textInlines(firstParagraph(layout)).at(2);
    if (!rich || !second || !shown)
      throw new Error("expected three visible runs");
    expect(rich.style).toMatchObject({
      bold: true,
      italic: true,
      underline: true,
      strike: true,
      position: "super",
      sizePt: 14,
      color: "00AAFF",
      background: "EEEEEE",
      caps: "small",
    });
    expect(second.style).toMatchObject({
      bold: false,
      italic: false,
      underline: false,
      strike: true,
      position: "sub",
      color: null,
      background: "000080",
      caps: "none",
    });
    expect(shown.text).toBe("Shown");
    expect(shown.style.position).toBe("baseline");
    expect(
      textInlines(firstParagraph(layout)).some(
        (each) => each.text === "Hidden",
      ),
    ).toBe(false);
  });

  it("keeps text struck out when only the double line is off", async () => {
    const layout = await layoutOf({
      body: para(
        run("Old", '<w:strike/><w:dstrike w:val="0"/>') +
          run("Kept", '<w:strike w:val="0"/><w:dstrike w:val="0"/>') +
          run("Twice", '<w:dstrike/><w:strike w:val="0"/>'),
      ),
    });
    expect(
      textInlines(firstParagraph(layout)).map(({ text, style }) => [
        text,
        style.strike,
      ]),
    ).toEqual([
      ["Old", true],
      ["Kept", false],
      ["Twice", true],
    ]);
  });

  it("shows a highlight over the shading of the same text", async () => {
    const white = '<w:shd w:val="clear" w:color="auto" w:fill="FFFFFF"/>';
    const layout = await layoutOf({
      styles: `<w:style w:type="character" w:styleId="Grey"><w:name w:val="Grey"/><w:rPr><w:shd w:fill="EEEEEE"/></w:rPr></w:style>`,
      body: para(
        run("Marked", `<w:highlight w:val="yellow"/>${white}`) +
          run("Plain", white) +
          run("Auto", '<w:highlight w:val="green"/><w:shd w:fill="auto"/>') +
          run("Styled", '<w:rStyle w:val="Grey"/><w:highlight w:val="none"/>'),
      ),
    });
    expect(
      textInlines(firstParagraph(layout)).map(({ text, style }) => [
        text,
        style.background,
      ]),
    ).toEqual([
      ["Marked", "FFFF00"],
      ["Plain", "FFFFFF"],
      ["Auto", "00FF00"],
      ["Styled", "EEEEEE"],
    ]);
  });

  it("reads alignment, indentation, spacing, shading and headings", async () => {
    const layout = await layoutOf({
      body: [
        para(
          `<w:r><w:t>Heading by outline</w:t></w:r>`,
          `<w:outlineLvl w:val="1"/>`,
        ),
        para(`<w:r><w:t>Body text</w:t></w:r>`, `<w:outlineLvl w:val="9"/>`),
        para(`<w:r><w:t>Heading by name</w:t></w:r>`, `<w:pStyle w:val="H2"/>`),
        para(`<w:r><w:t>Title text</w:t></w:r>`, `<w:pStyle w:val="Title"/>`),
        para(
          `<w:r><w:t>Indented</w:t></w:r>`,
          `<w:jc w:val="right"/><w:ind w:start="400" w:hanging="200"/><w:spacing w:before="100" w:after="160"/><w:shd w:fill="A0B0C0"/>`,
        ),
        para(
          `<w:r><w:t>Centered</w:t></w:r>`,
          `<w:jc w:val="center"/><w:ind w:firstLine="120"/>`,
        ),
        para(`<w:r><w:t>Start</w:t></w:r>`, `<w:jc w:val="start"/>`),
        para(`<w:r><w:t>End</w:t></w:r>`, `<w:jc w:val="end"/>`),
        para(`<w:r><w:t>Distribute</w:t></w:r>`, `<w:jc w:val="distribute"/>`),
      ],
      styles: `
        <w:style w:type="paragraph" w:styleId="H2"><w:name w:val="heading 2"/></w:style>
        <w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/></w:style>`,
    });
    const list = paragraphs(layout);
    expect(list.map((each) => each.heading)).toStrictEqual([
      2,
      null,
      2,
      1,
      null,
      null,
      null,
      null,
      null,
    ]);
    expect(list[4]).toMatchObject({
      align: "right",
      indentPt: 20,
      firstLinePt: -10,
      spaceBeforePt: 5,
      spaceAfterPt: 8,
      background: "A0B0C0",
    });
    expect(list[5]).toMatchObject({ align: "center", firstLinePt: 6 });
    expect(list[6]?.align).toBe("left");
    expect(list[7]?.align).toBe("right");
    expect(list[8]?.align).toBe("justify");
  });

  it("keeps inserted text and skips deleted text, field codes and fallbacks", async () => {
    const layout = await layoutOf({
      body: `
        <w:p>
          <w:del><w:r><w:delText>Deleted</w:delText></w:r></w:del>
          <w:moveFrom><w:r><w:t>Moved away</w:t></w:r></w:moveFrom>
          <w:ins><w:r><w:t>Inserted </w:t></w:r></w:ins>
          <w:moveTo><w:r><w:t>moved in </w:t></w:r></w:moveTo>
          <w:r><w:instrText> PAGE </w:instrText><w:fldChar w:fldCharType="begin"/><w:t>Result</w:t></w:r>
          <w:r><w:delText>gone</w:delText><w:delInstrText>gone</w:delInstrText></w:r>
          <w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:t>Choice</w:t></mc:Choice><mc:Fallback><w:t>Fallback</w:t></mc:Fallback></mc:AlternateContent></w:r>
        </w:p>`,
    });
    expect(
      textInlines(firstParagraph(layout)).map((each) => each.text),
      // Text that looks the same is joined, whichever run it came from.
    ).toStrictEqual(["Inserted moved in ResultChoice"]);
  });

  it("handles tabs, breaks, hyphens and page breaks inside a paragraph", async () => {
    const layout = await layoutOf({
      body: `${para(
        `<w:r><w:t>One</w:t><w:tab/><w:t>Two</w:t><w:br/><w:t>Three</w:t><w:cr/><w:t>Four</w:t><w:noBreakHyphen/><w:t>Five</w:t><w:softHyphen/><w:t>Six</w:t></w:r>` +
          `<w:r><w:br w:type="page"/><w:t>On page two</w:t></w:r>`,
      )}${wp("Next page paragraph")}`,
    });
    expect(layout.pages).toHaveLength(2);
    const first = paragraphs(layout, 0);
    expect(first).toHaveLength(1);
    expect(first[0]?.inlines.map((each) => each.kind)).toStrictEqual([
      "TEXT",
      "TAB",
      "TEXT",
      "BREAK",
      "TEXT",
      "BREAK",
      "TEXT",
    ]);
    expect(textInlines(first[0]).map((each) => each.text)).toStrictEqual([
      "One",
      "Two",
      "Three",
      "Four-FiveSix",
    ]);
    expect(
      paragraphs(layout, 1).map((each) => textInlines(each)[0]?.text),
    ).toStrictEqual(["On page two", "Next page paragraph"]);
  });

  it("treats a trailing page break as a break before the next block", async () => {
    const layout = await layoutOf({
      body: `${para(`<w:r><w:t>Before</w:t><w:br w:type="page"/></w:r>`)}${wp("After")}`,
    });
    expect(layout.pages).toHaveLength(2);
    expect(paragraphs(layout, 0)).toHaveLength(1);
    expect(
      paragraphs(layout, 1).map((each) => textInlines(each)[0]?.text),
    ).toStrictEqual(["After"]);
  });

  it("begins a new page where a paragraph or its style says so", async () => {
    const chapter = (text: string, pPr = "") =>
      para(run(text), `<w:pStyle w:val="Chapter"/>${pPr}`);
    const layout = await layoutOf({
      styles: `<w:style w:type="paragraph" w:styleId="Chapter"><w:name w:val="heading 1"/><w:pPr><w:pageBreakBefore/></w:pPr></w:style>`,
      body: [
        chapter("One"),
        wp("Text"),
        chapter("Two"),
        chapter("Same page", '<w:pageBreakBefore w:val="0"/>'),
        para('<w:r><w:br w:type="page"/></w:r>'),
        chapter("Three"),
        para(run("Alone"), "<w:pageBreakBefore/>"),
      ],
    });
    expect(
      layout.pages.map((_, page) =>
        paragraphs(layout, page).flatMap((each) =>
          textInlines(each).map(({ text }) => text),
        ),
      ),
    ).toEqual([["One", "Text"], ["Two", "Same page"], ["Three"], ["Alone"]]);
  });

  it("keeps the parts of a header apart that alignment tabs set", async () => {
    const tab = (alignment: string) =>
      `<w:r><w:ptab w:relativeTo="margin" w:alignment="${alignment}" w:leader="none"/></w:r>`;
    const layout = await layoutOf({
      body: `${wp("Body")}<w:sectPr><w:headerReference w:type="default" r:id="rHeader"/></w:sectPr>`,
      rels: '<Relationship Id="rHeader" Type="header" Target="header1.xml"/>',
      header: para(
        run("Report") + tab("center") + run("Draft") + tab("right") + run("26"),
      ),
    });
    const [header] = layout.header;
    expect(
      header.kind === "PARAGRAPH" &&
        header.inlines.map((each) =>
          each.kind === "TEXT" ? each.text : each.kind,
        ),
    ).toEqual(["Report", "TAB", "Draft", "TAB", "26"]);
  });

  it("maps Symbol, Wingdings and private-use characters", async () => {
    const chr = (...points: number[]) => String.fromCodePoint(...points);
    const symbols = [
      ["F0B7", "•"],
      ["F0A7", "▪"],
      ["F0D8", "➢"],
      ["F076", "❖"],
      ["F0FC", "✓"],
      ["F06F", "□"],
      ["F0A8", "□"],
      ["F0FE", "☑"],
      ["F0FD", "☒"],
      ["F078", "☒"],
      ["F0A1", "○"],
      ["F06C", "●"],
      ["F06E", "■"],
      ["F0E0", "→"],
      ["F0E8", "➔"],
    ];
    const layout = await layoutOf({
      body: para(
        symbols
          .map(
            ([hex]) => `<w:r><w:sym w:font="Wingdings" w:char="${hex}"/></w:r>`,
          )
          .join("") +
          ["F0B7", "F0A3", "F0B0", "F06D", "F0A7", "00A3", "006D", "0020"]
            .map((hex) => `<w:r><w:sym w:font="Symbol" w:char="${hex}"/></w:r>`)
            .join("") +
          `<w:r><w:sym w:font="Wingdings" w:char="F123"/></w:r>` +
          `<w:r><w:sym w:char="0041"/></w:r>` +
          `<w:r><w:sym/></w:r>` +
          `<w:r><w:sym w:char="ZZ"/></w:r>` +
          `<w:r><w:rPr><w:rFonts w:ascii="Symbol"/></w:rPr><w:t>${chr(0xf0b7)}${chr(0xf1a0)}A${chr(0xf0000)}${chr(0x100000)}</w:t></w:r>` +
          `<w:r><w:rPr><w:rFonts w:hAnsi="Wingdings"/></w:rPr><w:t>${chr(0xf0fc)}</w:t></w:r>` +
          `<w:r><w:t>${chr(0xf0b7)}</w:t></w:r>`,
      ),
    });
    expect(
      textInlines(firstParagraph(layout))
        .map((each) => each.text)
        .join(""),
    ).toBe(
      `${symbols.map(([, mapped]) => mapped).join("")}•≤°μ♣≤μ •A••A••✓${chr(0xf0b7)}`,
    );
  });
});

it("shows signs as the font has them that the file names", async () => {
  const font = (name: string) =>
    `<w:rFonts w:ascii="${name}" w:hAnsi="${name}"/>`;
  const bullets = [
    ["Wingdings 3", "\uf075", "▶"],
    ["Wingdings 3", "\uf0fc", "•"],
    ["Wingdings", "\uf075", "◆"],
    ["Wingdings", "§", "▪"],
    ["Webdings", "n", "■"],
    ["Symbol", "·", "•"],
    ["Symbol", "-", "-"],
    ["Courier New", "o", "o"],
  ];
  const layout = await layoutOf({
    styles: `<w:style w:type="paragraph" w:styleId="Signs"><w:rPr>${font("Wingdings")}</w:rPr></w:style>`,
    numbering: `<w:abstractNum w:abstractNumId="0">${bullets
      .map(
        ([name, sign], at) =>
          `<w:lvl w:ilvl="${at}"><w:numFmt w:val="bullet"/><w:lvlText w:val="${sign}"/><w:rPr>${font(name)}</w:rPr></w:lvl>`,
      )
      .join(
        "",
      )}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>`,
    body: [
      ...bullets.map((_, at) =>
        para(
          run("x"),
          `<w:numPr><w:ilvl w:val="${at}"/><w:numId w:val="1"/></w:numPr>`,
        ),
      ),
      para(
        `<w:r><w:sym w:font="Wingdings 3" w:char="F075"/><w:sym w:font="Wingdings" w:char="F075"/><w:sym w:font="Wingdings" w:char="00FC"/></w:r>` +
          run(" ü", font("Wingdings")) +
          run(" u", font("Wingdings 3")) +
          run(" An", font("Symbol")),
      ),
      para(
        run("ü") + run(" next", '<w:rFonts w:asciiTheme="minorHAnsi"/>'),
        '<w:pStyle w:val="Signs"/>',
      ),
    ],
  });
  const shown = paragraphs(layout);
  expect(shown.slice(0, bullets.length).map(({ label }) => label)).toEqual(
    bullets.map(([, , sign]) => sign),
  );
  expect(
    shown.slice(bullets.length).map((each) =>
      textInlines(each)
        .map(({ text }) => text)
        .join(""),
    ),
  ).toEqual(["▶◆✓ ✓ ▶ An", "✓ next"]);
});

describe("lists", () => {
  it("counts numbers per numId, restarts deeper levels and formats all markers", async () => {
    const layout = await layoutOf({
      body: [
        para(
          `<w:r><w:t>First</w:t></w:r>`,
          `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>`,
        ),
        para(
          `<w:r><w:t>Nested a</w:t></w:r>`,
          `<w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr>`,
        ),
        para(
          `<w:r><w:t>Nested b</w:t></w:r>`,
          `<w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr>`,
        ),
        para(`<w:r><w:t>Second</w:t></w:r>`, `<w:pStyle w:val="ListStyle"/>`),
        para(
          `<w:r><w:t>Nested restarts</w:t></w:r>`,
          `<w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr>`,
        ),
        para(
          `<w:r><w:t>Bullet</w:t></w:r>`,
          `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr>`,
        ),
        para(
          `<w:r><w:t>No marker</w:t></w:r>`,
          `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="3"/></w:numPr>`,
        ),
        para(
          `<w:r><w:t>Zero</w:t></w:r>`,
          `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="0"/></w:numPr>`,
        ),
      ],
      styles: `<w:style w:type="paragraph" w:styleId="ListStyle"><w:name w:val="List"/><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr></w:style>`,
      numbering: `
        <w:abstractNum w:abstractNumId="0">
          <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl>
          <w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="lowerLetter"/><w:lvlText w:val="%2)"/></w:lvl>
        </w:abstractNum>
        <w:abstractNum w:abstractNumId="1">
          <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="&#xF0B7;"/><w:rPr><w:rFonts w:ascii="Symbol"/></w:rPr></w:lvl>
        </w:abstractNum>
        <w:abstractNum w:abstractNumId="2">
          <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="none"/><w:lvlText w:val=""/></w:lvl>
        </w:abstractNum>
        <w:num w:numId="1"><w:abstractNumId w:val="0"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>
        <w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>
        <w:num w:numId="3"><w:abstractNumId w:val="2"/></w:num>`,
    });
    const labels = paragraphs(layout).map((each) => each.label);
    expect(labels).toStrictEqual([
      "1.",
      "a)",
      "b)",
      "2.",
      "a)",
      "•",
      null,
      null,
    ]);
  });

  it("formats decimalZero, letters, roman, start overrides and ignores missing lists", async () => {
    const layout = await layoutOf({
      body: [
        para(
          `<w:r><w:t>Zero</w:t></w:r>`,
          `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>`,
        ),
        para(
          `<w:r><w:t>Upper</w:t></w:r>`,
          `<w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr>`,
        ),
        para(
          `<w:r><w:t>Lower roman</w:t></w:r>`,
          `<w:numPr><w:ilvl w:val="2"/><w:numId w:val="1"/></w:numPr>`,
        ),
        para(
          `<w:r><w:t>Upper roman</w:t></w:r>`,
          `<w:numPr><w:ilvl w:val="3"/><w:numId w:val="1"/></w:numPr>`,
        ),
        para(
          `<w:r><w:t>Missing</w:t></w:r>`,
          `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="9"/></w:numPr>`,
        ),
        para(
          `<w:r><w:t>Missing abstract</w:t></w:r>`,
          `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="8"/></w:numPr>`,
        ),
        para(
          `<w:r><w:t>Missing level</w:t></w:r>`,
          `<w:numPr><w:ilvl w:val="5"/><w:numId w:val="1"/></w:numPr>`,
        ),
      ],
      numbering: `
        <w:abstractNum w:abstractNumId="0">
          <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimalZero"/><w:lvlText w:val="%1"/></w:lvl>
          <w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="upperLetter"/><w:lvlText w:val="%2."/></w:lvl>
          <w:lvl w:ilvl="2"><w:start w:val="4"/><w:numFmt w:val="lowerRoman"/><w:lvlText w:val="%3"/></w:lvl>
          <w:lvl w:ilvl="3"><w:start w:val="9"/><w:numFmt w:val="upperRoman"/><w:lvlText w:val="%4"/></w:lvl>
        </w:abstractNum>
        <w:num w:numId="1"><w:abstractNumId w:val="0"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="5"/></w:lvlOverride></w:num>
        <w:num w:numId="8"><w:abstractNumId w:val="7"/></w:num>`,
    });
    expect(paragraphs(layout).map((each) => each.label)).toStrictEqual([
      "05",
      "A.",
      "iv",
      "IX",
      null,
      null,
      null,
    ]);
  });
});

describe("tables", () => {
  it("lays out grid columns, spans, vertical merges, borders and cell styling", async () => {
    const layout = await layoutOf({
      body: `
        <w:tbl>
          <w:tblPr>
            <w:tblStyle w:val="Grid"/>
            <w:tblBorders><w:insideH w:val="single" w:sz="12"/><w:tl2br w:val="single"/></w:tblBorders>
          </w:tblPr>
          <w:tblGrid><w:gridCol w:w="3000"/><w:gridCol w:w="1000"/></w:tblGrid>
          <w:tr>
            <w:tc>
              <w:tcPr><w:gridSpan w:val="2"/><w:shd w:fill="CCDDEE"/><w:vAlign w:val="center"/></w:tcPr>
              ${wp("Wide header")}
            </w:tc>
          </w:tr>
          <w:tr>
            <w:tc>
              <w:tcPr><w:vMerge w:val="restart"/></w:tcPr>
              ${wp("Tall")}
            </w:tc>
            <w:tc>
              <w:tcPr><w:tcBorders><w:top w:val="none"/><w:left w:val="single" w:sz="4"/></w:tcBorders><w:vAlign w:val="bottom"/></w:tcPr>
              ${wp("Top right")}
            </w:tc>
          </w:tr>
          <w:tr>
            <w:tc><w:tcPr><w:vMerge/></w:tcPr>${wp("Continued")}</w:tc>
            <w:tc><w:tcPr><w:tcBorders><w:right w:val="single" w:sz="24"/></w:tcBorders></w:tcPr>${wp("Bottom right")}</w:tc>
          </w:tr>
        </w:tbl>`,
      styles: `
        <w:style w:type="table" w:styleId="BaseGrid">
          <w:name w:val="Base Grid"/>
          <w:tblPr><w:tblBorders>
            <w:top w:val="single" w:sz="4"/>
            <w:left w:val="nil"/>
            <w:bottom w:val="single" w:sz="4"/>
            <w:right w:val="single" w:sz="4"/>
            <w:insideV w:val="single" w:sz="4"/>
          </w:tblBorders></w:tblPr>
        </w:style>
        <w:style w:type="table" w:styleId="Grid">
          <w:name w:val="Grid"/>
          <w:basedOn w:val="BaseGrid"/>
          <w:tcPr><w:tcBorders><w:insideH w:val="single" w:sz="4"/></w:tcBorders></w:tcPr>
        </w:style>`,
    });
    const table = tables(layout).at(0);
    if (!table) throw new Error("expected table");
    expect(table.columns[0]).toBeCloseTo(75);
    expect(table.columns[1]).toBeCloseTo(25);
    expect(table.columns.reduce((sum, share) => sum + share, 0)).toBeCloseTo(
      100,
    );
    expect(table.rows).toHaveLength(3);
    const header = table.rows.at(0)?.at(0);
    expect(header?.colSpan).toBe(2);
    expect(header?.background).toBe("CCDDEE");
    expect(header?.verticalAlign).toBe("middle");
    expect(header?.borders).toStrictEqual({
      top: "thin",
      right: "thin",
      bottom: "thick",
      left: "none",
    });
    const tall = table.rows.at(1)?.at(0);
    expect(tall?.rowSpan).toBe(2);
    expect(textInlines(tall?.blocks[0])[0]?.text).toBe("Tall");
    expect(table.rows[1]).toHaveLength(2);
    expect(table.rows[2]).toHaveLength(1);
    expect(textInlines(table.rows.at(2)?.at(0)?.blocks[0])[0]?.text).toBe(
      "Bottom right",
    );
    expect(
      paragraphs(layout).some(
        (each) => textInlines(each)[0]?.text === "Continued",
      ),
    ).toBe(false);
    const topRight = table.rows.at(1)?.at(1);
    expect(topRight?.verticalAlign).toBe("bottom");
    expect(topRight?.borders.top).toBe("none");
    expect(topRight?.borders.left).toBe("thin");
    expect(topRight?.borders.right).toBe("thin");
    expect(topRight?.borders.bottom).toBe("thick");
    const bottomRight = table.rows.at(2)?.at(0);
    expect(bottomRight?.borders.right).toBe("thick");
    expect(bottomRight?.borders.top).toBe("thick");
    expect(bottomRight?.borders.bottom).toBe("thin");
    expect(bottomRight?.borders.left).toBe("thin");
  });

  it("gives equal columns, no borders, spans, nested tables and start/end sides", async () => {
    const layout = await layoutOf({
      styles: `<w:style w:type="table" w:styleId="EmptyTable"><w:name w:val="Empty"/><w:tblPr/><w:tcPr/></w:style>`,
      body: `
        <w:tbl>
          <w:tblPr><w:tblBorders><w:start w:val="single"/><w:end w:val="single" w:sz="12"/></w:tblBorders></w:tblPr>
          <w:tblGrid><w:gridCol/><w:gridCol/></w:tblGrid>
          <w:tr>
            <w:tc>${para(
              `<w:r><w:t>Outer</w:t></w:r>`,
            )}<w:tbl><w:tr><w:tc>${wp("Nested")}</w:tc></w:tr></w:tbl></w:tc>
            <w:tc><w:tcPr><w:vAlign w:val="top"/></w:tcPr>${wp("Right")}</w:tc>
          </w:tr>
        </w:tbl>
        <w:tbl><w:tblPr><w:tblStyle w:val="EmptyTable"/></w:tblPr><w:tr><w:tc>${wp("Bare")}</w:tc></w:tr></w:tbl>
        <w:tbl>
          <w:tblGrid><w:gridCol w:w="1440"/></w:tblGrid>
          <w:tr><w:tc>${wp("Single")}</w:tc></w:tr>
        </w:tbl>
        <w:tbl>
          <w:tr><w:tc><w:tcPr><w:vMerge w:val="restart"/></w:tcPr>${wp("Starts")}</w:tc></w:tr>
          <w:tr><w:tc>${wp("Ends")}</w:tc></w:tr>
          <w:tr><w:tc><w:tcPr><w:vMerge/></w:tcPr>${wp("Orphan")}</w:tc></w:tr>
        </w:tbl>`,
    });
    const outer = tables(layout).at(0);
    const bare = tables(layout).at(1);
    const single = tables(layout).at(2);
    const merges = tables(layout).at(3);
    if (!outer || !bare || !single || !merges)
      throw new Error("expected four tables");
    expect(outer.columns).toHaveLength(2);
    expect(outer.columns.reduce((sum, share) => sum + share, 0)).toBeCloseTo(
      100,
    );
    expect(outer.rows.at(0)?.at(0)?.borders.left).toBe("thin");
    expect(outer.rows.at(0)?.at(1)?.borders.right).toBe("thick");
    expect(bare.columns).toEqual([100]);
    expect(bare.rows.at(0)?.at(0)?.borders).toStrictEqual({
      top: "none",
      right: "none",
      bottom: "none",
      left: "none",
    });
    expect(single.columns).toEqual([100]);
    expect(merges.rows.at(2)?.at(0)?.rowSpan).toBe(1);
    expect(textInlines(merges.rows.at(2)?.at(0)?.blocks[0])[0]?.text).toBe(
      "Orphan",
    );
    const nested = outer.rows.at(0)?.at(0)?.blocks[1];
    expect(nested?.kind).toBe("TABLE");
    if (nested?.kind !== "TABLE") throw new Error("expected nested table");
    expect(textInlines(nested.rows.at(0)?.at(0)?.blocks[0])[0]?.text).toBe(
      "Nested",
    );
  });
});

it("begins a table on the right that the file writes from there", async () => {
  const cells = `<w:tc>${wp("first")}</w:tc><w:tc>${wp("last")}</w:tc>`;
  const table = (settings: string) =>
    `<w:tbl><w:tblPr>${settings}<w:tblBorders><w:left w:val="single" w:sz="24"/><w:insideV w:val="single" w:sz="4"/></w:tblBorders></w:tblPr><w:tblGrid><w:gridCol w:w="1"/><w:gridCol w:w="3"/></w:tblGrid><w:tr>${cells}</w:tr></w:tbl>`;
  const layout = await layoutOf({
    body: [
      table("<w:bidiVisual/>"),
      table('<w:bidiVisual w:val="0"/>'),
      table(""),
    ],
  });
  expect(tables(layout).map(({ rtl }) => rtl)).toEqual([true, false, false]);
  // Its "left" side is where a row begins.
  const sides = tables(layout).map(({ rows: [row] }) =>
    row.map(({ borders }) => [borders.left, borders.right]),
  );
  expect(sides).toEqual([
    [
      ["thin", "thick"],
      ["none", "thin"],
    ],
    [
      ["thick", "thin"],
      ["thin", "none"],
    ],
    [
      ["thick", "thin"],
      ["thin", "none"],
    ],
  ]);
});

it("begins a table on the right when its style says so", async () => {
  const style = (id: string, inside: string) =>
    `<w:style w:type="table" w:styleId="${id}">${inside}</w:style>`;
  const table = (id: string, own = "") =>
    `<w:tbl><w:tblPr><w:tblStyle w:val="${id}"/>${own}</w:tblPr><w:tr><w:tc>${wp("a")}</w:tc></w:tr></w:tbl>`;
  const layout = await layoutOf({
    styles:
      style("Right", "<w:tblPr><w:bidiVisual/></w:tblPr>") +
      style("Based", '<w:basedOn w:val="Right"/>') +
      style(
        "Left",
        '<w:basedOn w:val="Right"/><w:tblPr><w:bidiVisual w:val="0"/></w:tblPr>',
      ),
    body: [
      table("Right"),
      table("Based"),
      table("Left"),
      table("Right", '<w:bidiVisual w:val="0"/>'),
      table("Left", "<w:bidiVisual/>"),
    ],
  });
  expect(tables(layout).map(({ rtl }) => rtl)).toEqual([
    ...[true, true, false, false, true],
  ]);
});

it("begins a row further in also where the file lists no columns", async () => {
  const cell = (text: string) => `<w:tc>${wp(text)}</w:tc>`;
  const table = (grid: string, free: string) =>
    `<w:tbl>${grid}<w:tr>${cell("a")}${cell("b")}</w:tr><w:tr><w:trPr><w:gridBefore w:val="${free}"/></w:trPr>${cell("c")}</w:tr></w:tbl>`;
  const layout = await layoutOf({
    body: [table("", "1"), table("<w:tblGrid/>", "1"), table("", "4000000000")],
  });
  expect(
    tables(layout).map(({ columns, rows }) => [
      columns.length,
      rows[1].map(({ colSpan }) => colSpan),
    ]),
  ).toEqual([
    [2, [1, 1]],
    [2, [1, 1]],
    [63, [62, 1]],
  ]);
});

it("begins a row further in where the file leaves columns free", async () => {
  const cell = (text: string, merge = "") =>
    `<w:tc><w:tcPr>${merge}</w:tcPr>${wp(text)}</w:tc>`;
  const starts = '<w:vMerge w:val="restart"/>';
  const free = (columns: string) =>
    `<w:trPr><w:gridBefore w:val="${columns}"/></w:trPr>`;
  const layout = await layoutOf({
    body: `<w:tbl>
      <w:tblPr><w:tblBorders><w:left w:val="single" w:sz="24"/><w:right w:val="single" w:sz="24"/><w:insideV w:val="single" w:sz="4"/></w:tblBorders></w:tblPr>
      <w:tblGrid><w:gridCol w:w="1"/><w:gridCol w:w="1"/><w:gridCol w:w="1"/></w:tblGrid>
      <w:tr>${cell("a")}${cell("b", starts)}${cell("c")}</w:tr>
      <w:tr>${free("1")}${cell("", "<w:vMerge/>")}${cell("d")}</w:tr>
      <w:tr>${free("2")}${cell("e")}</w:tr>
      <w:tr>${free("-1")}${cell("f")}</w:tr>
      <w:tr>${free("4000000000")}${cell("g")}</w:tr></w:tbl>`,
  });
  const [{ columns, rows }] = tables(layout);
  expect(columns).toHaveLength(3);
  expect(
    rows.map((row) =>
      row.map(({ blocks, colSpan, rowSpan, borders }) => [
        textInlines(blocks[0])[0]?.text ?? null,
        ...[colSpan, rowSpan, borders.left, borders.right],
      ]),
    ),
  ).toEqual([
    [
      ["a", 1, 1, "thick", "thin"],
      ["b", 1, 2, "thin", "thin"],
      ["c", 1, 1, "thin", "thick"],
    ],
    [
      [null, 1, 1, "none", "none"],
      ["d", 1, 1, "thin", "thick"],
    ],
    [
      [null, 2, 1, "none", "none"],
      ["e", 1, 1, "thick", "thick"],
    ],
    [["f", 1, 1, "thick", "thin"]],
    [
      [null, 2, 1, "none", "none"],
      ["g", 1, 1, "thick", "thick"],
    ],
  ]);
});

it("shows rows and cells of a table that are in content controls", async () => {
  const cell = (text: string) => `<w:tc>${wp(text)}</w:tc>`;
  const control = (inner: string, settings = "") =>
    `<w:sdt><w:sdtPr>${settings}</w:sdtPr><w:sdtContent>${inner}</w:sdtContent></w:sdt>`;
  const layout = await layoutOf({
    body: `<w:tbl><w:tblGrid><w:gridCol w:w="1"/><w:gridCol w:w="1"/></w:tblGrid>
      <w:tr>${control(cell("Name"), "<w:showingPlcHdr/>")}${cell("Date")}</w:tr>
      ${control(control(`<w:tr>${cell("a")}${cell("b")}</w:tr>`) + control(`<w:tr>${cell("c")}<w:customXml>${cell("d")}</w:customXml></w:tr>`))}
      <w:del><w:tr>${cell("gone")}</w:tr></w:del>
      <w:tr>${cell("e")}${cell("f")}</w:tr></w:tbl>`,
  });
  const said = tables(layout)[0].rows.map((row) =>
    row.map(({ blocks }) => textInlines(blocks[0])[0]),
  );
  expect(said.map((row) => row.map(({ text }) => text))).toEqual([
    ["Name", "Date"],
    ["a", "b"],
    ["c", "d"],
    ["e", "f"],
  ]);
  expect(said[0].map(({ style }) => style.prompt)).toEqual([true, false]);
});

describe("links, pictures and text boxes", () => {
  it("keeps safe external links and drops unsafe, internal and anchor-only links", async () => {
    const layout = await layoutOf({
      body: para(
        `<w:hyperlink r:id="rHttps"><w:r><w:t>Website</w:t></w:r></w:hyperlink>` +
          `<w:hyperlink r:id="rMail"><w:r><w:t>Email</w:t></w:r></w:hyperlink>` +
          `<w:hyperlink r:id="rScript"><w:r><w:t>Script</w:t></w:r></w:hyperlink>` +
          `<w:hyperlink r:id="rInternal"><w:r><w:t>Internal</w:t></w:r></w:hyperlink>` +
          `<w:hyperlink w:anchor="section1"><w:r><w:t>Anchor</w:t></w:r></w:hyperlink>` +
          `<w:hyperlink r:id="rBad"><w:r><w:t>Bad URL</w:t></w:r></w:hyperlink>`,
      ),
      rels: `
        <Relationship Id="rHttps" Type="hyperlink" Target="https://funder.example/call" TargetMode="External"/>
        <Relationship Id="rMail" Type="hyperlink" Target="mailto:info@funder.example" TargetMode="External"/>
        <Relationship Id="rScript" Type="hyperlink" Target="javascript:alert(1)" TargetMode="External"/>
        <Relationship Id="rInternal" Type="hyperlink" Target="word/document.xml"/>
        <Relationship Id="rBad" Type="hyperlink" Target="not a url" TargetMode="External"/>`,
    });
    expect(
      textInlines(firstParagraph(layout)).map((each) => [each.text, each.href]),
    ).toStrictEqual([
      ["Website", "https://funder.example/call"],
      ["Email", "mailto:info@funder.example"],
      // None of these links is kept, so they read as one piece of text.
      ["ScriptInternalAnchorBad URL", null],
    ]);
  });

  it("shows raster pictures, names those it can't show, and reads legacy pict", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const emf = new Uint8Array([1, 2, 3]);
    const layout = await layoutOf({
      body: para(
        `<w:r>${drawingPicture("rPng", "914400", "457200", 'descr="Harbour map"')}</w:r>` +
          `<w:r>${drawingPicture("rEmf", "100000", "100000", 'title="Vector"')}</w:r>` +
          `<w:r><w:pict><v:shape><v:imagedata r:id="rPng"/></v:shape></w:pict></w:r>` +
          `<w:r>${drawingPicture("rMissing", "100", "100")}</w:r>` +
          `<w:r>${drawingPicture("rExternal", "100", "100")}</w:r>` +
          `<w:r><w:drawing><wp:inline><a:blip r:embed="rPng"/></wp:inline></w:drawing></w:r>` +
          `<w:r>${drawingPicture("rPng", "", "", 'descr="" title="Title fallback"')}</w:r>` +
          `<w:r><w:pict/></w:r>`,
      ),
      rels: `
        <Relationship Id="rPng" Type="image" Target="media/image1.png"/>
        <Relationship Id="rEmf" Type="image" Target="media/image2.emf"/>
        <Relationship Id="rMissing" Type="image" Target="media/missing.gif"/>
        <Relationship Id="rExternal" Type="image" Target="https://example.org/a.png" TargetMode="External"/>`,
      parts: {
        "word/media/image1.png": png,
        "word/media/image2.emf": emf,
      },
    });
    const all = firstParagraph(layout).inlines;
    const isShown = (inline: DocxInline) =>
      inline.kind === "PICTURE" && inline.picture !== "";
    // A drawing for Windows, one that is missing, and one from elsewhere.
    expect(all.filter((inline) => !isShown(inline))).toMatchObject([
      { kind: "PICTURE", alt: "Vector", widthPx: 10 },
      { kind: "PICTURE", alt: "" },
      { kind: "PICTURE", alt: "" },
    ]);
    const inlines = all.filter(isShown);
    expect(inlines).toHaveLength(4);
    expect(inlines[0]).toStrictEqual({
      kind: "PICTURE",
      picture: "word/media/image1.png",
      widthPx: 96,
      heightPx: 48,
      alt: "Harbour map",
    });
    expect(inlines[1]).toStrictEqual({
      kind: "PICTURE",
      picture: "word/media/image1.png",
      widthPx: null,
      heightPx: null,
      alt: "",
    });
    expect(inlines[2]).toStrictEqual({
      kind: "PICTURE",
      picture: "word/media/image1.png",
      widthPx: null,
      heightPx: null,
      alt: "",
    });
    expect(inlines[3]).toStrictEqual({
      kind: "PICTURE",
      picture: "word/media/image1.png",
      widthPx: null,
      heightPx: null,
      alt: "Title fallback",
    });
    const picture = layout.pictures["word/media/image1.png"];
    expect([picture.type, picture.size]).toEqual(["image/png", 4]);
    expect(Object.keys(layout.pictures)).toStrictEqual([
      "word/media/image1.png",
    ]);
  });

  it("shows every picture of a group, each in its own size", async () => {
    const pic = (id: string, cx: number, cy: number, more = "") =>
      `<pic:pic><pic:nvPicPr><pic:cNvPr id="2" name="p" ${more}/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${id}"/></pic:blipFill><pic:spPr><a:xfrm><a:ext cx="${cx}" cy="${cy}"/></a:xfrm></pic:spPr></pic:pic>`;
    const frame = (size: number, inside: number) =>
      `<a:xfrm><a:ext cx="${size}" cy="${size}"/><a:chExt cx="${inside}" cy="${inside}"/></a:xfrm>`;
    const shape = (id: string) =>
      `<v:shape><v:imagedata r:id="${id}"/></v:shape>`;
    const layout = await layoutOf({
      body: [
        `<w:p><w:r><w:drawing><wp:inline><wp:extent cx="1905000" cy="1905000"/><wp:docPr id="1" name="g" descr="Two boats"/><a:graphic><a:graphicData><wpg:wgp><wpg:grpSpPr>${frame(1905000, 3810000)}</wpg:grpSpPr>` +
          pic("rA", 1905000, 952500) +
          `<wpg:grpSp><wpg:grpSpPr>${frame(952500, 1905000)}</wpg:grpSpPr>${pic("rB", 1905000, 1905000, 'descr="Red boat"')}</wpg:grpSp>` +
          pic("rEmf", 190500, 190500) +
          `</wpg:wgp></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`,
        `<w:p><w:r><w:pict><v:group>${shape("rA")}${shape("rB")}</v:group></w:pict></w:r></w:p>`,
      ],
      rels: `
        <Relationship Id="rA" Type="image" Target="media/a.png"/>
        <Relationship Id="rB" Type="image" Target="media/b.png"/>
        <Relationship Id="rEmf" Type="image" Target="media/c.emf"/>`,
      parts: {
        "word/media/a.png": new Uint8Array([1]),
        "word/media/b.png": new Uint8Array([2]),
      },
    });
    const shown = paragraphs(layout).map(({ inlines }) =>
      inlines.map(
        (each) =>
          each.kind === "PICTURE" && [
            ...[each.picture, each.widthPx, each.heightPx, each.alt],
          ],
      ),
    );
    expect(shown).toEqual([
      [
        ["word/media/a.png", 100, 50, "Two boats"],
        ["word/media/b.png", 50, 50, "Red boat"],
        ["", 10, 10, ""],
      ],
      [
        ["word/media/a.png", null, null, ""],
        ["word/media/b.png", null, null, ""],
      ],
    ]);
  });

  it("keeps the words about a group and those about its first picture", async () => {
    const pic = (id: string, words: string) =>
      `<pic:pic><pic:nvPicPr><pic:cNvPr id="2" name="p" descr="${words}"/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${id}"/></pic:blipFill></pic:pic>`;
    const group = (...pics: string[]) =>
      `<w:p><w:r><w:drawing><wp:inline><wp:docPr id="1" name="g" descr="Two boats"/><wpg:wgp>${pics.join("")}</wpg:wgp></wp:inline></w:drawing></w:r></w:p>`;
    const layout = await layoutOf({
      body: [
        group(pic("rA", "Blue boat"), pic("rA", "Red boat")),
        group(pic("rGone", "Blue boat"), pic("rA", "")),
        group(pic("rA", "Two boats"), pic("rA", "")),
      ],
      rels: `<Relationship Id="rA" Type="image" Target="media/a.png"/>`,
      parts: { "word/media/a.png": new Uint8Array([1]) },
    });
    expect(
      paragraphs(layout).map(({ inlines }) =>
        inlines.map((each) => each.kind === "PICTURE" && each.alt),
      ),
    ).toEqual([
      ["Two boats: Blue boat", "Red boat"],
      ["Two boats"],
      ["Two boats", ""],
    ]);
  });

  it("uses title for alt and all picture extensions' MIME types", async () => {
    const files: Record<string, Uint8Array> = {};
    const rels: string[] = [];
    const runs: string[] = [];
    const cases = [
      ["a.jpg", "image/jpeg"],
      ["b.jpeg", "image/jpeg"],
      ["c.gif", "image/gif"],
      ["d.webp", "image/webp"],
      ["e.bmp", "image/bmp"],
      ["f.jfif", "image/jpeg"],
      ["g.svg", null],
    ] as const;
    for (const [index, [name]] of cases.entries()) {
      const path = `word/media/${name}`;
      files[path] = new Uint8Array([index]);
      rels.push(
        `<Relationship Id="r${index}" Type="image" Target="media/${name}"/>`,
      );
      runs.push(
        `<w:r>${drawingPicture(`r${index}`, "95", "95", 'title="Title text"')}</w:r>`,
      );
    }
    const layout = await layoutOf({
      body: para(runs.join("")),
      rels: rels.join(""),
      parts: files,
    });
    const pictures = firstParagraph(layout).inlines.filter(
      (inline): inline is Extract<DocxInline, { kind: "PICTURE" }> =>
        inline.kind === "PICTURE",
    );
    expect(pictures.map(({ picture }) => picture !== "")).toEqual([
      ...[true, true, true, true, true, true, false],
    ]);
    expect(pictures[0]?.alt).toBe("Title text");
    expect(layout.pictures["word/media/a.jpg"]?.type).toBe("image/jpeg");
    expect(layout.pictures["word/media/b.jpeg"]?.type).toBe("image/jpeg");
    expect(layout.pictures["word/media/c.gif"]?.type).toBe("image/gif");
    expect(layout.pictures["word/media/d.webp"]?.type).toBe("image/webp");
    expect(layout.pictures["word/media/e.bmp"]?.type).toBe("image/bmp");
    expect(layout.pictures["word/media/f.jfif"]?.type).toBe("image/jpeg");
    expect(layout.pictures["word/media/g.svg"]).toBeUndefined();
  });

  it("puts text boxes from drawings and VML into boxes, taking Choice not Fallback", async () => {
    const layout = await layoutOf({
      body: para(
        `<w:r><mc:AlternateContent>` +
          `<mc:Choice Requires="wps"><w:drawing><wp:inline><wp:txbxContent>${wp("Choice box")}</wp:txbxContent></wp:inline></w:drawing></mc:Choice>` +
          `<mc:Fallback><w:pict><w:txbxContent>${wp("Fallback box")}</w:txbxContent></w:pict></mc:Fallback>` +
          `</mc:AlternateContent></w:r>` +
          `<w:r><w:pict><v:shape><w:txbxContent>${wp("VML box")}</w:txbxContent></v:shape></w:pict></w:r>` +
          `<w:txbxContent>${wp("Direct box")}</w:txbxContent>` +
          `<w:r><w:txbxContent>${wp("Run box")}</w:txbxContent></w:r>` +
          `<w:r><w:drawing>
            <wp:inline><mc:Fallback><w:txbxContent>${wp("Ignored fallback")}</w:txbxContent></mc:Fallback></wp:inline>
          </w:drawing></w:r>`,
      ),
    });
    const paragraph = firstParagraph(layout);
    expect(paragraph.inlines).toEqual([]);
    expect(paragraph.boxes).toHaveLength(4);
    expect(textInlines(paragraph.boxes[0]?.[0])[0]?.text).toBe("Choice box");
    expect(textInlines(paragraph.boxes[1]?.[0])[0]?.text).toBe("VML box");
    expect(textInlines(paragraph.boxes[2]?.[0])[0]?.text).toBe("Direct box");
    expect(textInlines(paragraph.boxes[3]?.[0])[0]?.text).toBe("Run box");
  });
});

describe("content controls, notes, headers and sections", () => {
  it("shows content controls, prompt styling and checkbox text", async () => {
    const layout = await layoutOf({
      body: `
        <w:sdt><w:sdtPr><w:showingPlcHdr/></w:sdtPr><w:sdtContent>${wp("Click here to enter text.")}</w:sdtContent></w:sdt>
        <w:sdt><w:sdtPr><w:alias w:val="Answer"/></w:sdtPr><w:sdtContent>${wp("Filled control")}</w:sdtContent></w:sdt>
        ${para(
          `<w:sdt><w:sdtPr><w:showingPlcHdr/></w:sdtPr><w:sdtContent><w:r><w:t>Inline prompt</w:t></w:r></w:sdtContent></w:sdt>` +
            `<w:sdt><w:sdtPr><w14:checkbox><w14:checked w14:val="1"/></w14:checkbox></w:sdtPr><w:sdtContent><w:r><w:t>☒</w:t></w:r></w:sdtContent></w:sdt>` +
            `<w:sdt><w:sdtPr/></w:sdt>`,
        )}
        <w:sdt><w:sdtPr/></w:sdt>`,
    });
    const [prompt, filled, inline] = paragraphs(layout);
    expect(textInlines(prompt)[0]?.style.prompt).toBe(true);
    expect(textInlines(filled)[0]?.text).toBe("Filled control");
    expect(textInlines(filled)[0]?.style.prompt).toBe(false);
    expect(textInlines(inline).map((each) => each.text)).toStrictEqual([
      "Inline prompt",
      "☒",
    ]);
    expect(textInlines(inline).map((each) => each.style.prompt)).toStrictEqual([
      true,
      false,
    ]);
  });

  it("numbers footnotes then endnotes and drops separator notes and marks", async () => {
    const layout = await layoutOf({
      body: para(
        `<w:r><w:t>Claim</w:t></w:r>` +
          `<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteReference w:id="2"/></w:r>` +
          `<w:r><w:t> and </w:t></w:r>` +
          `<w:r><w:endnoteReference w:id="1"/></w:r>` +
          `<w:r><w:footnoteReference w:id="99"/></w:r>` +
          `<w:r><w:footnoteReference/><w:endnoteReference/></w:r>`,
      ),
      footnotes: `
        <w:footnote w:id="-1" w:type="separator"><w:p><w:r><w:separator/></w:r></w:p></w:footnote>
        <w:footnote w:id="0" w:type="continuationSeparator"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>
        <w:footnote w:id="3" w:type="continuationNotice"><w:p>${run("Notice")}</w:p></w:footnote>
        <w:footnote/>
        <w:footnote w:id="2"><w:p><w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteRef/></w:r><w:r><w:t>Note text</w:t></w:r></w:p></w:footnote>`,
      endnotes: `
        <w:endnote w:id="1"><w:p><w:r><w:endnoteRef/></w:r><w:r><w:t>End text</w:t></w:r></w:p></w:endnote>`,
    });
    const inlines = firstParagraph(layout).inlines;
    expect(inlines.map((each) => each.kind)).toStrictEqual([
      "TEXT",
      "NOTE",
      "TEXT",
      "NOTE",
    ]);
    const notes = inlines.filter(
      (inline): inline is Extract<DocxInline, { kind: "NOTE" }> =>
        inline.kind === "NOTE",
    );
    expect(notes.map((each) => each.label)).toStrictEqual(["1", "2"]);
    expect(layout.notes).toHaveLength(2);
    expect(layout.notes.map((each) => each.label)).toStrictEqual(["1", "2"]);
    expect(textInlines(layout.notes[0]?.blocks[0])[0]?.text).toBe("Note text");
    expect(textInlines(layout.notes[1]?.blocks[0])[0]?.text).toBe("End text");
  });

  it("uses the first section's page size, margins, header and footer", async () => {
    const layout = await layoutOf({
      body: `${wp("Body")}
        <w:sectPr>
          <w:pgSz w:w="12240" w:h="15840"/>
          <w:pgMar w:top="1440" w:right="1080" w:bottom="1800" w:left="720"/>
          <w:headerReference w:type="default" r:id="rHeader"/>
          <w:footerReference w:type="default" r:id="rFooter"/>
          <w:headerReference w:type="first" r:id="rIgnored"/>
        </w:sectPr>`,
      rels: `
        <Relationship Id="rHeader" Type="header" Target="header1.xml"/>
        <Relationship Id="rFooter" Type="footer" Target="word/footer1.xml"/>
        <Relationship Id="rIgnored" Type="header" Target="header9.xml"/>`,
      header: wp("Fund for Harbours"),
      footer: wp("Page footer"),
    });
    expect(layout.page).toEqual({
      widthPt: 612,
      heightPt: 792,
      marginTopPt: 72,
      marginRightPt: 54,
      marginBottomPt: 90,
      marginLeftPt: 36,
    });
    expect(textInlines(layout.header[0])[0]?.text).toBe("Fund for Harbours");
    expect(textInlines(layout.footer[0])[0]?.text).toBe("Page footer");
  });

  it("falls back to the body's header/footer reference and falls back from missing parts", async () => {
    const layout = await layoutOf({
      body: `${para(`<w:r><w:t>Section one</w:t></w:r>`, `<w:sectPr><w:type w:val="nextPage"/></w:sectPr>`)}
        ${wp("Section two")}
        <w:sectPr>
          <w:headerReference w:type="default" r:id="rHeader"/>
          <w:footerReference w:type="default" r:id="rMissingFile"/>
        </w:sectPr>`,
      rels: `
        <Relationship Id="rHeader" Type="header" Target="header1.xml"/>
        <Relationship Id="rMissingFile" Type="footer" Target="footer99.xml"/>`,
      header: wp("Shared header"),
    });
    expect(layout.pages).toHaveLength(2);
    expect(textInlines(firstParagraph(layout, 0))[0]?.text).toBe("Section one");
    expect(textInlines(firstParagraph(layout, 1))[0]?.text).toBe("Section two");
    expect(textInlines(layout.header[0])[0]?.text).toBe("Shared header");
    expect(layout.footer).toEqual([]);
  });

  it("does not break pages for a continuous following section", async () => {
    const layout = await layoutOf({
      body: `${para(`<w:r><w:t>Same page one</w:t></w:r>`, `<w:sectPr/>`)}
        ${wp("Same page two")}
        <w:sectPr><w:type w:val="continuous"/></w:sectPr>`,
    });
    expect(layout.pages).toHaveLength(1);
    expect(paragraphs(layout)).toHaveLength(2);
  });

  it("skips deleted section breaks and supports block wrappers", async () => {
    const layout = await layoutOf({
      body: `
        <w:del><w:p><w:pPr><w:sectPr/></w:pPr>${run("Deleted")}</w:p></w:del>
        <w:ins>${wp("Inserted paragraph")}</w:ins>
        <w:smartTag>${wp("Smart paragraph")}</w:smartTag>
        <w:sdt><w:sdtContent><w:tbl><w:tr><w:tc>${wp("In control table")}</w:tc></w:tr></w:tbl></w:sdtContent></w:sdt>`,
    });
    expect(
      paragraphs(layout).map((each) => textInlines(each)[0]?.text),
    ).toStrictEqual(["Inserted paragraph", "Smart paragraph"]);
    expect(tables(layout)).toHaveLength(1);
    expect(
      textInlines(tables(layout)[0]?.rows.at(0)?.at(0)?.blocks[0])[0]?.text,
    ).toBe("In control table");
  });
});

describe("limits and malformed details", () => {
  it("cuts a file with more than DOCX_MOST_BLOCKS blocks and counts tables", async () => {
    const count = DOCX_MOST_BLOCKS + 1;
    const body = Array.from({ length: count }, () => wp("x")).join("");
    const layout = await layoutOf({ body });
    expect(layout.cut).toBe(true);
    expect(paragraphs(layout)).toHaveLength(DOCX_MOST_BLOCKS);
    expect(layout.pages).toHaveLength(1);

    const exact = await layoutOf({
      body: Array.from({ length: DOCX_MOST_BLOCKS }, () => wp("x")).join(""),
    });
    expect(exact.cut).toBe(false);
    expect(paragraphs(exact)).toHaveLength(DOCX_MOST_BLOCKS);
  });

  it("handles nested table blocks and text boxes inside tables toward the limit", async () => {
    const layout = await layoutOf({
      body: `<w:tbl><w:tr><w:tc>${wp("Cell")}<w:tbl><w:tr><w:tc>${wp("Inner")}</w:tc></w:tr></w:tbl></w:tc></w:tr></w:tbl>`,
    });
    expect(tables(layout)).toHaveLength(1);
    expect(tables(layout)[0]?.rows.at(0)?.at(0)?.blocks).toHaveLength(2);
  });

  it("skips malformed numeric attributes and unknown elements", async () => {
    const layout = await layoutOf({
      body: `<w:p><w:pPr><w:jc w:val="weird"/><w:ind w:left="bad" w:firstLine="bad"/><w:spacing w:before="bad" w:after="bad"/><w:outlineLvl w:val="bad"/></w:pPr><w:unknown/>${run("Text")}</w:p>`,
      styles: `<w:style><w:name w:val="No id"/></w:style>
        <w:style w:type="paragraph" w:styleId="NoName"/>
        <w:style w:type="paragraph" w:styleId="Default" w:default="1"><w:name w:val="Normal"/></w:style>`,
      numbering: `<w:abstractNum><w:lvl w:ilvl="bad"/></w:abstractNum><w:num><w:abstractNumId w:val="0"/></w:num>`,
      rels: `<Relationship Id="rEmpty"/><Relationship Id="rGood" Target="https://example.org"/>`,
    });
    expect(textInlines(firstParagraph(layout))[0]?.text).toBe("Text");
    expect(firstParagraph(layout).align).toBe("left");
    expect(layout.baseSizePt).toBe(11);
  });

  it("never shows hidden pictures or content frames when a paragraph is hidden", async () => {
    const layout = await layoutOf({
      body: para(
        `<w:r><w:rPr><w:vanish/></w:rPr><w:drawing><wp:inline><wp:txbxContent>${wp("Hidden box")}</wp:txbxContent></wp:inline></w:drawing></w:r>`,
      ),
    });
    expect(firstParagraph(layout).inlines).toEqual([]);
    expect(firstParagraph(layout).boxes).toEqual([]);
  });
});

describe("malformed and unusual parts", () => {
  it("tolerates missing default formatting children and empty font names", async () => {
    const onlyParagraphDefaults = await layoutOf({
      body: wp("Body"),
      styles: `<w:docDefaults><w:pPrDefault><w:pPr><w:jc w:val="left"/></w:pPr></w:pPrDefault></w:docDefaults>`,
    });
    expect(firstParagraph(onlyParagraphDefaults).align).toBe("left");

    const emptyDefaults = await layoutOf({
      body: wp("Body"),
      styles: `<w:docDefaults><w:rPrDefault/><w:pPrDefault/></w:docDefaults>`,
    });
    expect(emptyDefaults.baseSizePt).toBe(11);
    expect(emptyDefaults.font).toBeNull();

    const sizeOnly = await layoutOf({
      body: wp("Body"),
      styles: `<w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val="24"/></w:rPr></w:rPrDefault></w:docDefaults>`,
    });
    expect(sizeOnly.baseSizePt).toBe(12);
    expect(sizeOnly.font).toBeNull();

    const invalidDefaults = await layoutOf({
      body: wp("Body"),
      styles: `<w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val="0"/><w:rFonts w:hAnsi="Arial"/></w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults>`,
    });
    expect(invalidDefaults.baseSizePt).toBe(11);
    expect(invalidDefaults.font).toBeNull();
  });

  it("handles malformed styles, paragraph properties, run properties and numbering", async () => {
    const layout = await layoutOf({
      body: `<w:p>
        <w:pPr>
          <w:pStyle w:val="Orphan"/>
          <w:jc w:val="left"/>
          <w:ind w:left=""/>
          <w:spacing w:before=""/>
          <w:numPr> <w:numId/> <w:ilvl w:val="bad"/> </w:numPr>
        </w:pPr>
        <w:r>
          <w:rPr>
            <w:sz w:val="0"/>
            <w:color/>
            <w:highlight/>
            <w:rFonts w:cs="X"/>
            <w:unknown/>
            <w:sz w:val="24"/>
          </w:rPr>
          <w:t>Text</w:t>
        </w:r>
      </w:p>`,
      styles: `
        <w:style w:styleId="Untyped"/>
        <w:style w:type="paragraph" w:styleId="Orphan"><w:basedOn w:val="Missing"/></w:style>`,
      numbering: `
        <w:abstractNum w:abstractNumId="0">
          <w:lvl w:ilvl="bad"/>
          <w:lvl w:ilvl="1"><w:rPr><w:rFonts w:hAnsi="Symbol"/></w:rPr></w:lvl>
          <w:lvl w:ilvl="2"><w:rPr><w:rFonts w:cs="X"/></w:rPr></w:lvl>
        </w:abstractNum>
        <w:num w:numId="1">
          <w:abstractNumId w:val="0"/>
          <w:lvlOverride w:ilvl="bad"><w:startOverride w:val="2"/></w:lvlOverride>
          <w:lvlOverride w:ilvl="0"><w:startOverride w:val="bad"/></w:lvlOverride>
        </w:num>
        <w:num w:numId="2"/>`,
    });
    const paragraph = firstParagraph(layout);
    expect(paragraph.align).toBe("left");
    expect(paragraph.label).toBeNull();
    expect(textInlines(paragraph)[0]?.style.sizePt).toBe(12);
  });

  it("parses direct XML parts and lowercase relationship ids", async () => {
    const layout = await layoutOf({
      body:
        para(
          `<w:hyperlink r:id="rLower"><w:r><w:t>Link</w:t></w:r></w:hyperlink>` +
            `<w:r><w:footnoteReference w:id="1"/><w:endnoteReference w:id="1"/></w:r>`,
          `<w:pStyle w:val="Direct"/><w:numPr><w:numId w:val="1"/></w:numPr>`,
        ) +
        `<w:sectPr><w:headerReference w:type="default" r:id="rH"/></w:sectPr>`,
      parts: {
        "word/styles.xml": `${XML}<w:style w:type="paragraph" w:styleId="Direct"><w:name w:val="Direct"/><w:rPr><w:i/></w:rPr></w:style>`,
        "word/numbering.xml": `${XML}<w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>`,
        "word/_rels/document.xml.rels": `${XML}<Relationship id="rLower" Target="https://example.org" TargetMode="External"/><Relationship Id="rH" Type="header" Target="/word/header1.xml"/>`,
        "word/footnotes.xml": `${XML}<w:footnote w:id="1">${wp("Raw note")}</w:footnote>`,
        "word/endnotes.xml": `${XML}<w:endnote w:id="1">${wp("Raw end")}</w:endnote>`,
        "word/header1.xml": `${XML}${wp("Raw header")}`,
      },
    });
    const paragraph = firstParagraph(layout);
    expect(paragraph.label).toBe("1.");
    expect(textInlines(paragraph)[0]).toMatchObject({
      text: "Link",
      href: "https://example.org/",
      style: { italic: true },
    });
    expect(layout.notes.map((note) => note.label)).toStrictEqual(["1", "2"]);
    expect(textInlines(layout.notes[0]?.blocks[0])[0]?.text).toBe("Raw note");
    expect(textInlines(layout.header[0])[0]?.text).toBe("Raw header");
  });

  it("handles partial page margins and bad header references", async () => {
    const layout = await layoutOf({
      body: `${wp("Body")}
        <w:sectPr>
          <w:pgSz w:w="0" w:h="bad"/>
          <w:pgMar w:top="bad" w:right="" w:left="720"/>
          <w:headerReference w:type="default"/>
          <w:headerReference r:id="rMissing"/>
          <w:headerReference w:type="default" r:id="rMissing"/>
          <w:headerReference w:type="default" r:id="rExternal"/>
        </w:sectPr>`,
      rels: `<Relationship Id="rExternal" Target="header1.xml" TargetMode="External"/>`,
    });
    expect(layout.page).toEqual({
      widthPt: 595.3,
      heightPt: 841.9,
      marginTopPt: 70.9,
      marginRightPt: 70.9,
      marginBottomPt: 70.9,
      marginLeftPt: 36,
    });
    expect(layout.header).toEqual([]);
  });

  it("treats a section break with no following section as a page break", async () => {
    const layout = await layoutOf({
      body: `${para(`<w:r><w:t>Before</w:t></w:r>`, `<w:sectPr/>`)}${wp("After")}`,
    });
    expect(layout.pages).toHaveLength(2);
    expect(textInlines(firstParagraph(layout, 1))[0]?.text).toBe("After");
  });

  it("handles empty configurable labels, zero starts and unknown numbering formats", async () => {
    const layout = await layoutOf({
      body: [
        para(
          `<w:r><w:t>Nested first</w:t></w:r>`,
          `<w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr>`,
        ),
        para(
          `<w:r><w:t>With none</w:t></w:r>`,
          `<w:numPr><w:ilvl w:val="1"/><w:numId w:val="2"/></w:numPr>`,
        ),
        para(
          `<w:r><w:t>Ordinal</w:t></w:r>`,
          `<w:numPr><w:ilvl w:val="2"/><w:numId w:val="2"/></w:numPr>`,
        ),
        para(
          `<w:r><w:t>Letter zero</w:t></w:r>`,
          `<w:numPr><w:ilvl w:val="3"/><w:numId w:val="2"/></w:numPr>`,
        ),
        para(
          `<w:r><w:t>Roman zero</w:t></w:r>`,
          `<w:numPr><w:ilvl w:val="4"/><w:numId w:val="2"/></w:numPr>`,
        ),
        para(
          `<w:r><w:t>Empty bullet</w:t></w:r>`,
          `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="3"/></w:numPr>`,
        ),
      ],
      numbering: `
        <w:abstractNum w:abstractNumId="0">
          <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1"/></w:lvl>
          <w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="lowerLetter"/><w:lvlText w:val="%1.%2."/></w:lvl>
        </w:abstractNum>
        <w:abstractNum w:abstractNumId="1">
          <w:lvl w:ilvl="0"><w:numFmt w:val="none"/><w:lvlText w:val="%1"/></w:lvl>
          <w:lvl w:ilvl="1"><w:numFmt w:val="decimal"/><w:lvlText w:val="%1.%2.%9."/></w:lvl>
          <w:lvl w:ilvl="2"><w:numFmt w:val="ordinal"/><w:lvlText w:val="%3"/></w:lvl>
          <w:lvl w:ilvl="3"><w:start w:val="0"/><w:numFmt w:val="lowerLetter"/><w:lvlText w:val="%4"/></w:lvl>
          <w:lvl w:ilvl="4"><w:start w:val="0"/><w:numFmt w:val="lowerRoman"/><w:lvlText w:val="%5"/></w:lvl>
        </w:abstractNum>
        <w:abstractNum w:abstractNumId="2">
          <w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl>
        </w:abstractNum>
        <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
        <w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>
        <w:num w:numId="3"><w:abstractNumId w:val="2"/></w:num>`,
    });
    expect(paragraphs(layout).map((each) => each.label)).toStrictEqual([
      "1.a.",
      ".1.%9.",
      "1",
      "0",
      "0",
      "•",
    ]);
  });

  it("normalises image paths and ignores escaping or extensionless targets", async () => {
    const png = new Uint8Array([7]);
    const layout = await layoutOf({
      body: para(
        `<w:r>${drawingPicture("rAbs", "", "")}</w:r>` +
          `<w:r>${drawingPicture("rWeird", "", "")}</w:r>` +
          `<w:r>${drawingPicture("rNoExt", "", "")}</w:r>` +
          `<w:r>${drawingPicture("rOutside", "", "")}</w:r>` +
          `<w:r>${drawingPicture("rEmpty", "", "")}</w:r>`,
      ),
      rels: `
        <Relationship Id="rAbs" Type="image" Target="/word/media/image1.png"/>
        <Relationship Id="rWeird" Type="image" Target="media//./sub/../image1.png"/>
        <Relationship Id="rNoExt" Type="image" Target="media/noext"/>
        <Relationship Id="rOutside" Type="image" Target="../../outside.png"/>
        <Relationship Id="rEmpty" Type="image" Target=" "/>`,
      parts: { "word/media/image1.png": png },
    });
    const pictures = firstParagraph(layout).inlines.filter(
      (inline): inline is Extract<DocxInline, { kind: "PICTURE" }> =>
        inline.kind === "PICTURE",
    );
    expect(pictures.map(({ picture }) => picture)).toEqual([
      ...["word/media/image1.png", "word/media/image1.png", "", "", ""],
    ]);
  });

  it("shows content controls and inserted blocks inside table cells", async () => {
    const layout = await layoutOf({
      body: `<w:tbl><w:tr><w:tc><w:sdt><w:sdtContent>${wp("Cell control")}</w:sdtContent></w:sdt><w:sdt/><w:ins>${wp("Cell inserted")}</w:ins></w:tc></w:tr></w:tbl>`,
    });
    const cell = tables(layout)[0]?.rows.at(0)?.at(0);
    expect(
      cell?.blocks.map((block) => textInlines(block)[0]?.text),
    ).toStrictEqual(["Cell control", "Cell inserted"]);
  });

  it("counts a table's own block and its cells toward the limit", async () => {
    const body = `<w:tbl><w:tr><w:tc>${Array.from(
      { length: DOCX_MOST_BLOCKS },
      () => wp("x"),
    ).join("")}</w:tc></w:tr></w:tbl>${wp("After")}`;
    const layout = await layoutOf({ body });
    expect(layout.cut).toBe(true);
    expect(tables(layout)).toHaveLength(1);
    expect(tables(layout)[0]?.rows.at(0)?.at(0)?.blocks).toHaveLength(
      DOCX_MOST_BLOCKS - 1,
    );
    expect(paragraphs(layout)).toHaveLength(0);
  });

  it("reads a header's pictures and a note's links through their own relationships", async () => {
    const drawing = (id: string) =>
      `<w:r><w:drawing><wp:inline><wp:extent cx="952500" cy="476250"/><wp:docPr id="1" name="Logo" descr="Fund logo"/><a:graphic><a:graphicData><a:blip r:embed="${id}"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
    const rels = (inner: string) =>
      `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${inner}</Relationships>`;
    const layout = await layoutOf({
      // The body and the header both call their picture rId1, as Word does.
      body:
        para(drawing("rId1")) +
        para(
          `<w:r><w:t>Claim</w:t></w:r><w:r><w:footnoteReference w:id="2"/></w:r>`,
        ) +
        `<w:sectPr><w:headerReference w:type="default" r:id="rHead"/></w:sectPr>`,
      rels: `<Relationship Id="rId1" Target="media/body.png"/><Relationship Id="rHead" Target="header1.xml"/><Relationship Id="rLink" Target="https://body.example" TargetMode="External"/>`,
      header: para(drawing("rId1")),
      footnotes: `<w:footnote w:id="2">${para(`<w:hyperlink r:id="rLink"><w:r><w:t>Guide</w:t></w:r></w:hyperlink>`)}</w:footnote>`,
      parts: {
        "word/media/body.png": new Uint8Array([1]),
        "word/media/logo.png": new Uint8Array([2]),
        "word/_rels/header1.xml.rels": rels(
          `<Relationship Id="rId1" Target="media/logo.png"/>`,
        ),
        "word/_rels/footnotes.xml.rels": rels(
          `<Relationship Id="rLink" Target="https://notes.example/guide" TargetMode="External"/>`,
        ),
      },
    });
    const pictureOf = (paragraph: DocxParagraph | undefined) =>
      paragraph?.inlines.find((inline) => inline.kind === "PICTURE");
    expect(pictureOf(firstParagraph(layout))).toMatchObject({
      picture: "word/media/body.png",
    });
    expect(
      pictureOf(layout.header[0] as DocxParagraph | undefined),
    ).toMatchObject({ picture: "word/media/logo.png", alt: "Fund logo" });
    expect(Object.keys(layout.pictures).toSorted()).toStrictEqual([
      "word/media/body.png",
      "word/media/logo.png",
    ]);
    expect(
      textInlines(layout.notes[0]?.blocks[0] as DocxParagraph | undefined)[0],
    ).toMatchObject({ text: "Guide", href: "https://notes.example/guide" });
  });

  it("finds the links of notes that are in a part with another name", async () => {
    const list = (inner: string) =>
      `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${inner}</Relationships>`;
    const guide = (kind: string) =>
      `${XML}<w:${kind}s ${NS}><w:${kind} w:id="2">${para(`<w:hyperlink r:id="rLink">${run("Guide")}</w:hyperlink>`)}</w:${kind}></w:${kind}s>`;
    const link = (kind: string) =>
      list(
        `<Relationship Id="rLink" Target="https://notes.example/${kind}" TargetMode="External"/>`,
      );
    const layout = await layoutOf({
      body: para(
        '<w:r><w:footnoteReference w:id="2"/><w:endnoteReference w:id="2"/></w:r>',
      ),
      rels: `<Relationship Id="r1" Type="x/footnotes" Target="footnotes2.xml"/><Relationship Id="r2" Type="x/endnotes" Target="notes/ends.xml"/>`,
      parts: {
        "word/footnotes2.xml": guide("footnote"),
        "word/_rels/footnotes2.xml.rels": link("foot"),
        "word/notes/ends.xml": guide("endnote"),
        "word/notes/_rels/ends.xml.rels": link("end"),
      },
    });
    expect(
      layout.notes.map(({ blocks }) => textInlines(blocks[0])[0]?.href),
    ).toEqual(["https://notes.example/foot", "https://notes.example/end"]);
  });

  it("keeps every size a file gives within what a page can show", async () => {
    const layout = await layoutOf({
      body:
        para(
          `<w:r><w:rPr><w:sz w:val="100000"/></w:rPr><w:t>Huge</w:t></w:r>`,
          `<w:ind w:left="900000" w:hanging="900000"/><w:spacing w:before="900000" w:after="900000"/>`,
        ) +
        `<w:sectPr><w:pgSz w:w="99999999" w:h="99999999"/><w:pgMar w:top="99999999" w:right="99999999" w:bottom="0" w:left="99999999"/></w:sectPr>`,
      styles: `<w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val="9000"/></w:rPr></w:rPrDefault></w:docDefaults>`,
    });
    const paragraph = firstParagraph(layout);
    expect(textInlines(paragraph)[0]?.style.sizePt).toBe(144);
    expect(paragraph).toMatchObject({
      indentPt: 432,
      firstLinePt: -216,
      spaceBeforePt: 144,
      spaceAfterPt: 144,
    });
    expect(layout.baseSizePt).toBe(72);
    expect(layout.page.widthPt).toBe(2000);
    expect(layout.page.heightPt).toBe(3000);
    expect(layout.page.marginLeftPt).toBeCloseTo(2000 / 3);
    expect(layout.page.marginTopPt).toBe(1000);
    expect(layout.page.marginBottomPt).toBe(0);
  });

  describe("legacy form fields", () => {
    const run = (inner: string) => `<w:r>${inner}</w:r>`;
    const begin = (data = "") =>
      run(`<w:fldChar w:fldCharType="begin">${data}</w:fldChar>`);
    const code = (text: string) =>
      run(`<w:instrText xml:space="preserve"> ${text} </w:instrText>`);
    const separate = run(`<w:fldChar w:fldCharType="separate"/>`);
    const end = run(`<w:fldChar w:fldCharType="end"/>`);
    const blank = "\u2002\u2002\u2002";
    const textField = (result: string) =>
      begin(`<w:ffData><w:name w:val="Text1"/><w:textInput/></w:ffData>`) +
      code("FORMTEXT") +
      separate +
      run(`<w:t xml:space="preserve">${result}</w:t>`) +
      end;
    const checkBox = (data: string) =>
      begin(
        `<w:ffData><w:checkBox><w:sizeAuto/>${data}</w:checkBox></w:ffData>`,
      ) +
      code("FORMCHECKBOX") +
      end;
    const form = [
      para(
        run(`<w:t xml:space="preserve">Company name: </w:t>`) +
          textField(blank) +
          run(`<w:t xml:space="preserve"> Page </w:t>`) +
          begin() +
          code("PAGE") +
          separate +
          run(`<w:t>3</w:t>`) +
          end,
      ),
      para(
        checkBox(`<w:default w:val="0"/><w:checked/>`) +
          checkBox(`<w:default w:val="1"/>`) +
          checkBox(`<w:default w:val="1"/><w:checked w:val="0"/>`) +
          checkBox(""),
      ),
      para(
        begin(
          `<w:ffData><w:ddList><w:result w:val="1"/><w:listEntry w:val="Small"/><w:listEntry w:val="Medium"/></w:ddList></w:ffData>`,
        ) +
          code("FORMDROPDOWN") +
          end +
          begin(
            `<w:ffData><w:ddList><w:result w:val="9"/><w:listEntry w:val="First"/></w:ddList></w:ffData>`,
          ) +
          end +
          begin(`<w:ffData><w:ddList/></w:ffData>`) +
          end,
      ),
      // A field a file never ends must not shade the next paragraph.
      para(textField("Open").replace(end, "")),
      para(run(`<w:t>After</w:t>`) + end),
    ];

    it("shades fill-in text and draws checkboxes and chosen entries", async () => {
      const layout = await layoutOf({ body: form });
      const [filled, boxes, lists, open, after] = paragraphs(layout).map(
        (paragraph) => textInlines(paragraph),
      );
      expect(
        filled.map((inline) => [inline.text, inline.style.background]),
      ).toStrictEqual([
        ["Company name: ", null],
        [blank, "D9D9D9"],
        [" Page 3", null],
      ]);
      expect(boxes.map((inline) => inline.text)).toStrictEqual([
        "\u2612\u2612\u2610\u2610",
      ]);
      expect(boxes[0]?.style.background).toBe("D9D9D9");
      expect(lists.map((inline) => inline.text)).toStrictEqual(["MediumFirst"]);
      expect(open[0]?.style.background).toBe("D9D9D9");
      expect(after[0]?.style.background).toBeNull();
    });

    it("keeps a run's own shading and follows the file's shading setting", async () => {
      const own = para(
        begin(`<w:ffData><w:textInput/></w:ffData>`) +
          separate +
          run(
            `<w:rPr><w:shd w:val="clear" w:fill="FFFF00"/></w:rPr><w:t>Kept</w:t>`,
          ) +
          end,
      );
      const shaded = await layoutOf({ body: own });
      expect(textInlines(firstParagraph(shaded))[0]?.style.background).toBe(
        "FFFF00",
      );
      const settings = (inner: string) => ({
        "word/settings.xml": `${XML}<w:settings ${NS}>${inner}</w:settings>`,
      });
      const plain = await layoutOf({
        body: form,
        parts: settings(`<w:doNotShadeFormData/>`),
      });
      const [filled, boxes] = paragraphs(plain).map((paragraph) =>
        textInlines(paragraph),
      );
      // Unshaded, the field reads as part of the line around it.
      expect(filled.map((inline) => inline.text)).toStrictEqual([
        `Company name: ${blank} Page 3`,
      ]);
      expect(filled[0]?.style.background).toBeNull();
      expect(boxes[0]).toMatchObject({ text: "\u2612\u2612\u2610\u2610" });
      expect(boxes[0]?.style.background).toBeNull();
      const on = await layoutOf({
        body: form,
        parts: settings(`<w:doNotShadeFormData w:val="0"/>`),
      });
      expect(textInlines(paragraphs(on)[0])[1]?.style.background).toBe(
        "D9D9D9",
      );
      const stray = await layoutOf({
        body: para(end + separate + run("<w:t>x</w:t>")),
      });
      expect(
        textInlines(firstParagraph(stray))[0]?.style.background,
      ).toBeNull();
    });
  });
});

it("gives only data to the page, whatever a file calls a colour", async () => {
  const layout = await layoutOf({
    body: para(run("a", '<w:highlight w:val="constructor"/>')),
  });
  expect(textInlines(firstParagraph(layout))[0].style.background).toBeNull();
  expect(() => structuredClone(layout)).not.toThrow();
});

describe("what Word shows and a simple reader would lose", () => {
  const level = (at: number, text: string) =>
    `<w:lvl w:ilvl="${at}"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="${text}"/><w:pPr><w:ind w:left="${720 * (at + 1)}" w:hanging="360"/></w:pPr></w:lvl>`;
  const numbering =
    `<w:abstractNum w:abstractNumId="0">${level(0, "%1.")}${level(1, "%1.%2.")}</w:abstractNum>` +
    `<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>` +
    `<w:num w:numId="2"><w:abstractNumId w:val="0"/></w:num>` +
    `<w:num w:numId="3"><w:abstractNumId w:val="0"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>`;
  const item = (num: number, at = 0, more = "") =>
    para(
      run("x"),
      `<w:numPr><w:ilvl w:val="${at}"/><w:numId w:val="${num}"/></w:numPr>${more}`,
    );
  const said = (layout: DocxLayout) =>
    paragraphs(layout).map((each) =>
      textInlines(each)
        .map(({ text, style }) =>
          style.position === "baseline"
            ? text
            : `${style.position === "super" ? "^" : "_"}${text}`,
        )
        .join(""),
    );

  it("goes on counting in lists that share a design, until one starts anew", async () => {
    const layout = await layoutOf({
      numbering,
      body: [
        ...[item(1), item(1), wp("between"), item(2), item(2), item(2, 1)],
        ...[item(3), item(3), item(1)],
      ],
    });
    expect(paragraphs(layout).map(({ label }) => label)).toEqual([
      ...["1.", "2.", null, "3.", "4.", "4.1.", "1.", "2.", "3."],
    ]);
  });

  it("indents a list as its level says, unless the paragraph says otherwise", async () => {
    const layout = await layoutOf({
      numbering,
      styles: `<w:style w:type="paragraph" w:styleId="L"><w:pPr><w:ind w:left="100"/></w:pPr></w:style>`,
      body: [
        item(1),
        item(1, 1),
        item(1, 0, `<w:ind w:left="200"/>`),
        para(
          run("x"),
          `<w:pStyle w:val="L"/><w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr>`,
        ),
      ],
    });
    expect(
      paragraphs(layout).map((each) => [each.indentPt, each.firstLinePt]),
    ).toEqual([
      [36, -18],
      [72, -18],
      [10, -18],
      [72, -18],
    ]);
  });

  it("numbers and indents a list whose design is in a list style", async () => {
    const layout = await layoutOf({
      numbering:
        `<w:abstractNum w:abstractNumId="0"><w:numStyleLink w:val="Steps"/></w:abstractNum>` +
        `<w:abstractNum w:abstractNumId="1"><w:styleLink w:val="Steps"/>${level(0, "%1.")}${level(1, "%1.%2.")}</w:abstractNum>` +
        `<w:abstractNum w:abstractNumId="2"><w:numStyleLink w:val="Gone"/></w:abstractNum>` +
        `<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>` +
        `<w:num w:numId="2"><w:abstractNumId w:val="2"/></w:num>`,
      body: [item(1), item(1, 1), item(1), item(2)],
    });
    expect(
      paragraphs(layout).map((each) => [each.label, each.indentPt]),
    ).toEqual([
      ["1.", 36],
      ["1.1.", 72],
      ["2.", 36],
      [null, 0],
    ]);
  });

  it("numbers and indents a list by the levels it changes for itself", async () => {
    const own = `<w:lvl w:ilvl="0"><w:start w:val="3"/><w:numFmt w:val="upperRoman"/><w:lvlText w:val="%1)"/><w:pPr><w:ind w:left="1440" w:hanging="360"/></w:pPr></w:lvl>`;
    const layout = await layoutOf({
      numbering: `${numbering}<w:num w:numId="4"><w:abstractNumId w:val="0"/><w:lvlOverride w:ilvl="0">${own}</w:lvlOverride></w:num>`,
      body: [item(4), item(4), item(4, 1)],
    });
    expect(
      paragraphs(layout).map((each) => [each.label, each.indentPt]),
    ).toEqual([
      ["III)", 72],
      ["IV)", 72],
      ["IV.1.", 72],
    ]);
  });

  it("keeps what a list doesn't change of a level as it is in the shared one", async () => {
    const first = level(0, "%1.").replace(`w:val="1"`, `w:val="5"`);
    const own = (num: number, more: string) =>
      `<w:num w:numId="${num}"><w:abstractNumId w:val="0"/><w:lvlOverride w:ilvl="0"><w:lvl w:ilvl="0">${more}</w:lvl></w:lvlOverride></w:num>`;
    const layout = await layoutOf({
      numbering:
        `<w:abstractNum w:abstractNumId="0">${first}</w:abstractNum>` +
        own(1, `<w:numFmt w:val="lowerLetter"/><w:lvlText w:val="%1)"/>`) +
        own(2, `<w:start w:val="1"/><w:pPr><w:ind w:left="1440"/></w:pPr>`),
      body: [item(1), item(2)],
    });
    expect(
      paragraphs(layout).map((each) => [
        ...[each.label, each.indentPt, each.firstLinePt],
      ]),
    ).toEqual([
      ["e)", 36, -18],
      ["6.", 72, -18],
    ]);
  });

  it("numbers an item once that goes on after a page break", async () => {
    const layout = await layoutOf({
      numbering,
      body: [
        para(
          run("One") + '<w:r><w:br w:type="page"/></w:r>' + run("goes on"),
          `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>`,
        ),
        item(1),
      ],
    });
    expect(
      layout.pages.map((_, page) =>
        paragraphs(layout, page).map((each) => [
          ...[each.label, each.indentPt, each.firstLinePt],
        ]),
      ),
    ).toEqual([
      [["1.", 36, -18]],
      [
        [null, 36, 0],
        ["2.", 36, -18],
      ],
    ]);
  });

  it("numbers an item that begins with a page break where its text is", async () => {
    const page = '<w:r><w:br w:type="page"/></w:r>';
    const listed = `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>`;
    const layout = await layoutOf({
      numbering,
      body: [
        para(page + run("Costs") + page + run("go on"), listed),
        para(page, listed),
      ],
    });
    expect(
      layout.pages.map((_, at) =>
        paragraphs(layout, at).map((each) => [each.label, each.firstLinePt]),
      ),
    ).toEqual([
      [[null, -18]],
      [["1.", -18]],
      [
        [null, 0],
        ["2.", -18],
      ],
    ]);
  });

  it("writes formulas on one line", async () => {
    const r = (text: string) => `<m:r><m:rPr/><m:t>${text}</m:t></m:r>`;
    const layout = await layoutOf({
      body: [
        `<w:p>${run("So ")}<m:oMath>${r("E=m")}<m:sSup><m:e>${r("c")}</m:e><m:sup>${r("2")}</m:sup></m:sSup></m:oMath>${run(" ends.")}</w:p>`,
        `<w:p><m:oMathPara><m:oMath><m:f><m:num>${r("a+b")}</m:num><m:den>${r("c")}</m:den></m:f></m:oMath></m:oMathPara></w:p>`,
        `<w:p><m:oMath><m:nary><m:naryPr><m:chr m:val="∑"/></m:naryPr><m:sub>${r("i")}</m:sub><m:sup>${r("n")}</m:sup><m:e><m:rad><m:deg/><m:e>${r("x")}</m:e></m:rad></m:e></m:nary></m:oMath></w:p>`,
      ],
    });
    expect(said(layout)).toEqual([
      "So E=mc^2 ends.",
      "(a+b)/c",
      "∑_i^n\u2009√x",
    ]);
  });

  it("raises and lowers marks before a letter, and keeps equations apart", async () => {
    const r = (text: string) => `<m:r><m:t>${text}</m:t></m:r>`;
    const layout = await layoutOf({
      body: [
        `<w:p><m:oMath><m:sPre><m:sPrePr/><m:sub>${r("6")}</m:sub><m:sup>${r("14")}</m:sup><m:e>${r("C")}</m:e></m:sPre></m:oMath></w:p>`,
        `<w:p><m:oMath><m:d><m:dPr><m:begChr m:val="{"/><m:endChr m:val=""/></m:dPr><m:e><m:eqArr><m:eqArrPr/><m:e>${r("x=1")}</m:e><m:e>${r("y=2")}</m:e></m:eqArr></m:e></m:d></m:oMath></w:p>`,
      ],
    });
    expect(said(layout)).toEqual(["^14_6C", "{x=1; y=2"]);
    const lined = await layoutOf({
      body: `<w:p><m:oMath><m:eqArr><m:e>${r("x&amp;=1&amp;")}${r("&amp;a")}</m:e><m:e>${r("y&amp;=2")}</m:e></m:eqArr>${r("&amp;")}</m:oMath></w:p>`,
    });
    expect(said(lined)).toEqual(["x=1 a; y=2&"]);
  });

  it("reads fractions in fractions without end only once", async () => {
    const deep = `${"<m:f><m:num>".repeat(60)}<m:r><m:t>1+1</m:t></m:r>${"</m:num></m:f>".repeat(60)}`;
    const layout = await layoutOf({
      body: `<w:p><m:oMath>${deep}</m:oMath></w:p>`,
    });
    expect(said(layout)[0]).toContain("1+1");
  });

  it("names charts, keeps text that runs the other way, and how a word is read", async () => {
    const chart = `<w:r><w:drawing><wp:inline><wp:extent cx="952500" cy="476250"/><wp:docPr id="1" name="c" descr="Sales"/><a:graphic><a:graphicData><c:chart r:id="rId9"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
    const layout = await layoutOf({
      body: [
        `<w:p>${chart}</w:p>`,
        `<w:p><w:dir w:val="rtl">${run("one ")}</w:dir><w:bdo w:val="ltr">${run("two")}</w:bdo></w:p>`,
        `<w:p><w:r><w:ruby><w:rt>${run("kan")}</w:rt><w:rubyBase>${run("漢字")}</w:rubyBase></w:ruby></w:r></w:p>`,
        para(run("שלום"), "<w:bidi/>"),
      ],
    });
    expect(firstParagraph(layout).inlines).toEqual([
      {
        kind: "PICTURE",
        picture: "",
        widthPx: 100,
        heightPx: 50,
        alt: "Chart: Sales",
      },
    ]);
    expect(said(layout).slice(1)).toEqual(["one two", "漢字 (kan)", "שלום"]);
    expect(paragraphs(layout).map(({ rtl }) => rtl)).toEqual([
      ...[false, false, false, true],
    ]);
  });

  it("ends where cells or pieces of a line would be too many", async () => {
    for (const body of [
      `<w:p><w:r>${"<w:tab/>".repeat(100_000)}</w:r></w:p>`,
      `<w:tbl>${`<w:tr>${"<w:tc/>".repeat(100)}</w:tr>`.repeat(1_000)}</w:tbl>`,
    ]) {
      const layout = await layoutOf({ body });
      expect(layout.cut).toBe(true);
      const [paragraph] = paragraphs(layout);
      const [table] = tables(layout);
      const count =
        paragraph?.inlines.length ??
        table.rows.reduce((sum, row) => sum + 1 + row.length, 0);
      expect(count).toBe(DOCX_MOST_PARTS);
    }
  });

  it("draws no more columns than a page can bear", async () => {
    const cells = (count: number, span: number) =>
      `<w:tr>${`<w:tc><w:tcPr><w:gridSpan w:val="${span}"/></w:tcPr></w:tc>`.repeat(count)}</w:tr>`;
    const grid = (count: number) =>
      `<w:tblGrid>${'<w:gridCol w:w="100"/>'.repeat(count)}</w:tblGrid>`;
    const tableOf = async (inside: string) => {
      const layout = await layoutOf({ body: `<w:tbl>${inside}</w:tbl>` });
      return { cut: layout.cut, table: tables(layout)[0] };
    };
    for (const inside of [
      cells(1, 100_000),
      cells(500, 1000),
      grid(100_000) + cells(2, 1),
    ]) {
      const { columns, rows } = (await tableOf(inside)).table;
      expect(columns.length).toBeLessThanOrEqual(500);
      expect(
        rows[0].reduce((sum, { colSpan }) => sum + colSpan, 0),
      ).toBeLessThanOrEqual(500);
    }
    expect((await tableOf(cells(500, 1000))).cut).toBe(true);
    // More than Word has, all there.
    for (const list of ["", grid(250)]) {
      const { cut, table } = await tableOf(list + cells(250, 1));
      expect(cut).toBe(false);
      expect(table.columns).toHaveLength(250);
      expect(table.rows[0]).toHaveLength(250);
    }
    const wide = await tableOf(grid(100) + cells(1, 100) + cells(100, 1));
    expect(wide.cut).toBe(false);
    expect(wide.table.columns).toHaveLength(100);
    expect(wide.table.rows.map((row) => row.length)).toEqual([1, 100]);
  });

  it("counts the columns of all tables together", async () => {
    const wide = `<w:tr><w:tc><w:tcPr><w:gridSpan w:val="200"/></w:tcPr></w:tc></w:tr>`;
    const grid = `<w:tblGrid>${'<w:gridCol w:w="100"/>'.repeat(200)}</w:tblGrid>`;
    const layoutWith = (inside: string, count: number) =>
      layoutOf({
        body: `<w:tbl><w:tr><w:tc>${`<w:tbl>${inside}</w:tbl>`.repeat(count)}</w:tc></w:tr></w:tbl>`,
      });
    for (const inside of [wide, grid + wide, grid]) {
      const layout = await layoutWith(inside, DOCX_MOST_BLOCKS - 1);
      expect(layout.cut).toBe(true);
      const inner = tables(layout)[0].rows[0][0].blocks as DocxTable[];
      const columns = inner.reduce((sum, each) => sum + each.columns.length, 0);
      // One that has none left is still drawn, as a single column.
      expect(columns).toBeLessThan(DOCX_MOST_PARTS + DOCX_MOST_BLOCKS);
    }
    expect((await layoutWith(grid + wide, 100)).cut).toBe(false);
  });

  it("shows a long table with much text whole, and the header with it", async () => {
    const cell = `<w:tc>${para(run("x").repeat(10))}</w:tc>`;
    const row = `<w:tr>${cell.repeat(6)}</w:tr>`;
    const layout = await layoutOf({
      body: `<w:tbl><w:tblGrid>${'<w:gridCol w:w="100"/>'.repeat(6)}</w:tblGrid>${row.repeat(600)}</w:tbl><w:sectPr><w:headerReference w:type="default" r:id="rHeader"/></w:sectPr>`,
      rels: '<Relationship Id="rHeader" Type="header" Target="header1.xml"/>',
      header: wp("Report"),
    });
    expect(layout.cut).toBe(false);
    expect(tables(layout)[0].rows).toHaveLength(600);
    expect(textInlines(layout.header[0]).map(({ text }) => text)).toEqual([
      "Report",
    ]);
  });

  it("ends a table with too many rows, also where they are empty", async () => {
    for (const row of ["<w:tr/>", `<w:tr>${"<w:tc/>".repeat(9)}</w:tr>`]) {
      const layout = await layoutOf({
        body: `<w:tbl>${row.repeat(50_000)}</w:tbl>`,
      });
      expect(layout.cut).toBe(true);
      const { rows } = tables(layout)[0];
      const cells = rows.reduce((sum, each) => sum + each.length, 0);
      expect(rows.length + cells).toBe(DOCX_MOST_PARTS);
    }
  });

  it("ends where empty text boxes would be too many", async () => {
    const box = "<w:txbxContent/>";
    for (const each of [
      box,
      `<w:r>${box}</w:r>`,
      `<w:r><w:pict>${box}</w:pict></w:r>`,
    ]) {
      const layout = await layoutOf({ body: para(each.repeat(50_000)) });
      expect(layout.cut).toBe(true);
      expect(firstParagraph(layout).boxes).toHaveLength(DOCX_MOST_PARTS);
    }
  });

  it("keeps a text box that is cut, up to where it ends", async () => {
    const box = `<w:txbxContent><w:p><w:r>${"<w:tab/>".repeat(50_000)}</w:r></w:p></w:txbxContent>`;
    for (const each of [
      box,
      `<w:r>${box}</w:r>`,
      `<w:r><w:pict>${box}</w:pict></w:r>`,
    ]) {
      const layout = await layoutOf({ body: para(each) });
      expect(layout.cut).toBe(true);
      const { boxes } = firstParagraph(layout);
      expect(boxes).toHaveLength(1);
      const [inside] = boxes[0] as DocxParagraph[];
      // The box itself is a part as well.
      expect(inside.inlines).toHaveLength(DOCX_MOST_PARTS - 1);
    }
  });

  it("leaves out a header that would be too much on all pages together", async () => {
    const layoutWith = (header: string, pages: number) =>
      layoutOf({
        body: `${"<w:p><w:pPr><w:pageBreakBefore/></w:pPr><w:r><w:t>x</w:t></w:r></w:p>".repeat(pages)}<w:sectPr><w:headerReference w:type="default" r:id="rHeader"/><w:footerReference w:type="default" r:id="rFooter"/></w:sectPr>`,
        rels: '<Relationship Id="rHeader" Type="header" Target="header1.xml"/><Relationship Id="rFooter" Type="footer" Target="footer1.xml"/>',
        header,
        footer: wp("Page"),
      });
    const boxes = para("<w:txbxContent/>".repeat(30_000));
    const many = await layoutWith(boxes, 120);
    expect(many.pages).toHaveLength(120);
    expect(many.cut).toBe(true);
    expect([...many.header, ...many.footer]).toEqual([]);
    // Much on a few pages, and a usual one on very many.
    const tab = "<w:r><w:tab/></w:r>";
    for (const [header, pages] of [
      [boxes, 3],
      [para(run("x").repeat(20) + tab.repeat(20)), 3000],
    ] as const) {
      const layout = await layoutWith(header, pages);
      expect(layout.pages).toHaveLength(pages);
      expect(layout.cut).toBe(false);
      expect(layout.header).toHaveLength(1);
      expect(layout.footer).toHaveLength(1);
    }
  });

  it("ends where marks of notes would be too many", async () => {
    const layoutWith = (marks: number) =>
      layoutOf({
        body: para('<w:r><w:footnoteReference w:id="1"/></w:r>'.repeat(marks)),
        footnotes: '<w:footnote w:id="1"/>',
      });
    const most = await layoutWith(DOCX_MOST_BLOCKS);
    expect(most.cut).toBe(false);
    const more = await layoutWith(DOCX_MOST_BLOCKS + 1);
    expect(more.cut).toBe(true);
    for (const { notes } of [most, more])
      expect(notes).toHaveLength(DOCX_MOST_BLOCKS);
  });

  it("lists no notes for marks that were left out", async () => {
    const mark = '<w:r><w:footnoteReference w:id="1"/></w:r>';
    const layout = await layoutOf({
      body: para(
        `${mark}<w:r>${"<w:tab/>".repeat(DOCX_MOST_PARTS)}</w:r>${mark}`,
      ),
      footnotes: '<w:footnote w:id="1"/>',
    });
    expect(layout.cut).toBe(true);
    expect(layout.notes.map(({ label }) => label)).toEqual(["1"]);
  });
});
