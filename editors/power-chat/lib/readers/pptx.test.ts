import { describe, expect, it } from "vitest";
import { readPptx, type Slides, type SlideShape } from "./pptx.js";
import { makePptx, relations } from "./samples.js";
import { openZip } from "./zip.js";

const read = async (options: Parameters<typeof makePptx>[0]) =>
  readPptx(openZip(makePptx(options)));
/** The shapes of a file with one slide. */
const shapesOf = async (
  slide: string,
  options: Partial<Parameters<typeof makePptx>[0]> = {},
) => (await read({ ...options, slides: [slide] })).slides[0].shapes;

const box = (x: number, y: number, cx: number, cy: number, attributes = "") =>
  `<a:xfrm ${attributes}><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>`;
const runs = (...texts: string[]) =>
  texts
    .map((text) => `<a:p><a:r><a:rPr/><a:t>${text}</a:t></a:r></a:p>`)
    .join("");
const shape = ({
  place = "",
  look = "",
  style = "",
  text = "",
  body = "",
}: Partial<Record<"place" | "look" | "style" | "text" | "body", string>>) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Box"/><p:cNvSpPr/><p:nvPr>${place}</p:nvPr></p:nvSpPr><p:spPr>${look}</p:spPr>${style}${text ? `<p:txBody><a:bodyPr/>${body}${text}</p:txBody>` : ""}</p:sp>`;
const wordsIn = (shapes: SlideShape[]): string[] =>
  shapes.flatMap((each) => [
    ...(each.text?.paragraphs.map(({ runs }) =>
      runs.map(({ text }) => text).join(""),
    ) ?? []),
    ...wordsIn(each.inside),
  ]);
const only = (shapes: SlideShape[]): SlideShape => {
  expect(shapes).toHaveLength(1);
  return shapes[0];
};
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]);
const HERE = box(1_000_000, 2_000_000, 5_000_000, 1_000_000);

