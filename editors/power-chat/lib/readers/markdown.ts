/**
 * Markdown as a tree that the app draws. marked finds out what the marks
 * mean; the HTML it would make is never asked for. HTML that is written in
 * the Markdown gives its text, and a few plain things such as bold and links.
 */
import { Lexer, type Token, type Tokens } from "marked";
import type { Piece } from "./highlight.js";
import { ownPicture, safeLink } from "./links.js";
import { decodeEntities, piecesOf, type Tag } from "./tags.js";

export type Mark =
  | "b"
  | "i"
  | "s"
  | "code"
  | "kbd"
  | "sub"
  | "sup"
  | "u"
  | "mark";
export type Inline =
  | string
  | { is: Mark; in: Inline[] }
  /** A web page, or a heading of this text as `#its-name`. */
  | { is: "link"; to: string; in: Inline[] }
  /** Loads nothing: `own` is in the text itself, others are a link. */
  | { is: "picture"; name: string; to: string | null; own: string | null }
  | { is: "note"; label: string }
  | { is: "br" };

export type Tone = "note" | "tip" | "important" | "warning" | "caution";
export type Align = "left" | "center" | "right" | null;
export type Block =
  | { is: "heading"; level: number; in: Inline[]; id: string; align?: Align }
  | { is: "text"; in: Inline[]; align?: Align }
  | { is: "code"; language: string; pieces: Piece[] }
  | { is: "quote"; tone: Tone | null; in: Block[] }
  | { is: "list"; start: number | null; loose: boolean; items: Item[] }
  | {
      is: "table";
      align: Align[];
      head: Inline[][];
      rows: Inline[][][];
      /** There are more rows in the file. */
      more: boolean;
    }
  | { is: "notes"; notes: Array<{ label: string; in: Block[] }> }
  | { is: "line" };
/** `done` is null for one that isn't a task. */
export type Item = { done: boolean | null; in: Block[] };

export type Markdown = {
  is: "markdown";
  blocks: Block[];
  /** There is more in the file than this. */
  cut: boolean;
};

const MOST_ROWS = 1_000;
/** A page takes seconds to lay out many more. */
const MOST_CELLS = 12_000;
const MOST_COLUMNS = 60;
/**
 * Items of lists, bold words, line breaks: so many letters for each of what
 * blocks are made of, in one block, which is drawn at once, and in all.
 */
const LETTERS_FOR_ONE = { inBlock: 20, inAll: 8 };
/** marked gives every row all columns of its table, also those that aren't written: 70 KB can become 40 million cells. */
const MOST_FILLED = 200_000;
/** Quotes in lists in quotes. Deeper ones are only their text. */
const DEEPEST = 24;

/** The colours of code are loaded only where there is some. */
export type Colour = (text: string, language: string) => Piece[];

// ── footnotes, which marked leaves out ─────────────────────────────────────

type Footnote = Tokens.Generic & {
  type: "footnote";
  label: string;
  tokens: Token[];
};

/** One within another isn't meant, and a thousand of them would go too deep. */
let inFootnote = false;
/** What the footnotes of this text are called: marked reads all blocks before any line. */
let labels = new Set<string>();

const extensions = {
  renderers: {},
  childTokens: { footnote: ["tokens"] },
  startInline: [(text: string) => text.indexOf("[^")],
  startBlock: [
    // marked asks at every paragraph, which ends at an empty line: looking
    // through the rest of the file each time takes long in a long one.
    (text: string) => {
      const end = text.search(/\n[ \t]*\n/);
      const at = (end === -1 ? text : text.slice(0, end)).search(
        /\n {0,3}\[\^[^\]\s]+\]:/,
      );
      return at === -1 ? undefined : at + 1;
    },
  ],
  block: [
    function (this: { lexer: Lexer }, text: string) {
      const found =
        !inFootnote &&
        /^ {0,3}\[\^([^\]\s]{1,60})\]:[ \t]*([^\n]*(?:\n(?:[ \t]*\n)*(?! {0,3}\[\^[^\]\s]{1,60}\]:)(?: {2,}|\t)[^\n]+)*)(?:\n+|$)/.exec(
          text,
        );
      if (!found) return undefined;
      const [raw, label, content] = found;
      labels.add(label.toLowerCase());
      const tokens: Token[] = [];
      inFootnote = true;
      try {
        this.lexer.blockTokens(
          content.replace(/\n(?: {1,4}|\t)/g, "\n"),
          tokens,
        );
      } finally {
        inFootnote = false;
      }
      return { type: "footnote", raw, label, tokens };
    },
  ],
  inline: [
    (text: string) => {
      const found = /^\[\^([^\]\s]{1,60})\]/.exec(text);
      if (!found || !labels.has(found[1].toLowerCase())) return undefined;
      return { type: "footnoteMark", raw: found[0], label: found[1] };
    },
  ],
};

