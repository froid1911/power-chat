/**
 * Message formatting without HTML injection: the Markdown in message-text.ts
 * becomes React nodes, and everything else stays text.
 */
import { webhookCardIn, cardWords } from "./webhook-card.js";
import { useDrives } from "@powerhousedao/reactor-browser";
import {
  createContext,
  type CSSProperties,
  Fragment,
  type ReactNode,
  useContext,
} from "react";
import { CopiesCode, Snippet } from "../components/CopyCode.js";
import { FoldPart } from "../components/BotMessage.js";
import { ChangeCard } from "../components/ChangeCard.js";
import { JobCard } from "../components/JobCard.js";
import {
  PrivateOffer,
  SourceLink,
  SourceList,
  SourceMark,
  WithNumbers,
  WithSources,
} from "../components/Sources.js";
import { sourceIn } from "./citations.js";
import { formatTime, useClock24h } from "./clock.js";
import { type Moment, momentIn, stampOf } from "./moments.js";
import { clockNote, onClock } from "./own-clock.js";
import { changeIn, JobCards, jobIn } from "./job-cards.js";
import { ChatLinks, linkTo, readLink } from "./links.js";
import { meansAll, meansThem, type Mentioned } from "./mentions.js";
import { SourceDoor, sourceAt } from "./open-source.js";
import {
  type Align,
  type Block,
  blocksOf,
  claimsAnother,
  isWholePage,
  type Item,
  type List,
  partsOf,
  type Piece,
  piecesOf,
  type Sources,
  titleOf,
  textsOf,
} from "./message-text.js";

/** A link out of the chat. A page of an app next to it opens as a source does. */
function LinkOut({ url, children }: { url: string; children?: ReactNode }) {
  const door = useContext(SourceDoor);
  // Connect may still be loading them, and which are here decides.
  useDrives();
  const source = door && sourceAt(url, window.location.origin);
  // One with a name of its own hides where it leads.
  const title = children ? url : undefined;
  if (source)
    return (
      <SourceLink source={source} app={null} title={title}>
        {children ?? url}
      </SourceLink>
    );
  return (
    <a href={url} target="_blank" rel="noreferrer noopener" title={title}>
      {children ?? url}
    </a>
  );
}

/** A link in a message. One into the chat says where it leads, and stays here. */
export function Link({ url, children }: { url: string; children?: ReactNode }) {
  const links = useContext(ChatLinks);
  if (typeof children === "string" && claimsAnother(children, url))
    return (
      <>
        {children} (<Link url={url} />)
      </>
    );
  const link =
    links && readLink(url, window.location.origin, window.location.pathname);
  // A message of this chat, shown where no chat is open: only its words.
  if (!link && url.startsWith("?")) return <>{children}</>;
  if (!link) return <LinkOut url={url}>{children}</LinkOut>;
  // A link to a channel or conversation this person can't open stays plain text.
  if (links.canOpen && !links.canOpen(link)) {
    return <>{children ?? links.nameOf(link)}</>;
  }
  return (
    <a
      href={url.startsWith("?") ? linkTo(link) : url}
      className="pc-chat-link"
      onClick={(e) => {
        // A new tab or window, where that is asked for.
        if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        links.open(link);
      }}
    >
      {children ?? links.nameOf(link)}
    </a>
  );
}

/** A number that names a source stays on the line of what it belongs to. */
const beforeSource = (text: string, next: Piece | undefined) =>
  typeof next === "object" && next.is === "link" && sourceIn(next.to)
    ? text.replace(/ $/, "\u00a0")
    : text;

/**
 * Whether an @name means anyone where the message is shown. Where nobody
 * knows, each could.
 */
export const MeansSomeone = createContext<(handle: string) => boolean>(
  () => true,
);

/** An @name: in color if it means somebody here, and else only words. */
function Mention({ text, me }: { text: string; me?: Mentioned }) {
  const meansAnyone = useContext(MeansSomeone);
  const handle = text.slice(1);
  if (me && meansThem(handle, me))
    return <span className="pc-mention-chip">{text}</span>;
  if (!meansAnyone(handle) || (me?.all === false && meansAll(handle)))
    return text;
  return <span className="font-medium text-[#ffd08a]">{text}</span>;
}

