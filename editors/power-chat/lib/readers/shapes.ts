/**
 * The outlines of PowerPoint's shapes as SVG paths: the common ones by name,
 * and those that someone has drawn. A path is only made of numbers here.
 */
import {
  childNamed,
  childrenNamed,
  elementsOf,
  type XmlElement,
} from "./xml.js";

type Points = [number, number][];

const within = (value: number, least: number, most: number) =>
  Number.isFinite(value) ? Math.min(most, Math.max(least, value)) : 0;
const n = (value: number) => Math.round(within(value, -1e6, 1e6) * 1000) / 1000;
const polygon = (points: Points) =>
  `M${points.map(([x, y]) => `${n(x)} ${n(y)}`).join("L")}Z`;
const arc = (
  rx: number,
  ry: number,
  x: number,
  y: number,
  large = 0,
  sweep = 1,
) => `A${n(rx)} ${n(ry)} 0 ${large} ${sweep} ${n(x)} ${n(y)}`;

const ellipse = (w: number, h: number, inset = 0) =>
  `M${n(inset)} ${n(h / 2)}${arc(w / 2 - inset, h / 2 - inset, w - inset, h / 2, 1)}${arc(w / 2 - inset, h / 2 - inset, inset, h / 2, 1)}Z`;

/**
 * Where on an ellipse one looks at this angle from its middle, as the angle
 * that its sine and cosine are taken of. The two differ where it isn't round.
 */
function onEllipse(angle: number, rx: number, ry: number): number {
  if (!(rx > 0 && ry > 0)) return angle;
  const there = Math.atan2(rx * Math.sin(angle), ry * Math.cos(angle));
  // Keeps whole turns.
  return angle + Math.atan2(Math.sin(there - angle), Math.cos(there - angle));
}

/** A rectangle with corners that are round, cut off, or left as they are: from the top left on. */
function corners(w: number, h: number, sizes: number[], cut = false): string {
  const [a, b, c, d] = sizes;
  const turn = (r: number, x: number, y: number) =>
    r === 0 ? "" : cut ? `L${n(x)} ${n(y)}` : arc(r, r, x, y);
  return `M${n(a)} 0L${n(w - b)} 0${turn(b, w, b)}L${n(w)} ${n(h - c)}${turn(c, w - c, h)}L${n(d)} ${n(h)}${turn(d, 0, h - d)}L0 ${n(a)}${turn(a, a, 0)}Z`;
}

function star(w: number, h: number, tips: number, depth: number): string {
  const points: Points = [];
  for (let i = 0; i < tips * 2; i++) {
    const far = i % 2 === 0 ? 1 : depth;
    const angle = (Math.PI * i) / tips - Math.PI / 2;
    points.push([
      (w / 2) * (1 + far * Math.cos(angle)),
      (h / 2) * (1 + far * Math.sin(angle)),
    ]);
  }
  return polygon(points);
}

const regular = (w: number, h: number, sides: number) =>
  star(w, h, sides / 2, 1);

/** An arrow to the right in a box; `both` has a head at each end. */
function arrow(
  w: number,
  h: number,
  shaft: number,
  head: number,
  both = false,
): Points {
  const top = (h * (1 - shaft)) / 2;
  const from = both ? head : 0;
  const points: Points = [
    [from, top],
    [w - head, top],
    [w - head, 0],
    [w, h / 2],
    [w - head, h],
    [w - head, h - top],
    [from, h - top],
  ];
  if (both) points.push([head, h], [0, h / 2], [head, 0]);
  return points;
}
const upright = (points: Points): Points => points.map(([x, y]) => [y, x]);

/** At the top, the right, the bottom and the left. */
export type Sides = [number, number, number, number];
export type Outline = {
  path: string;
  /** What is filled, each by itself, where that isn't the path as a whole. */
  fills?: string[];
  /** A part that is a little darker, such as a fold. */
  shade?: string;
  /** A line, which has no inside. */
  open: boolean;
  /** Room within its box that isn't for text. */
  free: Sides;
};
const ALL_ROOM: Sides = [0, 0, 0, 0];

