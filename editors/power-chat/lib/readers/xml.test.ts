import { describe, expect, it } from "vitest";
import {
  childNamed,
  eachNamed,
  firstNamed,
  parseXml,
  targetsOf,
  textOf,
  xmlIn,
} from "./xml.js";

const bytes = (text: string) => new TextEncoder().encode(text);

describe("XML", () => {
  it("keeps names without prefix, attributes and text", () => {
    const xml = `<?xml version="1.0"?><!-- a --><w:p w:id='1' r:id="r>2" x="&lt;&#228;&#xE4;"><w:t>A &amp; B</w:t><br/><![CDATA[<raw>]]></w:p>`;
    const p = firstNamed(parseXml(xml), "p")!;
    expect(p.attributes).toMatchObject({
      "w:id": "1",
      "r:id": "r>2",
      id: "r>2",
      x: "<ää",
    });
    expect(textOf(p)).toBe("A & B<raw>");
    expect(childNamed(p, "br")).toEqual({
      name: "br",
      attributes: {},
      children: [],
    });
  });

  it("prefers an attribute without a prefix", () => {
    const { attributes } = firstNamed(
      parseXml('<sldId id="256" r:id="rId2"/>'),
      "sldId",
    )!;
    expect([attributes.id, attributes["r:id"]]).toEqual(["256", "rId2"]);
  });

  it("puts up with what isn't closed, or closed twice", () => {
    const root = parseXml("<a><b>one<c>two</a></x>three");
    expect(textOf(root)).toBe("onetwothree");
    expect(textOf(parseXml("<a>text<b"))).toBe("text");
  });

  it("goes through a long list", () => {
    const xml = `<x:sheet><x:rows/><x:row r="1"><x:c/></x:row><x:row r="2"/><x:row r="3">z</x:row></x:sheet>`;
    const rows = [...eachNamed(xml, "row")];
    expect(rows.map((row) => row.attributes.r)).toEqual(["1", "2", "3"]);
    expect(rows[0].children).toHaveLength(1);
  });

  it("finds what a part refers to", () => {
    const parts = new Map([
      [
        "ppt/slides/_rels/slide1.xml.rels",
        bytes(
          `<Relationships><Relationship Id="a" Type="http://x/image" Target="../media/Image1.PNG"/><Relationship Id="b" Type="x/hyperlink" Target="https://a.b/../c" TargetMode="External"/><Relationship Id="c" Target="/ppt/x.xml"/></Relationships>`,
        ),
      ],
    ]);
    const targets = targetsOf(parts, "ppt/slides/slide1.xml");
    expect(targets.get("a")).toEqual({
      path: "ppt/media/image1.png",
      outside: null,
      type: "image",
    });
    expect(targets.get("b")?.outside).toBe("https://a.b/../c");
    expect(targets.get("c")?.path).toBe("ppt/x.xml");
    expect(targetsOf(parts, "ppt/other.xml").size).toBe(0);
  });

  it("reads UTF-16", () => {
    const text = "\ufeff<a>ä</a>";
    const wide = new Uint8Array(
      new Uint16Array(Array.from(text, (l) => l.charCodeAt(0))).buffer,
    );
    expect(textOf(parseXml(xmlIn(wide)))).toBe("ä");
    expect(xmlIn(undefined)).toBe("");
  });
});

describe("hostile XML", () => {
  it("doesn't follow entities that a file defines", () => {
    const laughs = `<!DOCTYPE a [<!ENTITY l "ha"><!ENTITY m "&l;&l;"><!ENTITY f SYSTEM "file:///etc/passwd">]><a>&m;&f;</a>`;
    expect(textOf(firstNamed(parseXml(laughs), "a")!)).toBe("&m;&f;");
  });

  it("doesn't go too deep", () => {
    const deep = parseXml(`${"<a>".repeat(100_000)}x`);
    expect(textOf(deep)).toBe("x");
    expect(firstNamed(deep, "b")).toBeNull();
  });

  it("stops at too many elements", () => {
    expect(() => parseXml("<a/>".repeat(2_000_001))).toThrow(/too much/);
  });

  it("takes little time for nonsense", () => {
    const start = performance.now();
    for (const piece of [
      "<",
      "<!--",
      "<a b",
      "<a b='",
      "&",
      "<![CDATA[",
      "</a",
      `<a b="x>`,
      "=",
    ])
      parseXml(piece.repeat(400_000 / piece.length));
    for (const [row, times] of [
      ["<row", 100_000],
      ["<row>", 2_000],
    ] as const)
      expect([...eachNamed(row.repeat(times), "row")].length).toBeLessThan(2);
    expect(performance.now() - start).toBeLessThan(3_000);
  });
});

it("reads many elements without content, however much comes after them", () => {
  const xml = `${"<row/>".repeat(10_000)}${" ".repeat(20_000_000)}`;
  const start = performance.now();
  expect([...eachNamed(xml, "row")]).toHaveLength(10_000);
  expect(performance.now() - start).toBeLessThan(2_000);
});

it("knows only the entities of XML", () => {
  expect(textOf(parseXml("<a>&toString;&lt;</a>"))).toBe("&toString;<");
});
