import { describe, expect, it } from "vitest";
import { drawnOutline, outlineOf } from "./shapes.js";
import { elementsOf, parseXml } from "./xml.js";

const drawn = (inside: string, w = 100, h = 50) =>
  drawnOutline(
    elementsOf(parseXml(`<a:custGeom xmlns:a="a">${inside}</a:custGeom>`))[0],
    { w: 1000, h: 500 },
    w,
    h,
  );

describe("outlines", () => {
  it("draw shapes by their name, and others as a box", () => {
    expect(outlineOf("rect", 20, 10, {}).path).toBe("M0 0L20 0L20 10L0 10Z");
    expect(outlineOf("nobodyKnows", 20, 10, {}).path).toBe(
      "M0 0L20 0L20 10L0 10Z",
    );
    expect(outlineOf("triangle", 20, 10, { adj: 0 }).path).toBe(
      "M0 0L20 10L0 10Z",
    );
    expect(outlineOf("line", 20, 0, {})).toMatchObject({
      path: "M0 0L20 0",
      open: true,
    });
  });

  it("follow the handles of a shape, as far as they make sense", () => {
    const corner = (adj?: number) =>
      /^M([\d.]+) /.exec(outlineOf("roundRect", 40, 20, { adj }).path)?.[1];
    expect([corner(), corner(50_000), corner(9e9), corner(-1)]).toEqual([
      ...["3.333", "10", "10", "0"],
    ]);
  });

  it("let callouts point to their tip, from the side that is nearest", () => {
    const tail = (adj1: number, adj2: number) =>
      outlineOf("wedgeRectCallout", 120, 60, { adj1, adj2 }).path;
    expect(tail(0, 100_000)).toContain("L50 60L60 90L20 60");
    expect(tail(100_000, 0)).toContain("L120 10L180 30L120 25");
  });

  it("have room for text within a round shape", () => {
    expect(outlineOf("ellipse", 100, 50, {}).free.map(Math.round)).toEqual([
      7, 15, 7, 15,
    ]);
    expect(outlineOf("rect", 100, 50, {}).free).toEqual([0, 0, 0, 0]);
  });

  it("slant the sign for data by a fifth of its width", () => {
    expect(outlineOf("flowChartInputOutput", 200, 100, {}).path).toBe(
      "M40 0L200 0L160 100L0 100Z",
    );
    expect(outlineOf("parallelogram", 200, 100, {}).path).toBe(
      "M25 0L200 0L175 100L0 100Z",
    );
  });

  it("make stars as thin or fat as their handle says", () => {
    /** How far in the first notch is, as a share of the way to a tip. */
    const depth = (name: string, adj?: number) => {
      const [x, y] = outlineOf(name, 200, 200, { adj })
        .path.split("L")[1]
        .split(" ")
        .map(Number);
      return Math.round(Math.hypot(x - 100, y - 100)) / 100;
    };
    expect(
      ["star4", "star5", "star6", "star8", "star10", "star32"].map((name) =>
        depth(name),
      ),
    ).toEqual([0.25, 0.38, 0.58, 0.75, 0.85, 0.75]);
    expect([10_000, 40_000, 9e9, -1].map((adj) => depth("star5", adj))).toEqual(
      [0.2, 0.8, 1, 0],
    );
    expect(depth("star24", 20_000)).toBe(0.4);
  });

  it("fill a cylinder below its rim, too", () => {
    // Body and lid both begin with the rim, and neither lies in the other.
    const rim = "M0 5A20 5 0 0 0 40 5";
    for (const name of ["can", "flowChartMagneticDisk"])
      expect(outlineOf(name, 40, 60, {}).path).toBe(
        `${rim}V55A20 5 0 0 1 0 55Z${rim}A20 5 0 0 0 0 5Z`,
      );
  });

  it("measure the head of an arrow by the shorter side of its box", () => {
    const path = (name: string, w: number, h: number) =>
      outlineOf(name, w, h, {}).path;
    expect(path("downArrow", 300, 100)).toBe(
      "M75 0L75 50L0 50L150 100L300 50L225 50L225 0Z",
    );
    expect(path("upArrow", 150, 100)).toBe(
      "M37.5 100L37.5 50L0 50L75 0L150 50L112.5 50L112.5 100Z",
    );
    expect(path("rightArrow", 100, 300)).toBe(
      "M0 75L50 75L50 0L100 150L50 300L50 225L0 225Z",
    );
  });

  it("point down where a flow chart goes on elsewhere", () => {
    expect(outlineOf("flowChartOffpageConnector", 200, 100, {})).toEqual({
      path: "M0 0L200 0L200 80L100 100L0 80Z",
      open: false,
      free: [0, 0, 20, 0],
    });
    expect(outlineOf("homePlate", 200, 100, {}).path).toBe(
      "M0 0L150 0L200 50L150 100L0 100Z",
    );
  });

  it("cross a circle with two lines for the sign that means or", () => {
    const circle = outlineOf("flowChartConnector", 200, 100, {});
    expect(outlineOf("flowChartOr", 200, 100, {})).toEqual({
      ...circle,
      path: `${circle.path}M0 50H200M100 0V100`,
    });
  });

  it("draw half a ring and a large chord where nobody moved the handles", () => {
    expect(outlineOf("blockArc", 200, 200, {}).path).toBe(
      "M0 100A100 100 0 0 1 200 100L150 100A50 50 0 0 0 50 100Z",
    );
    expect(outlineOf("chord", 200, 200, {}).path).toBe(
      "M170.711 170.711A100 100 0 1 1 100 0Z",
    );
    expect(outlineOf("pie", 200, 200, {}).path).toBe(
      "M200 100A100 100 0 1 1 100 0L100 100Z",
    );
    expect(outlineOf("arc", 200, 200, {}).path).toBe(
      "M100 0A100 100 0 0 1 200 100",
    );
  });

  it("measure angles from the middle, however wide the box is", () => {
    const adjust = { adj1: 45 * 60_000, adj2: 270 * 60_000 };
    expect(outlineOf("pie", 200, 100, adjust).path).toBe(
      "M144.721 94.721A100 50 0 1 1 100 0L100 50Z",
    );
  });

  it("fold the corner of a sheet over it, a little darker", () => {
    const sheet = "M0 0L100 0L100 80L80 100L0 100Z";
    const fold = "M80 100L84 84L100 80Z";
    expect(outlineOf("foldedCorner", 100, 100, { adj: 20_000 })).toMatchObject({
      ...{ path: sheet + fold, fills: [sheet], shade: fold },
    });
  });

  it("lead connectors around the outside of what they connect", () => {
    const path = (name: string, ...[adj1, adj2, adj3]: number[]) =>
      outlineOf(name, 10, 100, { adj1, adj2, adj3 }).path;
    expect(path("bentConnector3", 400_000)).toBe("M0 0L40 0L40 100L10 100");
    expect(path("bentConnector3", -300_000)).toBe("M0 0L-30 0L-30 100L10 100");
    expect(path("bentConnector3")).toBe("M0 0L5 0L5 100L10 100");
    expect(path("bentConnector4", -300_000, 120_000)).toBe(
      "M0 0L-30 0L-30 120L10 120L10 100",
    );
    expect(path("bentConnector5", -300_000, 50_000, 400_000)).toBe(
      "M0 0L-30 0L-30 50L40 50L40 100L10 100",
    );
    expect(path("curvedConnector3", 400_000)).toBe(
      "M0 0C20 0 40 25 40 50C40 75 25 100 10 100",
    );
    expect(path("curvedConnector4", 400_000, 120_000)).toMatch(
      /^M0 0C20 0 40 30 40 60C.+ 25 120C.+ 10 110 10 100$/,
    );
    expect(path("bentConnector3", 9e99)).toBe(
      "M0 0L1000000 0L1000000 100L10 100",
    );
  });
});