/** A box with a tail, as in a comic; `r` rounds its corners. */
function callout(
  w: number,
  h: number,
  r: number,
  [x, y]: [number, number],
): string {
  const [across, down] = [x - w / 2, y - h / 2];
  const upright = Math.abs(down) > Math.abs((across * h) / w);
  const from = (size: number, side: number) => (size * (side > 0 ? 7 : 2)) / 12;
  const [a, b] = [from(w, across), from(w, across) + w / 4];
  const [c, d] = [from(h, down), from(h, down) + h / 4];
  const to = (...points: Points) =>
    points.map(([px, py]) => `L${n(px)} ${n(py)}`).join("");
  const turn = (px: number, py: number) => (r ? arc(r, r, px, py) : "");
  return [
    `M${n(r)} 0`,
    upright && down < 0 ? to([a, 0], [x, y], [b, 0]) : "",
    to([w - r, 0]) + turn(w, r),
    !upright && across > 0 ? to([w, c], [x, y], [w, d]) : "",
    to([w, h - r]) + turn(w - r, h),
    upright && down > 0 ? to([b, h], [x, y], [a, h]) : "",
    to([r, h]) + turn(0, h - r),
    !upright && across <= 0 ? to([0, d], [x, y], [0, c]) : "",
    `${to([0, r])}${turn(r, 0)}Z`,
  ].join("");
}

/** A line to the far corner of the box, with these turns; a curve goes through the middle between them. */
function connector(w: number, h: number, turns: Points, curved: boolean) {
  const end: [number, number] = [w, h];
  if (!curved)
    return `M0 0${[...turns, end].map(([x, y]) => `L${n(x)} ${n(y)}`).join("")}`;
  const middle = (a: number[], b: number[]): [number, number] => [
    (a[0] + b[0]) / 2,
    (a[1] + b[1]) / 2,
  ];
  let from: [number, number] = [0, 0];
  const curves = turns.map((turn, i) => {
    const to = i < turns.length - 1 ? middle(turn, turns[i + 1]) : end;
    const points = [middle(from, turn), middle(turn, to), to];
    from = to;
    return `C${points.flat().map(n).join(" ")}`;
  });
  return `M0 0${curves.join("")}`;
}

/** Points between 0 and 1, spread over the box. */
const spread = (w: number, h: number, points: Points): Points =>
  points.map(([x, y]) => [x * w, y * h]);

function cloud(w: number, h: number): string {
  const at = (i: number): [number, number] => [
    (w / 2) * (1 + 0.8 * Math.cos((i * Math.PI) / 5)),
    (h / 2) * (1 + 0.72 * Math.sin((i * Math.PI) / 5)),
  ];
  const puffs = Array.from({ length: 10 }, (_, i) =>
    arc(w * 0.15, h * 0.19, ...at(i + 1), 0),
  );
  return `M${at(0).map(n).join(" ")}${puffs.join("")}Z`;
}

/** An arrow that goes round, clockwise; its angles are in degrees. */
function roundArrow(
  w: number,
  h: number,
  [from, to, tip]: [number, number, number],
  thick: number,
  head: number,
): string {
  const [rx, ry] = [w / 2 - head, h / 2 - head];
  const at = (degrees: number, out: number): [number, number] => {
    const angle = (degrees * Math.PI) / 180;
    return [
      w / 2 + (rx + out) * Math.cos(angle),
      h / 2 + (ry + out) * Math.sin(angle),
    ];
  };
  const large = (to - from + 360) % 360 > 180 ? 1 : 0;
  const half = thick / 2;
  const by = (point: [number, number]) => point.map(n).join(" ");
  return `M${by(at(from, half))}${arc(rx + half, ry + half, ...at(to, half), large)}L${by(at(to, head))}L${by(at(tip, 0))}L${by(at(to, -head))}L${by(at(to, -half))}${arc(rx - half, ry - half, ...at(from, -half), large, 0)}Z`;
}

