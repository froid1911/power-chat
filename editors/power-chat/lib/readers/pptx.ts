/**
 * The slides of a PowerPoint file, as boxes with outlines, text, pictures and
 * tables. What a slide doesn't say comes from its layout, its master and the
 * theme. Charts, effects and animations are left out. Every length is in
 * hundredths of the slide's width, so the app draws them at any size.
 */
import { safeLink } from "./links.js";
import {
  asLetters,
  asRoman,
  isSymbolFont,
  lettersAsSymbols,
  symbolsIn,
} from "./lists.js";
import { drawnOutline, outlineOf, type Sides } from "./shapes.js";
import { BROKEN, Unreadable } from "./unreadable.js";
import {
  childNamed,
  childrenNamed,
  elementsOf,
  firstNamed,
  parseXml,
  targetsOf,
  textOf,
  type XmlElement,
  xmlIn,
} from "./xml.js";
import { partsOf, type Zip } from "./zip.js";

export type SlideFill =
  | { is: "colour"; colour: string }
  | { is: "gradient"; angle: number; round: boolean; stops: [string, number][] }
  | SlidePicture;
/** Sides are at the top, the right, the bottom and the left. */
export type SlidePicture = {
  is: "picture";
  /** In `Slides.pictures`. */
  name: string;
  /** What is cut off, as shares of the picture. */
  crop: Sides;
  /** What stays free around it, as shares of the shape. */
  free: Sides;
  /** Repeated instead of stretched, with this width and height for each of its pixels. */
  tile: [number, number] | null;
  /** Two colours for its dark and its light, from 0 to 255. */
  tones: [Rgb, Rgb] | null;
  opacity: number;
};
export type SlideLine = {
  colour: string;
  width: number;
  /** Dashes and gaps in widths of the line. */
  dashes: number[] | null;
  /** Arrows at its ends. */
  start: boolean;
  end: boolean;
};
export type SlideRun = {
  text: string;
  size: number;
  bold: boolean;
  italic: boolean;
  under: boolean;
  struck: boolean;
  /** Above or below the line, as in m². */
  raised: "super" | "sub" | null;
  colour: string | null;
  font: string | null;
  caps: boolean;
  to: string | null;
};
export type SlideParagraph = {
  runs: SlideRun[];
  align: "left" | "center" | "right" | "justify";
  left: number;
  /** Where the first line begins, from `left`. */
  first: number;
  bullet: { text: string; colour: string | null; size: number } | null;
  above: number;
  below: number;
  /** A share of the usual height, or a fixed one. */
  line: { share: number } | { fixed: number };
  /** Of an empty line. */
  size: number;
};
export type SlideText = {
  paragraphs: SlideParagraph[];
  inset: Sides;
  anchor: "start" | "center" | "end";
  /** Text that runs downwards or upwards, in degrees. */
  turn: 0 | 90 | 270;
  columns: number;
  wraps: boolean;
};
export type SlideCell = {
  text: SlideText | null;
  columns: number;
  rows: number;
  fill: SlideFill | null;
  /** At the top, the right, the bottom and the left. */
  lines: (SlideLine | null)[];
};
export type SlideShape = {
  x: number;
  y: number;
  w: number;
  h: number;
  turn: number;
  flipX: boolean;
  flipY: boolean;
  outline: string | null;
  /** The parts of the outline that are filled, where that isn't all of it. */
  fills?: string[];
  /** A part of it that is a little darker. */
  shade?: string;
  /** A line, which isn't filled. */
  open: boolean;
  fill: SlideFill | null;
  line: SlideLine | null;
  /** What a picture shows. */
  label: string | null;
  text: SlideText | null;
  table: {
    /** Behind all its cells. */
    fill: SlideFill | null;
    columns: number[];
    rows: { height: number; cells: SlideCell[] }[];
  } | null;
  inside: SlideShape[];
  /** The name of what isn't drawn here, such as a chart. */
  missing: string | null;
};
export type Slides = {
  is: "slides";
  /** Of a slide, for a width of 100. */
  height: number;
  slides: {
    background: SlideFill | null;
    shapes: SlideShape[];
    font: string | null;
  }[];
  pictures: Record<string, Blob>;
  cut: boolean;
};

const MOST_SLIDES = 300;
const MOST_SHAPES = 20_000;
const MOST_LETTERS = 2_000_000;
/** Paragraphs, and pieces of text in them. */
const MOST_PIECES = 40_000;
/** Cells of tables, also empty ones, and their rows. */
const MOST_CELLS = 40_000;
const PICTURES: Partial<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  jfif: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
};

export type Rgb = [number, number, number];
type Maybe<T> = T | null | undefined;

/** A slide, its layout or its master: a part, and what it refers to. */
type Part = {
  root: XmlElement;
  links: ReturnType<typeof targetsOf>;
  shapes: XmlElement[];
};
/** What a slide is made with. */
type Setting = {
  file: File;
  colours: Map<string, Rgb>;
  /** What the slide calls the colours of the theme. */
  names: Partial<Record<string, string>>;
  theme: Part | null;
  fonts: Partial<Record<string, string>>;
  slide: Part;
  layout: Part | null;
  master: Part | null;
  /** Of this slide, as the file counts them. */
  number: number;
};
type File = {
  parts: Map<string, Uint8Array<ArrayBuffer>>;
  /** Layouts, masters and themes, which many slides share. */
  known: Map<string, XmlElement>;
  width: number;
  /** Pictures that slides show, by their path. */
  used: Set<string>;
  shapes: number;
  letters: number;
  pieces: number;
  cells: number;
  cut: boolean;
  usual: XmlElement | null;
  tables: Map<string, XmlElement>;
};

const EMU_IN_POINT = 12_700;
const EMU_IN_PIXEL = 9525;
const NOTHING: XmlElement = { name: "", attributes: {}, children: [] };
const round = (value: number) => Math.round(value * 1000) / 1000;
/** No slide is larger than a few metres, whatever a file says. */
const MOST = 1e10;
const number = (value: string | undefined): number | undefined => {
  const parsed = Number(value);
  return value === undefined || value.trim() === "" || !Number.isFinite(parsed)
    ? undefined
    : Math.min(MOST, Math.max(-MOST, parsed));
};
/** 50000 and 50% are both a half. */
const share = (value: string | undefined): number | undefined => {
  if (value === undefined) return undefined;
  const parsed = Number.parseFloat(value);
  if (!Number.isFinite(parsed)) return undefined;
  return value.trim().endsWith("%") ? parsed / 100 : parsed / 100_000;
};
const isOn = (value: string | undefined) => value === "1" || value === "true";
/** For what is on where a file says nothing. */
const isOff = (value: string | undefined) => value === "0" || value === "false";
/** The first element down this way, or null. */
const down = (
  from: Maybe<XmlElement>,
  ...names: string[]
): XmlElement | null => {
  let at: XmlElement | null = from ?? null;
  for (const name of names) at = childNamed(at, name);
  return at;
};

// ── Colours ──