describe("slides", () => {
  it("come in their order, without the hidden ones", async () => {
    const said = (text: string) => shape({ look: HERE, text: runs(text) });
    const { slides, height } = await read({
      slides: [said("One"), said("Secret"), said("Three")],
      hidden: [1],
    });
    expect(height).toBe(75);
    expect(slides.map(({ shapes }) => wordsIn(shapes))).toEqual([
      ["One"],
      ["Three"],
    ]);
  });

  it("count from the number that the file begins with", async () => {
    const slide = shape({
      look: HERE,
      text: '<a:p><a:fld type="slidenum"><a:t>9</a:t></a:fld></a:p>',
    });
    const numbers = async (first?: number) =>
      (
        await read({ slides: [slide, slide, slide], hidden: [1], first })
      ).slides.map(({ shapes }) => wordsIn(shapes)[0]);
    expect(await numbers()).toEqual(["1", "3"]);
    expect(await numbers(0)).toEqual(["0", "2"]);
    expect(await numbers(5)).toEqual(["5", "7"]);
  });

  it("measure in hundredths of their width", async () => {
    const { x, y, w, h, turn, flipX } = only(
      await shapesOf(
        shape({
          look: box(
            1_000_000,
            2_000_000,
            5_000_000,
            1_000_000,
            'rot="5400000" flipH="1"',
          ),
          text: runs("Here"),
        }),
      ),
    );
    expect([x, y, w, h, turn, flipX]).toEqual([10, 20, 50, 10, 90, true]);
  });

  it("take place and look of a text from the layout and the master", async () => {
    const title = '<p:ph type="title"/>';
    const { text, x, w } = only(
      await shapesOf(shape({ place: title, text: runs("My title") }), {
        layout: shape({
          place: title,
          look: HERE,
          text: runs("Click to add title"),
        }),
        styles:
          '<p:titleStyle><a:lvl1pPr algn="ctr"><a:defRPr sz="4000" b="1"><a:solidFill><a:schemeClr val="tx2"/></a:solidFill><a:latin typeface="+mj-lt"/></a:defRPr></a:lvl1pPr></p:titleStyle>',
      }),
    );
    expect([x, w]).toEqual([10, 50]);
    expect(text?.paragraphs[0]).toMatchObject({
      align: "center",
      runs: [
        {
          text: "My title",
          bold: true,
          colour: "#1f497d",
          font: "Georgia",
          size: 5.08,
        },
      ],
    });
  });

  it("have the drawings of their master behind them, but not its prompts", async () => {
    const shapes = await shapesOf(shape({ look: HERE, text: runs("Mine") }), {
      master:
        shape({ look: HERE, text: runs("The company") }) +
        shape({
          place: '<p:ph type="body"/>',
          look: HERE,
          text: runs("Click to edit"),
        }),
    });
    expect(wordsIn(shapes)).toEqual(["The company", "Mine"]);
  });

  it("take false for 0 where they or the drawings of their master are off", async () => {
    const slide = (attributes: string, text: string) =>
      `<p:sld xmlns:a="a" xmlns:p="p" ${attributes}><p:cSld><p:spTree>${shape({ look: HERE, text: runs(text) })}</p:spTree></p:cSld></p:sld>`;
    const { slides } = await read({
      slides: ["", "", ""],
      master: shape({ look: HERE, text: runs("The company") }),
      parts: {
        "ppt/slides/slide1.xml": slide('show="false"', "Secret"),
        "ppt/slides/slide2.xml": slide('showMasterSp="false"', "Bare"),
        "ppt/slides/slide3.xml": slide('show="true"', "Full"),
      },
    });
    expect(slides.map(({ shapes }) => wordsIn(shapes))).toEqual([
      ["Bare"],
      ["The company", "Full"],
    ]);
  });

  it("number their lists, and start again after a break", async () => {
    const item = (text: string, bullet: string, level = 0) =>
      `<a:p><a:pPr lvl="${level}" marL="400000" indent="-400000">${bullet}</a:pPr><a:r><a:t>${text}</a:t></a:r></a:p>`;
    const counted = '<a:buAutoNum type="alphaLcParenR"/>';
    const { text } = only(
      await shapesOf(
        shape({
          look: HERE,
          text: [
            item("a", counted),
            item("b", counted),
            item("below", '<a:buAutoNum type="romanUcPeriod" startAt="4"/>', 1),
            item("c", counted),
            item("none", "<a:buNone/>"),
            item("a again", counted),
            item(
              "sign",
              '<a:buFont typeface="Wingdings"/><a:buChar char="§"/>',
            ),
            item(
              "arrow",
              '<a:buFont typeface="Wingdings 3"/><a:buChar char="u"/>',
            ),
          ].join(""),
        }),
      ),
    );
    expect(text?.paragraphs.map(({ bullet }) => bullet?.text ?? null)).toEqual([
      ...["a)", "b)", "IV.", "c)", null, "a)", "▪", "▶"],
    ]);
    expect(text?.paragraphs[0]).toMatchObject({ left: 4, first: -4 });
  });

  it("start their lists at another number where a paragraph says so", async () => {
    const item = (startAt?: number, level = 0) =>
      `<a:p><a:pPr lvl="${level}"><a:buAutoNum type="arabicPeriod"${startAt === undefined ? "" : ` startAt="${startAt}"`}/></a:pPr><a:r><a:t>x</a:t></a:r></a:p>`;
    const numbers = async (...items: string[]) =>
      only(
        await shapesOf(shape({ look: HERE, text: items.join("") })),
      ).text?.paragraphs.map(({ bullet }) => bullet?.text);
    expect(await numbers(item(), item(), item(10))).toEqual([
      ...["1.", "2.", "10."],
    ]);
    // Each paragraph of a list repeats where the list starts.
    expect(
      await numbers(item(10), item(10), item(3, 1), item(10), item(1), item(1)),
    ).toEqual(["10.", "11.", "3.", "12.", "1.", "2."]);
    expect(await numbers(item(), item(1), item(5), item())).toEqual([
      ...["1.", "2.", "5.", "6."],
    ]);
  });

  it("size a bullet in points or as a share of the text", async () => {
    const item = (size: string, sign = '<a:buChar char="•"/>') =>
      `<a:p><a:pPr>${size}${sign}</a:pPr><a:r><a:rPr sz="2000"/><a:t>Item</a:t></a:r></a:p>`;
    const sizes = async (body: string) =>
      only(
        await shapesOf(
          shape({
            look: HERE,
            body,
            text: [
              item('<a:buSzPts val="2000"/>'),
              item('<a:buSzPts val="1000"/>', '<a:buAutoNum type="romanUc"/>'),
              item('<a:buSzPts val="400000"/>'),
              item("<a:buSzPts/>"),
              item('<a:buSzPct val="50000"/>'),
              item('<a:buSzPct val="50%"/>'),
              item("<a:buSzTx/>"),
              item(""),
            ].join(""),
          }),
        ),
      ).text?.paragraphs.map(({ bullet, size }) => bullet!.size / size);
    expect(await sizes("")).toEqual([1, 0.5, 4, 1, 0.5, 0.5, 1, 1]);
  });

  it("mix colours as PowerPoint does", async () => {
    const filled = async (colour: string) =>
      only(
        await shapesOf(
          shape({ look: `${HERE}<a:solidFill>${colour}</a:solidFill>` }),
        ),
      ).fill;
    const accent = (change: string) =>
      filled(`<a:schemeClr val="accent1">${change}</a:schemeClr>`);
    // Its own "darker 25 %" and "50 %" of the blue of 2007, and its grey for subtitles.
    expect(await accent('<a:lumMod val="75000"/>')).toEqual({
      is: "colour",
      colour: "#376092",
    });
    expect(await accent('<a:shade val="50000"/>')).toEqual({
      is: "colour",
      colour: "#385d8a",
    });
    expect(
      await filled(
        '<a:schemeClr val="tx1"><a:tint val="75000"/></a:schemeClr>',
      ),
    ).toEqual({ is: "colour", colour: "#898989" });
    expect(await accent('<a:alpha val="40000"/>')).toEqual({
      ...{ is: "colour", colour: "rgb(79 129 189 / 0.4)" },
    });
  });

  it("know the colours of a theme in every way they can be written", async () => {
    const written = {
      dk1: '<a:sysClr val="windowText"/>',
      lt1: '<a:sysClr val="window"/>',
      dk2: '<a:sysClr val="windowText" lastClr="112233"/>',
      accent1: '<a:prstClr val="orange"/>',
      accent2: '<a:scrgbClr r="100000" g="0" b="0"/>',
      accent3: '<a:hslClr hue="14400000" sat="100000" lum="50000"/>',
      lt2: '<a:sysClr val="btnFace"/>',
      accent4: '<a:sysClr val="infoBk"/>',
      accent5: '<a:prstClr val="darkBlue"/>',
      accent6: '<a:prstClr val="dkBlue"/>',
      hlink: '<a:prstClr val="medAquamarine"/>',
      folHlink: '<a:prstClr val="mediumSlateBlue"/>',
      bg3: '<a:prstClr val="ltSlateGrey"/>',
    };
    const names = Object.keys(written);
    const shapes = await shapesOf(
      names
        .map((name) =>
          shape({
            look: `${HERE}<a:solidFill><a:schemeClr val="${name}"/></a:solidFill>`,
          }),
        )
        .join(""),
      {
        parts: {
          "ppt/theme/theme1.xml": `<a:theme xmlns:a="a"><a:themeElements><a:clrScheme>${Object.entries(
            written,
          )
            .map(([name, colour]) => `<a:${name}>${colour}</a:${name}>`)
            .join("")}</a:clrScheme></a:themeElements></a:theme>`,
        },
      },
    );
    expect(
      shapes.map(({ fill }) => fill?.is === "colour" && fill.colour),
    ).toEqual([
      ...["#000000", "#ffffff", "#112233", "#ffa500", "#ff0000", "#0000ff"],
      ...["#f0f0f0", "#ffffe1", "#00008b", "#00008b", "#66cdaa", "#7b68ee"],
      "#778899",
    ]);
  });

  it("fill a shape as it says itself, else as its style, else as its layout", async () => {
    const place = '<p:ph type="body" idx="1"/>';
    const style =
      '<p:style><a:lnRef idx="1"><a:schemeClr val="accent1"/></a:lnRef><a:fillRef idx="1"><a:schemeClr val="accent2"/></a:fillRef></p:style>';
    const layout = shape({ place, look: `${HERE}<a:noFill/>` });
    const fillOf = async (slide: string) =>
      (await shapesOf(slide, { layout }))[0]?.fill;
    const text = runs("x");
    expect(await fillOf(shape({ place, text }))).toBeNull();
    expect(await fillOf(shape({ place, text, style }))).toEqual({
      ...{ is: "colour", colour: "#c0504d" },
    });
    expect(
      await fillOf(shape({ place, text, style, look: "<a:noFill/>" })),
    ).toBeNull();
    const [{ line }] = await shapesOf(shape({ place, text, style }), {
      layout,
    });
    expect(line).toMatchObject({ colour: "#385d8a", width: 0.2 });
  });

  it("have the outline that they set themselves, else the one of their layout", async () => {
    const place = '<p:ph type="body" idx="1"/>';
    const layout = shape({
      place,
      look: `${HERE}<a:custGeom><a:pathLst><a:path w="10" h="10"><a:moveTo><a:pt x="0" y="0"/></a:moveTo><a:lnTo><a:pt x="10" y="0"/></a:lnTo><a:lnTo><a:pt x="10" y="10"/></a:lnTo><a:close/></a:path></a:pathLst></a:custGeom><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill>`,
    });
    const outlineWith = async (look: string) =>
      only(await shapesOf(shape({ place, look, text: runs("x") }), { layout }))
        .outline;
    expect(await outlineWith("")).toBe("M0 0L50 0L50 10Z");
    expect(await outlineWith('<a:prstGeom prst="rect"/>')).toBe(
      "M0 0L50 0L50 10L0 10Z",
    );
  });

  it("are sent out of the worker, whatever words a file has for its looks", async () => {
    const odd = "constructor";
    const cell = `<a:tc><a:txBody><a:bodyPr/>${runs("cell")}</a:txBody><a:tcPr anchor="${odd}"/></a:tc>`;
    const frame = (uri: string, inside = "") =>
      `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="Frame"/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="100" cy="100"/></p:xfrm><a:graphic><a:graphicData uri="${uri}">${inside}</a:graphicData></a:graphic></p:graphicFrame>`;
    const slides = await read({
      slides: [
        `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Box"/></p:nvSpPr><p:spPr>${HERE}<a:ln><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill><a:prstDash val="${odd}"/></a:ln></p:spPr><p:txBody><a:bodyPr anchor="${odd}"/><a:p><a:pPr algn="${odd}"/><a:r><a:rPr/><a:t>Hi</a:t></a:r></a:p></p:txBody></p:sp>${frame("table", `<a:tbl><a:tblGrid><a:gridCol w="100"/></a:tblGrid><a:tr h="100">${cell}</a:tr></a:tbl>`)}${frame(`x/${odd}`)}`,
      ],
    });
    expect(structuredClone(slides)).toEqual(slides);
    const [box, , missing] = slides.slides[0].shapes;
    expect(box.line?.dashes).toBeNull();
    expect(box.text).toMatchObject({
      anchor: "start",
      paragraphs: [{ align: "left" }],
    });
    expect(missing.missing).toBe("Object");
  });

  it("put groups where they are, however they count inside", async () => {
    const group = only(
      await shapesOf(
        `<p:grpSp><p:nvGrpSpPr/><p:grpSpPr><a:xfrm><a:off x="2000000" y="1000000"/><a:ext cx="4000000" cy="2000000"/><a:chOff x="100" y="100"/><a:chExt cx="400" cy="200"/></a:xfrm></p:grpSpPr>${shape({ look: box(200, 150, 100, 50), text: runs("In") })}</p:grpSp>`,
      ),
    );
    expect(group).toMatchObject({ x: 20, y: 10, w: 40, h: 20 });
    expect(only(group.inside)).toMatchObject({ x: 10, y: 5, w: 10, h: 5 });
  });

  it("have no fill in a group that has none, whatever is around it", async () => {
    const red = '<a:solidFill><a:srgbClr val="FF0000"/></a:solidFill>';
    const style =
      '<p:style><a:lnRef idx="0"/><a:fillRef idx="1"><a:schemeClr val="accent2"/></a:fillRef></p:style>';
    const inGroup = (look: string, inside: string) =>
      `<p:grpSp><p:nvGrpSpPr/><p:grpSpPr>${look}</p:grpSpPr>${inside}</p:grpSp>`;
    const filled = shape({
      ...{ look: `${HERE}<a:grpFill/>`, text: runs("x"), style },
    });
    const fillOf = async (slide: string) => only(await shapesOf(slide)).fill;
    const colour = { is: "colour", colour: "#ff0000" };
    expect(await fillOf(inGroup(red, inGroup("", filled)))).toEqual(colour);
    expect(await fillOf(inGroup(red, inGroup("<a:grpFill/>", filled)))).toEqual(
      colour,
    );
    expect(
      await fillOf(inGroup(red, inGroup("<a:noFill/>", filled))),
    ).toBeNull();
    expect(await fillOf(inGroup("<a:noFill/>", filled))).toBeNull();
  });

  it("keep a colour in a group whose own fill can't be shown", async () => {
    const style =
      '<p:style><a:lnRef idx="0"/><a:fillRef idx="1"><a:schemeClr val="accent2"/></a:fillRef></p:style>';
    const inGroup = (look: string, inside: string) =>
      `<p:grpSp><p:nvGrpSpPr/><p:grpSpPr>${look}</p:grpSpPr>${inside}</p:grpSp>`;
    const old = inGroup(
      '<a:blipFill><a:blip r:embed="old"/></a:blipFill>',
      shape({ look: `${HERE}<a:grpFill/>`, text: runs("x"), style }),
    );
    const fillOf = async (slide: string) =>
      only(
        await shapesOf(slide, {
          links: [["old", "image", "../media/image1.emf"]],
          parts: { "ppt/media/image1.emf": "old" },
        }),
      ).fill;
    expect(await fillOf(old)).toEqual({ is: "colour", colour: "#c0504d" });
    const red = '<a:solidFill><a:srgbClr val="FF0000"/></a:solidFill>';
    expect(await fillOf(inGroup(red, old))).toEqual({
      ...{ is: "colour", colour: "#ff0000" },
    });
  });

  it("mirror what is in a mirrored group, but not its text", async () => {
    const group = (attributes: string, ...inside: string[]) =>
      `<p:grpSp><p:nvGrpSpPr/><p:grpSpPr><a:xfrm ${attributes}><a:off x="1000000" y="1000000"/><a:ext cx="6000000" cy="4000000"/><a:chOff x="1000000" y="1000000"/><a:chExt cx="6000000" cy="4000000"/></a:xfrm></p:grpSpPr>${inside.join("")}</p:grpSp>`;
    // 10 from the left and 5 from the top of its group, 20 wide and 10 high.
    const part = (attributes = "") =>
      shape({
        look: box(2_000_000, 1_500_000, 2_000_000, 1_000_000, attributes),
        text: runs("In"),
      });
    const placed = async (slide: string) => {
      const { inside } = only(await shapesOf(slide));
      return inside.map(({ x, y, w, h, turn, flipX, flipY }) => [
        ...[x, y, w, h, turn, flipX, flipY],
      ]);
    };
    const across = 'flipH="1"';
    const over = 'flipV="1"';
    expect(await placed(group("", part(`rot="1800000" ${across}`)))).toEqual([
      [10, 5, 20, 10, 30, true, false],
    ]);
    expect(
      await placed(
        group(across, part(), part('rot="1800000"'), part(across), part(over)),
      ),
    ).toEqual([
      [30, 5, 20, 10, 0, true, false],
      [30, 5, 20, 10, -30, true, false],
      [30, 5, 20, 10, 0, false, false],
      [30, 5, 20, 10, 0, true, true],
    ]);
    expect(await placed(group(over, part('rot="1800000"')))).toEqual([
      [10, 25, 20, 10, -30, false, true],
    ]);
    // Mirrored both ways is turned by a half.
    expect(
      await placed(group(`${across} ${over}`, part('rot="1800000"'))),
    ).toEqual([[30, 25, 20, 10, 30, true, true]]);

    const nested = only(
      await shapesOf(group(across, group(across, part()), group("", part()))),
    );
    expect(nested.inside.map(({ inside }) => only(inside))).toMatchObject([
      { x: 10, flipX: false },
      { x: 30, flipX: true },
    ]);
  });

  it("show pictures, cut as they are there", async () => {
    const picture = (id: string, more = "") =>
      `<p:pic><p:nvPicPr><p:cNvPr id="4" name="Picture 3" descr="Our office"/></p:nvPicPr><p:blipFill><a:blip r:embed="${id}"/>${more}</p:blipFill><p:spPr>${HERE}</p:spPr></p:pic>`;
    const { slides, pictures } = await read({
      slides: [
        picture("in", '<a:srcRect l="25000" b="10000"/>') +
          picture("out") +
          picture("odd"),
      ],
      links: [
        ["in", "image", "../media/image1.png"],
        ["out", "image", "https://example.com/spy.png", true],
        ["odd", "image", "../media/image2.emf"],
      ],
      parts: { "ppt/media/image1.png": PNG, "ppt/media/image2.emf": "old" },
    });
    const [shown, outside, old] = slides[0].shapes;
    expect(shown).toMatchObject({
      label: "Our office",
      fill: {
        is: "picture",
        name: "ppt/media/image1.png",
        crop: [0, 0, 0.1, 0.25],
      },
    });
    // Nothing is loaded from elsewhere, and old drawings say what they are.
    for (const each of [outside, old])
      expect(each).toMatchObject({ fill: null, missing: "Our office" });
    expect(Object.keys(pictures)).toEqual(["ppt/media/image1.png"]);
    expect(pictures["ppt/media/image1.png"].type).toBe("image/png");
  });

  it("fill a place with the picture that its layout or master means", async () => {
    const place = '<p:ph type="body" idx="1"/>';
    const plain = shape({ place, look: HERE });
    const filled = shape({
      place,
      look: `${HERE}<a:blipFill><a:blip r:embed="same"/></a:blipFill>`,
    });
    const media = (name: string) =>
      ["same", "image", `../media/${name}.png`] as [string, string, string];
    const files = {
      "ppt/slideLayouts/_rels/slideLayout1.xml.rels": relations(
        ["master", "slideMaster", "../slideMasters/slideMaster1.xml"],
        media("layout"),
      ),
      "ppt/slideMasters/_rels/slideMaster1.xml.rels": relations(
        ["theme", "theme", "../theme/theme1.xml"],
        media("master"),
      ),
      "ppt/media/slide.png": PNG,
      "ppt/media/layout.png": PNG,
      "ppt/media/master.png": PNG,
    };
    const fillWith = async (slide: string, layout: string, master: string) =>
      only(
        await shapesOf(slide, {
          ...{ layout, master },
          links: [media("slide")],
          parts: files,
        }),
      ).fill;
    const words = shape({ place, text: runs("x") });
    expect(await fillWith(filled, filled, filled)).toMatchObject({
      name: "ppt/media/slide.png",
    });
    expect(await fillWith(words, filled, filled)).toMatchObject({
      name: "ppt/media/layout.png",
    });
    expect(await fillWith(words, plain, filled)).toMatchObject({
      name: "ppt/media/master.png",
    });
  });

  it("give tables the usual style where a file only names it", async () => {
    const cell = (text: string, attributes = "") =>
      `<a:tc ${attributes}><a:txBody><a:bodyPr/>${runs(text)}</a:txBody><a:tcPr/></a:tc>`;
    const { table } = only(
      await shapesOf(
        `<p:graphicFrame><p:nvGraphicFramePr/><p:xfrm><a:off x="0" y="0"/><a:ext cx="6000000" cy="2000000"/></p:xfrm><a:graphic><a:graphicData uri="table"><a:tbl><a:tblPr firstRow="1" bandRow="1"><a:tableStyleId>{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}</a:tableStyleId></a:tblPr><a:tblGrid><a:gridCol w="1000000"/><a:gridCol w="3000000"/></a:tblGrid><a:tr h="500000">${cell("Head", 'gridSpan="2"')}${cell("", 'hMerge="1"')}</a:tr><a:tr h="500000">${cell("a")}${cell("b")}</a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>`,
      ),
    );
    expect(table?.columns).toEqual([25, 75]);
    const [[head, merged], [first]] = table!.rows.map(({ cells }) => cells);
    expect(merged).toBeUndefined();
    expect(head).toMatchObject({ columns: 2, fill: { colour: "#4f81bd" } });
    expect(head.text?.paragraphs[0].runs[0]).toMatchObject({
      bold: true,
      colour: "#ffffff",
    });
    expect(first.text?.paragraphs[0].runs[0]).toMatchObject({
      bold: false,
      colour: "#000000",
    });
    expect(first.fill).not.toEqual(head.fill);
  });

  it("fill cells with what a table's style takes from the theme", async () => {
    const id = "{0}";
    const cell = (own = "") =>
      `<a:tc><a:txBody><a:bodyPr/>${runs("a")}</a:txBody><a:tcPr>${own}</a:tcPr></a:tc>`;
    const { table } = only(
      await shapesOf(
        `<p:graphicFrame><p:nvGraphicFramePr/><p:xfrm><a:off x="0" y="0"/><a:ext cx="6000000" cy="2000000"/></p:xfrm><a:graphic><a:graphicData uri="table"><a:tbl><a:tblPr firstRow="1"><a:tableStyleId>${id}</a:tableStyleId></a:tblPr><a:tblGrid><a:gridCol w="1"/><a:gridCol w="1"/></a:tblGrid><a:tr h="1">${cell()}${cell("<a:noFill/>")}</a:tr><a:tr h="1">${cell()}${cell()}</a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>`,
        {
          parts: {
            "ppt/tableStyles.xml": `<a:tblStyleLst><a:tblStyle styleId="${id}"><a:wholeTbl><a:tcStyle><a:fill><a:solidFill><a:schemeClr val="accent2"/></a:solidFill></a:fill></a:tcStyle></a:wholeTbl><a:firstRow><a:tcTxStyle><a:schemeClr val="lt1"/></a:tcTxStyle><a:tcStyle><a:fillRef idx="1"><a:schemeClr val="accent1"/></a:fillRef></a:tcStyle></a:firstRow></a:tblStyle></a:tblStyleLst>`,
          },
        },
      ),
    );
    const [[head, bare], [first]] = table!.rows.map(({ cells }) => cells);
    expect(head.fill).toEqual({ is: "colour", colour: "#4f81bd" });
    expect(head.text?.paragraphs[0].runs[0].colour).toBe("#ffffff");
    expect(bare.fill).toBeNull();
    expect(first.fill).toEqual({ is: "colour", colour: "#c0504d" });
  });

  it("have what a table's style puts behind all its cells", async () => {
    const id = "{0}";
    const tableWith = async (behind: string, own = "") =>
      only(
        await shapesOf(
          `<p:graphicFrame><p:nvGraphicFramePr/><p:xfrm><a:off x="0" y="0"/><a:ext cx="6000000" cy="2000000"/></p:xfrm><a:graphic><a:graphicData uri="table"><a:tbl><a:tblPr>${own}<a:tableStyleId>${id}</a:tableStyleId></a:tblPr><a:tblGrid><a:gridCol w="1"/></a:tblGrid><a:tr h="1"><a:tc><a:txBody><a:bodyPr/>${runs("a")}</a:txBody><a:tcPr/></a:tc></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>`,
          {
            parts: {
              "ppt/tableStyles.xml": `<a:tblStyleLst><a:tblStyle styleId="${id}">${behind}<a:wholeTbl><a:tcTxStyle><a:schemeClr val="lt1"/></a:tcTxStyle><a:tcStyle/></a:wholeTbl></a:tblStyle></a:tblStyleLst>`,
            },
          },
        ),
      ).table!;
    const themed =
      '<a:tblBg><a:fillRef idx="1"><a:schemeClr val="accent1"/></a:fillRef></a:tblBg>';
    const red = '<a:solidFill><a:srgbClr val="FF0000"/></a:solidFill>';
    const table = await tableWith(themed);
    expect(table.fill).toEqual({ is: "colour", colour: "#4f81bd" });
    expect(table.rows[0].cells[0].fill).toBeNull();
    const filled = await tableWith(
      `<a:tblBg><a:fill>${red}</a:fill></a:tblBg>`,
    );
    expect(filled.fill).toEqual({ is: "colour", colour: "#ff0000" });
    // What the table says itself counts for more.
    expect((await tableWith(themed, red)).fill).toEqual(filled.fill);
    expect((await tableWith(themed, "<a:noFill/>")).fill).toBeNull();
    expect((await tableWith("")).fill).toBeNull();
  });

  it("draw the lines that a table's style puts around its parts", async () => {
    const tableWith = async (id: string, tables = "") => {
      const row = `<a:tr h="500000">${`<a:tc><a:txBody><a:bodyPr/>${runs("a")}</a:txBody><a:tcPr/></a:tc>`.repeat(3)}</a:tr>`;
      const { table } = only(
        await shapesOf(
          `<p:graphicFrame><p:nvGraphicFramePr/><p:xfrm><a:off x="0" y="0"/><a:ext cx="6000000" cy="2000000"/></p:xfrm><a:graphic><a:graphicData uri="table"><a:tbl><a:tblPr firstRow="1" lastRow="1" firstCol="1" lastCol="1"><a:tableStyleId>${id}</a:tableStyleId></a:tblPr><a:tblGrid>${'<a:gridCol w="1000000"/>'.repeat(3)}</a:tblGrid>${row.repeat(4)}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`,
          {
            parts: {
              "ppt/tableStyles.xml": `<a:tblStyleLst>${tables}</a:tblStyleLst>`,
            },
          },
        ),
      );
      return (r: number, c: number) =>
        table!.rows[r].cells[c].lines.map((line) => line?.width ?? null);
    };
    const usual = await tableWith("{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}");
    const [thin, thick] = [0.127, 0.381];
    expect(usual(0, 1)).toEqual([thin, thin, thick, thin]);
    expect(usual(1, 1)).toEqual([thin, thin, thin, thin]);
    expect(usual(3, 1)).toEqual([thick, thin, thin, thin]);

    const line = (side: string, width: number) =>
      `<a:${side}><a:ln w="${width}"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></a:ln></a:${side}>`;
    const part = (name: string, ...lines: string[]) =>
      `<a:${name}><a:tcStyle><a:tcBdr>${lines.join("")}</a:tcBdr></a:tcStyle></a:${name}>`;
    const own = await tableWith(
      "{0}",
      `<a:tblStyle styleId="{0}">${part("wholeTbl", line("bottom", 90_000), line("right", 90_000))}${part("firstCol", line("right", 20_000))}${part("lastCol", line("left", 30_000))}${part("firstRow", line("insideH", 40_000), line("insideV", 50_000))}</a:tblStyle>`,
    );
    expect(own(1, 0)).toEqual([null, 0.2, null, null]);
    expect(own(1, 1)).toEqual([null, null, null, null]);
    expect(own(1, 2)).toEqual([null, 0.9, null, 0.3]);
    expect(own(0, 1)).toEqual([null, 0.5, 0.4, 0.5]);
  });

  it("say where a chart is, and take the older form of new things", async () => {
    const frame = (inside: string, uri: string) =>
      `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="1" name="Chart 1" title="Sales"/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="1" cy="1"/></p:xfrm><a:graphic><a:graphicData uri="http://x/${uri}">${inside}</a:graphicData></a:graphic></p:graphicFrame>`;
    const shapes = await shapesOf(
      frame('<c:chart r:id="c"/>', "chart") +
        `<mc:AlternateContent><mc:Choice>${shape({ look: HERE, text: runs("new") })}</mc:Choice><mc:Fallback>${shape({ look: HERE, text: runs("old") })}</mc:Fallback></mc:AlternateContent>`,
    );
    expect(shapes[0].missing).toBe("Chart: Sales");
    expect(wordsIn(shapes)).toEqual(["old"]);
  });

  it("draw a diagram from its own part, also one of two", async () => {
    const frame = (id: string) =>
      `<p:graphicFrame><p:nvGraphicFramePr/><p:xfrm><a:off x="1000000" y="0"/><a:ext cx="5000000" cy="5000000"/></p:xfrm><a:graphic><a:graphicData uri="x/diagram"><dgm:relIds r:dm="${id}"/></a:graphicData></a:graphic></p:graphicFrame>`;
    const drawing = (text: string) =>
      `<dsp:drawing xmlns:dsp="d" xmlns:a="a"><dsp:spTree><dsp:sp><dsp:nvSpPr/><dsp:spPr>${box(1_000_000, 0, 2_000_000, 1_000_000)}</dsp:spPr><dsp:txBody><a:bodyPr/>${runs(text)}</dsp:txBody></dsp:sp></dsp:spTree></dsp:drawing>`;
    const words = (id: string) =>
      `<dgm:dataModel xmlns:dgm="dgm" xmlns:dsp="d"><dsp:dataModelExt relId="${id}"/></dgm:dataModel>`;
    const shapes = await shapesOf(frame("d1") + frame("d2"), {
      links: [
        ["d1", "diagramData", "../diagrams/data1.xml"],
        ["d2", "diagramData", "../diagrams/data2.xml"],
        ["w1", "diagramDrawing", "../diagrams/drawing1.xml"],
        ["w2", "diagramDrawing", "../diagrams/drawing2.xml"],
      ],
      parts: {
        "ppt/diagrams/data1.xml": words("w2"),
        "ppt/diagrams/data2.xml": words("w1"),
        "ppt/diagrams/drawing1.xml": drawing("one"),
        "ppt/diagrams/drawing2.xml": drawing("two"),
      },
    });
    expect(shapes.map((each) => wordsIn([each]))).toEqual([["two"], ["one"]]);
    expect(shapes[0].inside[0]).toMatchObject({ x: 10, y: 0, w: 20, h: 10 });
  });

  it("only link to where a message could", async () => {
    const link = (id: string) =>
      `<a:p><a:r><a:rPr><a:hlinkClick r:id="${id}"/></a:rPr><a:t>${id}</a:t></a:r></a:p>`;
    const { text } = only(
      await shapesOf(
        shape({ look: HERE, text: link("good") + link("bad") + link("slide") }),
        {
          links: [
            ["good", "hyperlink", "https://powerhouse.inc/", true],
            ["bad", "hyperlink", "javascript:alert(1)", true],
            ["slide", "slide", "slide2.xml"],
          ],
        },
      ),
    );
    expect(text?.paragraphs.map(({ runs }) => runs[0].to)).toEqual([
      ...["https://powerhouse.inc/", null, null],
    ]);
  });
});

