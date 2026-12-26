/** The AI's last words, its charts and its files, as they are posted. */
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
): { file: MadeFile; docs: AppDoc[] } {
  // A picture that it had painted.
  if (file.width !== undefined) return { file, docs: [] };
  const written = new TextDecoder().decode(file.bytes);
  const text = drawnIntoFile(file.fileName, written, charts);
  const [, end] = /\.(md|txt)$/i.exec(file.fileName) ?? [];
  let made: Numbered;
  // Code stays as it is, but for marks of documents.
  if (!end) made = withoutMarks(text, named);
  else {
    const how = end.toLowerCase() === "md" ? "MARKDOWN" : "PLAIN";
    made = withTitles(plain(text), named, how);
  }
  if (made.text === written) return { file, docs: made.docs };
  const bytes = new TextEncoder().encode(made.text);
  return { file: { ...file, bytes }, docs: made.docs };
}

export function writtenAs({
  said,
  files: given,
  charts = [],
  cited,
  named,
  ends,
  taken = [],
  isBeside = false,
}: {
  said: string;
  files: readonly MadeFile[];
  charts?: readonly Chart[];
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
  const docs = new Set<AppDoc>();
  const files = given.map((file) => {
    const made = withoutLinks(file, named, charts);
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
  const message = fitting({
    text: withMarks(text, shown),
    named,
    most: MOST_WITH_SOURCES,
    mostText: MOST_IN_A_MESSAGE,
    // What was cut off still has its charts under it.
    shorter: (long, most) => withMarks(beginningOf(long, most), shown),
    note: "*The whole answer is in the file.*",
    ends,
  });
  for (const doc of message.docs) docs.add(doc);
  const drawn = drawnInto(message.text, shown, MOST_WITH_SOURCES);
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
  if (message.isCut) {
    const whole = withTitles(
      withTables(plain(said), charts),
      named,
      "MARKDOWN",
    );
    for (const doc of whole.docs) docs.add(doc);
    more.push(textFile(nameFor("answer", "md"), whole.text));
  }
  for (const { of } of drawn.left) {
    const name = fileNamed(of.title) || "chart";
    more.push(textFile(nameFor(name, "html"), asPage(of)));
  }
  files.splice(Math.max(0, MOST_FILES - more.length));
  files.unshift(...more);
  return { content: drawn.text, files, docs };
}