/** The names that CSS has for colours; PowerPoint also shortens some, as in dkBlue. */
const NAMED = new Map(
  `
  aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4
  azure f0ffff beige f5f5dc bisque ffe4c4 black 000000 blanchedalmond ffebcd
  blue 0000ff blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0
  chartreuse 7fff00 chocolate d2691e coral ff7f50 cornflowerblue 6495ed
  cornsilk fff8dc crimson dc143c cyan 00ffff darkblue 00008b darkcyan 008b8b
  darkgoldenrod b8860b darkgray a9a9a9 darkgreen 006400 darkkhaki bdb76b
  darkmagenta 8b008b darkolivegreen 556b2f darkorange ff8c00 darkorchid 9932cc
  darkred 8b0000 darksalmon e9967a darkseagreen 8fbc8f darkslateblue 483d8b
  darkslategray 2f4f4f darkturquoise 00ced1 darkviolet 9400d3 deeppink ff1493
  deepskyblue 00bfff dimgray 696969 dodgerblue 1e90ff firebrick b22222
  floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc
  ghostwhite f8f8ff gold ffd700 goldenrod daa520 gray 808080 green 008000
  greenyellow adff2f honeydew f0fff0 hotpink ff69b4 indianred cd5c5c
  indigo 4b0082 ivory fffff0 khaki f0e68c lavender e6e6fa lavenderblush fff0f5
  lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6 lightcoral f08080
  lightcyan e0ffff lightgoldenrodyellow fafad2 lightgray d3d3d3
  lightgreen 90ee90 lightpink ffb6c1 lightsalmon ffa07a lightseagreen 20b2aa
  lightskyblue 87cefa lightslategray 778899 lightsteelblue b0c4de
  lightyellow ffffe0 lime 00ff00 limegreen 32cd32 linen faf0e6 magenta ff00ff
  maroon 800000 mediumaquamarine 66cdaa mediumblue 0000cd mediumorchid ba55d3
  mediumpurple 9370db mediumseagreen 3cb371 mediumslateblue 7b68ee
  mediumspringgreen 00fa9a mediumturquoise 48d1cc mediumvioletred c71585
  midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 moccasin ffe4b5
  navajowhite ffdead navy 000080 oldlace fdf5e6 olive 808000 olivedrab 6b8e23
  orange ffa500 orangered ff4500 orchid da70d6 palegoldenrod eee8aa
  palegreen 98fb98 paleturquoise afeeee palevioletred db7093 papayawhip ffefd5
  peachpuff ffdab9 peru cd853f pink ffc0cb plum dda0dd powderblue b0e0e6
  purple 800080 red ff0000 rosybrown bc8f8f royalblue 4169e1
  saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 seagreen 2e8b57
  seashell fff5ee sienna a0522d silver c0c0c0 skyblue 87ceeb slateblue 6a5acd
  slategray 708090 snow fffafa springgreen 00ff7f steelblue 4682b4 tan d2b48c
  teal 008080 thistle d8bfd8 tomato ff6347 turquoise 40e0d0 violet ee82ee
  wheat f5deb3 white ffffff whitesmoke f5f5f5 yellow ffff00 yellowgreen 9acd32
`
    .trim()
    .split(/\s+/)
    .flatMap((name, i, all) => (i % 2 === 0 ? [[name, all[i + 1]]] : [])),
);
const namedRgb = (name = "") =>
  rgbOf(
    NAMED.get(
      name
        .toLowerCase()
        .replace(/^dk/, "dark")
        .replace(/^lt/, "light")
        .replace(/^med(?!ium)/, "medium")
        .replace("grey", "gray"),
    ),
  );

/** What Windows paints its own things with, where that isn't black. */
const SYSTEM: Partial<Record<string, string>> = {
  ...{ window: "ffffff", highlightText: "ffffff", btnHighlight: "ffffff" },
  ...{ btnFace: "f0f0f0", menu: "f0f0f0", menuBar: "f0f0f0" },
  ...{ "3dLight": "e3e3e3", scrollBar: "c8c8c8", infoBk: "ffffe1" },
  ...{ btnShadow: "a0a0a0", "3dDkShadow": "696969", grayText: "6d6d6d" },
  ...{ windowFrame: "646464", appWorkspace: "ababab", hotLight: "0066cc" },
  ...{ highlight: "0078d7", menuHighlight: "0078d7" },
  ...{ activeCaption: "99b4d1", gradientActiveCaption: "b9d1ea" },
  ...{ inactiveCaption: "bfcddb", gradientInactiveCaption: "d7e4f2" },
  ...{ activeBorder: "b4b4b4", inactiveBorder: "f4f7fc" },
};

function rgbOf(hex: string | undefined): Rgb | null {
  if (!hex || !/^[\da-f]{6}$/i.test(hex)) return null;
  const all = Number.parseInt(hex, 16);
  return [all >> 16, (all >> 8) & 255, all & 255];
}

function toHsl([r, g, b]: Rgb): [number, number, number] {
  const [x, y, z] = [r / 255, g / 255, b / 255];
  const most = Math.max(x, y, z);
  const least = Math.min(x, y, z);
  const light = (most + least) / 2;
  const range = most - least;
  if (range === 0) return [0, 0, light];
  const full = range / (light > 0.5 ? 2 - most - least : most + least);
  const hue =
    most === x
      ? (y - z) / range + (y < z ? 6 : 0)
      : most === y
        ? (z - x) / range + 2
        : (x - y) / range + 4;
  return [hue / 6, full, light];
}
function fromHsl([hue, full, light]: [number, number, number]): Rgb {
  const top = light < 0.5 ? light * (1 + full) : light + full - light * full;
  const low = 2 * light - top;
  const part = (shift: number) => {
    const at = (((hue + shift) % 1) + 1) % 1;
    const value =
      at < 1 / 6
        ? low + (top - low) * 6 * at
        : at < 1 / 2
          ? top
          : at < 2 / 3
            ? low + (top - low) * (2 / 3 - at) * 6
            : low;
    return Math.round(value * 255);
  };
  return [part(1 / 3), part(0), part(-1 / 3)];
}
const within = (value: number) => Math.min(1, Math.max(0, value));

/** Colours are mixed as light, of which the numbers in a file aren't shares. */
const toLight = (part: number) =>
  part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
const fromLight = (light: number) =>
  light <= 0.0031308 ? light * 12.92 : 1.055 * light ** (1 / 2.4) - 0.055;

type Colour = { rgb: Rgb; alpha: number };

/** Lighter, darker or thinner, as PowerPoint writes it below a colour. */
function changed(colour: Rgb, changes: XmlElement[]): Colour {
  let rgb = colour;
  let alpha = 1;
  const each = (change: (part: number) => number) =>
    (rgb = rgb.map((part) =>
      Math.round(within(change(part / 255)) * 255),
    ) as Rgb);
  for (const { name, attributes } of changes) {
    const by = share(attributes.val) ?? 1;
    const [, what, how] = /^(hue|sat|lum)(Mod|Off)$/.exec(name) ?? [];
    if (what) {
      const hsl = toHsl(rgb);
      const at = ["hue", "sat", "lum"].indexOf(what);
      if (how === "Mod") hsl[at] *= by;
      // An angle is in 60,000ths of a degree.
      else hsl[at] += at === 0 ? (by * 100_000) / 21_600_000 : by;
      rgb = fromHsl([hsl[0], within(hsl[1]), within(hsl[2])]);
    } else if (name === "alpha") alpha = within(by);
    else if (name === "alphaMod") alpha = within(alpha * by);
    else if (name === "alphaOff") alpha = within(alpha + by);
    else if (name === "tint")
      each((part) => fromLight(toLight(part) * by + (1 - by)));
    else if (name === "shade") each((part) => fromLight(toLight(part) * by));
    else if (name === "gray") {
      const [r, g, b] = rgb;
      const grey = Math.round(0.3 * r + 0.59 * g + 0.11 * b);
      rgb = [grey, grey, grey];
    } else if (name === "inv") each((part) => 1 - part);
  }
  return { rgb, alpha };
}

const asCss = ({ rgb, alpha }: Colour): string =>
  alpha < 1
    ? `rgb(${rgb.join(" ")} / ${round(alpha)})`
    : `#${rgb.map((part) => part.toString(16).padStart(2, "0")).join("")}`;

