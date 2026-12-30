/**
 * What a web page says about itself in its head, and what kind of picture
 * some bytes are. Both read what strangers wrote: in one pass, from front to
 * back, whatever it is.
 */

export type PageFacts = {
  title: string | null;
  text: string | null;
  /** What the site calls itself. */
  site: string | null;
  picture: {
    url: string;
    /** How the page wants it shown; null when it doesn't say. */
    large: boolean | null;
  } | null;
};

const NAMED = new Map(
  Object.entries({
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    nbsp: " ",
    ndash: "–",
    mdash: "—",
    hellip: "…",
    lsquo: "‘",
    rsquo: "’",
    ldquo: "“",
    rdquo: "”",
    laquo: "«",
    raquo: "»",
    middot: "·",
    bull: "•",
    copy: "©",
    reg: "®",
    trade: "™",
    euro: "€",
    ...{ pound: "£", yen: "¥", cent: "¢", sect: "§", para: "¶", deg: "°" },
    ...{ bdquo: "„", sbquo: "‚", lsaquo: "‹", rsaquo: "›" },
    ...{ iexcl: "¡", iquest: "¿", ordf: "ª", ordm: "º", shy: "\u00ad" },
    ...{ szlig: "ß", aelig: "æ", AElig: "Æ", oelig: "œ", OElig: "Œ" },
    ...{ oslash: "ø", Oslash: "Ø", eth: "ð", ETH: "Ð", thorn: "þ", THORN: "Þ" },
    ...{ lstrok: "ł", Lstrok: "Ł", inodot: "ı", zdot: "ż", Zdot: "Ż" },
    ...{ times: "×", divide: "÷", plusmn: "±", minus: "−", micro: "µ" },
    ...{ frac12: "½", frac14: "¼", frac34: "¾", sup1: "¹", sup2: "²" },
    ...{ sup3: "³", le: "≤", ge: "≥", ne: "≠", asymp: "≈", infin: "∞" },
    ...{ larr: "←", rarr: "→", lArr: "⇐", rArr: "⇒", permil: "‰" },
    ...{ dagger: "†", Dagger: "‡", ensp: " ", emsp: " ", thinsp: " " },
  }),
);

/** What stands on a letter, as in `eacute`. */
const ACCENTS: Record<string, string> = {
  ...{ grave: "\u0300", acute: "\u0301", circ: "\u0302", tilde: "\u0303" },
  ...{ macr: "\u0304", breve: "\u0306", uml: "\u0308", ring: "\u030a" },
  ...{ dblac: "\u030b", caron: "\u030c", cedil: "\u0327", ogon: "\u0328" },
};

function accented(name: string): string | undefined {
  const accent = ACCENTS[name.slice(1)];
  if (!accent) return undefined;
  const letter = `${name[0]}${accent}`.normalize("NFC");
  return letter.length === 1 ? letter : undefined;
}

export function decodeEntities(text: string): string {
  return text.replace(
    /&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z][a-z\d]{1,7}));/gi,
    (whole, decimal?: string, hex?: string, name?: string) => {
      if (name)
        return (
          NAMED.get(name) ??
          accented(name) ??
          NAMED.get(name.toLowerCase()) ??
          whole
        );
      const code = decimal ? Number(decimal) : parseInt(hex ?? "", 16);
      const real = code > 0 && code <= 0x10ffff && (code & 0xfff800) !== 0xd800;
      return real ? String.fromCodePoint(code) : "";
    },
  );
}

/** One line, or with `lines` several, without anything that can't be seen. */
export function tidy(
  text: string | null | undefined,
  most: number,
  lines = false,
): string | null {
  const plain = (text ?? "")
    // Emojis made of several need the joiner; the rest could turn words around.
    .replace(/(?![\u200d\s])[\p{Cc}\p{Cf}]/gu, "")
    .replace(lines ? /[^\S\n]+/g : /\s+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!plain) return null;
  const letters = Array.from(plain);
  return letters.length > most
    ? `${letters
        .slice(0, most - 1)
        .join("")
        .trimEnd()}…`
    : plain;
}

type Tag = { name: string; attributes: Map<string, string>; text: string };

/** Their text isn't markup. */
const RAW = new Set(["script", "style", "title", "noscript", "template"]);
const WANTED = new Set(["meta", "title"]);

