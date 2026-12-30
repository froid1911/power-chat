/** Small files for the tests, honest ones and others. */
import { crc32, deflateRawSync } from "node:zlib";

export type ToPack = {
  content?: string | Uint8Array;
  /** What the archive says about it, where that isn't the truth. */
  says?: { size?: number; packedSize?: number };
  method?: number;
  flags?: number;
  /** The name as it is written, in another encoding than UTF-8. */
  rawName?: Uint8Array;
};

const utf8 = (text: string) => new TextEncoder().encode(text);

function join(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const whole = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const part of parts) {
    whole.set(part, at);
    at += part.length;
  }
  return whole;
}

/** Numbers of two bytes, or of four where they are written as [n]. */
function header(...fields: Array<number | [number]>): Uint8Array {
  const bytes: number[] = [];
  for (const field of fields) {
    const [value, length] = Array.isArray(field) ? [field[0], 4] : [field, 2];
    for (let i = 0; i < length; i++)
      bytes.push(Math.floor(value / 2 ** (8 * i)) & 255);
  }
  return Uint8Array.from(bytes);
}

export function makeZip(
  files: Record<string, string | Uint8Array | ToPack>,
): Uint8Array<ArrayBuffer> {
  const packed: Uint8Array[] = [];
  const listed: Uint8Array[] = [];
  let at = 0;
  for (const [path, file] of Object.entries(files)) {
    const {
      content = "",
      says,
      rawName,
      flags = 0,
      ...rest
    }: ToPack = typeof file === "string" || file instanceof Uint8Array
      ? { content: file }
      : file;
    const bytes = typeof content === "string" ? utf8(content) : content;
    const method = rest.method ?? 8;
    const data = method === 8 ? deflateRawSync(bytes) : bytes;
    const name = rawName ?? utf8(path);
    const common = [
      flags,
      method,
      0,
      0x5b21,
      [crc32(bytes)],
      [says?.packedSize ?? data.length],
      [says?.size ?? bytes.length],
      name.length,
      0,
    ] satisfies Array<number | [number]>;
    const own = [header([0x04034b50], 20, ...common), name, data];
    packed.push(...own);
    listed.push(
      header([0x02014b50], 20, 20, ...common, 0, 0, 0, [0], [at]),
      name,
    );
    at += own.reduce((sum, part) => sum + part.length, 0);
  }
  const list = join(listed);
  const count = Object.keys(files).length;
  return join([
    ...packed,
    list,
    header([0x06054b50], 0, 0, count, count, [list.length], [at], 0),
  ]);
}

/** The list of what a part of an Office file refers to. */
export const relations = (
  ...targets: Array<[id: string, type: string, target: string, outside?: true]>
): string =>
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${targets
    .map(
      ([id, type, target, outside]) =>
        `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"${outside ? ' TargetMode="External"' : ""}/>`,
    )
    .join("")}</Relationships>`;

/** An Excel file; each sheet is the inside of its `worksheet`. */
export function makeXlsx({
  sheets,
  strings = [],
  styles = "",
  book = "",
  hidden = [],
}: {
  sheets: Record<string, string>;
  strings?: string[];
  styles?: string;
  book?: string;
  hidden?: string[];
}): Uint8Array<ArrayBuffer> {
  const names = Object.keys(sheets);
  const main =
    'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
  return makeZip({
    "_rels/.rels": relations(["r1", "officeDocument", "xl/workbook.xml"]),
    "xl/workbook.xml": `<workbook ${main} xmlns:r="r">${book}<sheets>${names
      .map(
        (name, i) =>
          `<sheet name="${name}" sheetId="${i + 1}" r:id="s${i}"${hidden.includes(name) ? ' state="hidden"' : ""}/>`,
      )
      .join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": relations(
      ...names.map(
        (_, i) =>
          [`s${i}`, "worksheet", `worksheets/sheet${i + 1}.xml`] as [
            string,
            string,
            string,
          ],
      ),
      ["st", "styles", "styles.xml"],
      ["ss", "sharedStrings", "/xl/sharedStrings.xml"],
    ),
    "xl/styles.xml": `<styleSheet ${main}>${styles}</styleSheet>`,
    "xl/sharedStrings.xml": `<sst ${main}>${strings.map((text) => `<si>${text}</si>`).join("")}</sst>`,
    ...Object.fromEntries(
      Object.values(sheets).map((inside, i) => [
        `xl/worksheets/sheet${i + 1}.xml`,
        `<?xml version="1.0"?><worksheet ${main}>${inside}</worksheet>`,
      ]),
    ),
  });
}