const COLOURS = new Set([
  ...["srgbClr", "schemeClr", "sysClr", "prstClr", "scrgbClr", "hslClr"],
]);

/** The colour that an element holds, as CSS; null for none. */
function colourIn(
  holder: Maybe<XmlElement>,
  setting: Setting,
  /** What "the colour of the shape" is, within a theme. */
  own?: Maybe<XmlElement>,
): string | null {
  const element =
    holder && elementsOf(holder).find(({ name }) => COLOURS.has(name));
  const colour = element && readColour(element, setting, own);
  return colour ? asCss(colour) : null;
}

function readColour(
  element: XmlElement,
  setting: Setting,
  own?: Maybe<XmlElement>,
): Colour | null {
  const { name, attributes } = element;
  const changes = elementsOf(element);
  let rgb: Rgb | null | undefined;
  switch (name) {
    case "srgbClr":
      rgb = rgbOf(attributes.val);
      break;
    case "sysClr":
      rgb = rgbOf(attributes.lastClr) ??
        rgbOf(SYSTEM[attributes.val ?? ""]) ?? [0, 0, 0];
      break;
    case "prstClr":
      rgb = namedRgb(attributes.val) ?? [128, 128, 128];
      break;
    case "scrgbClr":
      rgb = [attributes.r, attributes.g, attributes.b].map((part) =>
        Math.round(fromLight(within(share(part) ?? 0)) * 255),
      ) as Rgb;
      break;
    case "hslClr":
      rgb = fromHsl([
        (number(attributes.hue) ?? 0) / 21_600_000,
        within(share(attributes.sat) ?? 0),
        within(share(attributes.lum) ?? 0),
      ]);
      break;
    default: {
      const scheme = attributes.val ?? "";
      if (scheme === "phClr") {
        const [inner] = own
          ? elementsOf(own).filter((each) => COLOURS.has(each.name))
          : [];
        if (!inner || inner.attributes.val === "phClr") return null;
        // The theme changes the shape's colour once more.
        return readColour(
          { ...inner, children: [...inner.children, ...changes] },
          setting,
        );
      }
      rgb = setting.colours.get(setting.names[scheme] ?? scheme);
    }
  }
  return rgb ? changed(rgb, changes) : null;
}

// ── Fills and lines ──

const FILLS = new Set([
  ...["noFill", "solidFill", "gradFill", "blipFill", "pattFill", "grpFill"],
]);

/** A picture in the file, for a shape to be filled with; null for one that no browser shows. */
function pictureIn(
  fill: Maybe<XmlElement>,
  part: Part,
  setting: Setting,
  own?: Maybe<XmlElement>,
): SlidePicture | null {
  const { file } = setting;
  const blip = childNamed(fill, "blip");
  const target = part.links.get(blip?.attributes["r:embed"] ?? "");
  if (!blip || !target || target.outside !== null) return null;
  const { path } = target;
  if (!PICTURES[path.slice(path.lastIndexOf(".") + 1)] || !file.parts.has(path))
    return null;
  file.used.add(path);
  const sides = (element: Maybe<XmlElement>) =>
    ["t", "r", "b", "l"].map((side) =>
      round(
        Math.min(0.95, Math.max(-20, share(element?.attributes[side]) ?? 0)),
      ),
    ) as Sides;
  const tile = childNamed(fill, "tile")?.attributes;
  const pixel = (scale: string | undefined) =>
    ((share(scale) ?? 1) * EMU_IN_PIXEL * 100) / file.width;
  const [dark, light] = elementsOf(childNamed(blip, "duotone") ?? NOTHING).map(
    (colour) => readColour(colour, setting, own)?.rgb,
  );
  const thinner = childNamed(blip, "alphaModFix")?.attributes.amt;
  return {
    ...{ is: "picture", name: path },
    crop: sides(childNamed(fill, "srcRect")),
    free: sides(down(fill, "stretch", "fillRect")),
    tile: tile ? [pixel(tile.sx), pixel(tile.sy)] : null,
    tones:
      dark && light
        ? [dark, light]
        : childNamed(blip, "grayscl")
          ? [
              [0, 0, 0],
              [255, 255, 255],
            ]
          : null,
    opacity: round(within(share(thinner) ?? 1)),
  };
}

/** Undefined where nothing is said, null for none. */
function fillIn(
  holder: Maybe<XmlElement>,
  part: Part,
  setting: Setting,
  own?: Maybe<XmlElement>,
): SlideFill | null | undefined {
  const fill = holder && elementsOf(holder).find(({ name }) => FILLS.has(name));
  if (!fill) return undefined;
  switch (fill.name) {
    case "solidFill": {
      const colour = colourIn(fill, setting, own);
      return colour ? { is: "colour", colour } : null;
    }
    case "gradFill": {
      const stops = childrenNamed(childNamed(fill, "gsLst") ?? fill, "gs")
        .slice(0, 20)
        .map((stop): [string | null, number] => [
          colourIn(stop, setting, own),
          round(within(share(stop.attributes.pos) ?? 0) * 100),
        ])
        .filter((stop): stop is [string, number] => stop[0] !== null)
        .sort((a, b) => a[1] - b[1]);
      if (stops.length === 0) return null;
      if (stops.length === 1) return { is: "colour", colour: stops[0][0] };
      return {
        is: "gradient",
        angle: round(
          (number(childNamed(fill, "lin")?.attributes.ang) ?? 5_400_000) /
            60_000,
        ),
        round: childNamed(fill, "path") !== null,
        stops,
      };
    }
    case "blipFill":
      return pictureIn(fill, part, setting, own);
    case "pattFill": {
      const colour =
        colourIn(childNamed(fill, "bgClr"), setting, own) ??
        colourIn(childNamed(fill, "fgClr"), setting, own);
      return colour ? { is: "colour", colour } : null;
    }
    case "noFill":
      return null;
    default:
      return undefined;
  }
}

/** A fill that a shape takes from the theme by its number. */
function themeFill(reference: Maybe<XmlElement>, setting: Setting) {
  const index = number(reference?.attributes.idx) ?? 0;
  const { theme } = setting;
  const styles = theme && firstNamed(theme.root, "fmtScheme");
  if (!reference || !styles || index === 0 || index === 1000) return null;
  const list = childNamed(
    styles,
    index > 1000 ? "bgFillStyleLst" : "fillStyleLst",
  );
  const fill = list && elementsOf(list).at((index % 1000) - 1);
  if (!fill) return null;
  const holder = { name: "", attributes: {}, children: [fill] };
  return fillIn(holder, theme, setting, reference) ?? null;
}

type Table<T> = Partial<Record<string, T>>;
/** What a table has for a word of the file, which may also be "constructor". */
const meant = <T>(table: Table<T>, word = ""): T | undefined =>
  Object.hasOwn(table, word) ? table[word] : undefined;

const DASHES: Partial<Record<string, number[]>> = {
  dot: [1, 3],
  sysDot: [1, 1],
  dash: [4, 3],
  sysDash: [3, 1],
  lgDash: [8, 3],
  dashDot: [4, 3, 1, 3],
  sysDashDot: [3, 1, 1, 1],
  lgDashDot: [8, 3, 1, 3],
  lgDashDotDot: [8, 3, 1, 3, 1, 3],
  sysDashDotDot: [3, 1, 1, 1, 1, 1],
};

