/**
 * The tags in a piece of HTML, and the text between them, for the HTML that
 * people write into Markdown. Nothing here becomes HTML again.
 */

export type Tag = {
  /** In small letters. */
  tag: string;
  end: boolean;
  attributes: Partial<Record<string, string>>;
};

const ENTITIES: Record<string, string> = {
  ...{ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" },
  ...{ copy: "©", reg: "®", trade: "™", hellip: "…", mdash: "—", ndash: "–" },
  ...{ lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", bdquo: "„", sbquo: "‚" },
  ...{ laquo: "«", raquo: "»", bull: "•", middot: "·", deg: "°", sect: "§" },
  ...{ para: "¶", euro: "€", pound: "£", yen: "¥", cent: "¢", times: "×" },
  ...{ divide: "÷", plusmn: "±", minus: "−", ne: "≠", le: "≤", ge: "≥" },
  ...{ asymp: "≈", infin: "∞", larr: "←", rarr: "→", uarr: "↑", darr: "↓" },
  ...{ harr: "↔", rArr: "⇒", lArr: "⇐", hArr: "⇔", check: "✓", cross: "✗" },
  ...{ star: "☆", starf: "★", hearts: "♥", frac12: "½", frac14: "¼" },
  ...{
    frac34: "¾",
    sup1: "¹",
    sup2: "²",
    sup3: "³",
    micro: "µ",
    shy: "\u00ad",
  },
  ...{ ensp: "\u2002", emsp: "\u2003", thinsp: "\u2009", zwnj: "\u200c" },
  ...{ zwj: "\u200d", auml: "ä", ouml: "ö", uuml: "ü", Auml: "Ä", Ouml: "Ö" },
  ...{ Uuml: "Ü", szlig: "ß", eacute: "é", egrave: "è", agrave: "à" },
  ...{ ccedil: "ç", ntilde: "ñ", lbrace: "{", rbrace: "}", num: "#" },
  ...{ ast: "*", lowbar: "_", grave: "`", bsol: "\\", vert: "|", colon: ":" },
};

/** Writes out &amp; and its like. An unknown one stays as it is written. */
export const decodeEntities = (text: string): string =>
  text.replace(
    /&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]\w{1,31}));/gi,
    (whole, decimal?: string, hex?: string, name?: string) => {
      if (name) return Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : whole;
      const code = decimal ? Number(decimal) : Number.parseInt(hex ?? "", 16);
      const real =
        code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff);
      return real ? String.fromCodePoint(code) : "\ufffd";
    },
  );

/** What is in these isn't text for people. */
const SKIPPED = new Set(
  "script style template iframe object noscript svg math head title".split(" "),
);

const ATTRIBUTE =
  /([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;

/** Where a tag that starts at `from` ends, or -1. */
function endOfTag(html: string, from: number): number {
  let quote = "";
  /** The last letter that isn't a space. */
  let before = "";
  for (let at = from; at < html.length; at++) {
    const letter = html[at];
    if (quote) {
      if (letter === quote) quote = "";
    } else if (letter === ">") return at;
    else if ((letter === '"' || letter === "'") && before === "=")
      quote = letter;
    if (letter > " ") before = letter;
  }
  return -1;
}

/** Looking for an end that isn't there goes through all of the rest, each time. */
const MOST_UNENDED = 50;

/** The tags and the texts of a piece of HTML, one after another. */
export function piecesOf(html: string): Array<string | Tag> {
  const pieces: Array<string | Tag> = [];
  let unended = 0;
  // Only these: some others become longer, and every place after them moves.
  const lower = html.replace(/[A-Z]+/g, (some) => some.toLowerCase());
  let at = 0;
  let text = "";
  const add = (piece: Tag) => {
    if (text) pieces.push(decodeEntities(text));
    text = "";
    pieces.push(piece);
  };
  while (at < html.length) {
    const next = html.indexOf("<", at);
    if (next === -1) break;
    text += html.slice(at, next);
    if (html.startsWith("<!--", next)) {
      const end = html.indexOf("-->", next + 4);
      at = end === -1 ? html.length : end + 3;
      continue;
    }
    const name = /^<(\/?)([a-z][\w:-]*)/i.exec(html.slice(next, next + 40));
    const isTag = name || /^<[!?]/.test(html.slice(next, next + 2));
    const end = isTag && unended < MOST_UNENDED ? endOfTag(html, next + 1) : -1;
    if (end === -1) {
      if (isTag) unended++;
      // A lone <, as in 1 < 2.
      text += "<";
      at = next + 1;
      continue;
    }
    at = end + 1;
    if (!name) continue;
    const tag = name[2].toLowerCase();
    if (SKIPPED.has(tag)) {
      if (name[1]) continue;
      const close = lower.indexOf(`</${tag}`, at);
      at =
        close === -1 ? html.length : endOfTag(html, close) + 1 || html.length;
      continue;
    }
    const attributes: Tag["attributes"] = {};
    const written = html.slice(next + name[0].length, end);
    for (const found of name[1] ? [] : written.matchAll(ATTRIBUTE)) {
      const value = found[2] ?? found[3] ?? found[4] ?? "";
      attributes[found[1].toLowerCase()] ??= decodeEntities(value);
    }
    add({ tag, end: name[1] === "/", attributes });
  }
  text += html.slice(at);
  if (text) pieces.push(decodeEntities(text));
  return pieces;
}
