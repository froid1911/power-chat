/**
 * How an answer says which documents of other apps it rests on. The AI names
 * them by short ids, like `[[d3]]`; a message has a number for each, and a
 * list of them at the end for every app. The page draws both from the links,
 * which nothing but this writes (`editors/power-chat/lib/citations.ts`).
 */
import { isWebPage } from "../../../editors/power-chat/lib/code-block.js";
import {
  HTML_PART,
  HTML_TAG,
  markOf,
  momentsAsWords,
  rememberMoment,
  withMoments,
} from "../../../editors/power-chat/lib/moments.js";
import { webhookCardIn } from "../../../editors/power-chat/lib/webhook-card.js";
import { cut } from "../webhook-formats.js";
import type { AppDoc } from "./apps.js";
import { isBotMember } from "./author.js";

/** So many documents one message names at most: their links take room. */
const MOST_CITED = 10;
const MOST_TITLE = 120;

/** A value for an address, without what would end a link in Markdown. */
const encoded = (value: string) =>
  encodeURIComponent(value).replace(
    /[!'()*]/g,
    (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase()}`,
  );

const linkTo = ({ driveId, documentId }: AppDoc) =>
  `?drive=${encoded(driveId)}&document=${encoded(documentId)}`;

/** A name on one line, no longer than this. */
export function shortName(name: string, most = MOST_TITLE): string {
  const line = name.replace(/[\p{C}\s]+/gu, " ").trim();
  // The end that it puts to a block of code would be a second line.
  return line.length <= most ? line : cut(line, most).replace(/\n```$/, "");
}

/** A name that Markdown takes for words and nothing else. */
export const harmlessName = (name: string, most?: number) =>
  shortName(name, most)
    // One in front of a mark would undo what makes that harmless.
    .replace(/\\/g, "⧵")
    .replace(/[*_~`[\]<>#|]/g, "\\$&");

// ── what the AI writes ────────────────────────────────────────────────────

const MARK = String.raw`\[\[\s*d\d+(?:\s*[,;]\s*d\d+)*\s*\]\]`;
/** What it writes where there is nothing to name; other words stay. */
const EMPTY_MARK = String.raw`\[\[\s*(?:none|null|n/?a|no (?:source|record|document|match|result)s?|[-–—?]*)\s*\]\]`;
/** Those of them that are a value in code, or an empty list. */
const VALUE_MARK = String.raw`\[\[\s*(?:null|NULL|None|NA|[-?]*)\s*\]\]`;
const VALUE = new RegExp(`^${VALUE_MARK}$`);
const EMPTY_MARKS = new RegExp(` *${EMPTY_MARK}`, "gi");
/** Those that say that there is nothing in any code, but for a pattern. */
const SIGNS = / *(?<!['"/])\[\[\s*[-?]+\s*\]\](?!['"/])/g;
const LINKED = String.raw`\[(?<words>(?:\\.|[^\]\\\n])*)\]\(\s*<?\s*doc:\s*(?<id>[\w-]*)[^)\n]*\)`;
const CITED = new RegExp(
  String.raw`(?<blank>[ \t]*)(?:(?<mark>${MARK}|${EMPTY_MARK})|${LINKED})`,
  "gi",
);
/** A link or a mark that was cut in two with the text that it was in. */
const CUT_MARK = /[ \t]*\[(?:\[[^\]\n]*\]?|[^\]\n]*\]\([^)\n]*|[d\d,; ]*)?…?$/;
/** A mark with one bracket on each side, as the AI sometimes writes it. */
const HALF_MARK =
  /`[^`\n]*`|(?<![[\\!])\[(?<ids>\s*d\d+(?:\s*[,;]\s*d\d+)*\s*)\](?![\](:])/g;
const FENCE = /(```[\s\S]*?(?:```|$))/;
/**
 * The same, and code in a line as the page finds it (`message-text.ts`). A
 * link is one of these parts as well: code in its words doesn't end it.
 */
const CODE =
  /(```[\s\S]*?(?:```|$)|(?<![\\`])``(?!`)[^\n]*?[^`\n]``(?!`)|(?<![\\`])`(?!`)[^\n]*?[^`\n]`(?!`)|[ \t]*\[(?:\\.|[^\]\\\n])*\]\(\s*<?\s*doc:[^)\n]*\))/i;

