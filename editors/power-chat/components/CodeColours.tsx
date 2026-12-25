/** Colours for code in a message, by the reader of files. See CodeBlock.tsx. */
import type { ReactNode } from "react";
import { textOf } from "../lib/file-actions.js";
import { Hopeless, readFile } from "../lib/file-reader.js";
import { drawPieces } from "./FileText.js";

/** The code in colours, or as it is where the reader would change a letter. */
export async function coloured(
  code: string,
  language: string,
): Promise<ReactNode> {
  const job = { file: new Blob([code]), name: `code.${language}` };
  try {
    const shown = await readFile({ ...job, as: "source" });
    return shown.is === "text" && textOf(shown.pieces) === code
      ? drawPieces(shown.pieces)
      : code;
  } catch (error) {
    // Another try would come to the same.
    if (error instanceof Hopeless) return code;
    throw error;
  }
}