function LocalTime({ moment }: { moment: Moment }) {
  const { words, title } = onClock(moment, useClock24h());
  return (
    <time
      dateTime={stampOf(moment.at)}
      title={title}
      aria-label={words + ", " + title}
      tabIndex={0}
      className="focus-visible:after:content-['('_attr(title)_')']"
    >
      {words}
    </time>
  );
}

function momentsOf(pieces: Piece[]): Moment[] {
  return pieces.flatMap((piece): Moment[] => {
    if (
      typeof piece === "string" ||
      piece.is === "code" ||
      piece.is === "mention"
    )
      return [];
    if (piece.is !== "link") return momentsOf(piece.in);
    const moment = momentIn(piece.to);
    return moment ? [moment] : [];
  });
}

const drawPieces = (pieces: Piece[], me?: Mentioned): ReactNode[] =>
  pieces.map((piece, i) => {
    if (typeof piece === "string") {
      const words = beforeSource(piece, pieces[i + 1]);
      return /\[\d{1,2}\]/.test(words) ? (
        <WithNumbers key={i} text={words} />
      ) : (
        words
      );
    }
    switch (piece.is) {
      case "b":
        return <strong key={i}>{drawPieces(piece.in, me)}</strong>;
      case "i":
        return <em key={i}>{drawPieces(piece.in, me)}</em>;
      case "s":
        return <s key={i}>{drawPieces(piece.in, me)}</s>;
      case "code":
        return <Snippet key={i}>{piece.text}</Snippet>;
      case "link": {
        const moment = momentIn(piece.to);
        if (moment) return <LocalTime key={i} moment={moment} />;
        // Offers have a line of their own.
        if (piece.to.startsWith("?ask=")) return null;
        if (jobIn(piece.to) || changeIn(piece.to))
          return <Fragment key={i}>{drawPieces(piece.in ?? [], me)}</Fragment>;
        const source = sourceIn(piece.to);
        const [words] = piece.in ?? [];
        if (source)
          return (
            <SourceMark
              key={i}
              source={source}
              words={typeof words === "string" ? words : null}
            >
              {piece.in && drawPieces(piece.in, me)}
            </SourceMark>
          );
        return (
          <CopiesCode key={i} value={false}>
            <Link url={piece.to}>{piece.in && drawPieces(piece.in, me)}</Link>
          </CopiesCode>
        );
      }
      case "mention":
        return <Mention key={i} text={piece.text} me={me} />;
    }
  });
const drawText = (text: string, me?: Mentioned) =>
  drawPieces(piecesOf(text), me);

const drawItem = ({ number, done, text, in: inside }: Item, me?: Mentioned) => (
  <>
    {done !== null && (
      <input
        type="checkbox"
        checked={done}
        readOnly
        tabIndex={-1}
        aria-label={done ? "Done" : "Not done"}
      />
    )}
    {/* The browser writes the numbers, which a copied text then has too. */}
    <span data-number={number ?? undefined}>{drawText(text, me)}</span>
    {drawBlocks(inside, me)}
  </>
);

function drawList({ ordered, loose, items }: List, me?: Mentioned) {
  const drawn = items.map((item, i) => (
    <li
      key={i}
      value={item.number ?? undefined}
      data-task={item.done !== null || undefined}
    >
      {drawItem(item, me)}
    </li>
  ));
  if (!ordered) return <ul data-loose={loose || undefined}>{drawn}</ul>;
  const digits = Math.max(...items.map(({ number }) => `${number}`.length));
  return (
    <ol
      data-loose={loose || undefined}
      style={{ "--digits": digits } as CSSProperties}
    >
      {drawn}
    </ol>
  );
}

const side = (align: Align) => (align ? { textAlign: align } : undefined);