describe("odd and hostile slides", () => {
  /** Every number that the view gets. */
  const numbersIn = (value: unknown): number[] =>
    typeof value === "number"
      ? [value]
      : value && typeof value === "object" && !(value instanceof Blob)
        ? Object.values(value).flatMap(numbersIn)
        : [];

  it("never give the view a number that is none, nor CSS of their own", async () => {
    const evil = "red;background:url(https://example.com)";
    const slides = [
      shape({
        look: `${box(1e308, -1e308, 1e308, 1e308, 'rot="x"')}<a:prstGeom prst="${evil}"><a:avLst><a:gd name="adj" fmla="val nonsense"/></a:avLst></a:prstGeom><a:gradFill><a:gsLst><a:gs pos="x"><a:srgbClr val="${evil}"/></a:gs><a:gs pos="1e999"><a:srgbClr val="FF0000"><a:lumMod val="1e999"/></a:srgbClr></a:gs></a:gsLst></a:gradFill><a:ln w="-5"><a:solidFill><a:srgbClr val="00FF00"/></a:solidFill></a:ln>`,
        text: `<a:p><a:pPr marL="1e999" indent="x" lvl="99"><a:lnSpc><a:spcPct val="-1"/></a:lnSpc></a:pPr><a:r><a:rPr sz="1e999"><a:latin typeface='x"; ${evil}'/></a:rPr><a:t>Text</a:t></a:r></a:p>`,
      }),
      shape({
        look: `${HERE}<a:custGeom><a:gdLst><a:gd name="q" fmla="*/ 1 1 0"/><a:gd name="n" fmla="tan 1e999 1e999"/></a:gdLst><a:pathLst><a:path w="0" h="0"><a:moveTo><a:pt x="q" y="n"/></a:moveTo><a:arcTo wR="n" hR="1" stAng="x" swAng="1e999"/><a:close/></a:path></a:pathLst></a:custGeom><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill>`,
      }),
      `<p:grpSp><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${shape({ look: HERE, text: runs("Flat") })}</p:grpSp>`,
    ];
    const shown = await read({ slides });
    expect(shown.slides).toHaveLength(3);
    expect(
      numbersIn(shown.slides).filter((value) => !Number.isFinite(value)),
    ).toEqual([]);
    const written = JSON.stringify(shown.slides);
    expect(written).not.toContain("example.com");
    expect(written).not.toMatch(/NaN|Infinity|e\+\d/);
  });

  it("end where there would be too much of them", async () => {
    const one = shape({
      look: `${HERE}<a:solidFill><a:srgbClr val="FF0000"/></a:solidFill>`,
    });
    const count = (slides: Slides) =>
      slides.slides.flatMap(({ shapes }) => shapes).length;
    const many = await read({
      slides: Array(5).fill(one.repeat(5000)) as string[],
    });
    expect(many.cut).toBe(true);
    expect(count(many)).toBeLessThanOrEqual(20_000);
    const long = await read({ slides: Array(302).fill(one) as string[] });
    expect([long.slides.length, long.cut]).toEqual([300, true]);
  });

  it("say so when they leave out some of a table, also of an empty one", async () => {
    const table = (rows: number, cells: number) =>
      `<p:graphicFrame><p:xfrm><a:off x="0" y="0"/><a:ext cx="6000000" cy="2000000"/></p:xfrm><a:graphic><a:graphicData uri="table"><a:tbl>${`<a:tr h="1">${"<a:tc/>".repeat(cells)}</a:tr>`.repeat(rows)}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
    const shown = async (...tables: string[]) => {
      const { slides, cut } = await read({ slides: tables });
      const rows = slides.flatMap(({ shapes }) =>
        shapes.flatMap((each) => each.table?.rows ?? []),
      );
      return {
        ...{ cut, rows: rows.length },
        cells: rows.flatMap(({ cells }) => cells).length,
      };
    };
    expect(await shown(table(500, 5))).toEqual({
      ...{ cut: false, rows: 500, cells: 2500 },
    });
    expect(await shown(table(501, 5))).toEqual({
      ...{ cut: true, rows: 500, cells: 2500 },
    });
    expect(await shown(table(1, 100))).toMatchObject({ cut: false });
    expect(await shown(table(1, 101))).toMatchObject({ cut: true, cells: 100 });
    const many = await shown(table(500, 100).repeat(2), table(500, 100));
    expect(many.cut).toBe(true);
    expect(many.cells).toBeGreaterThan(30_000);
    expect(many.cells).toBeLessThanOrEqual(40_000);
  });

  it("say so when there is nothing to show", async () => {
    await expect(read({ slides: [] })).rejects.toThrow(
      "There are no slides in this file.",
    );
    await expect(
      read({ slides: [""], parts: { "ppt/presentation.xml": "<p:pres" } }),
    ).rejects.toThrow("damaged");
  });
});

it("ends where a slide has too many paragraphs or pieces of text", async () => {
  const box = (inside: string) =>
    `<p:sp><p:spPr>${HERE}</p:spPr><p:txBody><a:bodyPr/>${inside}</p:txBody></p:sp>`;
  const word = "<a:r><a:t>a</a:t></a:r>";
  for (const inside of [
    `<a:p>${word}</a:p>${"<a:p/>".repeat(100_000)}`,
    `<a:p>${word.repeat(100_000)}</a:p>`,
  ]) {
    const shown = await read({ slides: [box(inside)] });
    expect(shown.cut).toBe(true);
    const pieces = shown.slides[0].shapes.flatMap((each) =>
      "text" in each && each.text
        ? each.text.paragraphs.flatMap(({ runs }) => [0, ...runs])
        : [],
    );
    expect(pieces.length).toBeGreaterThan(10_000);
    expect(pieces.length).toBeLessThanOrEqual(40_001);
  }
});