/** One of PowerPoint's own shapes, by name; a rectangle for those nobody knows here. */
export function outlineOf(
  name: string,
  w: number,
  h: number,
  adjust: Partial<Record<string, number>>,
): Outline {
  const short = Math.min(w, h);
  /** One of its handles, as a share. */
  const by = (handle: string, usual: number, most = 1) =>
    Math.min(most, Math.max(0, (adjust[handle] ?? usual * 100_000) / 100_000));
  const closed = (path: string, free = ALL_ROOM): Outline => ({
    ...{ path, free },
    open: false,
  });
  const line = (path: string): Outline => ({
    path,
    open: true,
    free: ALL_ROOM,
  });
  /** The same room at the sides, and above and below. */
  const beside = (x: number, y = 0): Sides => [y, x, y, x];
  const round = (...sizes: number[]) => {
    const most = Math.max(...sizes) * 0.29289;
    return closed(corners(w, h, sizes), beside(most, most));
  };
  const all = (points: Points, free?: Sides) =>
    closed(polygon(spread(w, h, points)), free);
  /** Where a callout points to. */
  const tip: [number, number] = [
    w * (0.5 + (adjust.adj1 ?? -20_833) / 100_000),
    h * (0.5 + (adjust.adj2 ?? 62_500) / 100_000),
  ];
  const headOf = (length: number) =>
    Math.min(length, short * by("adj2", 0.5, 20));

  switch (name) {
    case "roundRect":
    case "flowChartAlternateProcess": {
      const r = short * by("adj", 0.16667, 0.5);
      return round(r, r, r, r);
    }
    case "flowChartTerminator": {
      const r = short / 2;
      return round(r, r, r, r);
    }
    case "round1Rect":
      return round(0, short * by("adj", 0.16667, 0.5), 0, 0);
    case "round2SameRect": {
      const [top, bottom] = [by("adj1", 0.16667, 0.5), by("adj2", 0, 0.5)];
      return round(short * top, short * top, short * bottom, short * bottom);
    }
    case "round2DiagRect": {
      const [a, b] = [by("adj1", 0.16667, 0.5), by("adj2", 0, 0.5)];
      return round(short * a, short * b, short * a, short * b);
    }
    case "snip1Rect":
      return closed(
        corners(w, h, [0, short * by("adj", 0.16667, 0.5), 0, 0], true),
      );
    case "snip2SameRect": {
      const [top, bottom] = [by("adj1", 0.16667, 0.5), by("adj2", 0, 0.5)];
      const sizes = [top, top, bottom, bottom].map((size) => size * short);
      return closed(corners(w, h, sizes, true));
    }
    case "octagon": {
      const r = short * by("adj", 0.29289, 0.5);
      return closed(corners(w, h, [r, r, r, r], true));
    }
    case "wedgeRectCallout":
      return closed(callout(w, h, 0, tip));
    case "wedgeRoundRectCallout":
      return closed(callout(w, h, short * by("adj3", 0.16667, 0.5), tip));
    case "wedgeEllipseCallout": {
      const towards = Math.atan2(tip[1] / h - 0.5, tip[0] / w - 0.5);
      const [a, b] = [0.19, -0.19].map((turn): [number, number] => [
        (w / 2) * (1 + Math.cos(towards + turn)),
        (h / 2) * (1 + Math.sin(towards + turn)),
      ]);
      return closed(
        `M${tip.map(n).join(" ")}L${a.map(n).join(" ")}${arc(w / 2, h / 2, ...b, 1)}Z`,
        beside(w * 0.146, h * 0.146),
      );
    }
    case "cloud":
    case "cloudCallout":
      return closed(cloud(w, h), beside(w * 0.13, h * 0.15));
    case "ellipse":
    case "flowChartConnector":
      return closed(ellipse(w, h), beside(w * 0.146, h * 0.146));
    case "flowChartOr":
      return closed(
        `${ellipse(w, h)}M0 ${n(h / 2)}H${n(w)}M${n(w / 2)} 0V${n(h)}`,
        beside(w * 0.146, h * 0.146),
      );
    case "donut":
      return closed(
        ellipse(w, h) + ellipse(w, h, short * by("adj", 0.25, 0.5)),
      );
    case "frame": {
      const t = short * by("adj1", 0.125, 0.5);
      return closed(
        `M0 0H${n(w)}V${n(h)}H0ZM${n(t)} ${n(t)}V${n(h - t)}H${n(w - t)}V${n(t)}Z`,
      );
    }
    case "triangle":
    case "flowChartExtract":
      return all(
        [
          [by("adj", 0.5), 0],
          [1, 1],
          [0, 1],
        ],
        [h / 2, w / 4, 0, w / 4],
      );
    case "flowChartMerge":
      return all(
        [
          [0, 0],
          [1, 0],
          [0.5, 1],
        ],
        [0, w / 4, h / 2, w / 4],
      );
    case "rtTriangle":
      return all(
        [
          [0, 0],
          [1, 1],
          [0, 1],
        ],
        [h * 0.58, w * 0.42, h * 0.08, w * 0.08],
      );
    case "diamond":
    case "flowChartDecision":
      return all(
        [
          [0.5, 0],
          [1, 0.5],
          [0.5, 1],
          [0, 0.5],
        ],
        beside(w / 4, h / 4),
      );
    case "parallelogram":
    case "flowChartInputOutput": {
      const x =
        name === "parallelogram"
          ? Math.min(w, short * by("adj", 0.25, 20))
          : w / 5;
      return closed(
        polygon([
          [x, 0],
          [w, 0],
          [w - x, h],
          [0, h],
        ]),
      );
    }
    case "trapezoid": {
      const x = Math.min(w / 2, short * by("adj", 0.25, 20));
      return closed(
        polygon([
          [x, 0],
          [w - x, 0],
          [w, h],
          [0, h],
        ]),
      );
    }
    case "hexagon":
    case "flowChartPreparation": {
      const x =
        name === "hexagon"
          ? Math.min(w / 2, short * by("adj", 0.25, 20))
          : w / 5;
      return closed(
        polygon([
          [x, 0],
          [w - x, 0],
          [w, h / 2],
          [w - x, h],
          [x, h],
          [0, h / 2],
        ]),
        beside(x / 2),
      );
    }
    case "pentagon":
      return all(
        [
          [0.5, 0],
          [1, 0.382],
          [0.809, 1],
          [0.191, 1],
          [0, 0.382],
        ],
        [h * 0.2, w * 0.19, 0, w * 0.19],
      );
    case "heptagon":
    case "decagon":
    case "dodecagon":
      return closed(
        regular(w, h, { heptagon: 7, decagon: 10, dodecagon: 12 }[name]),
      );
    case "flowChartOffpageConnector":
      return all(
        [
          [0, 0],
          [1, 0],
          [1, 0.8],
          [0.5, 1],
          [0, 0.8],
        ],
        [0, 0, h / 5, 0],
      );
    case "homePlate": {
      const x = Math.min(w, short * by("adj", 0.5, 20));
      return closed(
        polygon([
          [0, 0],
          [w - x, 0],
          [w, h / 2],
          [w - x, h],
          [0, h],
        ]),
        [0, x / 2, 0, 0],
      );
    }
    case "chevron": {
      const x = Math.min(w, short * by("adj", 0.5, 20));
      return closed(
        polygon([
          [0, 0],
          [w - x, 0],
          [w, h / 2],
          [w - x, h],
          [0, h],
          [x, h / 2],
        ]),
        beside(2 * x < w ? x : 0),
      );
    }
    case "leftArrow":
      return closed(
        polygon(
          arrow(w, h, by("adj1", 0.5), headOf(w)).map(([x, y]) => [w - x, y]),
        ),
        beside(0, (h * (1 - by("adj1", 0.5))) / 2),
      );
    case "downArrow":
      return closed(
        polygon(upright(arrow(h, w, by("adj1", 0.5), headOf(h)))),
        beside((w * (1 - by("adj1", 0.5))) / 2),
      );
    case "upArrow":
      return closed(
        polygon(
          upright(
            arrow(h, w, by("adj1", 0.5), headOf(h)).map(([x, y]) => [h - x, y]),
          ),
        ),
        beside((w * (1 - by("adj1", 0.5))) / 2),
      );
    case "leftRightArrow":
      return closed(
        polygon(arrow(w, h, by("adj1", 0.5), Math.min(w / 2, headOf(w)), true)),
      );
    case "upDownArrow":
      return closed(
        polygon(
          upright(
            arrow(h, w, by("adj1", 0.5), Math.min(h / 2, headOf(h)), true),
          ),
        ),
      );
    case "plus":
    case "mathPlus": {
      const t = short * (name === "plus" ? by("adj", 0.25, 0.5) : 0.38);
      return closed(
        polygon([
          [t, 0],
          [w - t, 0],
          [w - t, t],
          [w, t],
          [w, h - t],
          [w - t, h - t],
          [w - t, h],
          [t, h],
          [t, h - t],
          [0, h - t],
          [0, t],
          [t, t],
        ]),
      );
    }
    case "star4":
    case "star5":
    case "star6":
    case "star8":
    case "star10":
    case "star12":
    case "star16":
    case "star24":
    case "star32": {
      const usual: Partial<Record<string, number>> = {
        star4: 0.125,
        star5: 0.19098,
        star6: 0.28868,
        star10: 0.42533,
      };
      const depth = 2 * by("adj", usual[name] ?? 0.375, 0.5);
      return closed(star(w, h, Number(name.slice(4)), depth));
    }
    case "gear6":
      return closed(star(w, h, 6, 0.75));
    case "gear9":
      return closed(star(w, h, 9, 0.8));
    case "sun": {
      const at = (turn: number, far: number): [number, number] => [
        (w / 2) * (1 + far * Math.cos((turn * Math.PI) / 4)),
        (h / 2) * (1 + far * Math.sin((turn * Math.PI) / 4)),
      ];
      const rays = Array.from({ length: 8 }, (_, i) =>
        polygon([at(i, 1), at(i + 0.3, 0.66), at(i - 0.3, 0.66)]),
      );
      const [x, y] = [w / 4, h / 4];
      const middle = `M${n(x)} ${n(h / 2)}${arc(x, y, w - x, h / 2, 1)}${arc(x, y, x, h / 2, 1)}Z`;
      return closed(rays.join("") + middle, beside(w * 0.32, h * 0.32));
    }
    case "moon": {
      const thick = by("adj", 0.5, 0.875);
      return closed(
        `M${n(w)} 0${arc(w, h / 2, w, h, 0, 0)}${arc(w * (1 - thick), h / 2, w, 0)}Z`,
      );
    }
    case "heart": {
      const at = (...points: number[]) =>
        points.map((value, i) => n(value * (i % 2 === 0 ? w : h))).join(" ");
      return closed(
        `M${at(0.5, 0.25)}C${at(0.7, -0.33, 1.52, 0.25, 0.5, 1)}C${at(-0.52, 0.25, 0.3, -0.33, 0.5, 0.25)}Z`,
        [h / 4, w / 6, h / 3, w / 6],
      );
    }
    case "lightningBolt":
      return all([
        [0.39, 0],
        [0.6, 0.28],
        [0.51, 0.31],
        [0.77, 0.56],
        [0.68, 0.6],
        [1, 1],
        [0.46, 0.69],
        [0.57, 0.65],
        [0.23, 0.45],
        [0.35, 0.39],
        [0, 0.18],
      ]);
    case "cube": {
      const d = short * by("adj", 0.25);
      return closed(
        polygon([
          [0, d],
          [w - d, d],
          [w - d, h],
          [0, h],
        ]) +
          polygon([
            [0, d],
            [d, 0],
            [w, 0],
            [w - d, d],
          ]) +
          polygon([
            [w - d, d],
            [w, 0],
            [w, h - d],
            [w - d, h],
          ]),
        [d, d, 0, 0],
      );
    }
    case "foldedCorner": {
      const d = short * by("adj", 0.16667, 0.5);
      const sheet = polygon([
        [0, 0],
        [w, 0],
        [w, h - d],
        [w - d, h],
        [0, h],
      ]);
      const fold = polygon([
        [w - d, h],
        [w - d * 0.8, h - d * 0.8],
        [w, h - d],
      ]);
      return {
        ...closed(sheet + fold, [0, 0, d, 0]),
        ...{ fills: [sheet], shade: fold },
      };
    }
    case "corner": {
      const [y, x] = [short * by("adj1", 0.5, 20), short * by("adj2", 0.5, 20)];
      return closed(
        polygon([
          [0, 0],
          [x, 0],
          [x, h - y],
          [w, h - y],
          [w, h],
          [0, h],
        ]),
      );
    }
    case "wave":
    case "doubleWave":
    case "flowChartPunchedTape": {
      const d = h * 0.125;
      const bow = (y: number, right: boolean) => {
        const [from, to, sign] = right ? [0, w, 1] : [w, 0, -1];
        const x = (part: number) => n(from + (to - from) * part);
        return `C${x(0.33)} ${n(y - sign * 2.6 * d)} ${x(0.67)} ${n(y + sign * 2.6 * d)} ${n(to)} ${n(y)}`;
      };
      return closed(
        `M0 ${n(d)}${bow(d, true)}V${n(h - d)}${bow(h - d, false)}Z`,
        beside(0, 2 * d),
      );
    }
    case "teardrop":
      return closed(
        `M0 ${n(h / 2)}${arc(w / 2, h / 2, w / 2, 0)}H${n(w)}V${n(h / 2)}${arc(w / 2, h / 2, 0, h / 2, 1)}Z`,
        beside(w * 0.146, h * 0.146),
      );
    case "mathMinus":
      return all([
        [0.13, 0.38],
        [0.87, 0.38],
        [0.87, 0.62],
        [0.13, 0.62],
      ]);
    case "mathEqual":
      return closed(
        [0.2, 0.56]
          .map((y) =>
            polygon(
              spread(w, h, [
                [0.13, y],
                [0.87, y],
                [0.87, y + 0.24],
                [0.13, y + 0.24],
              ]),
            ),
          )
          .join(""),
      );
    case "mathMultiply":
      return all([
        [0.3, 0.14],
        [0.5, 0.34],
        [0.7, 0.14],
        [0.86, 0.3],
        [0.66, 0.5],
        [0.86, 0.7],
        [0.7, 0.86],
        [0.5, 0.66],
        [0.3, 0.86],
        [0.14, 0.7],
        [0.34, 0.5],
        [0.14, 0.3],
      ]);
    case "flowChartManualInput":
      return all(
        [
          [0, 0.2],
          [1, 0],
          [1, 1],
          [0, 1],
        ],
        [h / 5, 0, 0, 0],
      );
    case "flowChartManualOperation":
      return all(
        [
          [0, 0],
          [1, 0],
          [0.8, 1],
          [0.2, 1],
        ],
        beside(w / 5),
      );
    case "flowChartDelay":
      return closed(`M0 0H${n(w / 2)}${arc(w / 2, h / 2, w / 2, h)}H0Z`, [
        0,
        w * 0.15,
        0,
        0,
      ]);
    case "flowChartPredefinedProcess":
      return closed(
        `M0 0H${n(w)}V${n(h)}H0ZM${n(w / 8)} 0V${n(h)}M${n((w * 7) / 8)} 0V${n(h)}`,
        beside(w / 8),
      );
    case "can":
    case "flowChartMagneticDisk": {
      const r = Math.min(h / 4, (short * by("adj", 0.25)) / 2);
      // Parts that overlap leave a hole, so body and lid only meet at the rim.
      // Both draw it in the same direction, so that its dashes match.
      const rim = `M0 ${n(r)}${arc(w / 2, r, w, r, 0, 0)}`;
      return closed(
        `${rim}V${n(h - r)}${arc(w / 2, r, 0, h - r)}Z${rim}${arc(w / 2, r, 0, r, 0, 0)}Z`,
        [2 * r, 0, r, 0],
      );
    }
    case "circularArrow": {
      const degrees = (handle: string, usual: number) =>
        ((adjust[handle] ?? usual) / 60_000) % 360;
      const to = degrees("adj3", 20_457_681);
      return closed(
        roundArrow(
          ...([w, h] as const),
          [degrees("adj4", 10_800_000), to, to + degrees("adj2", 1_142_319)],
          short * by("adj1", 0.125, 0.25),
          short * by("adj5", 0.125, 0.25),
        ),
      );
    }
    case "flowChartDocument":
      return closed(
        `M0 0H${n(w)}V${n(h * 0.8)}C${n(w * 0.6)} ${n(h * 0.8)} ${n(w * 0.5)} ${n(h * 1.1)} 0 ${n(h * 0.93)}Z`,
      );
    case "pie":
    case "arc":
    case "blockArc":
    case "chord": {
      const usual = {
        ...{ pie: [0, 270], arc: [270, 0] },
        ...{ blockArc: [180, 0], chord: [45, 270] },
      }[name];
      // In 60,000ths of a degree, clockwise.
      const [from, to] = [adjust.adj1, adjust.adj2].map((angle, i) =>
        angle === undefined ? usual[i] : (angle / 60_000) % 360,
      );
      const at = (degrees: number, far = 1): [number, number] => {
        const angle = onEllipse((degrees * Math.PI) / 180, w, h);
        return [
          (w / 2) * (1 + far * Math.cos(angle)),
          (h / 2) * (1 + far * Math.sin(angle)),
        ];
      };
      const large = (to - from + 360) % 360 > 180 ? 1 : 0;
      const [begin, end] = [at(from), at(to)];
      const bow = `M${begin.map(n).join(" ")}${arc(w / 2, h / 2, ...end, large)}`;
      if (name === "arc") return line(bow);
      if (name === "chord") return closed(`${bow}Z`);
      if (name === "pie") return closed(`${bow}L${n(w / 2)} ${n(h / 2)}Z`);
      const far = 1 - 2 * by("adj3", 0.25, 0.5);
      const [back, inner] = [at(to, far), at(from, far)];
      return closed(
        `${bow}L${back.map(n).join(" ")}${arc((w / 2) * far, (h / 2) * far, ...inner, large, 0)}Z`,
      );
    }
    case "line":
    case "straightConnector1":
      return line(`M0 0L${n(w)} ${n(h)}`);
    case "bentConnector2":
      return line(`M0 0H${n(w)}V${n(h)}`);
    case "bentConnector3":
    case "bentConnector4":
    case "bentConnector5":
    case "curvedConnector3":
    case "curvedConnector4":
    case "curvedConnector5": {
      // These handles may lie outside the box: that is a way around a shape.
      const at = (handle: string) => (adjust[handle] ?? 50_000) / 100_000;
      const [x, y, back] = [w * at("adj1"), h * at("adj2"), w * at("adj3")];
      const turns: Record<string, Points> = {
        3: [
          [x, 0],
          [x, h],
        ],
        4: [
          [x, 0],
          [x, y],
          [w, y],
        ],
        5: [
          [x, 0],
          [x, y],
          [back, y],
          [back, h],
        ],
      };
      return line(
        connector(w, h, turns[name.slice(-1)], name.startsWith("curved")),
      );
    }
    case "curvedConnector2":
      return line(`M0 0Q${n(w)} 0 ${n(w)} ${n(h)}`);
    case "leftBracket":
      return line(
        `M${n(w)} 0Q0 0 0 ${n(short / 6)}V${n(h - short / 6)}Q0 ${n(h)} ${n(w)} ${n(h)}`,
      );
    case "rightBracket":
      return line(
        `M0 0Q${n(w)} 0 ${n(w)} ${n(short / 6)}V${n(h - short / 6)}Q${n(w)} ${n(h)} 0 ${n(h)}`,
      );
    case "leftBrace":
    case "rightBrace": {
      const x = (share: number) =>
        n(name === "leftBrace" ? w * (1 - share) : w * share);
      const r = Math.min(h / 4, w / 2);
      return line(
        `M${x(0)} 0Q${x(0.5)} 0 ${x(0.5)} ${n(r)}V${n(h / 2 - r)}Q${x(0.5)} ${n(h / 2)} ${x(1)} ${n(h / 2)}Q${x(0.5)} ${n(h / 2)} ${x(0.5)} ${n(h / 2 + r)}V${n(h - r)}Q${x(0.5)} ${n(h)} ${x(0)} ${n(h)}`,
      );
    }
    default:
      // Bent, striped and curved arrows are at least arrows.
      if (name.endsWith("Arrow"))
        return closed(
          polygon(arrow(w, h, by("adj1", 0.5), headOf(w))),
          beside(0, (h * (1 - by("adj1", 0.5))) / 2),
        );
      return all([
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ]);
  }
}

