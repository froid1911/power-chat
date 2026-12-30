/** The AI's last words, its charts and its files, as they are posted. */
import type { Seen } from "../../../editors/power-chat/lib/moments.js";
import { timesInAnswer, timesInCode, timesInPage } from "./write-times.js";
import type { AppDoc } from "./apps.js";
import {
  asPage,
  type Chart,
  drawnInto,
  drawnIntoFile,
  namedIn,
  settled,
  withMarks,
  withTables,
} from "./chart-place.js";
import {
  fitting,
  harmlessName,
  shortName,
  type Numbered,
  withoutAppLinks,
  withoutMarks,
  withTitles,
} from "./cites.js";
import {
  beginningOf,
  type Cited,
  MOST_IN_A_MESSAGE,
  withReferences,
} from "./text.js";
import { fileNamed, type MadeFile, MOST_FILES, textFile } from "./turn.js";

/** With the links to documents, which nobody reads. A message has 4,000. */
const MOST_WITH_SOURCES = 3_900;

export type Written = {
  content: string;
  files: MadeFile[];
  /** The documents that it names, in the text or in a file. */
  docs: ReadonlySet<AppDoc>;
};

/** Words that no address of ours may be in, but those that are put in here. */
const plain = (text: string, cited: Cited = () => null) =>
  withReferences(withoutAppLinks(text), cited);

/** A file with the titles of what it names. Links would lead nowhere there. */
function withoutLinks(
  file: MadeFile,
  named: ((id: string) => AppDoc | undefined) | null,
  charts: readonly Chart[],
  moments: Seen,
): { file: MadeFile; docs: AppDoc[] } {
  // A picture that it had painted.
  if (file.width !== undefined) return { file, docs: [] };
  const written = new TextDecoder().decode(file.bytes);
  const text = drawnIntoFile(file.fileName, written, charts);
  const [, end] = /\.(md|txt)$/i.exec(file.fileName) ?? [];
  let made: Numbered;
  // Code takes no list of sources.
  if (!end) made = withoutMarks(text, named);
  else {
    const how = end.toLowerCase() === "md" ? "MARKDOWN" : "PLAIN";
    made = withTitles(plain(text), named, how);
  }
  made.text = end
    ? timesInAnswer(made.text, moments, true)
    : /\.html?$/i.test(file.fileName)
      ? timesInPage(made.text, moments)
      : timesInCode(made.text, moments);
  if (made.text === written) return { file, docs: made.docs };
  const bytes = new TextEncoder().encode(made.text);
  return { file: { ...file, bytes }, docs: made.docs };
}

const BARE_PAGE =
  /^[ \t]*<main\b[^<>]*\bpc-page\b[^<>]*>[\s\S]*?<\/main>[ \t]*$/im;