function drawTable(
  { align, head, rows }: Extract<Block, { is: "table" }>,
  me?: Mentioned,
) {
  const cells = (row: string[], Cell: "th" | "td") =>
    row.map((cell, i) => (
      <Cell key={i} style={side(align[i])}>
        {drawText(cell, me)}
      </Cell>
    ));
  return (
    <div className="pc-md-table pc-scroll">
      <table>
        {head.some(Boolean) && (
          <thead>
            <tr>{cells(head, "th")}</tr>
          </thead>
        )}
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>{cells(row, "td")}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function drawBlock(block: Block, me?: Mentioned): ReactNode {
  switch (block.is) {
    case "text":
      return <p>{drawText(block.text, me)}</p>;
    case "heading":
      return (
        <div
          role="heading"
          // Below those of the app.
          aria-level={Math.min(block.level + 2, 6)}
          data-level={block.level}
        >
          {drawText(block.text, me)}
        </div>
      );
    case "list":
      return drawList(block, me);
    case "quote":
      return <blockquote>{drawBlocks(block.in, me)}</blockquote>;
    case "table":
      return drawTable(block, me);
    case "line":
      return <hr />;
    case "sources":
      return <SourceList {...block} />;
    case "offer":
      return <PrivateOffer to={block.to} label={block.label} />;
    case "job":
    case "change":
      return <Proposed to={block.to} title={block.label} />;
  }
}
/** Only under what a bot wrote in the chat: a person could write it, too. */
function Proposed({ to, title }: { to: string; title: string }) {
  const job = jobIn(to);
  const change = changeIn(to);
  const words = <p>{title}</p>;
  if (useContext(JobCards) === null) return words;
  if (change) return <ChangeCard id={change} title={title} words={words} />;
  return job ? <JobCard id={job} title={title} /> : words;
}
const drawBlocks = (blocks: Block[], me?: Mentioned): ReactNode[] =>
  blocks.map((block, i) => <Fragment key={i}>{drawBlock(block, me)}</Fragment>);

export function renderMessage(
  content: string,
  me?: Mentioned,
  /** Draws a block of code, where it is more than its letters. */
  drawCode?: (code: string, language: string) => ReactNode,
  foldable = false,
): ReactNode[] {
  const card = !drawCode && webhookCardIn(content);
  if (card) return [cardWords(card.line)];
  // A page pasted as it is. What it links to and mentions is its own affair.
  if (isWholePage(content)) {
    const page = drawCode?.(content, "html") ?? (
      <span key="page">
        <strong>{titleOf(content) || "Untitled"}</strong> (web page)
      </span>
    );
    return [
      foldable ? (
        <FoldPart key="page" lines={4}>
          {page}
        </FoldPart>
      ) : (
        page
      ),
    ];
  }
  const parts = partsOf(content).map((part) =>
    "code" in part ? part : { blocks: blocksOf(part.text) },
  );
  const sources = parts.flatMap((part) =>
    "code" in part ? [] : part.blocks.filter(isSources),
  );
  // Keep cards and private offers outside the preview, even between
  // paragraphs. Code and prose share the same four lines.
  const drawn: ReactNode[] = [];
  let words: ReactNode[] = [];
  let preview = true;
  const flush = () => {
    if (!words.length) return;
    if (foldable)
      drawn.push(
        <FoldPart key={drawn.length} lines={preview ? 4 : 0}>
          {words}
        </FoldPart>,
      );
    else drawn.push(...words);
    preview = false;
    words = [];
  };
  for (const [i, part] of parts.entries()) {
    if ("code" in part) {
      words.push(
        <Fragment key={i}>
          {drawCode?.(part.code, part.language) ?? (
            <pre>
              <code>{part.code}</code>
            </pre>
          )}
        </Fragment>,
      );
      continue;
    }
    const { blocks } = part;
    const [first] = blocks;
    // Words as they were always shown.
    if (blocks.length === 1 && first.is === "text") {
      words.push(<span key={i}>{drawText(first.text, me)}</span>);
      continue;
    }
    let from = 0;
    const prose = (end: number) => {
      if (end > from)
        words.push(
          <div
            key={`${i}-${from}`}
            className="pc-md"
            data-starts={(i === 0 && from === 0) || undefined}
            data-ends={
              (i === parts.length - 1 && end === blocks.length) || undefined
            }
          >
            {drawBlocks(blocks.slice(from, end), me)}
          </div>,
        );
    };
    if (foldable)
      for (const [at, block] of blocks.entries()) {
        if (block.is !== "job" && block.is !== "change" && block.is !== "offer")
          continue;
        prose(at);
        flush();
        drawn.push(
          <div key={drawn.length} className="pc-md">
            {drawBlock(block, me)}
          </div>,
        );
        from = at + 1;
      }
    prose(blocks.length);
  }
  if (content.includes("](<?time=")) {
    const moments = parts.flatMap((part) =>
      "code" in part
        ? []
        : textsOf(part.blocks).flatMap((text) => momentsOf(piecesOf(text))),
    );
    const note = clockNote(moments);
    if (note)
      words.push(
        <small
          key="clock"
          className="mt-1 block text-[12.5px] leading-5 text-[var(--pc-text-2)]"
        >
          {note}
        </small>,
      );
  }
  flush();
  if (sources.length === 0) return drawn;
  return [
    <WithSources
      key="sources"
      sources={sources}
      // More links to documents than its list has.
      linked={
        content.split("](<?drive=").length - 1 >
        sources.reduce((all, { items }) => all + items.length, 0)
      }
    >
      {drawn}
    </WithSources>,
  ];
}

const isSources = (block: Block): block is Sources => block.is === "sources";

/**
 * One emoji: a keycap such as 1️⃣, a flag, or a picture with what belongs to
 * it. Not Unicode's Emoji_Component: the digits, # and * are among those, and
 * "1412" isn't an emoji.
 */
const EMOJI = String.raw`(?:[0-9#*]\uFE0F?\u20E3|\p{RI}{2}|(?![©®™](?!\uFE0F))\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier}|[\u{E0020}-\u{E007F}]|\u200D\p{Extended_Pictographic})*)`;
const EMOJI_ONLY = new RegExp(`^(?:${EMOJI}\\s*)+$`, "u");
/** Whether a message is nothing but emoji, which are shown big. */
export function isEmojiOnly(content: string): boolean {
  const trimmed = content.trim();
  return trimmed.length > 0 && trimmed.length <= 16 && EMOJI_ONLY.test(trimmed);
}

const dateFmt = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
});
/** A day with its year, such as "24 Oct 2026". */
export const dateOf = (iso: string): string => dateFmt.format(new Date(iso));

