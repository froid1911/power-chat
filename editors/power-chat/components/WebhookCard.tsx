import { botFolds, useBotFolding } from "../lib/bot-fold.js";
import { useMessageOpen } from "./BotMessage.js";
import { type CSSProperties, Fragment, useId } from "react";
import { cardOnClock } from "../lib/own-clock.js";
import { useClock24h } from "../lib/clock.js";
import { Link } from "../lib/format.js";
import {
  appNamedIn,
  coloursOf,
  type PageApp,
  signOf,
  titleOn,
} from "../lib/page-worlds.js";
import {
  type Card,
  type CardPiece,
  cardWords,
  sideBySide,
} from "../lib/webhook-card.js";
import { ChevronIcon } from "./icons.js";
import { WebhookMark } from "./WebhookMark.js";

function pieces(
  parts: CardPiece[],
  is24h: boolean,
  line = false,
  grounds?: string[],
) {
  const last = parts.findLastIndex((p) => typeof p !== "string" && "mark" in p);
  return parts.map((p, i) => {
    if (typeof p === "string") return cardOnClock(p, is24h);
    if ("strong" in p)
      return <strong key={i}>{cardOnClock(p.strong, is24h)}</strong>;
    if ("link" in p)
      return (
        <Link key={i} url={p.url}>
          {cardOnClock(p.link, is24h)}
        </Link>
      );
    return (
      <Fragment key={i}>
        {sideBySide(parts, i) && " "}
        <WebhookMark
          piece={{ ...p, mark: cardOnClock(p.mark, is24h) }}
          quiet={line && i < last}
          grounds={grounds}
        />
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

/** What stands in a mark says most: it is seen first, beside its app. */
const isState = ({ name, value }: Card["facts"][number]) =>
  /^(?:status|priority|project)$/i.test(name) &&
  value.every((one) => typeof one !== "string" && "mark" in one);

/** The colours of the app that a card leads to, by the chat's own names. */
function looksOf(app: PageApp): CSSProperties {
  const of = coloursOf(app);
  const title = titleOn(app);
  return {
    "--pc-side": of.background,
    "--pc-chat": of.card,
    "--pc-raised": of.border,
    "--pc-hover": of.secondary,
    "--pc-text": of.foreground,
    "--pc-text-2": of["muted-foreground"],
    "--card-act": of.primary,
    "--card-on-act": of["primary-foreground"],
    "--card-title": title
      ? `linear-gradient(100deg, ${title.from} 35%, ${title.to})`
      : of.card,
    "--card-on-title": title?.text ?? of.foreground,
    borderRadius: signOf(app).radius + 4,
  } as CSSProperties;
}

const SMALL = "text-[12.5px] leading-5 text-[var(--pc-text-2)]";

function Details({ card, when }: { card: Card; when: string }) {
  const { facts, quotes, open } = card;
  const is24h = useClock24h();
  const app = appNamedIn(open?.name ?? "");
  const sign = app && signOf(app);
  const title = app && titleOn(app);
  const states = facts.filter(isState).sort((a, b) => rank(a) - rank(b));
  const others = facts
    .filter((one) => !isState(one))
    .sort((a, b) => rank(a) - rank(b));
  const hasHead = sign !== null || states.length > 0;
  // An app may say itself when it was, and the message says when it came.
  const saysWhen = facts.some(({ name }) => /^when$/i.test(name));
  const isAbout = ({ name }: { name: string }) =>
    name.toLowerCase() === "description";
  const said = (those: Card["quotes"]) =>
    those.map(({ name, text }, i) => (
      <section key={i}>
        <h4 className={SMALL}>{name}</h4>
        <p className="max-w-[72ch] whitespace-pre-line">
          {cardOnClock(text, is24h)}
        </p>
      </section>
    ));
  return (
    <div
      className="my-1.5 w-full max-w-[560px] overflow-hidden rounded-xl border border-[var(--pc-raised)] bg-[var(--pc-side)] text-[14px] leading-[1.5] text-[var(--pc-text)]"
      style={app ? looksOf(app) : undefined}
    >
      {hasHead && (
        <div
          className="flex flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-[var(--pc-raised)] px-3.5 py-2.5"
          style={
            app
              ? ({
                  background: "var(--card-title)",
                  color: "var(--card-on-title)",
                  // The words of the marks go by this one.
                  "--pc-text": "var(--card-on-title)",
                  // On a light one, what else is in them turns around, too.
                  ...(title?.text && {
                    "--pc-text-2": title.text,
                    "--pc-chat": title.from,
                  }),
                } as CSSProperties)
              : undefined
          }
        >
          {sign && (
            <span className="mr-1 inline-flex items-center gap-2 font-semibold">
              <span
                aria-hidden
                className="size-6 shrink-0 rounded-[5px] bg-cover"
                style={{ backgroundImage: sign.icon }}
              />
              {sign.name}
            </span>
          )}
          {states.map(({ name, value }, i) => (
            <span key={i} title={name}>
              <span className="sr-only">{name}: </span>
              {pieces(
                value,
                is24h,
                false,
                title ? [title.from, title.to] : undefined,
              )}
            </span>
          ))}
          {/* On a phone it stands among the facts, or it had a line of its own. */}
          <span className="ml-auto text-[12.5px] opacity-85 max-sm:hidden!">
            {when}
          </span>
        </div>
      )}
      <div
        className={`space-y-2.5 px-3.5 py-3 ${hasHead && others.length + quotes.length === 0 && !open ? "sm:hidden!" : ""}`}
      >
        {said(quotes.filter((one) => !isAbout(one)))}
        <dl
          className={`flex flex-wrap gap-x-6 gap-y-2 ${others.length > 0 || !hasHead ? "" : "sm:hidden!"}`}
        >
          {others.map(({ name, value }, i) => (
            <div key={i} className="min-w-0">
              <dt className={SMALL}>{name}</dt>
              <dd className="break-words">{pieces(value, is24h)}</dd>
            </div>
          ))}
          {!saysWhen && (
            <div className={hasHead ? "sm:hidden!" : ""}>
              <dt className={SMALL}>When</dt>
              <dd>{when}</dd>
            </div>
          )}
        </dl>
        {said(quotes.filter(isAbout))}
        {open &&
          (app ? (
            <div className="pt-0.5 [&_a]:inline-flex! [&_a]:h-8! [&_a]:items-center! [&_a]:rounded-md! [&_a]:bg-[var(--card-act)]! [&_a]:px-3! [&_a]:text-[13px]! [&_a]:font-medium! [&_a]:text-[var(--card-on-act)]! [&_a]:no-underline! pointer-coarse:[&_a]:h-10!">
              <Link url={open.url}>{open.name}</Link>
            </div>
          ) : (
            <div className="font-medium">
              <Link url={open.url}>{open.name}</Link>
            </div>
          ))}
      </div>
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
  const more = card.facts.length + card.quotes.length > 0 || !!card.open;
  const line = pieces(card.line, useClock24h(), true);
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