function lineOf(
  line: Maybe<XmlElement>,
  reference: Maybe<XmlElement>,
  part: Part,
  setting: Setting,
): SlideLine | null {
  const index = number(reference?.attributes.idx) ?? 0;
  const styles = setting.theme && firstNamed(setting.theme.root, "lnStyleLst");
  const theme = index > 0 && styles ? elementsOf(styles).at(index - 1) : null;
  const said = fillIn(line, part, setting);
  if (said === null) return null;
  const fill = said ?? (theme ? fillIn(theme, part, setting, reference) : null);
  if (!fill) return null;
  const width =
    number(line?.attributes.w) ?? number(theme?.attributes.w) ?? 9525;
  const ends = (name: string) => {
    const type = childNamed(line, name)?.attributes.type;
    return !!type && type !== "none";
  };
  return {
    colour:
      fill.is === "colour"
        ? fill.colour
        : fill.is === "gradient"
          ? fill.stops[fill.stops.length >> 1][0]
          : "#888888",
    width: round(Math.max(0.05, (width / setting.file.width) * 100)),
    dashes: meant(DASHES, childNamed(line, "prstDash")?.attributes.val) ?? null,
    start: ends("headEnd"),
    end: ends("tailEnd"),
  };
}

// ── Text ──

/** A style for each level of a list, the most important first. */
type Styles = Maybe<XmlElement>[];

const LISTS: Partial<Record<string, (value: number) => string>> = {
  alphaLc: asLetters,
  alphaUc: (value) => asLetters(value).toUpperCase(),
  romanLc: (value) => asRoman(value).toLowerCase(),
  romanUc: asRoman,
};
function counted(type: string, value: number): string {
  const [, kind = "", ending = "Period"] =
    /^([a-z]+(?:Lc|Uc)?)(ParenBoth|ParenR|Period|Plain)?$/.exec(type) ?? [];
  const said = (LISTS[kind] ?? String)(value);
  return (
    { ParenBoth: `(${said})`, ParenR: `${said})`, Plain: said }[ending] ??
    `${said}.`
  );
}

const turnOf = (direction = "horz"): SlideText["turn"] =>
  direction === "vert270" ? 270 : /vert/i.test(direction) ? 90 : 0;

const ALIGN: Partial<Record<string, SlideParagraph["align"]>> = {
  ctr: "center",
  r: "right",
  just: "justify",
  dist: "justify",
};
const ANCHORS: Partial<Record<string, SlideText["anchor"]>> = {
  ctr: "center",
  b: "end",
};

function fontOf(name: string | undefined, setting: Setting): string | null {
  if (!name) return null;
  const font = name.startsWith("+mj")
    ? setting.fonts.major
    : name.startsWith("+mn")
      ? setting.fonts.minor
      : name;
  // A name of a font, and nothing else that CSS would read.
  return font && /^[\p{L}\p{N} _-]{1,60}$/u.test(font) ? font : null;
}

function textIn(
  body: Maybe<XmlElement>,
  /** The same place on the layout and on the master. */
  behind: Maybe<XmlElement>[],
  styles: Styles,
  /** The colour and the font that a theme gives to all text of a shape. */
  reference: Maybe<XmlElement>,
  part: Part,
  setting: Setting,
): SlideText | null {
  const paragraphs = body && childrenNamed(body, "p");
  if (
    !paragraphs?.some(
      (each) => childNamed(each, "r") ?? childNamed(each, "fld"),
    )
  )
    return null;
  const { file } = setting;
  const unit = (emu: number) => round((emu / file.width) * 100);
  const frames = [body, ...behind].map((each) => childNamed(each, "bodyPr"));
  const frame = (name: string) =>
    frames.find((each) => each?.attributes[name] !== undefined)?.attributes[
      name
    ];
  const fit = frames
    .map(
      (each) =>
        each &&
        elementsOf(each).find(({ name }) => /Autofit$|AutoFit$/.test(name)),
    )
    .find(Boolean);
  const shrunk = within(share(fit?.attributes.fontScale) ?? 1);
  const tighter = within(share(fit?.attributes.lnSpcReduction) ?? 0);
  const inset = (name: string, usual: number) =>
    unit(number(frame(name)) ?? usual);
  const lists: Styles = [
    childNamed(body, "lstStyle"),
    ...behind.map((each) => childNamed(each, "lstStyle")),
    ...styles,
  ];
  const counts: number[] = [];
  /** Where the list on each level began. */
  const starts: number[] = [];
  const refersTo = colourIn(reference, setting);

  const read = (paragraph: XmlElement): SlideParagraph => {
    const said = childNamed(paragraph, "pPr");
    const level = Math.min(8, Math.max(0, number(said?.attributes.lvl) ?? 0));
    const layers = [
      said,
      ...lists.map((list) => childNamed(list, `lvl${level + 1}pPr`)),
    ];
    const attribute = (name: string) =>
      layers.find((each) => each?.attributes[name] !== undefined)?.attributes[
        name
      ];
    const child = (...names: string[]) => {
      for (const layer of layers) {
        const found =
          layer && elementsOf(layer).find(({ name }) => names.includes(name));
        if (found) return found;
      }
      return null;
    };
    const usual = layers.slice(1).map((each) => childNamed(each, "defRPr"));
    const styled = (run: Maybe<XmlElement>) => {
      const all = [run, childNamed(said, "defRPr"), ...usual];
      const attribute = (name: string) =>
        all.find((each) => each?.attributes[name] !== undefined)?.attributes[
          name
        ];
      const size = ((number(attribute("sz")) ?? 1800) / 100) * shrunk;
      let colour: string | null = null;
      for (const [i, each] of all.entries()) {
        // The colour of the shape counts for more than what all texts have.
        if (colour || (i === 3 + behind.length && refersTo)) break;
        const fill = fillIn(each, part, setting);
        if (fill?.is === "colour") ({ colour } = fill);
        else if (fill?.is === "gradient") [[colour]] = fill.stops;
      }
      const raised = share(attribute("baseline")) ?? 0;
      const link = childNamed(run, "hlinkClick")?.attributes["r:id"];
      const to = safeLink(link ? part.links.get(link)?.outside : null);
      const linked = to && setting.colours.get(setting.names.hlink ?? "");
      if (linked) colour = asCss({ rgb: linked, alpha: 1 });
      const font = all
        .map((each) => childNamed(each, "latin")?.attributes.typeface)
        .find(Boolean);
      return {
        size: unit(size * EMU_IN_POINT),
        bold: isOn(attribute("b")),
        italic: isOn(attribute("i")),
        under: !!to || (!!attribute("u") && attribute("u") !== "none"),
        struck: !!attribute("strike") && attribute("strike") !== "noStrike",
        raised:
          raised > 0
            ? ("super" as const)
            : raised < 0
              ? ("sub" as const)
              : null,
        colour: colour ?? refersTo,
        font: fontOf(font, setting),
        caps: attribute("cap") === "all",
        to,
        symbols: childNamed(run, "sym")?.attributes.typeface,
      };
    };

    const runs: SlideRun[] = [];
    for (const each of elementsOf(paragraph)) {
      if (!["r", "br", "fld"].includes(each.name)) continue;
      if (++file.pieces > MOST_PIECES) {
        file.cut = true;
        break;
      }
      const { symbols, ...look } = styled(childNamed(each, "rPr"));
      const written = childrenNamed(each, "t")
        .map((text) => textOf(text))
        .join("");
      let text =
        each.name === "br"
          ? "\n"
          : each.name === "fld" && each.attributes.type === "slidenum"
            ? `${setting.number}`
            : written;
      const signs = [look.font, symbols].find(isSymbolFont);
      text = signs ? lettersAsSymbols(text, signs) : symbolsIn(text);
      if (text.length > MOST_LETTERS - file.letters) {
        text = text.slice(0, MOST_LETTERS - file.letters);
        file.cut = true;
      }
      file.letters += text.length;
      if (text) runs.push({ ...look, text: text.replace(/\v/g, "\n") });
    }

    const [first] = runs;
    const size =
      first?.size ?? styled(childNamed(paragraph, "endParaRPr")).size;
    const kind = child("buNone", "buChar", "buAutoNum", "buBlip");
    let bullet: SlideParagraph["bullet"] = null;
    counts.length = Math.min(counts.length, level + 1);
    if (kind?.name === "buAutoNum" && first) {
      const { type = "arabicPeriod", startAt } = kind.attributes;
      const start = number(startAt);
      // All paragraphs of a list repeat its start: only another one begins anew.
      if (
        counts[level] === undefined ||
        (start !== undefined && start !== starts[level])
      )
        counts[level] = starts[level] = start ?? 1;
      else counts[level]++;
      bullet = { text: counted(type, counts[level]), colour: null, size };
    } else {
      counts[level] = undefined!;
      if (first && kind && kind.name !== "buNone") {
        // Diagrams write each sign twice, and PowerPoint shows one.
        const [sign = "•"] = kind.attributes.char ?? "";
        const font = child("buFont", "buFontTx")?.attributes.typeface;
        const text = isSymbolFont(font)
          ? lettersAsSymbols(sign, font)
          : symbolsIn(sign);
        bullet = { text, colour: null, size };
      }
    }
    if (bullet) {
      const said = child("buSzPct", "buSzTx", "buSzPts");
      const points =
        said?.name === "buSzPts" ? number(said.attributes.val) : undefined;
      const own =
        points === undefined
          ? size * (share(said?.attributes.val) ?? 1)
          : unit((points / 100) * EMU_IN_POINT * shrunk);
      bullet.size = round(Math.min(size * 4, Math.max(size * 0.25, own)));
      bullet.colour =
        colourIn(child("buClr", "buClrTx"), setting) ?? first?.colour ?? null;
    }
    const space = (name: string): number => {
      const holder = child(name);
      const points = number(childNamed(holder, "spcPts")?.attributes.val);
      if (points !== undefined)
        return unit((points / 100) * EMU_IN_POINT * shrunk);
      return round(
        (share(childNamed(holder, "spcPct")?.attributes.val) ?? 0) * size * 1.2,
      );
    };
    const line = child("lnSpc");
    const fixed = number(childNamed(line, "spcPts")?.attributes.val);
    const part_ = share(childNamed(line, "spcPct")?.attributes.val) ?? 1;
    return {
      runs,
      align: meant(ALIGN, attribute("algn")) ?? "left",
      left: unit(number(attribute("marL")) ?? 0),
      first: unit(number(attribute("indent")) ?? 0),
      bullet,
      above: space("spcBef"),
      below: space("spcAft"),
      line:
        fixed === undefined
          ? { share: round(Math.min(5, Math.max(0.5, part_ - tighter))) }
          : { fixed: unit((fixed / 100) * EMU_IN_POINT) },
      size,
    };
  };

  const room = Math.max(0, MOST_PIECES - file.pieces);
  if (paragraphs.length > room) file.cut = true;
  file.pieces += Math.min(room, paragraphs.length);
  return {
    paragraphs: paragraphs.slice(0, room).map(read),
    inset: [
      ...[inset("tIns", 45_720), inset("rIns", 91_440)],
      ...[inset("bIns", 45_720), inset("lIns", 91_440)],
    ] as Sides,
    anchor: meant(ANCHORS, frame("anchor")) ?? "start",
    turn: turnOf(frame("vert")),
    columns: Math.min(9, Math.max(1, number(frame("numCol")) ?? 1)),
    wraps: frame("wrap") !== "none",
  };
}

