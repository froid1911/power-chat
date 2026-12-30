/**
 * The slides of a PowerPoint file, one below the other. All lengths are
 * shares of a slide's width, so a slide looks the same at any size.
 */
import {
  type CSSProperties,
  createContext,
  memo,
  type RefObject,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import type {
  SlideCell,
  SlideFill,
  SlideLine,
  SlideParagraph,
  SlidePicture,
  SlideRun,
  Slides,
  SlideShape,
  SlideText,
} from "../lib/readers/pptx.js";
import { useNear, useRoom } from "../lib/use-room.js";
import { useUrls } from "../lib/use-urls.js";
import { FileLink } from "./FileMarkdown.js";
import { PageNumber } from "./PageNumber.js";

const MARGIN = 12;

/** Addresses of the pictures in the file, by the name that shapes use. */
const Pictures = createContext<Record<string, string>>({});

/** A share of the slide's width, whatever that is on the screen. */
const wide = (share: number) => `${share}cqw`;

export function SlidesView({
  shown,
  zoom,
  area,
}: {
  shown: Slides;
  zoom: number;
  area: RefObject<HTMLElement | null>;
}) {
  const { slides, height } = shown;
  const room = useRoom(area);
  const all = useRef<HTMLDivElement>(null);
  const pictures = useUrls(shown.pictures);
  // A whole slide fits on the screen.
  const width =
    Math.min(
      room.width - 2 * MARGIN,
      ((room.height - 2 * MARGIN) * 100) / height,
    ) * zoom;
  return (
    <Pictures.Provider value={pictures}>
      <div
        ref={all}
        className="flex w-fit min-w-full flex-col items-center gap-3"
        style={{ padding: MARGIN }}
      >
        {width > 0 &&
          slides.map((slide, i) => (
            <Slide
              key={i}
              slide={slide}
              number={i + 1}
              width={width}
              height={(width * height) / 100}
              area={area}
            />
          ))}
      </div>
      {slides.length > 1 && (
        <PageNumber pages={all} area={area} of={slides.length} />
      )}
    </Pictures.Provider>
  );
}

function Slide({
  slide,
  number,
  width,
  height,
  area,
}: {
  slide: Slides["slides"][number];
  number: number;
  width: number;
  height: number;
  area: RefObject<HTMLElement | null>;
}) {
  const [ref, near] = useNear<HTMLElement>(area, number <= 2);
  const { background, font, shapes } = slide;
  return (
    <section
      ref={ref}
      aria-label={`Slide ${number}`}
      className="pc-slide relative shrink-0 overflow-hidden bg-white text-black shadow-[0_1px_4px_rgba(0,0,0,0.35)]"
      style={{
        ...{ width, height, fontFamily: familyOf(font) },
        ...paintOf(background),
      }}
    >
      {near && background?.is === "picture" && (
        <Paper fill={background} height={(height / width) * 100} />
      )}
      {near && <Shapes shapes={shapes} />}
    </section>
  );
}

/** A picture behind a whole slide. */
const Paper = ({ fill, height }: { fill: SlidePicture; height: number }) => (
  <Outline
    shape={{
      ...{ x: 0, y: 0, w: 100, h: height, turn: 0, flipX: false, flipY: false },
      ...{ outline: null, open: false, line: null, label: null, text: null },
      ...{ table: null, inside: [], missing: null, fill },
    }}
    path={`M0 0H100V${height}H0Z`}
  />
);

const Shapes = memo(({ shapes }: { shapes: SlideShape[] }) =>
  shapes.map((shape, i) => <Shape key={i} shape={shape} />),
);

function Shape({ shape }: { shape: SlideShape }) {
  const { x, y, w, h, turn, flipY, outline, text, table } = shape;
  return (
    <div
      className="absolute"
      style={{
        ...{ left: wide(x), top: wide(y), width: wide(w), height: wide(h) },
        transform: turn ? `rotate(${turn}deg)` : undefined,
      }}
    >
      {outline && <Outline shape={shape} path={outline} />}
      {shape.missing !== null && (
        <p className="pc-slide-missing">{shape.missing}</p>
      )}
      {table && <Table table={table} />}
      {text && <Text text={text} w={w} h={h} over={flipY} />}
      {shape.inside.length > 0 && <Shapes shapes={shape.inside} />}
    </div>
  );
}

/** How a colour looks as a background; pictures are drawn as elements. */
function paintOf(fill: SlideFill | null): CSSProperties {
  if (!fill || fill.is === "picture") return {};
  if (fill.is === "colour") return { background: fill.colour };
  const stops = fill.stops.map(([colour, at]) => `${colour} ${at}%`).join(", ");
  return {
    background: fill.round
      ? `radial-gradient(circle, ${stops})`
      : `linear-gradient(${fill.angle + 90}deg, ${stops})`,
  };
}

/** The outline of a shape with what fills it. */
function Outline({
  shape: { w, h, fill, line, open, flipX, flipY, label, fills, shade },
  path,
}: {
  shape: SlideShape;
  path: string;
}) {
  const id = useId();
  // A line has no height, and a drawing without one isn't drawn.
  const [width, height] = [Math.max(1, w), Math.max(1, h)];
  const flips = `scale(${flipX ? -1 : 1}, ${flipY ? -1 : 1})`;
  const paint =
    open || !fill || fill.is === "picture"
      ? "none"
      : fill.is === "colour"
        ? fill.colour
        : `url(#${id})`;
  const colours =
    fill?.is === "gradient"
      ? fill.stops.map(([colour]) => colour)
      : fill?.is === "colour"
        ? [fill.colour]
        : [];
  // Between two parts side by side the slide shines through: one of all lies
  // under them, unless that would show through the parts.
  const parts =
    fills && fills.length > 1 && !colours.some((each) => each.includes("/"))
      ? [fills.join(""), ...fills]
      : fills;
  return (
    <svg
      {...(label
        ? { role: "img", "aria-label": label }
        : { "aria-hidden": true })}
      viewBox={`0 0 ${width} ${height}`}
      className="absolute top-0 left-0 max-w-none overflow-visible"
      style={{
        ...{ width: wide(width), height: wide(height) },
        transform: flipX || flipY ? flips : undefined,
        transformOrigin: `${wide(w / 2)} ${wide(h / 2)}`,
      }}
    >
      {fill?.is === "gradient" && (
        <Gradient id={id} fill={fill} over={fills && [w, h]} />
      )}
      {fill?.is === "picture" && (
        <PictureFill id={id} fill={fill} paths={fills ?? [path]} w={w} h={h} />
      )}
      {paint !== "none" &&
        parts?.map((each, i) => (
          <path key={i} d={each} fillRule="evenodd" fill={paint} />
        ))}
      {shade && fill && <path d={shade} fill="#000" fillOpacity={0.2} />}
      {line && (line.start || line.end) && (
        <Arrow id={`${id}-end`} line={line} />
      )}
      <path
        d={path}
        fillRule="evenodd"
        fill={fills ? "none" : paint}
        {...(line && {
          stroke: line.colour,
          strokeWidth: line.width,
          strokeDasharray: line.dashes
            ?.map((length) => length * line.width)
            .join(" "),
          markerStart: line.start ? `url(#${id}-end)` : undefined,
          markerEnd: line.end ? `url(#${id}-end)` : undefined,
        })}
      />
    </svg>
  );
}

/** A picture within an outline: stretched or repeated. */
function PictureFill({
  id,
  fill: { name, crop, free, tile, tones, opacity },
  paths,
  w,
  h,
}: {
  id: string;
  fill: SlidePicture;
  paths: string[];
  w: number;
  h: number;
}) {
  const href = useContext(Pictures)[name];
  const size = useSize(tile && href);
  if (!href || (tile && !size)) return null;
  const filter = tones ? `url(#${id}-tones)` : undefined;
  const fits = { preserveAspectRatio: "none", href };
  // What is left of the picture fills what isn't left free of the shape.
  const across = (w * (1 - free[1] - free[3])) / (1 - crop[1] - crop[3]);
  const along = (h * (1 - free[0] - free[2])) / (1 - crop[0] - crop[2]);
  return (
    <g opacity={opacity < 1 ? opacity : undefined}>
      {tones && <Tones id={`${id}-tones`} tones={tones} />}
      {tile && size ? (
        <>
          <pattern
            id={id}
            patternUnits="userSpaceOnUse"
            {...{ width: size[0] * tile[0], height: size[1] * tile[1] }}
          >
            <image
              {...fits}
              {...{ width: size[0] * tile[0], height: size[1] * tile[1] }}
            />
          </pattern>
          {paths.map((path, i) => (
            <path key={i} d={path} fill={`url(#${id})`} filter={filter} />
          ))}
        </>
      ) : (
        <>
          <clipPath id={id}>
            {paths.map((path, i) => (
              <path key={i} d={path} clipRule="evenodd" />
            ))}
          </clipPath>
          <g clipPath={`url(#${id})`}>
            <image
              {...fits}
              {...{ width: across, height: along, filter }}
              x={w * free[3] - across * crop[3]}
              y={h * free[0] - along * crop[0]}
            />
          </g>
        </>
      )}
    </g>
  );
}

/** How many pixels a picture has. */
function useSize(url: string | null | undefined) {
  const [size, setSize] = useState<[number, number] | null>(null);
  useEffect(() => {
    if (!url) return;
    const picture = new Image();
    picture.addEventListener("load", () =>
      setSize([picture.naturalWidth || 1, picture.naturalHeight || 1]),
    );
    picture.src = url;
  }, [url]);
  return size;
}

/** Draws a picture in two colours: one for its dark, one for its light. */
const Tones = ({
  id,
  tones,
}: {
  id: string;
  tones: NonNullable<SlidePicture["tones"]>;
}) => {
  const [r, g, b] = [0, 1, 2].map((part) =>
    tones.map((tone) => tone[part] / 255).join(" "),
  );
  const grey = "0.299 0.587 0.114 0 0 ";
  return (
    <filter
      id={id}
      colorInterpolationFilters="sRGB"
      x="0"
      y="0"
      width="1"
      height="1"
    >
      <feColorMatrix values={`${grey.repeat(3)}0 0 0 1 0`} />
      <feComponentTransfer>
        <feFuncR type="table" tableValues={r} />
        <feFuncG type="table" tableValues={g} />
        <feFuncB type="table" tableValues={b} />
      </feComponentTransfer>
    </filter>
  );
};

function Gradient({
  id,
  fill: { angle, round, stops },
  over,
}: {
  id: string;
  fill: Extract<SlideFill, { is: "gradient" }>;
  /** The size to run over, where it isn't that of the path it fills. */
  over?: [number, number];
}) {
  const colours = stops.map(([colour, at], i) => (
    <stop key={i} offset={`${at}%`} stopColor={colour} />
  ));
  const box = over && {
    gradientUnits: "userSpaceOnUse",
    gradientTransform: `scale(${over.join(" ")})`,
  };
  if (round)
    return (
      <radialGradient id={id} {...{ cx: 0.5, cy: 0.5, r: 0.5 }} {...box}>
        {colours}
      </radialGradient>
    );
  const [x, y] = [Math.cos, Math.sin].map(
    (of) => of((angle * Math.PI) / 180) / 2,
  );
  return (
    <linearGradient
      id={id}
      {...{ x1: 0.5 - x, y1: 0.5 - y, x2: 0.5 + x, y2: 0.5 + y }}
      {...box}
    >
      {colours}
    </linearGradient>
  );
}

const Arrow = ({ id, line }: { id: string; line: SlideLine }) => (
  <marker
    id={id}
    viewBox="0 0 10 10"
    {...{ refX: 7, refY: 5, markerWidth: 5, markerHeight: 5 }}
    orient="auto-start-reverse"
  >
    <path d="M0 0L10 5L0 10Z" fill={line.colour} />
  </marker>
);

const familyOf = (font: string | null) =>
  // Calibri and Cambria are Microsoft's own; these two take the same room.
  font
    ? `"${font}", ${font === "Cambria" ? "Caladea, serif" : "Carlito, sans-serif"}`
    : undefined;

function Text({
  text,
  w,
  h,
  over,
}: {
  text: SlideText;
  w: number;
  h: number;
  /** The shape stands on its head, and its text with it. */
  over: boolean;
}) {
  const { turn, inset, anchor, columns, wraps, paragraphs } = text;
  const turned = turn !== 0;
  const degrees = turn + (over ? 180 : 0);
  return (
    <div
      className="absolute flex flex-col"
      style={{
        ...(turned
          ? {
              ...{ left: wide((w - h) / 2), top: wide((h - w) / 2) },
              ...{ width: wide(h), height: wide(w) },
            }
          : { inset: 0 }),
        transform: degrees ? `rotate(${degrees}deg)` : undefined,
        justifyContent: anchor === "center" ? anchor : `flex-${anchor}`,
        padding: inset.map(wide).join(" "),
      }}
    >
      <div
        style={{
          columnCount: columns > 1 ? columns : undefined,
          whiteSpace: wraps ? "pre-wrap" : "pre",
        }}
      >
        {paragraphs.map((paragraph, i) => (
          <Paragraph key={i} paragraph={paragraph} first={i === 0} />
        ))}
      </div>
    </div>
  );
}

function Paragraph({
  paragraph,
  first,
}: {
  paragraph: SlideParagraph;
  first: boolean;
}) {
  const { runs, align, left, bullet, above, below, line, size } = paragraph;
  return (
    <p
      style={{
        textAlign: align,
        marginTop: first ? 0 : wide(above),
        marginBottom: wide(below),
        paddingLeft: wide(left),
        textIndent: wide(paragraph.first),
        fontSize: wide(size),
        lineHeight: "share" in line ? line.share * 1.2 : wide(line.fixed),
      }}
    >
      {bullet && (
        <span
          className="inline-block"
          style={{
            minWidth: paragraph.first < 0 ? wide(-paragraph.first) : undefined,
            marginRight: paragraph.first < 0 ? undefined : "0.4em",
            textIndent: 0,
            fontSize: wide(bullet.size),
            color: bullet.colour ?? undefined,
          }}
        >
          {bullet.text}
        </span>
      )}
      {runs.map((run, i) => (
        <Run key={i} run={run} />
      ))}
      {/* The last break of a line would be none. */}
      {(runs.at(-1)?.text.endsWith("\n") ?? true) && <br />}
    </p>
  );
}

function Run({ run }: { run: SlideRun }) {
  const lines = [run.under && "underline", run.struck && "line-through"];
  const text = (
    <span
      style={{
        fontSize: wide(run.raised ? run.size * 0.66 : run.size),
        fontWeight: run.bold ? 700 : undefined,
        fontStyle: run.italic ? "italic" : undefined,
        textDecoration: lines.filter(Boolean).join(" ") || undefined,
        verticalAlign: run.raised ?? undefined,
        color: run.colour ?? undefined,
        fontFamily: familyOf(run.font),
        textTransform: run.caps ? "uppercase" : undefined,
      }}
    >
      {run.text}
    </span>
  );
  return run.to ? <FileLink to={run.to}>{text}</FileLink> : text;
}

const Table = ({ table }: { table: NonNullable<SlideShape["table"]> }) => (
  <table
    className="absolute top-0 left-0 w-full table-fixed border-collapse"
    style={paintOf(table.fill)}
  >
    <colgroup>
      {table.columns.map((width, i) => (
        <col key={i} style={{ width: `${width}%` }} />
      ))}
    </colgroup>
    <tbody>
      {table.rows.map((row, r) => (
        <tr key={r} style={{ height: wide(row.height) }}>
          {row.cells.map((cell, c) => (
            <Cell key={c} cell={cell} />
          ))}
        </tr>
      ))}
    </tbody>
  </table>
);

/** A picture behind a cell, which is as large as its row and columns make it. */
function CellPicture({ fill }: { fill: SlidePicture }) {
  // Stretched, it takes the shape of the cell. Repeated, it keeps its own.
  const size = fill.tile ? wide(100) : "100%";
  return (
    <div aria-hidden="true" className="absolute inset-0 -z-10 overflow-hidden">
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className="absolute top-0 left-0 max-w-none overflow-visible"
        style={{ width: size, height: size }}
      >
        <PictureFill
          id={useId()}
          fill={fill}
          paths={[`M0 0H100V${fill.tile ? 1000 : 100}H0Z`]}
          {...{ w: 100, h: 100 }}
        />
      </svg>
    </div>
  );
}

function Cell({
  cell: { text, columns, rows, fill, lines },
}: {
  cell: SlideCell;
}) {
  const [top, right, bottom, left] = lines.map((line) =>
    line ? `${wide(line.width)} solid ${line.colour}` : undefined,
  );
  return (
    <td
      colSpan={columns > 1 ? columns : undefined}
      rowSpan={rows > 1 ? rows : undefined}
      className={fill?.is === "picture" ? "relative isolate" : undefined}
      style={{
        ...paintOf(fill),
        ...{ borderTop: top, borderRight: right },
        ...{ borderBottom: bottom, borderLeft: left },
        padding: text?.inset.map(wide).join(" "),
        verticalAlign: { start: "top", center: "middle", end: "bottom" }[
          text?.anchor ?? "start"
        ],
        whiteSpace: "pre-wrap",
      }}
    >
      {fill?.is === "picture" && <CellPicture fill={fill} />}
      {text && (
        <div
          style={
            text.turn
              ? {
                  writingMode: "vertical-rl",
                  rotate: text.turn === 270 ? "180deg" : undefined,
                }
              : undefined
          }
        >
          {text.paragraphs.map((paragraph, i) => (
            <Paragraph key={i} paragraph={paragraph} first={i === 0} />
          ))}
        </div>
      )}
    </td>
  );
}