/** A tar as Unix makes it, with the marks for long names. */
export function makeTar(
  files: Record<string, string>,
): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = [];
  const add = (name: string, type: string, content: Uint8Array) => {
    const head = new Uint8Array(512);
    const put = (at: number, text: string) => head.set(utf8(text), at);
    put(0, name.slice(0, 99));
    put(124, content.length.toString(8).padStart(11, "0"));
    put(156, type);
    put(257, "ustar");
    parts.push(head, content, new Uint8Array(-content.length & 511));
  };
  for (const [path, content] of Object.entries(files)) {
    if (path.length > 99) add("././@LongLink", "L", utf8(`${path}\0`));
    add(path, path.endsWith("/") ? "5" : "0", utf8(content));
  }
  return join([...parts, new Uint8Array(1024)]);
}

/** A PowerPoint file; each slide, and what lies behind them, is the inside of its `spTree`. */
export function makePptx({
  slides,
  layout = "",
  master = "",
  styles = "",
  background = "",
  links = [],
  parts = {},
  hidden = [],
  first,
}: {
  slides: string[];
  layout?: string;
  master?: string;
  /** Of the master's texts. */
  styles?: string;
  background?: string;
  /** What the slides refer to. */
  links?: Parameters<typeof relations>;
  parts?: Record<string, string | Uint8Array>;
  /** Slides that are hidden, from 0. */
  hidden?: number[];
  /** The number of the first slide. */
  first?: number;
}): Uint8Array<ArrayBuffer> {
  const ns =
    'xmlns:a="a" xmlns:p="p" xmlns:r="r" xmlns:mc="mc" xmlns:dgm="dgm" xmlns:c="c"';
  const tree = (shapes: string) =>
    `<p:cSld>${background}<p:spTree><p:nvGrpSpPr/><p:grpSpPr/>${shapes}</p:spTree></p:cSld>`;
  const colours = Object.entries({
    ...{ dk1: "000000", lt1: "FFFFFF", dk2: "1F497D", lt2: "EEECE1" },
    ...{ accent1: "4F81BD", accent2: "C0504D", hlink: "0000FF" },
  }).map(
    ([name, value]) => `<a:${name}><a:srgbClr val="${value}"/></a:${name}>`,
  );
  return makeZip({
    "_rels/.rels": relations(["r1", "officeDocument", "ppt/presentation.xml"]),
    "ppt/presentation.xml": `<p:presentation ${ns}${first === undefined ? "" : ` firstSlideNum="${first}"`}><p:sldIdLst>${slides
      .map((_, i) => `<p:sldId id="${256 + i}" r:id="s${i}"/>`)
      .join(
        "",
      )}</p:sldIdLst><p:sldSz cx="10000000" cy="7500000"/></p:presentation>`,
    "ppt/_rels/presentation.xml.rels": relations(
      ...slides.map(
        (_, i) =>
          [`s${i}`, "slide", `slides/slide${i + 1}.xml`] as [
            string,
            string,
            string,
          ],
      ),
    ),
    ...Object.fromEntries(
      slides.flatMap((shapes, i) => [
        [
          `ppt/slides/slide${i + 1}.xml`,
          `<p:sld ${ns}${hidden.includes(i) ? ' show="0"' : ""}>${tree(shapes)}</p:sld>`,
        ],
        [
          `ppt/slides/_rels/slide${i + 1}.xml.rels`,
          relations(
            ["layout", "slideLayout", "../slideLayouts/slideLayout1.xml"],
            ...links,
          ),
        ],
      ]),
    ),
    "ppt/slideLayouts/slideLayout1.xml": `<p:sldLayout ${ns}>${tree(layout)}</p:sldLayout>`,
    "ppt/slideLayouts/_rels/slideLayout1.xml.rels": relations([
      ...([
        "master",
        "slideMaster",
        "../slideMasters/slideMaster1.xml",
      ] as const),
    ]),
    "ppt/slideMasters/slideMaster1.xml": `<p:sldMaster ${ns}>${tree(master)}<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" hlink="hlink"/><p:txStyles>${styles}</p:txStyles></p:sldMaster>`,
    "ppt/slideMasters/_rels/slideMaster1.xml.rels": relations([
      ...(["theme", "theme", "../theme/theme1.xml"] as const),
    ]),
    "ppt/theme/theme1.xml": `<a:theme ${ns}><a:themeElements><a:clrScheme>${colours.join("")}</a:clrScheme><a:fontScheme><a:majorFont><a:latin typeface="Georgia"/></a:majorFont><a:minorFont><a:latin typeface="Verdana"/></a:minorFont></a:fontScheme><a:fmtScheme><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="20000"><a:solidFill><a:schemeClr val="phClr"><a:shade val="50000"/></a:schemeClr></a:solidFill></a:ln></a:lnStyleLst></a:fmtScheme></a:themeElements></a:theme>`,
    ...parts,
  });
}