// ── Shapes ──

/** The outermost element of a part. */
function rootOf(path: string | undefined, { parts, known }: File) {
  if (!path) return null;
  const read =
    known.get(path) ?? elementsOf(parseXml(xmlIn(parts.get(path)))).at(0);
  if (read) known.set(path, read);
  return read ?? null;
}
function partFrom(path: string | undefined, file: File): Part | null {
  const root = rootOf(path, file);
  return (
    root && {
      root,
      links: targetsOf(file.parts, path!),
      shapes: elementsOf(down(root, "cSld", "spTree") ?? NOTHING),
    }
  );
}
const linked = (part: Maybe<Part>, type: string) =>
  [...(part?.links.values() ?? [])].find((link) => link.type === type)?.path;

/** What a shape says about itself: its number, its name, and its place on the layout. */
const about = (shape: XmlElement) =>
  elementsOf(shape).find(({ name }) => /^nv\w*Pr$/.test(name)) ?? null;
const placeOf = (shape: XmlElement) => down(about(shape), "nvPr", "ph");

const KINDS: Partial<Record<string, string>> = {
  ctrTitle: "title",
  title: "title",
  dt: "dt",
  ftr: "ftr",
  sldNum: "sldNum",
};
/** The same place on the layout or on the master. */
function behindOf(place: XmlElement, part: Part | null, byNumber: boolean) {
  const { idx, type = "body" } = place.attributes;
  const kind = KINDS[type] ?? "body";
  const all = (part?.shapes ?? []).flatMap((shape) => {
    const own = placeOf(shape);
    return own ? [{ shape, own }] : [];
  });
  const found =
    (byNumber && idx !== undefined
      ? all.find(({ own }) => own.attributes.idx === idx)
      : undefined) ??
    all.find(({ own }) => (own.attributes.type ?? "body") === type) ??
    all.find(
      ({ own }) => (KINDS[own.attributes.type ?? "body"] ?? "body") === kind,
    );
  return found?.shape ?? null;
}

/** From lengths in the file to those of the slide. */
type Scale = {
  /** Where something begins that is this long on the slide. */
  x: (emu: number, length: number) => number;
  y: (emu: number, length: number) => number;
  kx: number;
  ky: number;
  /** Within a mirrored group. */
  flipX: boolean;
  flipY: boolean;
};

function boxOf(place: Maybe<XmlElement>, scale: Scale) {
  const [off, ext] = [childNamed(place, "off"), childNamed(place, "ext")];
  if (!place || !off || !ext) return null;
  const { rot, flipH, flipV } = place.attributes;
  const size = {
    w: number(ext.attributes.cx) ?? 0,
    h: number(ext.attributes.cy) ?? 0,
  };
  const [w, h] = [round(size.w * scale.kx), round(size.h * scale.ky)];
  const turn = round((number(rot) ?? 0) / 60_000);
  return {
    size,
    box: {
      x: scale.x(number(off.attributes.x) ?? 0, w),
      y: scale.y(number(off.attributes.y) ?? 0, h),
      ...{ w, h },
      // In a mirror, things turn the other way.
      turn: scale.flipX === scale.flipY ? turn : 0 - turn,
      flipX: isOn(flipH) !== scale.flipX,
      flipY: isOn(flipV) !== scale.flipY,
    },
  };
}

const EMPTY = {
  ...{ outline: null, open: false, fill: null, line: null, label: null },
  ...{ text: null, table: null, inside: [], missing: null },
};
const MISSING: Partial<Record<string, string>> = {
  chart: "Chart",
  chartex: "Chart",
  diagram: "Diagram",
  ole: "Object",
};

function shapesIn(
  elements: XmlElement[],
  part: Part,
  setting: Setting,
  scale: Scale,
  /** Of a layout or a master: without the places for others to fill. */
  decor: boolean,
  group?: SlideFill | null,
): SlideShape[] {
  const { file } = setting;
  return elements.flatMap((element): SlideShape[] => {
    if (++file.shapes > MOST_SHAPES) {
      file.cut = true;
      return [];
    }
    if (element.name === "AlternateContent") {
      // Newer things come with a picture of themselves for older programs.
      const choice =
        childNamed(element, "Fallback") ?? childNamed(element, "Choice");
      return choice
        ? shapesIn(elementsOf(choice), part, setting, scale, decor, group)
        : [];
    }
    const place = placeOf(element);
    if (
      (decor && place) ||
      isOn(childNamed(about(element), "cNvPr")?.attributes.hidden)
    )
      return [];
    const { name } = element;
    if (name === "sp" || name === "cxnSp" || name === "pic")
      return shapeOf(element, place, part, setting, scale, group);
    if (name === "grpSp")
      return groupOf(element, part, setting, scale, decor, group);
    if (name === "graphicFrame") return frameOf(element, part, setting, scale);
    return [];
  });
}

