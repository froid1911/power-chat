/** How a file begins, as FileBox.tsx shows it in a message. */
import type { Attachment } from "../lib/api.js";
import { kindOf } from "../lib/file-kinds.js";
import { Hopeless, readFile } from "../lib/file-reader.js";
import { MarkdownView } from "./FileMarkdown.js";
import { cleanPage, type Drawable } from "./FilePage.js";
import { MOST_COLUMNS, TableStart } from "./FileTable.js";
import { TextView } from "./FileText.js";

/** So many letters are read for the start; the rest is for the large view. */
const ENOUGH = 40_000;
/** Folded, no more of it can be seen. */
const FEW_BLOCKS = 24;
const FEW_LINES = 30;
const FEW_ROWS = 20;
/** Unfolded, a table has so many rows; a large one draws only what one sees. */
const MOST_ROWS = 200;

export async function readStart(
  file: Attachment,
  bytes: Blob,
  /** As it is written, rather than as it is meant. */
  source: boolean,
  signal: AbortSignal,
  /** Its turn has come: others may be read before it. */
  begins?: () => void,
): Promise<Drawable> {
  const kind = kindOf(file);
  const as = source
    ? "source"
    : kind === "markdown" || kind === "table" || kind === "page"
      ? kind
      : "text";
  const shown = await readFile(
    { file: bytes, name: file.fileName, as, most: ENOUGH },
    { signal, begins },
  );
  if (shown.is === "other")
    throw new Hopeless("This isn't a text. Opened large, it shows what it is.");
  return shown.is === "page" ? cleanPage(shown.html, true) : shown;
}

/** Whether it shows something else than what is written in the file. */
export const isMeant = (shown: Drawable): boolean =>
  shown.is === "markdown" ||
  shown.is === "sheets" ||
  shown.is === "page" ||
  (shown.is === "text" && shown.spread);

/** Whether the file goes on after what is shown here. */
export const goesOn = (shown: Drawable): boolean =>
  shown.is === "sheets"
    ? shown.sheets[0].cut ||
      // The titles come on top of these.
      shown.sheets[0].rows.length > MOST_ROWS + 1 ||
      shown.sheets[0].widths.length > MOST_COLUMNS
    : "cut" in shown && !!shown.cut;

/** All but web pages, which have a frame of their own (FileInside.tsx). */
export function FileStart({
  shown,
  open,
  wrap,
  onUnfold,
}: {
  shown: Drawable;
  open: boolean;
  /** Undefined as the file has it. */
  wrap: boolean | undefined;
  /** Shows the rest of it, while that is folded away. */
  onUnfold?: () => void;
}) {
  switch (shown.is) {
    case "markdown":
      return (
        <MarkdownView
          shown={shown}
          most={open ? undefined : FEW_BLOCKS}
          onUnfold={onUnfold}
        />
      );
    case "text":
      return (
        <TextView
          shown={shown}
          most={open ? undefined : FEW_LINES}
          wrap={wrap}
        />
      );
    case "sheets":
      return (
        <TableStart
          sheet={shown.sheets[0]}
          most={open ? MOST_ROWS : FEW_ROWS}
        />
      );
    default:
      return null;
  }
}
