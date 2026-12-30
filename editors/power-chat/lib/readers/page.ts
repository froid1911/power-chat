/** The letters of a saved web page, which names its encoding by itself. */
import { decodeText } from "./text.js";
import { TOO_LARGE, Unreadable } from "./unreadable.js";

/** Pages that carry their pictures in them get this large. */
const MOST_BYTES = 24 * 1024 * 1024;
const CHARSET = /<meta[^>]*?charset\s*=\s*["']?\s*([\w-]+)/i;

export function decodePage(bytes: Uint8Array): string {
  if (bytes.length > MOST_BYTES) throw new Unreadable(TOO_LARGE);
  // A mark at the beginning, or good UTF-8, says more than the page itself.
  const start = new TextDecoder("windows-1252").decode(bytes.subarray(0, 2048));
  const named = CHARSET.exec(start)?.[1];
  const marked = /^(?:ÿþ|þÿ|ï»¿)/.test(start);
  if (named && !marked && !isUtf8(bytes)) {
    try {
      const decoder = new TextDecoder(named);
      // The name was found in single bytes, so it can't be true for UTF-16.
      if (!decoder.encoding.startsWith("utf-16")) return decoder.decode(bytes);
    } catch {
      // Nobody knows this encoding.
    }
  }
  return decodeText(bytes);
}

function isUtf8(bytes: Uint8Array): boolean {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}