function groupOf(
  element: XmlElement,
  part: Part,
  setting: Setting,
  scale: Scale,
  decor: boolean,
  group?: SlideFill | null,
): SlideShape[] {
  const look = childNamed(element, "grpSpPr");
  const place = childNamed(look, "xfrm");
  const inside = elementsOf(element);
  const found = boxOf(place, scale);
  // Null is also a fill that can't be read: there, what is around it still counts.
  const fill = childNamed(look, "noFill")
    ? null
    : (fillIn(look, part, setting) ?? group);
  if (!found) return shapesIn(inside, part, setting, scale, decor, fill);
  const { attributes: from } = childNamed(place, "chOff") ?? NOTHING;
  const { attributes: size } = childNamed(place, "chExt") ?? NOTHING;
  const kx = found.box.w / (number(size.cx) || found.size.w || 1);
  const ky = found.box.h / (number(size.cy) || found.size.h || 1);
  const [left, top] = [number(from.x) ?? 0, number(from.y) ?? 0];
  // Its shapes are mirrored one by one, as a mirrored box would mirror their text.
  const { w, h, flipX, flipY } = found.box;
  const mirrored = (at: number, length: number, all: number, flip: boolean) =>
    round(flip ? all - at - length : at);
  return [
    {
      ...{ ...EMPTY, ...found.box },
      inside: shapesIn(
        inside,
        part,
        setting,
        {
          x: (emu, length) => mirrored((emu - left) * kx, length, w, flipX),
          y: (emu, length) => mirrored((emu - top) * ky, length, h, flipY),
          ...{ kx, ky, flipX, flipY },
        },
        decor,
        fill,
      ),
    },
  ];
}

function shapeOf(
  element: XmlElement,
  place: XmlElement | null,
  part: Part,
  setting: Setting,
  scale: Scale,
  group?: SlideFill | null,
): SlideShape[] {
  const { layout, master, file } = setting;
  const behind = place
    ? [behindOf(place, layout, true), behindOf(place, master, false)]
    : [];
  const all = [element, ...behind];
  const looks = all.map((each) => childNamed(each, "spPr"));
  const found = looks
    .map((look) => boxOf(childNamed(look, "xfrm"), scale))
    .find(Boolean);
  const text = place?.attributes.type;
  const styles = down(master?.root, "txStyles");
  const kind = !place
    ? "none"
    : (KINDS[text ?? "body"] ?? "body") === "title"
      ? "titleStyle"
      : /^(?:dt|ftr|sldNum)$/.test(text ?? "")
        ? "otherStyle"
        : "bodyStyle";
  const style = childNamed(element, "style");
  const words = textIn(
    childNamed(element, "txBody"),
    behind.map((each) => childNamed(each, "txBody")),
    [childNamed(styles, kind), file.usual],
    childNamed(style, "fontRef"),
    part,
    setting,
  );
  // An empty place on a slide only asks for something in PowerPoint itself.
  if (!found) return [];
  const { box, size } = found;

  const nearest = looks
    .map((look) => childNamed(look, "custGeom") ?? childNamed(look, "prstGeom"))
    .find(Boolean);
  const drawn = nearest?.name === "custGeom" ? nearest : null;
  const named = looks.map((look) => childNamed(look, "prstGeom")).find(Boolean);
  const adjust = Object.fromEntries(
    childrenNamed(childNamed(named, "avLst") ?? NOTHING, "gd").map(
      ({ attributes }) => [
        attributes.name ?? "",
        number((attributes.fmla ?? "").replace(/^val\s+/, "")),
      ],
    ),
  );
  const shape = named?.attributes.prst ?? "rect";
  const outline =
    (drawn && drawnOutline(drawn, size, box.w, box.h)) ||
    outlineOf(shape, box.w, box.h, adjust);
  // A picture is named by the part that says it.
  const sources = [part, layout, master];
  // The style of a shape counts for more than what its layout says.
  const fill = all
    .map((each, i) => {
      const look = looks[i];
      const said = childNamed(look, "grpFill")
        ? group
        : fillIn(look, sources[i] ?? part, setting);
      const reference = down(each, "style", "fillRef");
      return said === undefined && reference
        ? themeFill(reference, setting)
        : said;
    })
    .find((each) => each !== undefined);
  const lines = all.map((each, i) => ({
    own: childNamed(looks[i], "ln"),
    reference: down(each, "style", "lnRef"),
  }));
  const lined = lines.find(({ own, reference }) => own ?? reference);
  const line = lineOf(lined?.own, lined?.reference, part, setting);

  const { path, fills, shade, open, free } = outline;
  if (element.name === "pic") {
    const picture = pictureIn(childNamed(element, "blipFill"), part, setting);
    const { descr, name } =
      childNamed(about(element), "cNvPr")?.attributes ?? {};
    // Some programs put the address on its author's computer there.
    const label =
      [descr, name].find((each) => each && !/[\\/]/.test(each)) ?? "Picture";
    return [
      {
        ...{ ...EMPTY, ...box, line, label, fills, shade },
        ...{ outline: path, fill: picture, missing: picture ? null : label },
      },
    ];
  }
  if (words) {
    // The shapes of a diagram say where their text is.
    const own = boxOf(childNamed(element, "txXfrm"), scale)?.box;
    const less = own
      ? [
          ...[own.y - box.y, box.x + box.w - own.x - own.w],
          ...[box.y + box.h - own.y - own.h, own.x - box.x],
        ]
      : free;
    words.inset = words.inset.map((side, i) => round(side + less[i])) as Sides;
  }
  if (!words && !fill && !line) return [];
  return [
    {
      ...{ ...EMPTY, ...box, line, text: words, open, fills, shade },
      fill: open ? null : (fill ?? null),
      outline: fill || line ? path : null,
    },
  ];
}

function frameOf(
  element: XmlElement,
  part: Part,
  setting: Setting,
  scale: Scale,
): SlideShape[] {
  const found = boxOf(childNamed(element, "xfrm"), scale);
  const data = down(element, "graphic", "graphicData");
  const table = childNamed(data, "tbl");
  if (!found) return [];
  if (table)
    return [
      { ...EMPTY, ...found.box, table: tableOf(table, part, setting, scale) },
    ];
  // A diagram has its shapes in a part of their own.
  const diagram = diagramOf(childNamed(data, "relIds"), part, setting.file);
  if (diagram) {
    const root = parseXml(xmlIn(setting.file.parts.get(diagram)));
    const tree = firstNamed(root, "spTree");
    const own: Part = {
      ...{ root, shapes: [] },
      links: targetsOf(setting.file.parts, diagram),
    };
    const inside = tree
      ? shapesIn(
          elementsOf(tree),
          own,
          setting,
          {
            ...{ ...scale, flipX: false, flipY: false },
            x: (emu) => round(emu * scale.kx),
            y: (emu) => round(emu * scale.ky),
          },
          false,
        )
      : [];
    if (inside.length > 0) return [{ ...EMPTY, ...found.box, inside }];
  }
  const picture = firstNamed(element, "pic");
  if (picture) {
    const shapes = shapesIn([picture], part, setting, scale, false);
    if (shapes.some((shape) => shape.fill)) return shapes;
  }
  const uri = data?.attributes.uri ?? "";
  const { descr, title } =
    childNamed(about(element), "cNvPr")?.attributes ?? {};
  const kind =
    meant(MISSING, uri.slice(uri.lastIndexOf("/") + 1).toLowerCase()) ??
    "Object";
  return [
    {
      ...EMPTY,
      ...found.box,
      missing: [kind, title || descr].filter(Boolean).join(": "),
    },
  ];
}

