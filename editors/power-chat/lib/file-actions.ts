/** What can be done with a file besides looking at it. */
import { isHandheld } from "./active.js";
import type { Named } from "./file-kinds.js";
import { readFile } from "./file-reader.js";
import { isRisky } from "./files.js";
import type { Piece } from "./readers/highlight.js";

export const textOf = (pieces: Piece[]): string =>
  pieces
    .map((piece) => (typeof piece === "string" ? piece : piece[1]))
    .join("");

/** Puts a text file on the clipboard, and says how it went. */
export async function copyText(name: string, bytes: Blob): Promise<string> {
  let cut = false;
  const read = async () => {
    const shown = await readFile(
      { file: bytes, name, as: "source" },
      { first: true },
    );
    if (shown.is !== "text") throw new Error("It has no text");
    ({ cut } = shown);
    return new Blob([textOf(shown.pieces)], { type: "text/plain" });
  };
  try {
    // Safari allows copying only right after the click: it gets a promise.
    await navigator.clipboard.write([
      new ClipboardItem({ "text/plain": read() }),
    ]);
    return cut ? "Copied the beginning" : "Copied";
  } catch {
    return "Copying didn't work";
  }
}

const fileOf = ({ fileName, mimeType }: Named, bytes: Blob) =>
  new File([bytes], fileName, { type: mimeType });

/** Whether a phone's own sheet takes the file, to send it to other apps. */
export const sharesFile = (file: Named, bytes: Blob): boolean =>
  isHandheld() &&
  !isRisky(file.fileName) &&
  "canShare" in navigator &&
  navigator.canShare({ files: [fileOf(file, bytes)] });

/** Opens that sheet; says something only when it doesn't. */
export const shareFile = (file: Named, bytes: Blob): Promise<string | null> =>
  navigator.share({ files: [fileOf(file, bytes)] }).then(
    () => null,
    // They closed the sheet.
    (e: Error) => (e.name === "AbortError" ? null : "Sharing didn't work"),
  );
