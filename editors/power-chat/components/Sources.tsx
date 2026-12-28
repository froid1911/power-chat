/**
 * Where a bot's answer comes from: numbers in its text, and under it the
 * documents they stand for. A click opens one in this tab, as the apps
 * themselves do, and back leads to the same place in the chat.
 */
import {
  useDrives,
  useLinkProps,
  useVetraPackages,
} from "@powerhousedao/reactor-browser";
import {
  createContext,
  Fragment,
  type ReactNode,
  useContext,
  useMemo,
  useState,
} from "react";
import { addressOf, type Place } from "../lib/app-places.js";
import {
  kindLook,
  kindName,
  offerIn,
  type Source,
  sourceIn,
} from "../lib/citations.js";
import type { Sources } from "../lib/message-text.js";
import { placeFound, placeNow, SourceDoor } from "../lib/open-source.js";
import { useBotFaces } from "../lib/profiles.js";
import { AskAlone, MyQuestion } from "../lib/private-question.js";
import { CopiesCode } from "./CopyCode.js";
import {
  BriefcaseIcon,
  FileIcon,
  LayersIcon,
  MapIcon,
  NoteIcon,
  OpposedIcon,
  PersonIcon,
} from "./icons.js";

/** What a message says about its sources, for the numbers in its text. */
type Named = ReadonlyMap<
  string,
  { title: string; app: string; kind: string | null }
>;
const NamedSources = createContext<Named>(new Map());
/** The same by the numbers in its list. */
const Numbered = createContext<ReadonlyMap<number, Source>>(new Map());

const appIn = (title: string) => title.replace(/^From\s+/, "");
const keyOf = ({ driveId, documentId }: Source) => `${driveId}|${documentId}`;

/** Around a message, so that its numbers know what they stand for. */
export function WithSources({
  sources,
  linked,
  children,
}: {
  sources: Sources[];
  /** Its numbers are links: any other in brackets is only a number. */
  linked: boolean;
  children: ReactNode;
}) {
  const named = new Map(
    sources.flatMap((app) =>
      app.items.flatMap(({ to, title }) => {
        const source = sourceIn(to);
        return source
          ? [
              [
                keyOf(source),
                { title, app: appIn(app.title), kind: source.kind },
              ] as const,
            ]
          : [];
      }),
    ),
  );
  const byNumber = new Map(
    (linked ? [] : sources).flatMap(({ items }) =>
      items.flatMap(({ number, to }) => {
        const source = sourceIn(to);
        return source ? [[number, source] as const] : [];
      }),
    ),
  );
  return (
    <NamedSources value={named}>
      <Numbered value={byNumber}>{children}</Numbered>
    </NamedSources>
  );
}

export function SourceLink({
  source,
  app,
  children,
  ...props
}: {
  source: Source;
  app: string | null;
  className?: string;
  title?: string;
  "aria-label"?: string;
  children: ReactNode;
}) {
  const door = useContext(SourceDoor);
  const { driveId, documentId } = source;
  const drives = useDrives();
  const missing =
    !!drives && !drives.some(({ header }) => header.id === driveId);
  // What has an editor depends on them, and they may still be loading.
  useVetraPackages();
  const [seen, setSeen] = useState<{ of: string; place: Place } | null>(null);
  const known = placeNow(source);
  const place =
    known ??
    (seen?.of === keyOf(source) ? seen.place : null) ??
    (source.kind ? {} : { nodeSlug: documentId });
  // Its address may be taken for a new tab: whoever comes near gets the whole.
  const look = () => {
    if (known || missing) return;
    void placeFound(source).then((found) =>
      setSeen({ of: keyOf(source), place: found }),
    );
  };
  const link = useLinkProps(
    { driveSlug: driveId, nodeSlug: place.nodeSlug },
    // A plain click. Any other is the browser's, such as for a new tab.
    () => door?.open(source, app),
  );
  if (!door) return <span className={props.className}>{children}</span>;
  // A new tab may have to add the drive first; Connect does so when asked.
  const href =
    link.href &&
    addressOf(link.href, place, missing ? door.driveUrl(driveId) : undefined);
  return (
    <a
      {...link}
      {...props}
      href={href}
      onPointerEnter={look}
      onFocusCapture={look}
    >
      {children}
    </a>
  );
}