/** The part with the shapes of a diagram, which the part with its words refers to. */
function diagramOf(ids: XmlElement | null, part: Part, { parts }: File) {
  const words = part.links.get(ids?.attributes["r:dm"] ?? "")?.path;
  if (!words) return null;
  const more = firstNamed(parseXml(xmlIn(parts.get(words))), "dataModelExt");
  const [only, another] = [...part.links.values()].filter(
    ({ type }) => type === "diagramDrawing",
  );
  return (
    part.links.get(more?.attributes.relId ?? "")?.path ??
    (another ? null : only?.path)
  );
}

function tableOf(
  table: XmlElement,
  part: Part,
  setting: Setting,
  scale: Scale,
): NonNullable<SlideShape["table"]> {
  const { file } = setting;
  const look = childNamed(table, "tblPr");
  const id = childNamed(look, "tableStyleId");
  const named = id ? textOf(id).trim().toLowerCase() : "";
  const style = file.tables.get(named) ?? usualStyle(named);
  const has = (name: string) => isOn(look?.attributes[name]);
  const all = childrenNamed(table, "tr");
  const rows = all.slice(0, 500).filter((row) => {
    const cells = childrenNamed(row, "tc").length;
    if (cells > 100) file.cut = true;
    file.cells += 1 + Math.min(100, cells);
    return file.cells <= MOST_CELLS;
  });
  if (rows.length < all.length) file.cut = true;
  const widths = childrenNamed(
    childNamed(table, "tblGrid") ?? table,
    "gridCol",
  ).map(({ attributes }) => number(attributes.w) ?? 0);
  const total = widths.reduce((sum, width) => sum + width, 0) || 1;
  /** The parts of the table's style that a cell is in, the most important first. */
  const stylesAt = (row: number, column: number): XmlElement[] => {
    const bands = row - (has("firstRow") ? 1 : 0);
    const names = [
      has("firstRow") && row === 0 && "firstRow",
      has("lastRow") && row === rows.length - 1 && "lastRow",
      has("firstCol") && column === 0 && "firstCol",
      has("lastCol") && column === widths.length - 1 && "lastCol",
      has("bandRow") && (bands % 2 === 0 ? "band1H" : "band2H"),
      "wholeTbl",
    ];
    return names.flatMap((name) =>
      name && style ? (childNamed(style, name) ?? []) : [],
    );
  };
  /** The fill in a part of the style: its own, or one of the theme. */
  const styleFill = (each: Maybe<XmlElement>) => {
    const reference = childNamed(each, "fillRef");
    return reference
      ? themeFill(reference, setting)
      : fillIn(childNamed(each, "fill"), part, setting);
  };
  const behind = fillIn(look, part, setting);
  const cellOf = (cell: XmlElement, row: number, column: number): SlideCell => {
    const own = childNamed(cell, "tcPr");
    const parts = stylesAt(row, column);
    const looks = parts.map((each) => childNamed(each, "tcStyle"));
    const texts = parts.map((each) => childNamed(each, "tcTxStyle"));
    const fill = [fillIn(own, part, setting), ...looks.map(styleFill)].find(
      (each) => each !== undefined,
    );
    const sides = [
      ["lnT", "top", row === 0 ? null : "insideH"],
      ["lnR", "right", column === widths.length - 1 ? null : "insideV"],
      ["lnB", "bottom", row === rows.length - 1 ? null : "insideH"],
      ["lnL", "left", column === 0 ? null : "insideV"],
    ] as const;
    const lines = sides.map(([name, edge, inside]) => {
      const said = childNamed(own, name);
      if (said && elementsOf(said).length > 0)
        return lineOf(said, null, part, setting);
      // A part that is one row or one column ends at each of its cells.
      const ends = inside === "insideH" ? /Row$|H$/ : /Col$/;
      const styled = looks
        .map((each, i) => {
          const borders = childNamed(each, "tcBdr");
          if (!inside) return childNamed(borders, edge);
          return (
            (ends.test(parts[i].name) ? childNamed(borders, edge) : null) ??
            childNamed(borders, inside)
          );
        })
        .find(Boolean);
      return styled
        ? lineOf(
            childNamed(styled, "ln"),
            childNamed(styled, "lnRef"),
            part,
            setting,
          )
        : null;
    });
    // The style of a table writes bold and colours in its own way.
    const bold =
      texts.find((each) => each?.attributes.b)?.attributes.b === "on";
    const colour = texts.find(
      (each) =>
        each && elementsOf(each).some((inner) => COLOURS.has(inner.name)),
    );
    const inks = elementsOf(colour ?? NOTHING).filter((inner) =>
      COLOURS.has(inner.name),
    );
    const runs = element(
      "defRPr",
      bold ? { b: "1" } : {},
      ...(inks.length > 0 ? [element("solidFill", {}, ...inks)] : []),
    );
    const levels = Array.from({ length: 9 }, (_, i) =>
      element(`lvl${i + 1}pPr`, {}, runs),
    );
    const { marT, marR, marB, marL, anchor, vert } = own?.attributes ?? {};
    const body = childNamed(cell, "txBody");
    const text = textIn(
      body,
      [],
      [element("", {}, ...levels), setting.file.usual],
      null,
      part,
      setting,
    );
    const unit = (value: string | undefined, usual: number) =>
      round(((number(value) ?? usual) / setting.file.width) * 100);
    if (text) {
      text.inset = [
        unit(marT, 45_720),
        unit(marR, 91_440),
        unit(marB, 45_720),
        unit(marL, 91_440),
      ];
      text.anchor = meant(ANCHORS, anchor) ?? "start";
      text.turn = turnOf(vert);
    }
    const { gridSpan, rowSpan } = cell.attributes;
    const span = (value: string | undefined) =>
      Math.min(100, Math.max(1, Math.trunc(number(value) ?? 1)));
    return {
      text,
      fill: fill ?? null,
      lines,
      columns: span(gridSpan),
      rows: span(rowSpan),
    };
  };
  return {
    fill:
      (behind === undefined ? styleFill(childNamed(style, "tblBg")) : behind) ??
      null,
    columns: widths.slice(0, 100).map((width) => round((width / total) * 100)),
    rows: rows.map((row, r) => ({
      height: round((number(row.attributes.h) ?? 0) * scale.ky),
      cells: childrenNamed(row, "tc")
        .slice(0, 100)
        .flatMap((cell, c) =>
          isOn(cell.attributes.hMerge) || isOn(cell.attributes.vMerge)
            ? []
            : [cellOf(cell, r, c)],
        ),
    })),
  };
}

const element = (
  name: string,
  attributes: XmlElement["attributes"],
  ...children: XmlElement[]
): XmlElement => ({ name, attributes, children });

/** PowerPoint's usual style for tables, by the number in the theme of its colour. */
const USUAL_STYLES: Partial<Record<string, string>> = {
  "{073a0daa-6af3-43ab-8588-cec1d06c72b9}": "dk1",
  "{5c22544a-7ee6-4342-b048-85bdc9fd1c3a}": "accent1",
  "{21e4aea4-8dfa-4a89-87eb-49c32662afe0}": "accent2",
  "{f5ab1c69-6edb-4ff4-983f-18bd219ef322}": "accent3",
  "{00a15c55-8517-42aa-b614-e9b94910e393}": "accent4",
  "{7df18680-e054-41ad-8bc1-d1aef772440d}": "accent5",
  "{93296810-a885-4be3-a3e7-6d5beea58f35}": "accent6",
};
const PLAIN_GRID = "{5940675a-b579-460e-94d1-54222c63f5da}";