// ── inline ─────────────────────────────────────────────────────────────────

const MARKS: Record<string, Mark> = {
  ...{ b: "b", strong: "b", i: "i", em: "i", cite: "i", var: "i", dfn: "i" },
  ...{ s: "s", del: "s", strike: "s", u: "u", ins: "u", mark: "mark" },
  ...{ code: "code", samp: "code", tt: "code", kbd: "kbd" },
  ...{ sub: "sub", sup: "sup" },
};

const fileIn = (link: string): string =>
  link.startsWith("data:")
    ? ""
    : (link.split(/[?#]/)[0].split("/").findLast(Boolean) ?? "");

function picture(link: string, name: string): Inline {
  return {
    is: "picture",
    name: name.trim() || fileIn(link) || "Picture",
    to: safeLink(link),
    own: ownPicture(link),
  };
}

const BULLET = "•\u00a0";

/** Puts a line of text together, from Markdown's pieces and HTML's tags. */
class Line {
  readonly whole: Inline[] = [];
  private open: Array<{ tag: string; into: Inline[] }> = [];
  private hasWords = false;
  private afterBullet = false;
  private ended = false;

  private get into(): Inline[] {
    return this.open.at(-1)?.into ?? this.whole;
  }
  /** What comes next stands below the words before it. Those of an item stay beside its bullet. */
  end(isItem: boolean) {
    this.ended ||= this.hasWords && (isItem || !this.afterBullet);
  }
  add(piece: Inline) {
    const blank =
      typeof piece === "string" ? piece.trim() === "" : piece.is === "br";
    if (this.ended) {
      if (blank) return;
      this.ended = false;
      this.into.push({ is: "br" });
    }
    if (!blank && (typeof piece === "string" || piece.is === "picture")) {
      this.hasWords = true;
      this.afterBullet = piece === BULLET;
    }
    const last = this.into.length - 1;
    const before = this.into[last];
    if (typeof piece === "string" && typeof before === "string")
      this.into[last] = before + piece;
    else if (piece !== "") this.into.push(piece);
  }
  /** Whether the tag is one that means something within a line. */
  take({ tag, end, attributes }: Tag): boolean {
    if (tag === "br" || tag === "wbr") {
      if (tag === "br") this.add({ is: "br" });
      return true;
    }
    if (tag === "img") {
      this.add(picture(attributes.src ?? "", attributes.alt ?? ""));
      return true;
    }
    if (tag === "input" && attributes.type === "checkbox") {
      this.add("checked" in attributes ? "☑ " : "☐ ");
      return true;
    }
    const mark = Object.hasOwn(MARKS, tag) ? MARKS[tag] : null;
    if (!mark && tag !== "a") return false;
    if (end) {
      const at = this.open.findLastIndex((each) => each.tag === tag);
      if (at !== -1) this.open.length = at;
      return true;
    }
    if (this.open.length >= DEEPEST) return true;
    const into: Inline[] = [];
    const to = mark ? null : safeLink(attributes.href);
    if (mark) this.add({ is: mark, in: into });
    else if (to) this.add({ is: "link", to, in: into });
    else return true;
    this.open.push({ tag, into });
    return true;
  }
}

/** Without links in links, and without anything that is empty. */
function clean(line: Inline[], inLink = false): Inline[] {
  return line.flatMap((piece): Inline[] => {
    if (typeof piece === "string" || piece.is === "br" || piece.is === "note")
      return [piece];
    if (piece.is === "picture")
      return inLink && !piece.own ? [piece.name] : [piece];
    const within = clean(piece.in, inLink || piece.is === "link");
    if (within.length === 0) return [];
    return piece.is === "link" && inLink ? within : [{ ...piece, in: within }];
  });
}

function lineOf(tokens: Token[] | undefined, depth = 0): Inline[] {
  const line = new Line();
  const within = (token: { tokens?: Token[]; text?: string }): Inline[] =>
    token.tokens && depth < DEEPEST
      ? lineOf(token.tokens, depth + 1)
      : [decodeEntities(token.text ?? "")];
  for (const each of tokens ?? []) {
    const token = each as Tokens.Generic & { text: string };
    switch (token.type) {
      case "strong":
        line.add({ is: "b", in: within(token) });
        break;
      case "em":
        line.add({ is: "i", in: within(token) });
        break;
      case "del":
        line.add({ is: "s", in: within(token) });
        break;
      case "codespan":
        line.add({ is: "code", in: [token.text] });
        break;
      case "br":
        line.add({ is: "br" });
        break;
      case "link": {
        const { href, autolink } = each as Tokens.Link;
        const to = safeLink(autolink ? href : decodeEntities(href));
        const text = autolink ? [token.text] : within(token);
        if (to) line.add({ is: "link", to, in: text });
        else for (const piece of text) line.add(piece);
        break;
      }
      case "image":
        line.add(
          picture(
            decodeEntities(token.href as string),
            decodeEntities(token.text),
          ),
        );
        break;
      case "html":
        for (const piece of piecesOf(token.raw)) {
          if (typeof piece === "string") line.add(piece);
          else line.take(piece);
        }
        break;
      case "footnoteMark":
        line.add({ is: "note", label: String(token.label) });
        break;
      case "checkbox":
        break;
      case "text":
        if (token.tokens) for (const piece of within(token)) line.add(piece);
        else line.add(decodeEntities(token.text));
        break;
      default:
        line.add(token.text ?? token.raw);
    }
  }
  return clean(line.whole);
}

/** The words of a line, without what they look like. */
export function wordsOf(line: Inline[]): string {
  return line
    .map((piece) => {
      if (typeof piece === "string") return piece;
      if (piece.is === "br") return " ";
      if (piece.is === "picture") return piece.name;
      return piece.is === "note" ? "" : wordsOf(piece.in);
    })
    .join("");
}

/** Spaces between tags aren't part of a line. */
function trimmed(line: Inline[]): Inline[] {
  const [first] = line;
  if (typeof first === "string") line[0] = first.trimStart();
  const last = line.at(-1);
  if (typeof last === "string") line[line.length - 1] = last.trimEnd();
  return line.filter((piece) => piece !== "");
}

const isBlank = (line: Inline[]): boolean =>
  line.every((piece) =>
    typeof piece === "string"
      ? piece.trim() === ""
      : piece.is === "br" || ("in" in piece && isBlank(piece.in)),
  );

// ── blocks ─────────────────────────────────────────────────────────────────

const alignOf = (value: string | undefined): Align =>
  value === "center" || value === "right" ? value : null;

/** What ends a cell of a table in HTML, and what only begins a line in one. */
const OF_TABLE = /^(?:table|caption|colgroup|col|thead|tbody|tfoot|tr|td|th)$/;
const OF_LINES =
  /^(?:p|div|center|h[1-6]|[uod]l|li|d[td]|pre|hr|blockquote|details|summary|section|article|header|footer|figure|figcaption|address|aside|main|nav|search|hgroup|form|fieldset|legend|dialog|menu)$/;

/** `[!NOTE]` at the start of a quote, as on GitHub. */
const TONE = /^\[!(note|tip|important|warning|caution)\][ \t]*(?:\n|$)/i;

class Reader {
  private readonly names = new Map<string, number>();
  private readonly notes: Array<{ label: string; in: Block[] }> = [];

  constructor(
    private readonly colour: Colour,
    /** Of one table. */
    private readonly mostCells: number,
  ) {}

  private mostRows(columns: number): number {
    return Math.min(
      MOST_ROWS,
      Math.ceil(this.mostCells / Math.min(MOST_COLUMNS, columns || 1)),
    );
  }

  /** How GitHub names a heading, for links to it. */
  private nameOf(line: Inline[]): string {
    const name = wordsOf(line)
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, "")
      .replace(/\s/g, "-");
    const before = this.names.get(name) ?? 0;
    this.names.set(name, before + 1);
    return before ? `${name}-${before}` : name;
  }

  private heading(level: number, line: Inline[], align?: Align): Block {
    return { is: "heading", level, in: line, id: this.nameOf(line), align };
  }

  private code(text: string, language: string): Block {
    return { is: "code", language, pieces: this.colour(text, language) };
  }

  /** A block of HTML as headings, texts and tables. */
  private html(html: string): Block[] {
    const blocks: Block[] = [];
    let line = new Line();
    let level = 0;
    const aligns: Align[] = [];
    let bold = false;
    let row: Inline[][] | null = null;
    let table: Extract<Block, { is: "table" }> | null = null;
    let code: string | null = null;
    const finish = () => {
      const inside = trimmed(clean(line.whole));
      line = new Line();
      if (isBlank(inside)) return;
      const align = aligns.at(-1) ?? undefined;
      if (row) {
        if (row.length < MOST_COLUMNS) row.push(inside);
      } else if (level) blocks.push(this.heading(level, inside, align));
      else
        blocks.push({
          is: "text",
          in: bold ? [{ is: "b", in: inside }] : inside,
          align,
        });
    };
    const endRow = () => {
      if (table && row && row.length > 0) {
        if (table.head.length === 0 && table.rows.length === 0)
          table.head = row;
        else if (table.rows.length < this.mostRows(row.length))
          table.rows.push(row);
        else table.more = true;
      }
      row = null;
    };
    const endTable = () => {
      endRow();
      if (table && (table.head.length > 0 || table.rows.length > 0))
        blocks.push(table);
      table = null;
    };
    const endCode = () => {
      const text = (code ?? "").replace(/^\n|\n$/g, "");
      code = null;
      if (!row) {
        blocks.push(this.code(text, ""));
        return;
      }
      const mark = { tag: "code", attributes: {} };
      line.take({ ...mark, end: false });
      line.add(text);
      line.take({ ...mark, end: true });
      line.end(false);
    };
    for (const piece of piecesOf(html)) {
      if (code !== null) {
        if (typeof piece === "string") code += piece;
        else if (piece.tag === "pre" && piece.end) endCode();
        continue;
      }
      if (typeof piece === "string") {
        line.add(piece.replace(/\s+/g, " "));
        continue;
      }
      if (line.take(piece)) continue;
      const { tag, end, attributes } = piece;
      const cell = tag === "td" || tag === "th";
      if (row && !OF_TABLE.test(tag)) {
        if (OF_LINES.test(tag)) line.end(tag === "li");
      } else if (row && cell && end && isBlank(line.whole)) {
        if (row.length < MOST_COLUMNS) row.push([]);
      } else finish();
      if (tag === "pre" && !end) code = "";
      else if (/^h[1-6]$/.test(tag)) level = end ? 0 : Number(tag[1]);
      else if (tag === "summary") bold = !end;
      else if (tag === "hr") blocks.push({ is: "line" });
      else if (tag === "li" && !end) line.add(BULLET);
      else if (tag === "table") {
        endTable();
        if (!end)
          table = { is: "table", align: [], head: [], rows: [], more: false };
      } else if (tag === "tr" && table) {
        endRow();
        if (!end) row = [];
      }
      if (/^(p|div|center|h[1-6])$/.test(tag)) {
        if (end) aligns.pop();
        else
          aligns.push(
            tag === "center"
              ? "center"
              : (alignOf(attributes.align) ?? aligns.at(-1) ?? null),
          );
      }
    }
    if (code) endCode();
    finish();
    // As browsers do, where a table is never closed.
    endTable();
    return blocks;
  }

  private quote(token: Tokens.Blockquote, depth: number): Block {
    const [first] = token.tokens;
    const found =
      first?.type === "paragraph"
        ? TONE.exec((first as Tokens.Paragraph).text)
        : null;
    const inside = this.blocks(token.tokens, depth + 1);
    if (!found) return { is: "quote", tone: null, in: inside };
    // The mark itself isn't shown, and nothing else may be in its line.
    const [head] = inside;
    if (head?.is === "text") {
      const words = head.in[0];
      if (typeof words === "string")
        head.in[0] = words.replace(TONE, "").replace(/^\[![a-z]+\]\s*/i, "");
      // Two spaces after the mark make a line break of their own.
      const next = head.in[1];
      if (head.in[0] === "" && typeof next === "object" && next.is === "br")
        head.in.splice(0, 2);
      if (isBlank(head.in)) inside.shift();
    }
    return { is: "quote", tone: found[1].toLowerCase() as Tone, in: inside };
  }

  private block(token: Token, depth: number): Block[] {
    switch (token.type) {
      case "heading":
        return [
          this.heading((token as Tokens.Heading).depth, lineOf(token.tokens)),
        ];
      case "paragraph":
      case "text": {
        const line = lineOf(token.tokens ?? [token]);
        return isBlank(line) ? [] : [{ is: "text", in: line }];
      }
      case "code": {
        const { text, lang } = token as Tokens.Code;
        return [this.code(text, /^[\w+#.-]+/.exec(lang ?? "")?.[0] ?? "")];
      }
      case "blockquote":
        return [this.quote(token as Tokens.Blockquote, depth)];
      case "list": {
        const { items, start, loose, ordered } = token as Tokens.List;
        return [
          {
            is: "list",
            start: ordered ? Number(start || 0) : null,
            loose,
            items: items.map((item) => ({
              done: item.task ? !!item.checked : null,
              in: this.blocks(item.tokens, depth + 1),
            })),
          },
        ];
      }
      case "table": {
        const { align, header, rows } = token as Tokens.Table;
        const most = this.mostRows(header.length);
        const cells = (row: Tokens.TableCell[]) =>
          row.slice(0, MOST_COLUMNS).map((cell) => lineOf(cell.tokens));
        return [
          {
            is: "table",
            align: align.slice(0, MOST_COLUMNS),
            head: cells(header),
            rows: rows.slice(0, most).map(cells),
            more: rows.length > most,
          },
        ];
      }
      case "hr":
        return [{ is: "line" }];
      case "html":
        return this.html((token as Tokens.HTML).raw);
      case "footnote": {
        const { label, tokens } = token as Footnote;
        this.notes.push({ label, in: this.blocks(tokens, depth + 1) });
        return [];
      }
      default:
        return [];
    }
  }

  private blocks(tokens: Token[], depth: number): Block[] {
    if (depth > DEEPEST) {
      const text = tokens
        .map((token) => token.raw)
        .join("")
        .trim();
      return text ? [{ is: "text", in: [text] }] : [];
    }
    return tokens.flatMap((token) => this.block(token, depth));
  }

  read(tokens: Token[], most: number): { blocks: Block[]; cut: boolean } {
    const blocks: Block[] = [];
    let length = 0;
    let cut = false;
    for (const token of tokens) {
      if (length >= most) {
        cut = true;
        break;
      }
      length += token.raw.length;
      blocks.push(...this.block(token, 0));
    }
    if (this.notes.length > 0) blocks.push({ is: "notes", notes: this.notes });
    return { blocks, cut };
  }
}

/** How many cells marked would make of the tables in a text. */
function cellsFilled(text: string): number {
  let sum = 0;
  let columns = 0;
  for (const line of text.split("\n")) {
    if (line.trim() === "") columns = 0;
    sum += columns;
    // The line below the titles, also in a list or a quote.
    if (/^[\s>|:*+\d.)-]+$/.test(line) && line.includes("-"))
      columns = Math.max(columns, line.split("|").length - 1);
  }
  return sum;
}

/** Keeps so many pieces of a text and leaves out what comes after them. */
class Room {
  cut = false;
  private left = 0;
  constructor(
    private ofAll: number,
    private readonly ofOne: number,
  ) {}

  /** The blocks themselves don't count: they are drawn in portions. */
  all(blocks: Block[]): Block[] {
    const kept: Block[] = [];
    for (const block of blocks) {
      const given = Math.min(this.ofAll, this.ofOne);
      // Nor does the text of a plain one.
      this.left = given + 2;
      kept.push(...this.blocks([block]));
      this.ofAll -= Math.max(0, given - this.left);
      if (this.cut) break;
    }
    return kept;
  }

  private each<T>(all: T[], take: (one: T) => T): T[] {
    const kept: T[] = [];
    for (const one of all) {
      if (this.left <= 0) {
        this.cut = true;
        break;
      }
      this.left--;
      kept.push(take(one));
    }
    return kept;
  }
  private line(line: Inline[]): Inline[] {
    return this.each(line, (piece) =>
      typeof piece !== "string" && "in" in piece
        ? { ...piece, in: this.line(piece.in) }
        : piece,
    );
  }
  private blocks(blocks: Block[]): Block[] {
    return this.each(blocks, (block): Block => {
      switch (block.is) {
        case "heading":
        case "text":
          return { ...block, in: this.line(block.in) };
        case "quote":
          return { ...block, in: this.blocks(block.in) };
        case "code":
          return { ...block, pieces: this.each(block.pieces, (one) => one) };
        case "list": {
          const items = this.each(block.items, (item) => ({
            ...item,
            in: this.blocks(item.in),
          }));
          return { ...block, items };
        }
        case "notes": {
          const notes = this.each(block.notes, (note) => ({
            ...note,
            in: this.blocks(note.in),
          }));
          return { ...block, notes };
        }
        case "table": {
          // Of cells there is a limit already.
          const cells = (row: Inline[][]) =>
            row.map((cell) => {
              this.left++;
              return this.line(cell);
            });
          return {
            ...block,
            head: cells(block.head),
            rows: block.rows.map(cells),
          };
        }
        case "line":
          return block;
      }
    });
  }
}

/** Settings at the start of the file, as programs for notes and sites have them. */
const MATTER = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/;

/**
 * Reads Markdown; `most` is how many letters of it are enough. `notes` are
 * footnotes that are defined in a part of the file that isn't in `text`.
 */
export function readMarkdown(
  text: string,
  most: number,
  colour: Colour = (code) => [code],
  notes: Iterable<string> = [],
): Markdown {
  const blocks: Block[] = [];
  const matter = MATTER.exec(text);
  if (matter && /^[\w-]+:/m.test(matter[1]))
    blocks.push({
      is: "code",
      language: "yaml",
      pieces: colour(matter[1], "yaml"),
    });
  else if (matter) matter[0] = "";
  const body = text.slice(matter?.[0].length ?? 0);
  // As for quotes in quotes in quotes, which also end in this error.
  if (cellsFilled(body) > MOST_FILLED) throw new RangeError("Too many cells");
  labels = new Set(notes);
  const lexer = new Lexer({ gfm: true, extensions });
  // For the beginning of a text, tables are only begun as well.
  const cells = Math.min(MOST_CELLS, most / 20);
  const read = new Reader(colour, cells).read(lexer.lex(body), most);
  const room = new Room(
    most / LETTERS_FOR_ONE.inAll,
    most / LETTERS_FOR_ONE.inBlock,
  );
  const kept = room.all([...blocks, ...read.blocks]);
  return { is: "markdown", blocks: kept, cut: read.cut || room.cut };
}

/** Where the links go that a text refers to by a name: `[docs]: https://…`. */
const DEFINITION = /^ {0,3}\[[^\]\n]{1,200}\]:[ \t]*[^\s][^\n]{0,2000}$/gm;

/**
 * The first letters of a text, and from the rest only the definitions, which
 * many write at the end.
 */
export function beginningOf(text: string, letters: number): string {
  if (text.length <= letters) return text;
  const rest = text.slice(letters).match(DEFINITION) ?? [];
  return `${text.slice(0, letters)}\n\n${rest.join("\n")}`;
}

/** What the footnotes are called that a text defines after its first letters. */
export function footnotesAfter(text: string, letters: number): Set<string> {
  const names = new Set<string>();
  if (text.length <= letters) return names;
  const definition = /^[ \t>]*\[\^([^\]\s]{1,60})\]:/gm;
  // The first letters may end within a name.
  definition.lastIndex = text.lastIndexOf("\n", letters) + 1;
  for (const [, name] of text.matchAll(definition))
    names.add(name.toLowerCase());
  return names;
}

/** The languages of the code in a Markdown text, before it is read. */
export const hasCode = (text: string): boolean =>
  // Also in a quote, in a list, or right after the mark of an item.
  /^(?:(?:[ \t>]|(?:[-*+]|\d{1,9}[.)])[ \t])*(?:```|~~~)[ \t]*\w|---[ \t]*$)/m.test(
    text,
  );