/** A source in the text: a small number, or a name if it has one there. */
export function SourceMark({
  source: named,
  words,
  children,
}: {
  source: Source;
  /** What the link says, if that is only words. */
  words: string | null;
  children?: ReactNode;
}) {
  const known = useContext(NamedSources).get(keyOf(named));
  // Only the list says what kind of document it is.
  const source = { ...named, kind: named.kind ?? known?.kind ?? null };
  const app = known?.app ?? null;
  if (!words || !/^\d+$/.test(words))
    return (
      <SourceLink source={source} app={app} title={known?.title}>
        <CopiesCode value={false}>{children ?? words}</CopiesCode>
      </SourceLink>
    );
  return (
    <SourceLink
      source={source}
      app={app}
      className="pc-source"
      title={known && `${known.title} (${known.app})`}
      aria-label={known ? `Source ${words}: ${known.title}` : `Source ${words}`}
    >
      <span>
        {/* Out of sight, and there when the text is copied. */}
        <i>[</i>
        {words}
        <i>]</i>
      </span>
    </SourceLink>
  );
}

/** Words with bare numbers such as [1]: those that its list has lead there. */
export function WithNumbers({ text }: { text: string }) {
  const byNumber = useContext(Numbered);
  // Words, a space and a number in turn.
  const parts = text.split(/( ?)\[(\d{1,2})\]/);
  return parts.map((part, i) => {
    if (i % 3 === 0) return part;
    if (i % 3 === 1) return null;
    const source = byNumber.get(Number(part));
    if (!source) return `${parts[i - 1]}[${part}]`;
    return (
      <Fragment key={i}>
        {/* It stays on the line of what it belongs to. */}
        {parts[i - 1] && "\u00a0"}
        <SourceMark source={source} words={part} />
      </Fragment>
    );
  });
}

const LOOKS = {
  note: NoteIcon,
  map: MapIcon,
  contradiction: OpposedIcon,
  deal: BriefcaseIcon,
  person: PersonIcon,
  document: FileIcon,
};

export function SourceIcon({ kind }: { kind: string | null }) {
  const Icon = LOOKS[kindLook(kind)];
  return <Icon size={15} className="shrink-0 text-[var(--pc-text-3)]" />;
}

/** The documents of one app that an answer rests on. */
export function SourceList({ title, items }: Sources) {
  const app = appIn(title);
  return (
    <section className="pc-sources" aria-label={title}>
      <p className="flex items-center gap-1.5">
        <LayersIcon size={13} className="shrink-0" />
        <span className="min-w-0 break-words">{title}</span>
      </p>
      <ol>
        {items.map(({ number, to, title: name }) => {
          const source = sourceIn(to);
          if (!source) return null;
          return (
            <li key={number} value={number}>
              <SourceLink source={source} app={app} className="pc-source-row">
                <span className="pc-source-number">{number}</span>
                <SourceIcon kind={source.kind} />
                <span className="line-clamp-2 min-w-0">{name}</span>
                {source.kind && (
                  <span className="shrink-0 text-[12px] text-[var(--pc-text-3)]">
                    {kindName(source.kind)}
                  </span>
                )}
              </SourceLink>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** Only for whoever asked: the same question, where nobody else reads it. */
export function PrivateOffer({ to, label }: { to: string; label: string }) {
  const ask = useContext(AskAlone);
  const mine = useContext(MyQuestion);
  const [busy, setBusy] = useState(false);
  const offer = useMemo(() => offerIn(to), [to]);
  const face = useBotFaces().get(mine?.botId ?? "");
  if (!ask || !mine || !offer) return null;
  // They may not write to it directly, or not any more.
  if (face && !face.directMessages) return null;
  if (offer.questionId !== mine.id || offer.botId !== mine.botId) return null;
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => {
        setBusy(true);
        void ask(mine.botId, mine.id, mine.words).finally(() => setBusy(false));
      }}
      className="mt-1 rounded-lg border border-[var(--pc-line)] bg-[var(--pc-raised)] px-3 py-1.5 text-[13.5px] font-medium hover:bg-[var(--pc-hover)] disabled:opacity-60 pointer-coarse:min-h-11"
    >
      {label}
    </button>
  );
}