/** A text with something done to each of its parts, code or not. */
const byCode = (
  text: string,
  change: (part: string, isCode: boolean) => string,
): string =>
  text
    .split(CODE)
    .map((part, at) => change(part, at % 2 === 1 && part.startsWith("`")))
    .join("");

/** What an id stands for; null where there are no apps, and so no ids. */
type Named = ((id: string) => AppDoc | undefined) | null;

const BARE_ID =
  /(?<whole>\[\[[^\]\n]*\]\]|\[[^\]\n]*\]\([^)\n]*\)|`[^`\n]*`)|(?<![\p{L}\p{N}_[\-./:#])(?<id>d\d+)(?![\p{L}\p{N}_\-/:])/gu;

/**
 * Marks documents that the AI named by their bare ids, as it does in notes:
 * those are for itself as well, but people read along.
 */
export const withMarksAtIds = (text: string, named: Named): string =>
  named === null
    ? text
    : text
        .split(FENCE)
        .map((part, at) =>
          at % 2 === 1
            ? part
            : part.replace(BARE_ID, (found: string, ...of: unknown[]) => {
                const { id } = of.at(-1) as { id?: string };
                return id && named(id) ? `[[${id}]]` : found;
              }),
        )
        .join("");

/** With two brackets on each side of the marks that have only one. */
const withWholeMarks = (text: string, named: (id: string) => unknown) =>
  text.replace(HALF_MARK, (found: string, ...of: unknown[]) => {
    const { ids } = of.at(-1) as { ids?: string };
    return ids?.match(/d\d+/g)?.every(named) ? `[[${ids}]]` : found;
  });

/** Files with rows, and files with words, by their endings or languages. */
const ROWS = /^(?:csv|tsv|tab|ics|vcf|srt|vtt|ass|eml)$/i;
const WORDS =
  /^(?:md|markdown|mdown|mkd|mdx|mdc|te?xt|plain(?:text)?|rst|adoc|asciidoc|org|tex)$/i;
const PAGE_PART = new RegExp(`${HTML_PART}|${HTML_TAG}|[^<]+|<`, "gi");

/**
 * Pages, drawings, tables and plain text may be in a block of code, but people
 * read them as text: there `[[]]` says that there is no source, and `[d1]` is a mark.
 */
function withTextMarks(
  code: string,
  language: string,
  named: (id: string) => unknown,
): string {
  const inText = (text: string) =>
    withWholeMarks(text, named).replace(EMPTY_MARKS, "");
  if (ROWS.test(language)) return inText(code);
  if (WORDS.test(language))
    return byCode(code, (part, isCode) =>
      isCode ? blockWithTextMarks(part, named) : inText(part),
    );
  const isDrawing = /^svg$/i.test(language);
  if (!isDrawing && !isWebPage(code, language.toLowerCase())) return code;
  return code.replace(PAGE_PART, (part: string, element?: string) =>
    part.startsWith("<") && element?.toLowerCase() !== "title"
      ? part
      : inText(part),
  );
}

/** The same for code in a message, which says itself what it is written in. */
function blockWithTextMarks(
  block: string,
  named: (id: string) => unknown,
): string {
  const [opening, language] = /^```([\w-]*)/.exec(block) ?? [];
  if (opening === undefined) return block;
  const code = withTextMarks(block.slice(opening.length), language, named);
  // It may be code or words: only what is no value in either goes.
  return opening + (language ? code : code.replace(SIGNS, ""));
}

export type Numbered = {
  /** The text, with a number wherever it names a document. */
  text: string;
  /** What the numbers stand for: 1 is the first. */
  docs: AppDoc[];
};

/**
 * Puts numbers where the AI names documents, in the order in which they come
 * up. One that it wasn't given disappears. In a message they lead there: ALL
 * of them, or only those in the LIST at its end; in a file NONE.
 */
