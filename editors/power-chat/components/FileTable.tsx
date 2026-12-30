/** Tables of CSV and Excel files: the start of one in a message, and a large one that draws only what is on the screen. */
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { isHandheld } from "../lib/active.js";
import {
  columnName,
  drawnCells,
  lefts,
  lookOf,
  textIn,
  within,
} from "../lib/grid.js";
import type { Cell, Merged, Sheet, Sheets } from "../lib/readers/sheet.js";

/** So many columns are shown in a message. */
export const MOST_COLUMNS = 24;

const lookClass = (cell: Cell | undefined): string => {
  const look = lookOf(cell);
  return `${look.includes("n") ? "text-right tabular-nums" : look.includes("c") ? "text-center" : ""} ${look.includes("b") ? "font-semibold" : ""}`;
};

/** Titles stand over their numbers, on the right as well. */
const titleClass = (sheet: Sheet, column: number): string =>
  lookOf(sheet.rows[1]?.[column]).includes("n") ? "text-right" : "text-left";

/** The first rows, as a message shows them. */
export function TableStart({ sheet, most }: { sheet: Sheet; most: number }) {
  const [first, ...rest] = sheet.rows;
  const columns = sheet.widths.slice(0, MOST_COLUMNS).map((_, i) => i);
  if (!first)
    return (
      <p className="p-4 text-[var(--pc-text-3)]">
        There is nothing in this table.
      </p>
    );
  return (
    <table className="pc-table">
      <thead>
        <tr>
          {columns.map((i) => (
            <th key={i} scope="col" className={titleClass(sheet, i)}>
              {textIn(first[i])}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rest.slice(0, most).map((row, r) => (
          <tr key={r}>
            {columns.map((i) => (
              <td key={i} className={lookClass(row[i])}>
                {textIn(row[i])}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** How wide a letter of a cell is, about, and what is around its text. */
const LETTER = 8.2;
const AROUND = 26;
/** Rows and columns beyond the edge that are drawn as well, for a quick finger. */
const SPARE_ROWS = 8;
const SPARE_COLUMNS = 3;

type Place = { row: number; column: number };

function GridView({
  sheet,
  size,
  children,
}: {
  sheet: Sheet;
  /** 1 as usual, 2 twice as large. */
  size: number;
  /** What is under the table, such as the names of the sheets. */
  children?: ReactNode;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, left: 0, width: 0, height: 0 });
  const [chosen, choose] = useState<
    | (Place & {
        /** Where it was pressed: a wide or a high one may begin far from there. */
        pressed?: Place;
      })
    | null
  >(null);
  const [touch] = useState(isHandheld);
  const height = Math.round((touch ? 34 : 27) * size);
  // The titles of a CSV file stay in sight, as the letters above Excel's columns do.
  const { titled } = sheet;
  const rows = titled ? sheet.rows.slice(1) : sheet.rows;
  const last = (sheet.hidden?.rows.at(-1) ?? rows.length - 1) + 1;
  const numbers = Math.round((String(last).length * 8 + 18) * size);
  const at = useMemo(
    () =>
      lefts(
        sheet.widths.map((width) =>
          Math.round((width * LETTER + AROUND) * size),
        ),
      ),
    [sheet.widths, size],
  );
  const width = at[at.length - 1];

  useLayoutEffect(() => {
    const { current: el } = scroller;
    if (!el) return;
    let frame = 0;
    const look = () => {
      frame = 0;
      const {
        scrollTop: top,
        scrollLeft: left,
        clientWidth,
        clientHeight,
      } = el;
      setView({ top, left, width: clientWidth, height: clientHeight });
    };
    const later = () => (frame ||= requestAnimationFrame(look));
    look();
    el.addEventListener("scroll", later, { passive: true });
    const measure = new ResizeObserver(later);
    measure.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("scroll", later);
      measure.disconnect();
    };
  }, []);

  const seen = {
    rows: within(view.top, view.height, height, rows.length, SPARE_ROWS),
    columns: drawnCells(at, view.left, view.width, SPARE_COLUMNS),
  };

  // The chosen cell stays in sight, whatever moves it.
  useEffect(() => {
    const { current: el } = scroller;
    if (!el || !chosen) return;
    const { row, column } = chosen.pressed ?? chosen;
    const top = row * height;
    const [left, right] = [at[column], at[column + 1]];
    const [roomY, roomX] = [el.clientHeight - height, el.clientWidth - numbers];
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + height > el.scrollTop + roomY)
      el.scrollTop = top + height - roomY;
    if (left < el.scrollLeft) el.scrollLeft = left;
    else if (right > el.scrollLeft + roomX)
      el.scrollLeft = Math.min(left, right - roomX);
  }, [chosen, at, height, numbers]);

  const onKeyDown = (e: KeyboardEvent) => {
    const { row, column } = chosen ?? { row: 0, column: 0 };
    const page = Math.max(1, Math.floor(view.height / height) - 2);
    const moves: Partial<Record<string, [number, number]>> = {
      ArrowUp: [row - 1, column],
      ArrowDown: [row + 1, column],
      ArrowLeft: [row, column - 1],
      ArrowRight: [row, column + 1],
      PageUp: [row - page, column],
      PageDown: [row + page, column],
      Home: [e.ctrlKey ? 0 : row, 0],
      End: [e.ctrlKey ? rows.length - 1 : row, at.length - 2],
    };
    const to = moves[e.key];
    if (!to || rows.length === 0) return;
    e.preventDefault();
    choose({
      row: Math.min(rows.length - 1, Math.max(0, chosen ? to[0] : row)),
      column: Math.min(at.length - 2, Math.max(0, chosen ? to[1] : column)),
    });
  };

  const merged = useMemo(() => {
    const shift = titled ? 1 : 0;
    return sheet.merged.map(([row, ...rest]): Merged => [row - shift, ...rest]);
  }, [sheet.merged, titled]);
  const mergedAt = useMemo(
    () => new Map(merged.map((each) => [`${each[0]}/${each[1]}`, each])),
    [merged],
  );

  const cellAt = (row: number, column: number) => {
    const cell = rows[row]?.[column];
    const text = textIn(cell);
    const over = mergedAt.get(`${row}/${column}`);
    const isChosen = chosen?.row === row && chosen.column === column;
    if (!text && !over && !isChosen) return null;
    const left = at[column];
    let right = at[Math.min(at.length - 1, column + (over?.[3] ?? 1))];
    // As in Excel, a long text goes on over the empty cells beside it.
    if (!over && !/[nc]/.test(lookOf(cell))) {
      const needs = text.length * LETTER * size + AROUND;
      for (
        let next = column + 1;
        right - left < needs && next < at.length - 1;
        next++
      ) {
        if (textIn(rows[row][next]) || mergedAt.has(`${row}/${next}`)) break;
        right = at[next + 1];
      }
    }
    return (
      <span
        key={column}
        role="gridcell"
        aria-colindex={column + 1}
        aria-selected={isChosen}
        data-column={column}
        className={`pc-grid-cell ${over ? "pc-grid-merged" : ""} ${lookClass(cell)}`}
        style={{
          left: left + numbers,
          width: right - left,
          height: (over ? Math.min(over[2], rows.length - row) : 1) * height,
          lineHeight: `${height}px`,
        }}
      >
        {text.replace(/\s*\n\s*/g, " ⏎ ")}
      </span>
    );
  };

  const columns = Array.from(
    { length: Math.max(0, seen.columns.to - seen.columns.from) },
    (_, i) => seen.columns.from + i,
  );
  /** With the last one before them: merged, or a long text, it may reach into the screen. */
  const columnsIn = (row: number): number[] => {
    let before = seen.columns.from - 1;
    while (
      before >= 0 &&
      !textIn(rows[row][before]) &&
      !mergedAt.has(`${row}/${before}`)
    )
      before--;
    return before < 0 ? columns : [before, ...columns];
  };
  // One that begins above the screen, and reaches into it.
  const fromAbove = merged.filter(
    ([row, , over]) => row < seen.rows.from && row + over > seen.rows.from,
  );
  const drawn = [
    ...new Set([
      ...fromAbove.map(([row]) => row),
      ...Array.from(
        { length: seen.rows.to - seen.rows.from },
        (_, i) => seen.rows.from + i,
      ),
    ]),
  ];
  // Where some are hidden, the others keep the names that they have in the file.
  const letterOf = (column: number) =>
    columnName(sheet.hidden?.columns[column] ?? column);
  const numberOf = (row: number) => (sheet.hidden?.rows[row] ?? row) + 1;
  const nameOf = (column: number) =>
    titled
      ? textIn(sheet.rows[0]?.[column]) || letterOf(column)
      : letterOf(column);
  const text = chosen && textIn(rows[chosen.row]?.[chosen.column]);

  return (
    <div
      className="flex h-full min-h-0 flex-col"
      style={{ fontSize: 13 * size }}
    >
      <div
        ref={scroller}
        data-scrolls
        role="grid"
        aria-label={sheet.name}
        aria-rowcount={rows.length}
        aria-colcount={at.length - 1}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onClick={(e) => {
          const cell = (e.target as Element).closest<HTMLElement>("[data-row]");
          if (!cell || !scroller.current) return;
          const own = (e.target as Element).closest<HTMLElement>(
            "[data-column]",
          );
          const { scrollLeft, scrollTop } = scroller.current;
          const edge = scroller.current.getBoundingClientRect();
          const beside = e.clientX - edge.left - numbers;
          const x = beside + scrollLeft;
          const y = e.clientY - edge.top - height + scrollTop;
          const under = at.findLastIndex((left) => left <= x);
          const row = Number(cell.dataset.row);
          const column = own ? Number(own.dataset.column) : under;
          if (beside >= 0 && column < at.length - 1)
            choose({
              row,
              column,
              pressed: {
                row: Math.min(
                  rows.length - 1,
                  Math.max(row, Math.floor(y / height)),
                ),
                column: Math.min(at.length - 2, Math.max(column, under)),
              },
            });
        }}
        className="pc-grid pc-scroll min-h-0 flex-1 overflow-auto outline-none!"
      >
        <div
          className="relative"
          style={{ width: width + numbers, height: (rows.length + 1) * height }}
        >
          <div
            role="row"
            className="pc-grid-head"
            style={{ height, lineHeight: `${height}px` }}
          >
            <span
              className="pc-grid-corner"
              style={{ width: numbers, height }}
            />
            {columns.map((column) => (
              <span
                key={column}
                role="columnheader"
                aria-colindex={column + 1}
                title={titled ? nameOf(column) : undefined}
                className={
                  titled
                    ? `px-2.5 font-semibold text-[var(--pc-text)] ${titleClass(sheet, column)}`
                    : "text-center"
                }
                style={{
                  left: at[column] + numbers,
                  width: at[column + 1] - at[column],
                  height,
                }}
              >
                {nameOf(column)}
              </span>
            ))}
          </div>
          {columns.map((column) => (
            <span
              key={column}
              aria-hidden="true"
              className="pc-grid-line"
              style={{ left: at[column + 1] + numbers - 1 }}
            />
          ))}
          {drawn.map((row) => (
            <div
              key={row}
              role="row"
              aria-rowindex={row + 1}
              data-row={row}
              className="pc-grid-row"
              style={{ top: (row + 1) * height, height }}
            >
              <span
                role="rowheader"
                className="pc-grid-number"
                style={{ width: numbers, height, lineHeight: `${height}px` }}
              >
                {numberOf(row)}
              </span>
              {columnsIn(row).map((column) => cellAt(row, column))}
            </div>
          ))}
        </div>
      </div>
      {chosen && (
        <div className="pc-scroll flex max-h-[30%] shrink-0 items-start gap-3 overflow-y-auto border-t border-[var(--pc-line)] bg-[var(--pc-side)] px-4 py-2.5 text-[14px]">
          <span className="max-w-[40%] shrink-0 truncate text-[var(--pc-text-3)]">
            {titled
              ? `${nameOf(chosen.column)}, ${chosen.row + 1}`
              : `${letterOf(chosen.column)}${numberOf(chosen.row)}`}
          </span>
          <span
            role="status"
            className="min-w-0 flex-1 select-text whitespace-pre-wrap break-words"
          >
            {text || <span className="text-[var(--pc-text-3)]">Empty</span>}
          </span>
        </div>
      )}
      {children}
    </div>
  );
}

/** All sheets of a file, one at a time, with their names below as in Excel. */
export function SheetsView({
  shown: { sheets },
  size,
}: {
  shown: Sheets;
  size: number;
}) {
  const [open, setOpen] = useState(0);
  const sheet = sheets.at(open);
  if (!sheet)
    return (
      <p className="p-6 text-center text-[var(--pc-text-2)]">
        There are no tables in this file.
      </p>
    );
  const empty = sheet.rows.length === 0;
  const below = (
    <>
      {(sheet.cut || sheet.hidden) && (
        <p className="shrink-0 border-t border-[var(--pc-line)] px-4 py-2 text-[13px] text-[var(--pc-text-2)]">
          {[
            sheet.cut &&
              "This table goes on. Download the file to see all of it.",
            sheet.hidden && "Hidden rows and columns are left out.",
          ]
            .filter(Boolean)
            .join(" ")}
        </p>
      )}
      {sheets.length > 1 && (
        <div
          role="tablist"
          aria-label="Sheets"
          className="pc-scroll flex shrink-0 gap-1 overflow-x-auto border-t border-[var(--pc-line)] bg-[var(--pc-side)] px-2 py-1.5"
        >
          {sheets.map(({ name }, i) => (
            <button
              key={i}
              type="button"
              role="tab"
              aria-selected={i === open}
              onClick={() => setOpen(i)}
              className={`h-8 shrink-0 rounded-md px-3 text-[13.5px] max-md:h-11! ${
                i === open
                  ? "bg-[var(--pc-raised)] font-medium"
                  : "text-[var(--pc-text-2)] hover:bg-[var(--pc-hover)]"
              }`}
            >
              {name || `Sheet ${i + 1}`}
            </button>
          ))}
        </div>
      )}
    </>
  );
  return empty ? (
    <div className="flex h-full flex-col">
      <p className="flex-1 p-6 text-center text-[var(--pc-text-2)]">
        There is nothing in this {sheets.length > 1 ? "sheet" : "table"}.
      </p>
      {below}
    </div>
  ) : (
    <GridView key={open} sheet={sheet} size={size}>
      {below}
    </GridView>
  );
}
