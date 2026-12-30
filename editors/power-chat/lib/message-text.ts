/**
 * The Markdown of a message, as data. `format.tsx` draws it; the Power Chat
 * API finds links and plain words in it, so both agree.
 *
 * It is made for a chat, not for documents (those are read by
 * readers/markdown.ts): a line ends where its author ended it, a list keeps
 * the numbers it was given, and what only looks like Markdown stays as it is
 * written: "#general", ">100", "snake_case", "C:\Users\*.txt", a lone "---".
 */
import { momentsAsWords } from "./moments.js";
import { webhookCardIn, cardWords, withCardDetails } from "./webhook-card.js";

/** What a line is made of. */
export type Piece =
  | string
  | { is: "b" | "i" | "s"; in: Piece[] }
  | { is: "code"; text: string }
  | {
      is: "link";
      /**
       * An address, or `?channel=…&message=…` for a message of this chat, and
       * `?drive=…&document=…` for a document of an app (see citations.ts),
       * `?time=…` for a moment (see moments.ts), or
       * `?task=…`, `?job=…` and `?change=…` for a card of a bot's (see
       * bot-task.ts and job-cards.ts).
       */
      to: string;
      /** What it is called instead of its address. */
      in?: Piece[];
      /** Written <like this>: without a preview. */
      quiet?: boolean;
    }
  | { is: "mention"; text: string };

export type Align = "left" | "center" | "right" | null;
export type Item = {
  /** As it was written; null in a list without numbers. */
  number: number | null;
  /** Whether a task is done; null for what isn't one. */
  done: boolean | null;
  text: string;
  in: Block[];
};
export type List = {
  is: "list";
  ordered: boolean;
  /** With empty lines between its items. */
  loose: boolean;
  items: Item[];
};
export type Block =
  | { is: "text"; text: string }
  | { is: "heading"; level: number; text: string }
  | List
  | { is: "quote"; in: Block[] }
  | { is: "table"; align: Align[]; head: string[]; rows: string[][] }
  | { is: "line" }
  | Sources
  /** A bot offers a private answer; `to` says which, and to what question. */
  | { is: "offer"; to: string; label: string }
  /** A bot proposes a standing job; `to` says which. */
  | { is: "job"; to: string; label: string }
  /** A bot would change something in an app; `to` says which change. */
  | { is: "change"; to: string; label: string };
/** Where a bot's answer comes from: the documents of one app. */
export type Sources = {
  is: "sources";
  /** As it is written: "From Team vault". */
  title: string;
  items: Array<{ number: number; to: string; title: string }>;
};
/** A message is text and blocks of code in turn. */
export type Part = { text: string } | { language: string; code: string };

/** Deeper, bold in italics in bold … stays as it is written. */
const DEEPEST = 5;