describe("drawn shapes", () => {
  it("fit the box they are shown in, with the numbers they give names to", () => {
    const shape = drawn(
      '<a:gdLst><a:gd name="half" fmla="*/ w 1 2"/></a:gdLst><a:rect l="half" t="0" r="r" b="b"/><a:pathLst><a:path w="1000" h="500"><a:moveTo><a:pt x="0" y="0"/></a:moveTo><a:lnTo><a:pt x="half" y="b"/></a:lnTo><a:cubicBezTo><a:pt x="1" y="1"/></a:cubicBezTo><a:close/></a:path></a:pathLst>',
    );
    // The curve lacks two of its points.
    expect(shape).toEqual({
      path: "M0 0L50 50Z",
      open: false,
      free: [0, 0, 0, 50],
    });
  });

  it("go round in arcs", () => {
    const circle = drawn(
      '<a:pathLst><a:path w="100" h="100"><a:moveTo><a:pt x="100" y="50"/></a:moveTo><a:arcTo wR="50" hR="50" stAng="0" swAng="21600000"/></a:path></a:pathLst>',
      ...[10, 10],
    );
    expect(circle?.path).toMatch(/^M10 5A5 5 0 0 1 .+A5 5 0 0 1 10 5$/);
  });

  it("measure the angles of an arc from its middle, both ways", () => {
    const arcs = (...steps: string[]) =>
      drawn(
        `<a:pathLst><a:path w="200" h="100"><a:moveTo><a:pt x="200" y="50"/></a:moveTo>${steps.map((step) => `<a:arcTo ${step}/>`).join("")}</a:path></a:pathLst>`,
        ...[200, 100],
      )?.path;
    expect(
      arcs(
        'wR="100" hR="50" stAng="0" swAng="2700000"',
        'wR="100" hR="50" stAng="2700000" swAng="-2700000"',
      ),
    ).toBe("M200 50A100 50 0 0 1 144.721 94.721A100 50 0 0 0 200 50");
    // A corner that isn't round at all still leads to its end.
    expect(arcs('wR="0" hR="50" stAng="16200000" swAng="5400000"')).toBe(
      "M200 50A0 50 0 0 1 200 100",
    );
  });

  it("know every name that the file format gives to a length or an angle", () => {
    const named = {
      ...{ wd2: 500, wd3: 333.333, wd4: 250, wd5: 200, wd6: 166.667 },
      ...{ wd8: 125, wd10: 100, wd12: 83.333, wd32: 31.25 },
      ...{ hd2: 250, hd3: 166.667, hd4: 125, hd5: 100, hd6: 83.333 },
      ...{ hd8: 62.5, ssd2: 250, ssd4: 125, ssd6: 83.333, ssd8: 62.5 },
      ...{ ssd16: 31.25, ssd32: 15.625 },
    };
    const angles = {
      ...{ cd8: 45, cd4: 90, "3cd8": 135, cd2: 180 },
      ...{ "5cd8": 225, "3cd4": 270, "7cd8": 315 },
    };
    const shape = drawn(
      `<a:gdLst>${Object.keys(angles)
        .map((name) => `<a:gd name="in${name}" fmla="*/ ${name} 1 60000"/>`)
        .join(
          "",
        )}</a:gdLst><a:pathLst><a:path><a:moveTo><a:pt x="0" y="0"/></a:moveTo>${[
        ...Object.keys(named),
        ...Object.keys(angles).map((name) => `in${name}`),
      ]
        .map((name) => `<a:lnTo><a:pt x="${name}" y="0"/></a:lnTo>`)
        .join("")}</a:path></a:pathLst>`,
      ...[1000, 500],
    );
    expect(shape?.path.split("L").slice(1)).toEqual(
      [...Object.values(named), ...Object.values(angles)].map((x) => `${x} 0`),
    );
  });

  it("fill each of their paths by itself, and none that isn't to be filled", () => {
    const box = (to: number, more = "") =>
      `<a:path w="100" h="100" ${more}><a:moveTo><a:pt x="0" y="0"/></a:moveTo><a:lnTo><a:pt x="${to}" y="0"/></a:lnTo><a:lnTo><a:pt x="${to}" y="${to}"/></a:lnTo><a:close/></a:path>`;
    const paths = (...all: string[]) =>
      drawn(`<a:pathLst>${all.join("")}</a:pathLst>`, 100, 100);
    const [large, small] = ["M0 0L100 0L100 100Z", "M0 0L50 0L50 50Z"];
    expect(paths(box(100), box(100, 'fill="none"'))).toMatchObject({
      ...{ path: large + large, fills: [large], open: false },
    });
    expect(paths(box(100), box(50))?.fills).toEqual([large, small]);
    expect(paths(box(100), "<a:path/>")?.fills).toEqual([large]);
    expect(paths(box(100))?.fills).toBeUndefined();
    expect(paths(box(100, 'fill="none"'), box(50, 'fill="none"'))?.open).toBe(
      true,
    );
  });

  it("are left out when they have no beginning, or no end", () => {
    expect(drawn("")).toBeNull();
    expect(
      drawn(
        '<a:pathLst><a:path><a:lnTo><a:pt x="1" y="1"/></a:lnTo></a:path></a:pathLst>',
      ),
    ).toBeNull();
    const step = '<a:lnTo><a:pt x="1" y="1"/></a:lnTo>';
    expect(
      drawn(
        `<a:pathLst><a:path><a:moveTo><a:pt x="0" y="0"/></a:moveTo>${step.repeat(20_001)}</a:path></a:pathLst>`,
      ),
    ).toBeNull();
  });
});
