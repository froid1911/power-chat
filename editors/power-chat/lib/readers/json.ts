/**
 * JSON that a program wrote on one line, one value per line. Only the space
 * between the pieces changes: a number such as 12345678901234567890 stays as
 * it is written, which JSON.parse would round.
 */

const PIECES = /"[^"\\]*(?:\\.[^"\\]*)*"|[{}[\],:]|[^\s"{}[\],:]+/g;

/** Written for programs: a long line, rather than lines for people. */
const isDense = (text: string): boolean => {
  const lines = text.trim().split("\n", 20);
  return (
    lines.some((line) => line.length > 160) ||
    (lines.length === 1 && lines[0].length > 60)
  );
};

/** The same JSON with line breaks, or null where it has its own or is broken. */
export function spreadJson(text: string, most: number): string | null {
  if (!isDense(text)) return null;
  try {
    JSON.parse(text);
  } catch {
    return null;
  }
  const out: string[] = [];
  let length = 0;
  let depth = 0;
  const add = (piece: string) => {
    out.push(piece);
    length += piece.length;
  };
  const line = () => add(`\n${"  ".repeat(Math.min(depth, 40))}`);
  let last = "";
  for (const [piece] of text.matchAll(PIECES)) {
    const closes = piece === "}" || piece === "]";
    if (closes) {
      depth--;
      if (last !== "{" && last !== "[") line();
    } else if (last === "{" || last === "[" || last === ",") line();
    add(piece === ":" ? ": " : piece);
    if (piece === "{" || piece === "[") depth++;
    last = piece;
    if (length > most) break;
  }
  return out.join("");
}