/** A page that the AI forgot to put into a block would be shown as code. */
export function pageInBlock(said: string): string {
  const page = BARE_PAGE.exec(said);
  if (!page) return said;
  const before = said.slice(0, page.index);
  const isInBlock = (before.match(/^[ \t]*```/gm) ?? []).length % 2 === 1;
  if (isInBlock) return said;
  const after = said.slice(page.index + page[0].length);
  return `${before.trimEnd()}\n\n\`\`\`html\n${page[0].trim()}\n\`\`\`\n\n${after.trimStart()}`.trim();
}

const PAGE = /```html[ \t]*\n([\s\S]*?)(?:\n```|$)/i;
const DOC_MARK = /\[\[\s*d\d+(?:\s*[,;]\s*d\d+)*\s*\]\]/g;

/**
 * The page of an answer that is too long for a message, as a file: it shows
 * there in the same way, and cut in two it would be broken. The answer keeps
 * the marks of the documents, which lead nowhere in a file.
 */
function pageApart(
  said: string,
  nameFor: (name: string, end: string) => string,
): { rest: string; file: MadeFile } | null {
  const [block, page] = PAGE.exec(said) ?? [];
  if (!block || !page.trim()) return null;
  const [, , words = ""] =
    /<(title|h[1-3])\b[^<>]*>([\s\S]*?)<\/\1>/i.exec(page) ?? [];
  const title = words
    .replace(/<[^>]*>|\[\[[^\]]*\]\]|\{\{[^}]*\}\}/g, "")
    .replace(/&(?:#?\w+);/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const around = said
    .replace(block, () => "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const marks = new Set(
    (page.match(DOC_MARK) ?? []).filter((mark) => !around.includes(mark)),
  );
  const rest = [around || harmlessName(title), [...marks].join(" ")]
    .filter(Boolean)
    .join(around ? "\n\n" : " ");
  try {
    const name = fileNamed(shortName(title, 60)) || "page";
    return { rest, file: textFile(nameFor(name, "html"), page) };
  } catch {
    // This chat takes no such files.
    return null;
  }
}

export function writtenAs(of: {
  said: string;
  files: readonly MadeFile[];
  charts?: readonly Chart[];
  moments?: Seen;
  /** Where a message that it names is. */
  cited: Cited;
  /** The documents by the ids it knows them by; null without any app. */
  named: ((id: string) => AppDoc | undefined) | null;
  /** What goes under the answer. */
  ends: string;
  /** The names of files that go along with it already. */
  taken?: readonly string[];
  /** Beside the answer, as a note is: only with the charts that it names. */
  isBeside?: boolean;
}): Written {
  const {
    files: given,
    charts = [],
    moments = new Map(),
    cited,
    named,
    ends,
  } = of;
  const said = pageInBlock(of.said);
  const { taken = [], isBeside = false } = of;
  const docs = new Set<AppDoc>();
  const files = given.map((file) => {
    const made = withoutLinks(file, named, charts, moments);
    for (const doc of made.docs) docs.add(doc);
    return made.file;
  });
  // A chart that only a file has a place for stays there.
  const inFiles = new Set(
    given
      .filter(({ fileName }) => /\.(?:md|txt|html?)$/i.test(fileName))
      .flatMap(({ bytes }) => namedIn(new TextDecoder().decode(bytes), charts)),
  );
  const here = new Set(namedIn(said, charts));
  const shown = charts.filter(
    (one) => here.has(one) || !(isBeside || inFiles.has(one)),
  );
  const text = settled(plain(said, cited).trim(), shown);
  const fit = (words: boolean) =>
    fitting({
      expand: (body) => timesInAnswer(body, moments, words),
      text: withMarks(text, shown),
      named,
      most: MOST_WITH_SOURCES,
      mostText: MOST_IN_A_MESSAGE,
      // What was cut off still has its charts under it.
      shorter: (long, most) => withMarks(beginningOf(long, most), shown),
      note: "*The whole answer is in the file.*",
      ends,
    });
  let message = fit(false);
  const more: MadeFile[] = [];
  const nameFor = (name: string, end: string) => {
    const names = new Set(
      [
        ...files.map((f) => f.fileName),
        ...more.map((f) => f.fileName),
        ...taken,
      ].map((n) => n.toLowerCase()),
    );
    let free = `${name}.${end}`;
    for (let n = 2; names.has(free.toLowerCase()); n++) {
      free = `${name}-${n}.${end}`;
    }
    return free;
  };
  // As a file a page looks the same, and its times stay on everybody's clock.
  const apart = message.isCut ? pageApart(said, nameFor) : null;
  if (apart)
    return writtenAs({
      ...of,
      said: apart.rest,
      files: [apart.file, ...given].slice(0, MOST_FILES),
    });
  if (message.isCut && text.length <= MOST_IN_A_MESSAGE) message = fit(true);
  for (const doc of message.docs) docs.add(doc);
  const drawn = drawnInto(message.text, shown, MOST_WITH_SOURCES);
  if (message.isCut) {
    const whole = withTitles(
      withTables(plain(said), charts),
      named,
      "MARKDOWN",
    );
    for (const doc of whole.docs) docs.add(doc);
    more.push(
      textFile(
        nameFor("answer", "md"),
        timesInAnswer(whole.text, moments, true),
      ),
    );
  }
  for (const { of } of drawn.left) {
    const name = fileNamed(of.title) || "chart";
    more.push(textFile(nameFor(name, "html"), asPage(of)));
  }
  files.splice(Math.max(0, MOST_FILES - more.length));
  files.unshift(...more);
  return { content: drawn.text, files, docs };
}
