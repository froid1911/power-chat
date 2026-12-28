import { botFolds, useBotFolding } from "../lib/bot-fold.js";
import { useMessageOpen } from "./BotMessage.js";
import { Fragment, useId } from "react";
import { Link } from "../lib/format.js";
import {
  type Card,
  type CardPiece,
  cardWords,
  sideBySide,
} from "../lib/webhook-card.js";
import { ChevronIcon } from "./icons.js";
import { WebhookMark } from "./WebhookMark.js";

function pieces(parts: CardPiece[], line = false) {
  const last = parts.findLastIndex((p) => typeof p !== "string" && "mark" in p);
  return parts.map((p, i) => {
    if (typeof p === "string") return p;
    if ("strong" in p) return <strong key={i}>{p.strong}</strong>;
    if ("link" in p)
      return (
        <Link key={i} url={p.url}>
          {p.link}
        </Link>
      );
    return (
      <Fragment key={i}>
        {sideBySide(parts, i) && " "}
        <WebhookMark piece={p} quiet={line && i < last} />
      </Fragment>
    );
  });
}

const order = [
  "status",
  "priority",
  "assigned to",
  "assignee",
  "due",
  "project",
  "labels",
  "comments",
];
const rank = ({ name }: { name: string }) => {
  const index = order.indexOf(name.toLowerCase());
  return index < 0 ? order.length : index;
};

function Details({ card, when }: { card: Card; when: string }) {
  const { facts, quotes, open } = card;
  const description = ({ name }: { name: string }) =>
    Number(name.toLowerCase() === "description");
  return (
    <div className="my-2 w-full max-w-[560px] space-y-3 rounded-xl border border-[var(--pc-raised)] bg-[var(--pc-side)] p-4 text-[14px] leading-[1.55]">
      <dl className="grid grid-cols-[minmax(0,32%)_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1.5 sm:grid-cols-[7rem_minmax(0,1fr)]">
        {[...facts]
          .sort((a, b) => rank(a) - rank(b))
          .map(({ name, value }, i) => (
            <Fragment key={i}>
              <dt className="text-[12.5px] text-[var(--pc-text-2)]">{name}</dt>
              <dd>{pieces(value)}</dd>
            </Fragment>
          ))}
        <dt className="text-[12.5px] text-[var(--pc-text-2)]">When</dt>
        <dd>{when}</dd>
      </dl>
      {[...quotes]
        .sort((a, b) => description(a) - description(b))
        .map(({ name, text }, i) => (
          <section key={i}>
            <h4 className="mb-1 text-[12.5px] font-semibold text-[var(--pc-text-2)]">
              {name}
            </h4>
            <p>{text}</p>
          </section>
        ))}
      {open && (
        <div className="font-medium">
          <Link url={open.url}>{open.name}</Link>
        </div>
      )}
    </div>
  );
}

export function WebhookCard({
  foldId,
  newest,
  highlighted,
  card,
  when,
  time,
}: {
  foldId: string;
  newest: boolean;
  highlighted: boolean;
  card: Card;
  /** Its date and time, among the details. */
  when: string;
  /** Said in the line, where nothing else around it does. */
  time?: string;
}) {
  const enabled = useBotFolding();
  const [open, setExpanded] = useMessageOpen(foldId, newest, highlighted);
  const expanded = !enabled || open;
  const id = useId();
  const label = expanded ? "See less" : "See more";
  const more = card.facts.length + card.quotes.length > 0;
  const line = pieces(card.line, true);
  // Keep one change and its button together when the title wraps. Several
  // changes follow a colon, which stays at the title and wraps as it goes.
  const after =
    card.line.findLastIndex((p) => typeof p !== "string" && "link" in p) + 1;
  const next = card.line[after];
  const transition =
    after > 0 &&
    typeof next === "string" &&
    next.startsWith(" ") &&
    card.line.slice(after).some((p) => typeof p !== "string" && "mark" in p);
  const split = transition ? after : line.length;
  return (
    <div
      className={`pc-message-text leading-6 ${more ? "pointer-coarse:min-h-10" : ""}`}
    >
      {line.slice(0, split)}
      {(transition || more) && " "}
      <div
        className={
          expanded
            ? "contents"
            : "inline-block max-w-full align-baseline whitespace-normal"
        }
      >
        {line.slice(split)}
        {more && (
          <div id={id} hidden={!expanded}>
            {expanded && <Details card={card} when={when} />}
          </div>
        )}
        {more && enabled && (
          <>
            {transition && !expanded && " "}
            <button
              type="button"
              data-card-toggle
              aria-controls={id}
              aria-expanded={expanded}
              aria-label={label + " about " + cardWords(card.line)}
              onClick={() => {
                botFolds.remember(foldId, !expanded);
                setExpanded(!expanded);
              }}
              className="relative inline-flex h-6 min-w-[84px] cursor-pointer items-center justify-center gap-1 rounded-md border border-[var(--pc-raised)] bg-[var(--pc-hover)] px-1.5 align-middle text-[12.5px] font-medium text-[var(--pc-text)] hover:bg-[var(--pc-raised)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--pc-amber)] pointer-coarse:my-1 pointer-coarse:after:absolute pointer-coarse:after:-inset-y-[11px] pointer-coarse:after:inset-x-0"
            >
              {label}
              <ChevronIcon size={14} className={expanded ? "rotate-180" : ""} />
            </button>
          </>
        )}
        {time && (
          <span className="ml-1.5 text-[11.5px] whitespace-nowrap text-[var(--pc-text-3)]">
            {time}
          </span>
        )}
      </div>
    </div>
  );
}