export function numbered(
  text: string,
  named: Named,
  links: "ALL" | "LIST" | "NONE",
  /** Whether the whole text is code, and not only what is marked as such. */
  isAllCode = false,
): Numbered {
  const docs: AppDoc[] = [];
  if (named === null) return { text, docs };
  const numberOf = (id: string, inCode: boolean): string => {
    const doc = named(id);
    if (!doc) return "";
    let at = docs.indexOf(doc);
    if (at < 0) {
      if (links !== "NONE" && docs.length >= MOST_CITED) return "";
      at = docs.push(doc) - 1;
    }
    const number = `[${at + 1}]`;
    return links === "ALL" && !inCode ? `${number}(<${linkTo(doc)}>)` : number;
  };
  const withNumbers = (whole: string, isCode: boolean) =>
    whole.replace(CITED, (found: string, ...match: unknown[]) => {
      const { blank, mark, words, id } = match.at(-1) as Record<
        "blank" | "mark" | "words" | "id",
        string | undefined
      >;
      const before = whole[(match.at(-3) as number) - 1];
      const isValue =
        mark &&
        (VALUE.test(mark) || (/[=(]/.test(before) && !/d\d/i.test(mark)));
      if (isCode && isValue) return found;
      const ids = mark
        ? (mark.toLowerCase().match(/d\d+/g) ?? [])
        : [(id ?? "").toLowerCase()];
      const numbers = [...new Set(ids)]
        .map((one) => numberOf(one, isCode))
        .filter(Boolean);
      const said = /^d?\d*$/.test(words ?? "") ? [] : [words];
      const all = [...said, ...numbers].join(" ");
      if (all) return `${blank}${all}`;
      // A tab may part the cells of a table.
      return (blank ?? "").replace(/ /g, "");
    });
  const made = isAllCode
    ? withNumbers(text, true)
    : byCode(text, (part, isCode) =>
        withNumbers(
          isCode
            ? blockWithTextMarks(part, named)
            : withWholeMarks(part, named),
          isCode,
        ),
      );
  return { text: made, docs };
}

/** The list at the end: a part for each app, in the order of their numbers. */
export function sourcesOf(
  docs: readonly AppDoc[],
  how: "LINKS" | "MARKDOWN" | "PLAIN",
  mostTitle?: number,
): string {
  const apps = new Map<string, string[]>();
  const nameOf = how === "PLAIN" ? shortName : harmlessName;
  for (const [at, doc] of docs.entries()) {
    const title = nameOf(doc.title, mostTitle);
    const link = `[${title}](<${linkTo(doc)}&kind=${encoded(doc.type)}>)`;
    const lines = apps.get(doc.driveId) ?? [
      how === "PLAIN"
        ? `From ${nameOf(doc.appName)}`
        : `**From ${nameOf(doc.appName)}**`,
    ];
    lines.push(`${at + 1}. ${how === "LINKS" ? link : title}`);
    apps.set(doc.driveId, lines);
  }
  return [...apps.values()].map((lines) => lines.join("\n")).join("\n\n");
}

/** A whole text with its list, as for a file: titles, and no links. */
export function withTitles(
  text: string,
  named: Named,
  how: "MARKDOWN" | "PLAIN",
): Numbered {
  const made = numbered(text, named, "NONE");
  if (made.docs.length === 0) return made;
  const list = sourcesOf(made.docs, how);
  return { ...made, text: `${made.text.trimEnd()}\n\n${list}\n` };
}

/** How the list and its numbers look, each shorter than the one before. */
const LOOKS: { links: "ALL" | "LIST"; title?: number }[] = [
  { links: "ALL" },
  { links: "LIST" },
  { links: "LIST", title: 60 },
  { links: "LIST", title: 30 },
];

/**
 * An answer with its list in one message of at most `most` characters. The
 * links give way first: ten of them take more room than an answer has. The
 * page finds what a bare number stands for in the list. Then the text gives
 * way, by `shorter`, and `note` says so.
 */
export function fitting({
  text,
  named,
  most,
  mostText,
  expand = (text) => text,
  shorter,
  note,
  ends,
}: {
  text: string;
  named: Named;
  most: number;
  /** Of the text alone. */
  mostText: number;
  expand?: (text: string) => string;
  shorter: (text: string, most?: number) => string;
  note: string;
  /** What goes under it, whatever happens to the rest. */
  ends: string;
}): Numbered & { isCut: boolean } {
  const beginnings = [undefined, 900, 400].map(
    (size) => () => shorter(text, size).replace(CUT_MARK, ""),
  );
  let made = { text: "", docs: [] as AppDoc[], isCut: false };
  for (const body of text.length > mostText
    ? beginnings
    : [null, ...beginnings]) {
    const isCut = body !== null;
    const said = body ? body() : text;
    for (const { links, title } of LOOKS) {
      const { text: whole, docs } = numbered(said, named, links);
      const list = sourcesOf(docs, "LINKS", title);
      const parts = [expand(whole.trim()), isCut && note, list, ends];
      made = { text: parts.filter(Boolean).join("\n\n"), docs, isCut };
      if (made.text.length <= most) return made;
    }
  }
  return made;
}

/** Without the marks, for a file where they would only be in the way. */
export function withoutMarks(
  text: string,
  named: Named,
  /** What the file is written in, by its ending. */
  language: string,
): Numbered {
  const docs = new Set<AppDoc>();
  const { text: rest } = numbered(
    named ? withTextMarks(text, language, named) : text,
    named &&
      ((id) => {
        const doc = named(id);
        if (doc) docs.add(doc);
        return undefined;
      }),
    "NONE",
    true,
  );
  return { text: rest, docs: [...docs] };
}

/** The card under an answer for a standing job that it proposes. */
export const jobLink = (id: string, title: string) =>
  `[${harmlessName(title)}](<?job=${encoded(id)}>)`;

/** The same for a change that it proposes in another app. */
export const changeLink = (id: string, title: string) =>
  `[${harmlessName(title)}](<?change=${encoded(id)}>)`;

/** The line under an answer that leads to a private one. */
export const askPrivately = (botMember: string, questionId: string) =>
  `[Ask me privately](<?ask=${encoded(botMember)}&message=${encoded(questionId)}>)`;

// ── what is in messages ───────────────────────────────────────────────────

const NAME = String.raw`(?:\\[^\n]|[^\]\\\n])*`;
const ANY_LINK = new RegExp(
  String.raw`!?\[(${NAME})\]\(\s*<?\s*([^)>\s]*\?[^)>\s]*)\s*>?[^)\n]*\)`,
  "g",
);
const ROW = String.raw`[ \t]*\d+\. \[${NAME}\]\(<\?drive=[^)>\s&]+&document=[^)>\s&]+[^>\s]*>\)[ \t]*`;
const LIST = new RegExp(
  String.raw`(?:^|\n)\*\*From (${NAME})\*\*((?:\n${ROW})+)(?=\n|$)`,
  "g",
);
const lineTo = (what: string) =>
  new RegExp(
    String.raw`(?:^|\n)\[${NAME}\]\(<\?${what}=[^>\s]+>\)[ \t]*(?=\n|$)`,
    "g",
  );
const PRIVATE_OFFER = lineTo("ask");
const OFFER = lineTo("(?:ask|job|change)");
const CHANGE = new RegExp(
  String.raw`\[(${NAME})\]\(<\?change=([\w-]+)>\)`,
  "g",
);

const unescaped = (name: string) => name.replace(/\\([*_~`[\]<>#|])/g, "$1");

type Place = { driveId: string; documentId: string };

/** The document that an address of ours leads to. */
function placeIn(address: string): Place | "OFFER" | null {
  const search = new URLSearchParams(address.slice(address.indexOf("?") + 1));
  const driveId = search.get("drive");
  const documentId = search.get("document");
  if (driveId && documentId) return { driveId, documentId };
  const asked = search.has("message") ? search.get("ask") : null;
  // Another site may have such an address, but none that asks a bot of ours.
  const isOffer = address.startsWith("?")
    ? search.has("job") || search.has("change") || asked !== null
    : asked !== null && isBotMember(asked);
  return isOffer ? "OFFER" : null;
}

/** Without links of this kind: only this writes them, whatever the AI says. */
export const withoutAppLinks = (text: string): string =>
  text
    .replace(OFFER, "")
    .replace(ANY_LINK, (whole, words: string, address: string) =>
      address.startsWith("?time=")
        ? words
        : placeIn(address) === null
          ? whole
          : /^\s*\d*\s*$/.test(words)
            ? ""
            : words,
    );

/** The changes that a text has cards for. */
export const changesIn = (text: string): string[] =>
  [...text.matchAll(CHANGE)].map(([, , id]) => id);

/** An earlier answer with what became of the changes that it proposed. */
export const withStands = (
  text: string,
  standOf: (id: string) => string | undefined,
): string =>
  text.replace(CHANGE, (whole, title: string, id: string) => {
    const stand = standOf(id);
    return stand === undefined
      ? whole
      : `(Card for a change, ${JSON.stringify(unescaped(title))}: ${stand})`;
  });

/** The documents that a text leads to. */
export const placesIn = (text: string): Place[] =>
  [...text.matchAll(ANY_LINK)]
    .map(([, , address]) => placeIn(address))
    .filter((place) => place !== null && place !== "OFFER");

/** A number that is no link, or code, whose numbers stand for nothing. */
const BARE_NUMBER = /```[\s\S]*?(?:```|$)|`[^`\n]*`|\[(\d+)\](?!\()/g;

/**
 * An earlier answer as the AI reads it: its numbers as the ids that they have
 * now, or the name of the app for a document that it can't have now. Without
 * the list, which it would copy.
 */
export function asMarks(
  text: string,
  idAt: (driveId: string, documentId: string) => string | undefined,
  moments?: Map<string, string | null>,
): string {
  const names = new Map<string, string>();
  const listed = new Map<string, Place>();
  const said = withMoments(text, (moment) => {
    if (moments) rememberMoment(moments, moment);
    return markOf(moment);
  })
    .replace(LIST, (_, name: string, rows: string) => {
      const places = placesIn(rows);
      names.set(places[0].driveId, unescaped(name));
      const numbers = [...rows.matchAll(/^[ \t]*(\d+)\. /gm)];
      for (const [i, [, number]] of numbers.entries())
        listed.set(number, places[i]);
      return "";
    })
    .replace(OFFER, "");
  // Its numbers are links, or all of them only numbers.
  const linked = placesIn(said).length > 0;
  const markFor = ({ driveId, documentId }: Place): string => {
    const id = idAt(driveId, documentId);
    const name = names.get(driveId);
    return id ? `[[${id}]]` : name ? `(from ${name})` : "";
  };
  return said
    .replace(BARE_NUMBER, (whole, number?: string) => {
      const place = number && !linked ? listed.get(number) : undefined;
      return place ? markFor(place) : whole;
    })
    .replace(ANY_LINK, (whole, words: string, address: string) => {
      const place = placeIn(address);
      if (place === null) return whole;
      const own = /^\s*\d*\s*$/.test(words) ? "" : words;
      if (place === "OFFER") return own;
      return [own, markFor(place)].filter(Boolean).join(" ");
    })
    .trimEnd();
}

/** A message for where links mean nothing, as in a notification: [1]. */
export const citesAsText = (content: string): string => {
  if (webhookCardIn(content)) return content;
  const text = momentsAsWords(content);
  return /\]\(<\?(?:drive|ask|job|change)=/.test(text)
    ? text
        .replace(LIST, "")
        .replace(PRIVATE_OFFER, "")
        .replace(ANY_LINK, (whole, words: string, address: string) => {
          if (placeIn(address) === null) return whole;
          return /^\d+$/.test(words) ? `[${words}]` : unescaped(words);
        })
        .trim()
    : text;
};