/** A file may name one of PowerPoint's own styles without writing it down. */
function usualStyle(id: string): XmlElement | null {
  const accent = USUAL_STYLES[id];
  if (!accent && id !== PLAIN_GRID) return null;
  const colour = (name: string, tint?: string) =>
    element(
      "schemeClr",
      { val: name },
      ...(tint ? [element("tint", { val: tint })] : []),
    );
  const fill = (...inner: XmlElement[]) => element("solidFill", {}, ...inner);
  const borders = (name: string, width: string, ...sides: string[]) =>
    element(
      "tcBdr",
      {},
      ...sides.map((side) =>
        element(side, {}, element("ln", { w: width }, fill(colour(name)))),
      ),
    );
  const everywhere = ["left", "right", "top", "bottom", "insideH", "insideV"];
  const part = (name: string, text: XmlElement[], ...look: XmlElement[]) =>
    element(name, {}, ...text, element("tcStyle", {}, ...look));
  if (!accent)
    return element(
      "tblStyle",
      {},
      part("wholeTbl", [], borders("tx1", "12700", ...everywhere)),
    );
  const strong = [element("tcTxStyle", { b: "on" }, colour("lt1"))];
  const full = element("fill", {}, fill(colour(accent)));
  const pale = (tint: string) =>
    element("fill", {}, fill(colour(accent, tint)));
  return element(
    "tblStyle",
    {},
    part(
      "wholeTbl",
      [element("tcTxStyle", {}, colour("dk1"))],
      borders("lt1", "12700", ...everywhere),
      pale("20000"),
    ),
    part("band1H", [], pale("40000")),
    part("firstCol", strong, full),
    part("lastCol", strong, full),
    part("lastRow", strong, borders("lt1", "38100", "top"), full),
    part("firstRow", strong, borders("lt1", "38100", "bottom"), full),
  );
}

// ── The file ──

const SCHEME = {
  ...{ bg1: "lt1", tx1: "dk1", bg2: "lt2", tx2: "dk2", hlink: "hlink" },
  ...{ accent1: "accent1", accent2: "accent2", accent3: "accent3" },
  ...{ accent4: "accent4", accent5: "accent5", accent6: "accent6" },
  folHlink: "folHlink",
};

function settingOf(slide: Part, file: File, at: number): Setting {
  const layout = partFrom(linked(slide, "slideLayout"), file);
  const master = partFrom(linked(layout, "slideMaster"), file);
  const theme = partFrom(linked(master, "theme"), file);
  const colours = new Map<string, Rgb>();
  const fonts = down(theme?.root, "themeElements", "fontScheme");
  const own = [slide, layout]
    .map(
      (part) => down(part?.root, "clrMapOvr", "overrideClrMapping")?.attributes,
    )
    .find(Boolean);
  const setting: Setting = {
    ...{ file, slide, layout, master, theme, colours, number: at },
    names: {
      ...SCHEME,
      ...childNamed(master?.root, "clrMap")?.attributes,
      ...own,
    },
    fonts: {
      major: down(fonts, "majorFont", "latin")?.attributes.typeface,
      minor: down(fonts, "minorFont", "latin")?.attributes.typeface,
    },
  };
  for (const each of elementsOf(
    down(theme?.root, "themeElements", "clrScheme") ?? NOTHING,
  )) {
    const [colour] = elementsOf(each);
    const read = colour && readColour(colour, setting);
    if (read) colours.set(each.name, read.rgb);
  }
  return setting;
}

function backgroundOf(setting: Setting): SlideFill | null {
  for (const part of [setting.slide, setting.layout, setting.master]) {
    const said = down(part?.root, "cSld", "bg");
    if (!part || !said) continue;
    const fill = fillIn(childNamed(said, "bgPr"), part, setting);
    if (fill !== undefined) return fill;
    const reference = childNamed(said, "bgRef");
    if (reference) return themeFill(reference, setting);
  }
  return null;
}

export async function readPptx(zip: Zip): Promise<Slides> {
  const parts = await partsOf(
    zip,
    (path) =>
      (path.startsWith("ppt/") || path === "_rels/.rels") &&
      !/^ppt\/(?:notes|handout|comments|embeddings|charts)/.test(path) &&
      (/\.(?:xml|rels)$/.test(path) ||
        !!PICTURES[path.slice(path.lastIndexOf(".") + 1)]),
  );
  const main =
    [...targetsOf(parts, "").values()].find(
      ({ type }) => type === "officeDocument",
    )?.path ?? "ppt/presentation.xml";
  const presentation = firstNamed(
    parseXml(xmlIn(parts.get(main))),
    "presentation",
  );
  if (!presentation) throw new Unreadable(BROKEN);
  const size = childNamed(presentation, "sldSz")?.attributes;
  const width = Math.max(1, number(size?.cx) ?? 9_144_000);
  const high = Math.max(1, number(size?.cy) ?? 6_858_000);
  const file: File = {
    ...{ parts, width, known: new Map(), used: new Set(), cut: false },
    ...{ shapes: 0, letters: 0, pieces: 0, cells: 0 },
    usual: childNamed(presentation, "defaultTextStyle"),
    tables: new Map(
      childrenNamed(
        firstNamed(
          parseXml(xmlIn(parts.get("ppt/tablestyles.xml"))),
          "tblStyleLst",
        ) ?? presentation,
        "tblStyle",
      ).map((style) => [(style.attributes.styleId ?? "").toLowerCase(), style]),
    ),
  };
  const links = targetsOf(parts, main);
  const listed = childrenNamed(
    childNamed(presentation, "sldIdLst") ?? presentation,
    "sldId",
  );
  const kx = 100 / width;
  const scale: Scale = {
    ...{ kx, ky: kx, flipX: false, flipY: false },
    x: (emu) => round(emu * kx),
    y: (emu) => round(emu * kx),
  };
  const first = number(presentation.attributes.firstSlideNum) ?? 1;
  const slides: Slides["slides"] = [];
  for (const [i, { attributes }] of listed.entries()) {
    if (slides.length === MOST_SLIDES) {
      file.cut = true;
      break;
    }
    const slide = partFrom(links.get(attributes["r:id"] ?? "")?.path, file);
    // Whoever made it has hidden this one.
    if (!slide || isOff(slide.root.attributes.show)) continue;
    const setting = settingOf(slide, file, first + i);
    const { layout, master } = setting;
    const shows = (part: Part | null) =>
      !isOff(part?.root.attributes.showMasterSp);
    const decor = (part: Part | null) =>
      part ? shapesIn(part.shapes, part, setting, scale, true) : [];
    slides.push({
      background: backgroundOf(setting),
      font: fontOf(setting.fonts.minor, setting),
      shapes: [
        ...(shows(slide) && shows(layout) ? decor(master) : []),
        ...(shows(slide) ? decor(layout) : []),
        ...shapesIn(slide.shapes, slide, setting, scale, false),
      ],
    });
  }
  if (slides.length === 0)
    throw new Unreadable("There are no slides in this file.");
  return {
    ...{ is: "slides", slides, cut: file.cut },
    height: round((high / width) * 100),
    pictures: Object.fromEntries(
      [...file.used].map((path) => [
        path,
        new Blob([parts.get(path)!], {
          type: PICTURES[path.slice(path.lastIndexOf(".") + 1)],
        }),
      ]),
    ),
  };
}
