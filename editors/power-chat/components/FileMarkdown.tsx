/** Markdown as the page it means. What it is made of comes from readers/markdown.ts. */
import {
  createContext,
  memo,
  type ReactNode,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ChatLinks, readLink } from "../lib/links.js";
import type {
  Align,
  Block,
  Inline,
  Item,
  Markdown,
  Tone,
} from "../lib/readers/markdown.js";
import { usePortions } from "../lib/use-portions.js";
import { drawPieces } from "./FileText.js";
import { ImageIcon } from "./icons.js";

/** Goes to a heading or a footnote of the same text. */
const GoTo = createContext<((name: string) => void) | null>(null);

/** A link in a file, followed as one in a message: into the chat, or in a new tab. */
export function FileLink({
  to,
  children,
}: {
  to: string;
  children: ReactNode;
}) {
  const links = useContext(ChatLinks);
  const goTo = useContext(GoTo);
  if (to.startsWith("#")) {
    let name = to.slice(1);
    try {
      name = decodeURIComponent(name);
    } catch {
      // It is written as it is meant.
    }
    return (
      <a
        href={to}
        onClick={(e) => {
          e.preventDefault();
          goTo?.(name.toLowerCase());
        }}
      >
        {children}
      </a>
    );
  }
  const link = links && readLink(to, window.location.origin);
  return (
    <a
      href={to}
      target="_blank"
      rel="noreferrer noopener"
      title={to}
      onClick={(e) => {
        if (!link || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        links.open(link);
      }}
    >
      {children}
    </a>
  );
}

const drawLine = (line: Inline[]): ReactNode[] =>
  line.map((piece, i) => {
    if (typeof piece === "string") return piece;
    switch (piece.is) {
      case "b":
        return <strong key={i}>{drawLine(piece.in)}</strong>;
      case "i":
        return <em key={i}>{drawLine(piece.in)}</em>;
      case "s":
        return <s key={i}>{drawLine(piece.in)}</s>;
      case "u":
        return <u key={i}>{drawLine(piece.in)}</u>;
      case "mark":
        return <mark key={i}>{drawLine(piece.in)}</mark>;
      case "code":
        return <code key={i}>{drawLine(piece.in)}</code>;
      case "kbd":
        return <kbd key={i}>{drawLine(piece.in)}</kbd>;
      case "sub":
        return <sub key={i}>{drawLine(piece.in)}</sub>;
      case "sup":
        return <sup key={i}>{drawLine(piece.in)}</sup>;
      case "br":
        return <br key={i} />;
      case "link":
        return (
          <FileLink key={i} to={piece.to}>
            {drawLine(piece.in)}
          </FileLink>
        );
      case "note":
        return (
          <sup key={i}>
            <FileLink to={`#note:${piece.label}`}>{piece.label}</FileLink>
          </sup>
        );
      case "picture":
        return <Picture key={i} picture={piece} />;
    }
  });

/** One from elsewhere is only named: loading it would tell its owner who reads this. */
function Picture({ picture }: { picture: Extract<Inline, { is: "picture" }> }) {
  const { name, to, own } = picture;
  if (own) return <img src={own} alt={name} />;
  const inside = (
    <>
      <ImageIcon size={15} /> {name}
    </>
  );
  return to ? (
    <span className="pc-doc-picture">
      <FileLink to={to}>{inside}</FileLink>
    </span>
  ) : (
    <span className="pc-doc-picture">{inside}</span>
  );
}

const side = (align: Align | undefined) =>
  align ? { textAlign: align } : undefined;

const TONES: Record<Tone, string> = {
  note: "Note",
  tip: "Tip",
  important: "Important",
  warning: "Warning",
  caution: "Caution",
};

function ListItem({ item, loose }: { item: Item; loose: boolean }) {
  return (
    <li data-task={item.done !== null || undefined}>
      {item.done !== null && (
        <input
          type="checkbox"
          checked={item.done}
          readOnly
          tabIndex={-1}
          aria-label={item.done ? "Done" : "Not done"}
        />
      )}
      {item.in.map((block, i) =>
        block.is === "text" && !loose ? (
          <span key={i}>{drawLine(block.in)}</span>
        ) : (
          <DrawBlock key={i} block={block} />
        ),
      )}
    </li>
  );
}

/** Drawn in portions: browsers lay a table out as a whole. */
function Table({
  table: { align, head, rows, more },
}: {
  table: Extract<Block, { is: "table" }>;
}) {
  const drawn = usePortions(rows.length, 60);
  return (
    <div className="pc-doc-table pc-scroll">
      <table>
        {head.some((cell) => cell.length > 0) && (
          <thead>
            <tr>
              {head.map((cell, i) => (
                <th key={i} style={side(align[i])}>
                  {drawLine(cell)}
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {rows.slice(0, drawn).map((row, r) => (
            <tr key={r}>
              {row.map((cell, i) => (
                <td key={i} style={side(align[i])}>
                  {drawLine(cell)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {more && <p>This table goes on.</p>}
    </div>
  );
}

const DrawBlock = memo(function DrawBlock({ block }: { block: Block }) {
  switch (block.is) {
    case "heading": {
      const Heading = `h${block.level}` as "h1";
      return (
        <Heading data-name={block.id} style={side(block.align)}>
          {drawLine(block.in)}
        </Heading>
      );
    }
    case "text":
      return <p style={side(block.align)}>{drawLine(block.in)}</p>;
    case "code":
      return (
        <pre className="pc-scroll">
          <code>{drawPieces(block.pieces)}</code>
        </pre>
      );
    case "quote":
      return (
        <blockquote data-tone={block.tone ?? undefined}>
          {block.tone && <p className="pc-doc-tone">{TONES[block.tone]}</p>}
          {block.in.map((each, i) => (
            <DrawBlock key={i} block={each} />
          ))}
        </blockquote>
      );
    case "list": {
      const items = block.items.map((item, i) => (
        <ListItem key={i} item={item} loose={block.loose} />
      ));
      return block.start === null ? (
        <ul>{items}</ul>
      ) : (
        <ol start={block.start}>{items}</ol>
      );
    }
    case "table":
      return <Table table={block} />;
    case "notes":
      return (
        <section className="pc-doc-notes" aria-label="Footnotes">
          {/* No heading has a colon in its name. */}
          {block.notes.map(({ label, in: inside }) => (
            <div key={label} data-name={`note:${label.toLowerCase()}`}>
              <sup>{label}</sup>
              <div>
                {inside.map((each, i) => (
                  <DrawBlock key={i} block={each} />
                ))}
              </div>
            </div>
          ))}
        </section>
      );
    case "line":
      return <hr />;
  }
});

export function MarkdownView({
  shown,
  most = Infinity,
  onUnfold,
}: {
  shown: Markdown;
  /** Draw only so many blocks, where no more can be seen. */
  most?: number;
  /** Shows the rest of it, while that is folded away. */
  onUnfold?: () => void;
}) {
  const total = Math.min(shown.blocks.length, most);
  const drawn = usePortions(total, 80);
  const root = useRef<HTMLDivElement>(null);
  const [wanted, setWanted] = useState<string | null>(null);
  const goTo = useCallback(
    (name: string) => {
      onUnfold?.();
      setWanted(name);
    },
    [onUnfold],
  );
  // What is far down is drawn only some portions after it was asked for.
  useLayoutEffect(() => {
    if (wanted === null || onUnfold) return;
    const names =
      root.current?.querySelectorAll<HTMLElement>("[data-name]") ?? [];
    const placeOf = (name: string) =>
      [...names].find(({ dataset }) => dataset.name === name);
    // Whoever writes a link to a footnote by hand calls it `#note-1`.
    const place = placeOf(wanted) ?? placeOf(wanted.replace(/^note-/, "note:"));
    if (!place && drawn < total) return;
    // As on a web page, `#top` is the beginning unless something has that name.
    const there = place ?? (wanted === "top" ? root.current : null);
    there?.scrollIntoView({ block: "start" });
    setWanted(null);
  }, [wanted, onUnfold, drawn, total]);
  return (
    <GoTo.Provider value={goTo}>
      <div ref={root} className="pc-doc">
        {shown.blocks.slice(0, drawn).map((block, i) => (
          <DrawBlock key={i} block={block} />
        ))}
      </div>
    </GoTo.Provider>
  );
}