const dayFmt = new Intl.DateTimeFormat(undefined, {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
});

function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

export function shortTime(iso: string, is24h: boolean): string {
  return formatTime(new Date(iso), is24h);
}

/** The whole date and time, for a tooltip. */
export function fullTime(iso: string, is24h: boolean): string {
  return formatTime(new Date(iso), is24h, {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

export function stamp(iso: string, is24h: boolean): string {
  const date = new Date(iso);
  const today = new Date();
  // Not 24 hours ago: a day has 23 or 25 when the clocks change.
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const time = formatTime(date, is24h);
  if (sameDay(date, today)) return `Today at ${time}`;
  if (sameDay(date, yesterday)) return `Yesterday at ${time}`;
  return `${dateFmt.format(date)}, ${time}`;
}

export function dayLabel(iso: string): string {
  return dayFmt.format(new Date(iso));
}

export function dayKey(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

export const number = new Intl.NumberFormat();

/** "1 message", "2 messages". */
export function count(n: number, word: string): string {
  return `${number.format(n)} ${word}${n === 1 ? "" : "s"}`;
}

/** More people than these are counted, not named. */
const MAX_NAMED = 10;

/** "Ann, Bob and Cleo reacted with 🎅". */
export function reactedWith(names: readonly string[], emoji: string): string {
  const rest = names.length - MAX_NAMED;
  const said =
    rest > 1 ? [...names.slice(0, MAX_NAMED), `${rest} more`] : [...names];
  const last = said.pop() ?? "Nobody";
  const who = said.length > 0 ? `${said.join(", ")} and ${last}` : last;
  return `${who} reacted with ${emoji}`;
}

export const SHORTCODES: Record<string, string> = {
  fire: "🔥",
  rocket: "🚀",
  eyes: "👀",
  joy: "😂",
  heart: "💜",
  check: "✅",
  tada: "🎉",
  zap: "⚡",
  "+1": "👍",
  thumbsup: "👍",
  pray: "🙏",
  brain: "🧠",
  mindblown: "🤯",
  wave: "👋",
  coffee: "☕",
  bug: "🐛",
  ship: "🚢",
  sparkles: "✨",
  100: "💯",
  smile: "😄",
  sob: "😭",
  thinking: "🤔",
  skull: "💀",
  sunglasses: "😎",
};