const WORD = String.raw`[\p{L}\p{N}_]`;
const LINK = String.raw`https?:\/\/(?:[^\s<>()]|\([^\s<>()]*\))*(?:[^\s<>().,;:!?"'”’»]|\([^\s<>()]*\))`;
/** What the server names a link of its own; a \] in it doesn't end it. */
const NAME = String.raw`(?:\\[^\n]|[^[\]\\\n]|\[[^[\]\n]*\])+`;
const ID = String.raw`[\w.:~%-]+`;
const DOCUMENT = String.raw`drive=${ID}&document=${ID}(?:&kind=[\w.:~%/-]+)?`;
const HERE = String.raw`\?(?:(?:channel|dm)=${ID}&message=${ID}|${DOCUMENT}|time=${ID}(?:&zone=${ID})?(?:&show=(?:day|time))?|ask=${ID}&message=${ID}|(?:task|job|change)=${ID})`;
/** What stands at a place in a line. Of two that begin there, the first counts. */
const INLINE = new RegExp(
  [
    // ¯\_(ツ)_/¯ and paths of Windows, whose \ and _ mean themselves.
    String.raw`(?<plain>¯\\_\(ツ\)_\/¯|(?<!${WORD})(?:[A-Za-z]:\\|\\\\[\w.$-]+\\)\S*)`,
    "(?<!`)(?<ticks>``?)(?!`)(?<code>[^\\n]*?[^`\\n])\\k<ticks>(?!`)",
    String.raw`\\(?<mark>[*_~${"`"}[\]<>#|])`,
    String.raw`\*\*\*(?<bi>[^\s*](?:[^*\n]*[^\s*])?)\*\*\*`,
    // No blank just inside the marks: "a ** b ** c", "*.ts and *.js".
    String.raw`\*\*(?!\s)(?<b>(?:[^*\n]|\*(?!\*)[^*\n]+\*)+)(?<!\s)\*\*`,
    // Not __init__.py or __init__().
    String.raw`(?<!${WORD})__(?<b2>[^\s_](?:[^\n]*?[^\s_])?)__(?!${WORD}|\(|\.\w)`,
    String.raw`\*(?<i>[^*\s](?:[^*\n]|\*\*(?!\*)[^*\n]+\*\*)*)(?<!\s)\*`,
    // Not in snake_case, nor in a path.
    String.raw`(?<![\p{L}\p{N}_\\/])_(?<i2>[^\s_](?:(?:[^_\n]|(?<=[\p{L}\p{N}])_(?=[\p{L}\p{N}]))*[^\s_])?)_(?![\p{L}\p{N}_/])`,
    String.raw`~~(?<s>[^~\n]+)~~`,
    // [its name](https://…), and a picture, which is only named. A \] in the
    // name doesn't end it.
    String.raw`!?\[(?<label>(?:\\[^\n]|[^[\]\\\n]|\[[^[\]\n]*\])*)\]\((?:<(?<to1>https?:\/\/[^\s<>]+)>|(?<to2>(?:https?:\/\/|mailto:)(?:[^\s<>()]|\([^\s<>()]*\))+))(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'))?\)`,
    // [Tom, Tuesday](<?channel=…&message=…>): a message of this chat, or with
    // `dm` of a conversation, as the server writes it for bots, or a document
    // of an app that one has read.
    // No other address without a site is a link.
    String.raw`\[(?<label2>${NAME})\]\(<(?<here>${HERE})>\)`,
    String.raw`<(?<quiet>https?:\/\/[^\s<>]+)>`,
    `(?<link>${LINK})`,
    // Not in ann@example.com, nor a package: @powerhousedao/issueyard.
    String.raw`(?<mention>(?<!${WORD})(?!@[a-z0-9][a-z0-9._-]*\/[a-z0-9])@[\p{L}\p{N}_.-]*[\p{L}\p{N}_-])`,
  ].join("|"),
  "gu",
);
/** Without one of these, a line is only words. */
const MARKS = /[`*_~[\\<@¯]|https?:/;

/** An address in a link's name, which had better be the one it leads to. */
const CLAIM =
  /^\s*(?:https?:\/\/|(?=www\.)|(?=(?:[\w-]+\.)+(?:com|org|net|io|xyz|app|dev|co|gov|edu|info|finance|eu)(?:[/:?#]|\s*$)))((?:[\w-]+\.)+[a-z]{2,})/i;

export function claimsAnother(label: string, to: string): boolean {
  const [, host] = CLAIM.exec(label) ?? [];
  if (!host) return false;
  try {
    const real = new URL(to).hostname.toLowerCase();
    const said = host.toLowerCase().replace(/^www\./, "");
    return real !== said && !real.endsWith(`.${said}`);
  } catch {
    return true;
  }
}

/** What a line, or several, are made of. */
export function piecesOf(text: string, depth = 0): Piece[] {
  if (depth > DEEPEST || !MARKS.test(text)) return text ? [text] : [];
  const pieces: Piece[] = [];
  const add = (piece: Piece) => {
    const last = pieces.length - 1;
    if (typeof piece !== "string") pieces.push(piece);
    else if (typeof pieces[last] === "string") pieces[last] += piece;
    else if (piece) pieces.push(piece);
  };
  const inside = (words: string) => piecesOf(words, depth + 1);
  let last = 0;
  for (const match of text.matchAll(INLINE)) {
    add(text.slice(last, match.index));
    const [whole] = match;
    last = match.index + whole.length;
    const at = match.groups ?? {};
    const to = at.to1 ?? at.to2 ?? at.here;
    const label = at.label ?? at.label2;
    const bold = at.b ?? at.b2;
    const italic = at.i ?? at.i2;
    const name = to ? withoutLinks(inside(label)) : [];
    if (at.code !== undefined)
      add({
        is: "code",
        // `` `a` `` has blanks only to keep its own marks apart.
        text:
          at.ticks.length > 1 ? at.code.replace(/^ (.*\S.*) $/, "$1") : at.code,
      });
    else if (at.mark) add(at.mark);
    else if (at.bi) add({ is: "b", in: [{ is: "i", in: inside(at.bi) }] });
    else if (bold) add({ is: "b", in: inside(bold) });
    else if (italic) add({ is: "i", in: inside(italic) });
    else if (at.s) add({ is: "s", in: inside(at.s) });
    else if (to && !at.here && claimsAnother(wordsOf(name), to)) {
      // As it is written, so that everyone sees where it leads.
      const start = whole.indexOf(to, whole.indexOf("[") + label.length + 3);
      add(whole.slice(0, start));
      add({ is: "link", to, ...(!at.to2 && { quiet: true }) });
      add(whole.slice(start + to.length));
    } else if (to)
      add({
        is: "link",
        to,
        ...(label.trim() && { in: name }),
        ...(!at.to2 && { quiet: true }),
      });
    else if (at.quiet) add({ is: "link", to: at.quiet, quiet: true });
    else if (at.link) add({ is: "link", to: at.link });
    else if (at.mention) add({ is: "mention", text: at.mention });
    else add(whole);
  }
  add(text.slice(last));
  return pieces;
}

/** A link's name has no links of its own. */
const withoutLinks = (pieces: Piece[]): Piece[] =>
  pieces.flatMap((piece): Piece[] => {
    if (typeof piece === "string" || piece.is === "code") return [piece];
    if (piece.is === "link") return piece.in ?? [piece.to];
    if (piece.is === "mention") return [piece.text];
    return [{ ...piece, in: withoutLinks(piece.in) }];
  });

const HEADING = /^[ \t]{0,3}(#{1,6})[ \t]+(\S.*?)(?:[ \t]+#+)?[ \t]*$/;
const ITEM = /^([ \t]*)(?:[-*]|(\d{1,9})[.)])[ \t]+(\S.*)$/;
/** Takes every line that begins a quote, also one with a \r or U+2028 in it. */
const QUOTE = /^[ \t]{0,3}>(?:[ \t](.*)|(>.*)|)$/s;
const RULE = /^[ \t]{0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const UNDER_HEAD =
  /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
/** A line that may begin one of them. Most messages have none. */
const MAY_BEGIN = /^[ \t]*(?:[-#*_>\\]|\d{1,9}\\?[.)])|\|/m;

const isBlank = (line: string) => line.trim() === "";
const widthOf = (blanks: string) => blanks.replace(/\t/g, "    ").length;
/** Marks that only a line's beginning can have, and that mean themselves. */
const unmarked = (line: string) =>
  line.replace(/^([ \t]*(?:\d{1,9})?)\\([-+.)]|#(?=[# \t]))/, "$1$2");

/** The cells of a line of a table. A | in one of them is written \|. */
const cellsOf = (line: string): string[] =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/(?<!\\)\|$/, "")
    .split(/(?<!\\)\|/)
    .map((cell) =>
      cell
        .trim()
        .replace(/\\\|/g, "|")
        .replace(/<br\s*\/?>/gi, "\n"),
    );

function tableAt(lines: string[], from: number) {
  const under = lines[from + 1];
  if (!lines[from].includes("|") || !under?.includes("-")) return null;
  if (!under.includes("|") || !UNDER_HEAD.test(under)) return null;
  const head = cellsOf(lines[from]);
  const align = cellsOf(under).map((cell): Align => {
    const [left, right] = [cell.startsWith(":"), cell.endsWith(":")];
    return left && right ? "center" : right ? "right" : left ? "left" : null;
  });
  if (head.length !== align.length) return null;
  const rows: string[][] = [];
  let next = from + 2;
  for (; next < lines.length && lines[next].includes("|"); next++)
    rows.push(cellsOf(lines[next]).slice(0, head.length));
  return { block: { is: "table", align, head, rows } as Block, next };
}

function listAt(lines: string[], from: number) {
  type Line = {
    indent: number;
    written: number | null;
    /** A blank line stands before it. */
    apart: boolean;
    lines: string[];
  };
  const found: Line[] = [];
  let blank = false;
  let next = from;
  let end = from;
  for (; next < lines.length; next++) {
    const line = lines[next];
    const item = RULE.test(line) ? null : ITEM.exec(line);
    const indent = widthOf(/^[ \t]*/.exec(line)?.[0] ?? "");
    const last = found.at(-1);
    if (isBlank(line)) {
      blank = true;
      continue;
    }
    if (item) {
      const written = item[2] === undefined ? null : Number(item[2]);
      found.push({ indent, written, apart: blank, lines: [item[3]] });
    } else if (last && indent >= last.indent + 2) {
      // It goes on under its item.
      if (blank) last.lines.push("");
      last.lines.push(line.trim());
    } else break;
    blank = false;
    end = next + 1;
  }

  let at = 0;
  const nested = (outer: number, depth: number): Block[] => {
    const lists: List[] = [];
    let own = 0;
    let before: number | null = null;
    while (at < found.length && found[at].indent >= outer + 2) {
      const { indent, written, apart, lines: words } = found[at];
      let list = lists.at(-1);
      if (list && indent >= own + 2 && depth < DEEPEST) {
        list.items[list.items.length - 1].in.push(...nested(own, depth + 1));
        continue;
      }
      const ordered = written !== null;
      if (list?.ordered !== ordered) {
        list = { is: "list", ordered, loose: false, items: [] };
        lists.push(list);
        before = null;
      } else if (apart) list.loose = true;
      const [, box, task] = /^\[([ xX])\][ \t]+(\S.*)$/.exec(words[0]) ?? [];
      const shown = list.items.at(-1)?.number ?? 0;
      list.items.push({
        // 1. 1. 1. counts, as in all Markdown; anything else is meant.
        number: ordered && written === before ? shown + 1 : written,
        done: box === undefined ? null : box !== " ",
        text: [task ?? words[0], ...words.slice(1)].join("\n"),
        in: [],
      });
      before = written;
      own = indent;
      at++;
    }
    return lists;
  };
  return { blocks: nested(-2, 0), next: end };
}

/** The server's own lines: these have links that nothing else has. */
const OFFER = new RegExp(
  String.raw`^[ \t]*\[(${NAME})\]\(<(\?ask=${ID}&message=${ID})>\)[ \t]*$`,
);
const PROPOSAL = new RegExp(
  String.raw`^[ \t]*\[(${NAME})\]\(<(\?(?:job|change)=${ID})>\)[ \t]*$`,
);
const SOURCE = new RegExp(String.raw`^\[(${NAME})\]\(<(\?${DOCUMENT})>\)$`);
const SOURCES_TITLE = /^[ \t]*\*\*(\S.*)\*\*[ \t]*$/;

/** The documents of a list in which everything is one; null for any other. */
function sourcesOf(block: Block | undefined): Sources["items"] | null {
  if (block?.is !== "list" || !block.ordered) return null;
  const items = block.items.map(({ number, text, in: inside }) => {
    const [, title, to] = SOURCE.exec(text.trim()) ?? [];
    return to && number !== null && inside.length === 0
      ? { number, to, title: said(title) }
      : null;
  });
  return items.every((item) => item !== null) ? items : null;
}

/** Finds where an answer comes from, and what else the server put under it. */
function withSources(blocks: Block[]): Block[] {
  const found: Block[] = [];
  const words = (lines: string[]) => {
    const text = lines.join("\n").replace(/^(?:[ \t]*\n)+|\s+$/g, "");
    if (text) found.push({ is: "text", text });
  };
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    if (block.is !== "text") {
      found.push(block);
      continue;
    }
    const lines = block.text.split("\n");
    const items = sourcesOf(blocks[i + 1]);
    const title = items && SOURCES_TITLE.exec(lines.at(-1) ?? "")?.[1];
    if (title) lines.pop();
    let from = 0;
    for (const [at, line] of lines.entries()) {
      const [, label, to] = OFFER.exec(line) ?? PROPOSAL.exec(line) ?? [];
      if (!to) continue;
      words(lines.slice(from, at));
      const is = to.startsWith("?job=")
        ? "job"
        : to.startsWith("?change=")
          ? "change"
          : "offer";
      found.push({ is, to, label: said(label) });
      from = at + 1;
    }
    words(lines.slice(from));
    if (!title) continue;
    found.push({ is: "sources", title: said(title), items });
    i++;
  }
  return found;
}

/** What a text is made of. One without any Markdown is itself, untouched. */
export function blocksOf(text: string): Block[] {
  const blocks = blocksIn(text, 0);
  return /\]\(<\?(?:drive|ask|job|change)=/.test(text)
    ? withSources(blocks)
    : blocks;
}

function blocksIn(text: string, depth: number): Block[] {
  const same: Block[] = [{ is: "text", text }];
  if (depth > DEEPEST || !MAY_BEGIN.test(text)) return same;
  const lines = text.split(/\r?\n/);
  const alone = lines.filter((line) => !isBlank(line)).length < 2;
  const blocks: Block[] = [];
  let plain: string[] = [];
  const flush = () => {
    while (plain.length > 0 && isBlank(plain[0])) plain.shift();
    while (plain.length > 0 && isBlank(plain[plain.length - 1])) plain.pop();
    if (plain.length > 0) blocks.push({ is: "text", text: plain.join("\n") });
    plain = [];
  };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const heading = HEADING.exec(line);
    const table = tableAt(lines, i);
    if (heading) {
      flush();
      const [, { length: level }, words] = heading;
      blocks.push({ is: "heading", level, text: words });
      i++;
    } else if (!alone && RULE.test(line)) {
      flush();
      blocks.push({ is: "line" });
      i++;
    } else if (table) {
      flush();
      blocks.push(table.block);
      i = table.next;
    } else if (!RULE.test(line) && ITEM.test(line)) {
      flush();
      const list = listAt(lines, i);
      blocks.push(...list.blocks);
      i = list.next;
    } else if (/^[ \t]{0,3}>+[ \t]+\S/.test(line)) {
      flush();
      const inside: string[] = [];
      for (; i < lines.length; i++) {
        const quote = QUOTE.exec(lines[i]);
        if (!quote) break;
        inside.push(quote[1] ?? quote[2] ?? "");
      }
      blocks.push({ is: "quote", in: blocksIn(inside.join("\n"), depth + 1) });
    } else {
      plain.push(unmarked(line));
      i++;
    }
  }
  const { length } = blocks;
  flush();
  // Nothing of it was Markdown, but for a mark that means itself.
  if (length === 0)
    return [{ is: "text", text: text.replace(/^.*/gm, unmarked) }];
  return blocks;
}

/** The word after ``` names the language, if nothing else is on that line. */
const LANGUAGE = /^([\w-]*|[a-z][\w+#.-]*)[ \t]*\r?\n/i;

/** What is between two ```: the language as it was written, and the code. */
export function blockIn(part: string): { language: string; code: string } {
  const [line, language = ""] = LANGUAGE.exec(part) ?? [""];
  return {
    language: language.toLowerCase(),
    code: part.slice(line.length).replace(/\n$/, ""),
  };
}

/** A message that is a web page from its first letter to its last. */
export const isWholePage = (text: string): boolean =>
  /^\s*<(?:!doctype\s+html|html)\b[^]*<\/html>\s*$/i.test(text);

/** The text and the blocks of code of a message, in turn. */
export function partsOf(content: string): Part[] {
  const parts: Part[] = [];
  let indent = "";
  for (const [index, part] of content.split("```").entries()) {
    if (index % 2 === 1) {
      const { code, language } = blockIn(part);
      // In a list, the whole block stands further in.
      const less = indent && new RegExp(`^[ \\t]{1,${indent.length}}`, "gm");
      parts.push({
        language,
        code: less ? code.replace(less, "").replace(/\n[ \t]*$/, "") : code,
      });
      continue;
    }
    [, indent = ""] = /(?:^|\n)([ \t]+)$/.exec(part) ?? [];
    // The line that ``` ends isn't an empty one of the text after it.
    const text = index > 0 ? part.replace(/^[ \t]*\r?\n/, "") : part;
    if (text) parts.push({ text });
  }
  return parts;
}

/** The card of a bot's longer work, and what is said of its end after it. */
export type TaskCard = { taskId: string; title: string; ending: string };
const TASK_CARD = new RegExp(
  String.raw`^\s*\[(${NAME})\]\(<\?task=(${ID})>\)([^\n]*)$`,
);
/** Null for a message that is anything else. */
export function taskCardIn(content: string): TaskCard | null {
  if (!content.includes("](<?task=")) return null;
  const [, title, taskId, after] = TASK_CARD.exec(content.trimEnd()) ?? [];
  if (!taskId) return null;
  return {
    taskId,
    title: said(title),
    ending: said(after.replace(/^[\s·]+/, "")).trim(),
  };
}

const SIGNS: Record<string, string> = {
  ...{ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " },
  ...{ ndash: "–", mdash: "—", hellip: "…", middot: "·", bull: "•" },
  ...{ lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", laquo: "«", raquo: "»" },
  ...{ bdquo: "„", sbquo: "‚", iexcl: "¡", iquest: "¿", shy: "" },
  ...{ copy: "©", reg: "®", trade: "™", euro: "€", pound: "£", times: "×" },
  ...{ deg: "°", sect: "§", szlig: "ß", oslash: "ø", Oslash: "Ø" },
  ...{ aelig: "æ", AElig: "Æ", oelig: "œ", OElig: "Œ" },
  ...{ lsaquo: "‹", rsaquo: "›", larr: "←", rarr: "→", uarr: "↑", darr: "↓" },
  ...{ minus: "−", plusmn: "±", divide: "÷", ne: "≠", le: "≤", ge: "≥" },
  ...{ frac14: "¼", frac12: "½", frac34: "¾", sup2: "²", sup3: "³" },
  ...{ yen: "¥", cent: "¢", para: "¶", hearts: "♥", infin: "∞", micro: "µ" },
};
/** What stands on or under a letter, as in &uuml; and &ccedil;. */
const ACCENTS: Record<string, string> = {
  ...{ grave: "\u0300", acute: "\u0301", circ: "\u0302", tilde: "\u0303" },
  ...{ uml: "\u0308", ring: "\u030a", caron: "\u030c", cedil: "\u0327" },
};
const signNamed = (name: string): string | undefined => {
  if (Object.hasOwn(SIGNS, name)) return SIGNS[name];
  const accent = name.slice(1);
  if (!Object.hasOwn(ACCENTS, accent)) return undefined;
  const letter = (name[0] + ACCENTS[accent]).normalize("NFC");
  return letter.length === 1 ? letter : undefined;
};
/** Its own, as the reader of files in the worker shares nothing with the chat. */
const withSigns = (text: string): string =>
  text.replace(
    /&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]\w{1,31}));/gi,
    (_, decimal?: string, hex?: string, name?: string) => {
      // One that isn't listed is a blank rather than its code.
      if (name) return signNamed(name) ?? " ";
      const code = decimal ? Number(decimal) : Number.parseInt(hex ?? "", 16);
      return code <= 0x10ffff ? String.fromCodePoint(code) : " ";
    },
  );

/** What a page calls itself. */
export function titleOf(html: string): string {
  const title = /<title[^>]*>([^<]{1,300})/i.exec(html)?.[1] ?? "";
  return withSigns(title)
    .replace(/[\p{C}\s]+/gu, " ")
    .trim();
}

/** Every text in these blocks, one after the other. */
export const textsOf = (blocks: Block[]): string[] =>
  blocks.flatMap((block): string[] => {
    switch (block.is) {
      case "text":
      case "heading":
        return [block.text];
      case "list":
        return block.items.flatMap((item) => [item.text, ...textsOf(item.in)]);
      case "quote":
        return textsOf(block.in);
      case "table":
        return [...block.head, ...block.rows.flat()];
      case "line":
      // Names of documents, which lead nowhere but to them.
      case "sources":
      case "offer":
      case "job":
      case "change":
        return [];
    }
  });

const mentionsAmong = (pieces: Piece[]): string[] =>
  pieces.flatMap((piece) => {
    if (typeof piece === "string" || piece.is === "code") return [];
    if (piece.is === "mention") return [piece.text.slice(1)];
    return mentionsAmong(piece.in ?? []);
  });

/** Who a message mentions: not what an address or a piece of code has after an @. */
export function mentionsIn(content: string): string[] {
  if (!content.includes("@") || isWholePage(content)) return [];
  return partsOf(content).flatMap((part) =>
    "text" in part ? mentionsAmong(piecesOf(part.text)) : [],
  );
}

/** What a link says. A number that names a source stays one: [1]. */
function linkWords(link: Extract<Piece, { is: "link" }>): string {
  if (link.to.startsWith("?ask=")) return "";
  const words = link.in ? wordsOf(link.in) : link.to;
  return link.to.startsWith("?drive=") && /^\d+$/.test(words)
    ? `[${words}]`
    : words;
}

/** What pieces say, without how they look. */
export const wordsOf = (pieces: Piece[]): string =>
  pieces
    .map((piece) => {
      if (typeof piece === "string") return piece;
      if (piece.is === "code" || piece.is === "mention") return piece.text;
      if (piece.is === "link") return linkWords(piece);
      return wordsOf(piece.in);
    })
    .join("");
const said = (text: string) => wordsOf(piecesOf(text));

function linesOf(blocks: Block[]): string[] {
  return blocks.flatMap((block): string[] => {
    switch (block.is) {
      case "text":
      case "heading":
        return [said(block.text)];
      case "list":
        return block.items.flatMap(({ number, done, text, in: inside }) => [
          `${number === null ? (done === null ? "•" : done ? "☑" : "☐") : `${number}.`} ${said(text)}`,
          ...linesOf(inside),
        ]);
      case "quote":
        return linesOf(block.in);
      case "table":
        return [block.head, ...block.rows].map((row) =>
          row.map(said).filter(Boolean).join(" · "),
        );
      case "line":
      // The numbers in the text are enough where there is only a line of it.
      case "sources":
      case "offer":
        return [];
      case "job":
      case "change":
        return [block.label];
    }
  });
}

/** A message in words alone, for a notification, a quote, or a search result. */
export function plainText(content: string): string {
  const card = webhookCardIn(content);
  if (card) return cardWords(card.line);
  content = momentsAsWords(content);
  if (isWholePage(content)) return titleOf(content) || "A web page";
  if (!MARKS.test(content) && !MAY_BEGIN.test(content)) return content;
  return partsOf(content)
    .flatMap((part) =>
      "text" in part
        ? linesOf(blocksOf(part.text))
        : [
            (/^x?html?$/.test(part.language) && titleOf(part.code)) ||
              part.code,
          ],
    )
    .map((words) => words.replace(/^\n+|\n+$/g, ""))
    .filter(Boolean)
    .join("\n")
    .trim();
}

/**
 * A message as it is copied: its Markdown, but where the documents of an app
 * are named, only their numbers and names. The links to them are none outside
 * of this chat.
 */
export function forCopying(content: string): string {
  const detailed = withCardDetails(content);
  if (detailed !== content) return detailed;
  content = momentsAsWords(content);
  if (
    !/\]\(<\?(?:drive|ask|task|job|change)=/.test(content) ||
    isWholePage(content)
  )
    return content;
  return content
    .split("```")
    .map((part, i) => (i % 2 === 1 ? part : withoutSourceLinks(part)))
    .join("```")
    .trimEnd();
}

const SOURCE_LINK = new RegExp(
  String.raw`\[(${NAME})\]\(<\?(?:${DOCUMENT}|(?:task|job|change)=${ID})>\)`,
  "g",
);
const withoutSourceLinks = (text: string): string =>
  text
    .replace(new RegExp(OFFER.source + String.raw`\n?`, "gm"), "")
    .replace(SOURCE_LINK, (_, name: string) =>
      /^\d+$/.test(name) ? `[${name}]` : name,
    );
