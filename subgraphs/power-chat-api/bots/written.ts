/** The AI's last words and its files, as they are posted. */
import type { AppDoc } from "./apps.js";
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
import { type MadeFile, MOST_FILES, textFile } from "./turn.js";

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
): { file: MadeFile; docs: AppDoc[] } {
  // A picture that it had painted.
  if (file.width !== undefined) return { file, docs: [] };
  const text = new TextDecoder().decode(file.bytes);
  const [, end] = /\.(md|txt)$/i.exec(file.fileName) ?? [];
  let made: Numbered;
  // Code stays as it is, but for marks of documents.
  if (!end) made = withoutMarks(text, named);
  else {
    const how = end.toLowerCase() === "md" ? "MARKDOWN" : "PLAIN";
    made = withTitles(plain(text), named, how);
  }
  if (made.text === text) return { file, docs: made.docs };
  const bytes = new TextEncoder().encode(made.text);
  return { file: { ...file, bytes }, docs: made.docs };
}

export function writtenAs({
  said,
  files: given,
  cited,
  named,
  ends,
  taken = [],
}: {
  said: string;
  files: readonly MadeFile[];
  /** Where a message that it names is. */
  cited: Cited;
  /** The documents by the ids it knows them by; null without any app. */
  named: ((id: string) => AppDoc | undefined) | null;
  /** What goes under the answer. */
  ends: string;
  /** The names of files that go along with it already. */
  taken?: readonly string[];
}): Written {
  const docs = new Set<AppDoc>();
  const files = given.map((file) => {
    const made = withoutLinks(file, named);
    for (const doc of made.docs) docs.add(doc);
    return made.file;
  });
  const message = fitting({
    text: plain(said, cited).trim(),
    named,
    most: MOST_WITH_SOURCES,
    mostText: MOST_IN_A_MESSAGE,
    shorter: beginningOf,
    note: "*The whole answer is in the file.*",
    ends,
  });
  for (const doc of message.docs) docs.add(doc);
  if (message.isCut) {
    const whole = withTitles(plain(said), named, "MARKDOWN");
    for (const doc of whole.docs) docs.add(doc);
    const names = new Set(
      [...files.map((f) => f.fileName), ...taken].map((n) => n.toLowerCase()),
    );
    let name = "answer.md";
    for (let n = 2; names.has(name); n++) name = `answer-${n}.md`;
    files.splice(MOST_FILES - 1);
    files.unshift(textFile(name, whole.text));
  }
  return { content: message.text, files, docs };
}
