/** Text and code: lines with numbers, or paragraphs that wrap. */
import { memo, type ReactNode, useMemo } from "react";
import type { Piece } from "../lib/readers/highlight.js";
import type { TextFile } from "../lib/readers/read.js";
import { longestLine, type Part, partsOf } from "../lib/text-parts.js";

/** Lines that are laid out together, and only when they come on the screen. */
const PART = 80;

export const drawPieces = (pieces: Piece[]): ReactNode[] =>
  pieces.map((piece, i) =>
    typeof piece === "string" ? (
      piece
    ) : (
      <span key={i} className={`pc-tone-${piece[0]}`}>
        {piece[1]}
      </span>
    ),
  );

const numbersOf = ({ from, lines }: Part): string =>
  Array.from({ length: lines }, (_, i) => from + i).join("\n");

const Lines = memo(function Lines({
  part,
  numbers,
}: {
  part: Part;
  numbers: boolean;
}) {
  return (
    <div
      className="pc-code-part"
      style={{ containIntrinsicHeight: `auto ${part.lines * 20}px` }}
    >
      {numbers && (
        <pre aria-hidden="true" className="pc-code-numbers">
          {numbersOf(part)}
        </pre>
      )}
      <pre className="pc-code-lines">
        <code>{drawPieces(part.pieces)}</code>
      </pre>
    </div>
  );
});

export function TextView({
  shown: { pieces, prose, lines },
  most = Infinity,
  wrap = prose,
}: {
  shown: TextFile;
  /** Draw only so many lines, where no more can be seen. */
  most?: number;
  /** Long lines go on below, instead of beyond the edge. */
  wrap?: boolean;
}) {
  const parts = useMemo(
    () => partsOf(pieces, Math.min(most, PART)),
    [pieces, most],
  );
  const drawn = most === Infinity ? parts : parts.slice(0, 1);
  const longest = useMemo(() => longestLine(drawn), [drawn]);
  const digits = String(lines).length;
  return (
    <div
      className="pc-code"
      data-wrap={wrap || undefined}
      style={{
        ["--pc-digits" as string]: `${digits}ch`,
        ["--pc-longest" as string]: `${longest}ch`,
      }}
    >
      {drawn.map((part) => (
        <Lines key={part.from} part={part} numbers={!wrap} />
      ))}
    </div>
  );
}