const MOST_STEPS = 20_000;

/** The numbers that a drawn shape gives names to: `*\/ w 1 2` is half its width. */
function guidesOf(
  shape: XmlElement,
  w: number,
  h: number,
): Map<string, number> {
  const quarter = 5_400_000;
  const short = Math.min(w, h);
  const parts = (name: string, whole: number, ...of: number[]) =>
    of.map((each): [string, number] => [`${name}d${each}`, whole / each]);
  const known = new Map<string, number>([
    ...Object.entries({
      ...{ l: 0, t: 0, r: w, b: h, w, h, hc: w / 2, vc: h / 2 },
      ...{ ss: short, ls: Math.max(w, h) },
      ...{ "3cd4": 3 * quarter, "3cd8": 1.5 * quarter },
      ...{ "5cd8": 2.5 * quarter, "7cd8": 3.5 * quarter },
    }),
    ...parts("w", w, 2, 3, 4, 5, 6, 8, 10, 12, 32),
    ...parts("h", h, 2, 3, 4, 5, 6, 8),
    ...parts("ss", short, 2, 4, 6, 8, 16, 32),
    ...parts("c", 4 * quarter, 2, 4, 8),
  ]);
  const angle = (value: number) => (value / 60_000 / 180) * Math.PI;
  for (const list of ["avLst", "gdLst"]) {
    for (const { attributes } of childrenNamed(
      childNamed(shape, list) ?? { name: "", attributes: {}, children: [] },
      "gd",
    ).slice(0, 2000)) {
      const [does, ...words] = (attributes.fmla ?? "").trim().split(/\s+/);
      const [x = 0, y = 0, z = 0] = words.map(
        (word) => known.get(word) ?? (Number(word) || 0),
      );
      const rules: Partial<Record<string, () => number>> = {
        val: () => x,
        "*/": () => (x * y) / (z || 1),
        "+-": () => x + y - z,
        "+/": () => (x + y) / (z || 1),
        "?:": () => (x > 0 ? y : z),
        abs: () => Math.abs(x),
        sqrt: () => Math.sqrt(Math.max(0, x)),
        max: () => Math.max(x, y),
        min: () => Math.min(x, y),
        pin: () => Math.min(z, Math.max(x, y)),
        mod: () => Math.hypot(x, y, z),
        sin: () => x * Math.sin(angle(y)),
        cos: () => x * Math.cos(angle(y)),
        tan: () => x * Math.tan(angle(y)),
        at2: () => (Math.atan2(y, x) / Math.PI) * 180 * 60_000,
        cat2: () => x * Math.cos(Math.atan2(z, y)),
        sat2: () => x * Math.sin(Math.atan2(z, y)),
      };
      if (attributes.name) known.set(attributes.name, rules[does]?.() ?? 0);
    }
  }
  return known;
}