/** The tags that matter, up to where the page's body begins. */
function* tagsIn(html: string): Generator<Tag> {
  const start = /<(?:!--|\/?([a-z][a-z0-9-]*))/gi;
  // Its name may be missing, so that it takes a gap in any case. A pattern
  // that fails after a gap is tried again from each place in it, and a page
  // of nothing but spaces would keep the whole process busy for minutes.
  const attribute =
    /[\s/]*(?:([^\s=>"'/<]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"'][^\s>]*)))?)?/y;
  for (let found = start.exec(html); found; found = start.exec(html)) {
    const name = found[1]?.toLowerCase();
    if (!name) {
      const end = html.indexOf("-->", start.lastIndex);
      if (end < 0) return;
      start.lastIndex = end + 3;
      continue;
    }
    const closing = found[0][1] === "/";
    if (name === "body" || (closing && name === "head")) return;
    if (closing) continue;
    const attributes = new Map<string, string>();
    let at = start.lastIndex;
    if (WANTED.has(name)) {
      while (at < html.length) {
        attribute.lastIndex = at;
        const one = attribute.exec(html);
        at = attribute.lastIndex;
        if (one?.[1]) {
          const key = one[1].toLowerCase();
          if (!attributes.has(key)) {
            attributes.set(key, one[2] ?? one[3] ?? one[4] ?? "");
          }
        } else if (html[at] === ">") {
          break;
        } else {
          at++;
        }
      }
    }
    let text = "";
    if (RAW.has(name)) {
      const open = html.indexOf(">", at);
      if (open < 0) return;
      const end = new RegExp(`</${name}`, "gi");
      end.lastIndex = open + 1;
      const close = end.exec(html);
      if (!close) return;
      text = html.slice(open + 1, close.index);
      at = end.lastIndex;
    }
    start.lastIndex = at;
    if (WANTED.has(name)) yield { name, attributes, text };
  }
}

export function readPage(html: string, from: string): PageFacts {
  let titled = "";
  const said = new Map<string, string>();
  for (const { name, attributes, text } of tagsIn(html)) {
    if (name === "title") {
      titled ||= decodeEntities(text);
      continue;
    }
    const key = (
      attributes.get("property") ??
      attributes.get("name") ??
      ""
    ).toLowerCase();
    const content = decodeEntities(attributes.get("content") ?? "").trim();
    // The first one counts, as for everybody else who reads these.
    if (key && content && !said.has(key)) said.set(key, content);
  }
  const first = (...keys: string[]) =>
    keys.map((key) => said.get(key)).find(Boolean);

  const card = first("twitter:card");
  const width = Number(first("og:image:width"));
  const picture = webUrl(
    first(
      "og:image:secure_url",
      "og:image:url",
      "og:image",
      "twitter:image",
      "twitter:image:src",
    ),
    from,
  );
  return {
    title: tidy(first("og:title", "twitter:title") ?? titled, 200),
    text: tidy(
      first("og:description", "twitter:description", "description"),
      350,
    ),
    site: tidy(first("og:site_name", "application-name"), 60),
    picture: picture
      ? {
          url: picture,
          large: card
            ? card !== "summary"
            : Number.isFinite(width)
              ? width >= 600
              : null,
        }
      : null,
  };
}

/** An address on the web, seen from another one. */
export function webUrl(
  address: string | null | undefined,
  from: string,
): string | null {
  if (!address) return null;
  try {
    const url = new URL(address, from);
    return /^https?:$/.test(url.protocol) && url.href.length <= 2048
      ? url.href
      : null;
  } catch {
    return null;
  }
}

/** The text of a page, in the alphabet it says it is written in. */
export function pageText(body: Buffer, charset: string | null): string {
  const said =
    charset ??
    /<meta[^>]{1,200}?charset\s{0,9}=\s{0,9}["']?([\w-]{1,40})/i.exec(
      body.subarray(0, 4096).toString("latin1"),
    )?.[1] ??
    "utf-8";
  try {
    return new TextDecoder(said).decode(body);
  } catch {
    return body.toString("utf8");
  }
}

export type PictureFacts = { mime: string; width: number; height: number };

/** More than this many pixels only serve to choke a browser. */
const MAX_PIXELS = 50_000_000;

/** What picture this is, by its bytes: what a server says may be wrong. */
export function pictureIn(bytes: Buffer): PictureFacts | null {
  const found = sizeOf(bytes);
  if (!found) return null;
  const pixels = found.width * found.height;
  return pixels > 0 && pixels <= MAX_PIXELS ? found : null;
}

/**
 * Whether a JPEG's Exif piece says that the picture is stored on its side.
 * Browsers turn it before they show it.
 */
function isOnItsSide(piece: Buffer): boolean {
  if (piece.toString("latin1", 0, 6) !== "Exif\0\0") return false;
  const facts = piece.subarray(6);
  const order = facts.toString("latin1", 0, 2);
  if (facts.length < 8 || (order !== "II" && order !== "MM")) return false;
  const read = (at: number, bytes: number) =>
    order === "II" ? facts.readUIntLE(at, bytes) : facts.readUIntBE(at, bytes);
  const list = read(4, 4);
  if (list + 2 > facts.length) return false;
  const end = Math.min(list + 2 + 12 * read(list, 2), facts.length);
  for (let at = list + 2; at + 12 <= end; at += 12) {
    // The orientation: from 5 on, its sides are swapped.
    if (read(at, 2) !== 0x0112) continue;
    const turned = read(at + 8, 2);
    return turned >= 5 && turned <= 8;
  }
  return false;
}

function sizeOf(b: Buffer): PictureFacts | null {
  const said = (from: number, text: string) =>
    b.length >= from + text.length &&
    b.toString("latin1", from, from + text.length) === text;
  if (b.length < 32) return null;
  if (said(0, "\x89PNG\r\n\x1a\n")) {
    return {
      mime: "image/png",
      width: b.readUInt32BE(16),
      height: b.readUInt32BE(20),
    };
  }
  if (said(0, "GIF87a") || said(0, "GIF89a")) {
    return {
      mime: "image/gif",
      width: b.readUInt16LE(6),
      height: b.readUInt16LE(8),
    };
  }
  if (said(0, "RIFF") && said(8, "WEBP")) {
    const mime = "image/webp";
    if (said(12, "VP8X")) {
      return {
        mime,
        width: 1 + b.readUIntLE(24, 3),
        height: 1 + b.readUIntLE(27, 3),
      };
    }
    if (said(12, "VP8L")) {
      const bits = b.readUInt32LE(21);
      return {
        mime,
        width: 1 + (bits & 0x3fff),
        height: 1 + ((bits >>> 14) & 0x3fff),
      };
    }
    return said(12, "VP8 ")
      ? {
          mime,
          width: b.readUInt16LE(26) & 0x3fff,
          height: b.readUInt16LE(28) & 0x3fff,
        }
      : null;
  }
  if (said(4, "ftyp") && (said(8, "avif") || said(8, "avis"))) {
    const at = b.subarray(0, 65_536).indexOf("ispe", 0, "latin1");
    return at > 0 && at + 16 <= b.length
      ? {
          mime: "image/avif",
          width: b.readUInt32BE(at + 8),
          height: b.readUInt32BE(at + 12),
        }
      : null;
  }
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  // A JPEG: from one piece to the next, until the one with the size.
  let onItsSide = false;
  for (let at = 2; at + 9 <= b.length;) {
    if (b[at] !== 0xff) return null;
    const piece = b[at + 1];
    if (piece === 0xff) {
      at++;
    } else if (piece === 0x01 || (piece >= 0xd0 && piece <= 0xd8)) {
      at += 2;
    } else if (
      piece >= 0xc0 &&
      piece <= 0xcf &&
      ![0xc4, 0xc8, 0xcc].includes(piece)
    ) {
      const [height, width] = [b.readUInt16BE(at + 5), b.readUInt16BE(at + 7)];
      return {
        mime: "image/jpeg",
        width: onItsSide ? height : width,
        height: onItsSide ? width : height,
      };
    } else {
      const next = at + 2 + Math.max(2, b.readUInt16BE(at + 2));
      if (piece === 0xe1) onItsSide ||= isOnItsSide(b.subarray(at + 4, next));
      at = next;
    }
  }
  return null;
}