/** A shape that someone has drawn, in a box of this size. */
export function drawnOutline(
  shape: XmlElement,
  /** Its size as the file has it, and as it is shown. */
  own: { w: number; h: number },
  w: number,
  h: number,
): Outline | null {
  const guides = guidesOf(shape, own.w, own.h);
  const number = (value: string | undefined) =>
    guides.get(value ?? "") ?? (Number(value) || 0);
  let steps = 0;
  let whole = "";
  const fills: string[] = [];
  const paths = childrenNamed(
    childNamed(shape, "pathLst") ?? { name: "", attributes: {}, children: [] },
    "path",
  );
  for (const each of paths) {
    let path = "";
    const { attributes } = each;
    const [wide, high] = [
      Number(attributes.w) || own.w,
      Number(attributes.h) || own.h,
    ];
    const [sx, sy] = [w / (wide || 1), h / (high || 1)];
    let at: [number, number] = [0, 0];
    for (const step of elementsOf(each)) {
      if (++steps > MOST_STEPS) return null;
      const points = childrenNamed(step, "pt").map(
        ({ attributes: { x, y } }): [number, number] => [number(x), number(y)],
      );
      const written = points
        .map(([x, y]) => `${n(x * sx)} ${n(y * sy)}`)
        .join(" ");
      const count = { moveTo: 1, lnTo: 1, cubicBezTo: 3, quadBezTo: 2 }[
        step.name
      ];
      if (count) {
        if (points.length !== count) continue;
        path += `${{ moveTo: "M", lnTo: "L", cubicBezTo: "C", quadBezTo: "Q" }[step.name as "lnTo"]}${written}`;
        at = points[points.length - 1];
      } else if (step.name === "close") path += "Z";
      else if (step.name === "arcTo") {
        const { wR, hR, stAng, swAng } = step.attributes;
        const [rx, ry] = [number(wR), number(hR)];
        const [from, to] = [number(stAng), number(stAng) + number(swAng)].map(
          (angle) => onEllipse((angle / 60_000 / 180) * Math.PI, rx, ry),
        );
        const by = to - from;
        const centre = [
          at[0] - rx * Math.cos(from),
          at[1] - ry * Math.sin(from),
        ];
        // Half a circle at a time: SVG draws nothing for a whole one.
        const parts = Math.min(4, Math.max(1, Math.ceil(Math.abs(by) / 3)));
        for (let i = 1; i <= parts; i++) {
          const angle = from + (by * i) / parts;
          at = [
            centre[0] + rx * Math.cos(angle),
            centre[1] + ry * Math.sin(angle),
          ];
          path += arc(
            rx * sx,
            ry * sy,
            at[0] * sx,
            at[1] * sy,
            0,
            by > 0 ? 1 : 0,
          );
        }
      }
    }
    whole += path;
    if (attributes.fill !== "none" && path.startsWith("M")) fills.push(path);
  }
  if (!whole.startsWith("M")) return null;
  const text = childNamed(shape, "rect")?.attributes;
  const free = text
    ? [
        ...[number(text.t) / own.h, 1 - number(text.r) / own.w],
        ...[1 - number(text.b) / own.h, number(text.l) / own.w],
      ].map((side, i) => n(within(side, -1, 0.9) * (i % 2 === 0 ? h : w)))
    : ALL_ROOM;
  return {
    ...{ path: whole, open: fills.length === 0, free: free as Sides },
    fills: paths.length > 1 ? fills : undefined,
  };
}
