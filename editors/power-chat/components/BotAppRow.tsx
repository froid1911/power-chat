/** One app that a bot reads: a line to look over, which opens for the rest. */
import { type ReactNode, useId } from "react";
import type { Bot, BotApp } from "../lib/api.js";
import {
  lineOf,
  mayShort,
  readsShort,
  stateOf,
  troubleOf,
} from "../lib/bot-apps.js";
import { maySay } from "../lib/bot-changes.js";
import { appNamedIn, signOf } from "../lib/page-worlds.js";
import type { ServerState } from "../lib/server.js";
import { Notice } from "./bot-parts.js";
import {
  AlertIcon,
  BriefcaseIcon,
  CheckIcon,
  ChevronIcon,
  FolderIcon,
  LayersIcon,
} from "./icons.js";
import { Confirm, countOf, listed } from "./settings-parts.js";
import { GhostButton, PrimaryButton } from "./ui.js";
import { ChannelName, focusIt } from "./webhook-parts.js";

/** People are named up to here, more only counted. */
const NAMED = 3;

/** The same for each line, so that what is alike stands below each other. */
const COLUMNS =
  "w-full grid-cols-[24px_minmax(0,1fr)_auto_16px] items-center gap-x-2.5 px-3 md:grid-cols-[24px_minmax(0,1fr)_92px_84px_88px_16px]!";
const LINE = `grid min-h-12 py-1.5 ${COLUMNS}`;
const WIDE = "hidden min-w-0 truncate text-[13px] md:block!";
const QUIET = "text-[12.5px] leading-4 text-[var(--pc-text-3)]";
const SMALL = "px-2.5! py-1.5! max-md:min-h-11! pointer-coarse:min-h-11!";
const BAR = "pc-shimmer h-3 rounded bg-[var(--pc-raised)]";
const MAY_CHANGE = "What it may change";
const ATEND = "flex justify-end";

/** The app's own icon, or what kind of app it is. */
export const AppSign = (props: {
  app: Pick<BotApp, "appName" | "kind" | "known">;
  size?: number;
}) => {
  const { app, size = 24 } = props;
  const { appName, kind, known } = app;
  const named = appNamedIn(appName);
  const sign = named && signOf(named);
  // One that only sounds like it doesn't get its icon.
  const isIt = sign?.name.toLowerCase() === appName.toLowerCase();
  const Icon =
    kind === "VAULT" ? LayersIcon : known ? BriefcaseIcon : FolderIcon;
  const box = { width: size, height: size };
  return sign && isIt ? (
    <span
      aria-hidden="true"
      className="shrink-0 rounded-[22%] bg-cover"
      style={{ ...box, backgroundImage: sign.icon }}
    />
  ) : (
    <span
      className="flex shrink-0 items-center justify-center rounded-md bg-[var(--pc-raised)] text-[var(--pc-text-2)]"
      style={box}
    >
      <Icon size={Math.round(size * 0.6)} />
    </span>
  );
};

/** What stands in the columns. Each line says it itself to a screen reader. */
export const AppHeads = () => (
  <div
    aria-hidden="true"
    className={`hidden pb-1 text-[12px] text-[var(--pc-text-3)] md:grid! ${COLUMNS}`}
  >
    <span className="col-span-2">App</span>
    <span>Reads</span>
    <span>May change</span>
    <span>State</span>
  </div>
);

/** One of which only the name is known yet, or not even that. */
export const WaitingRow = ({ name }: { name?: string }) => (
  <li className={LINE}>
    <span className="pc-shimmer size-6 rounded-md bg-[var(--pc-raised)]" />
    <span className="min-w-0 space-y-1.5">
      <span className="block truncate text-[14px] leading-5 font-medium">
        {name ?? <span className={`block w-32 ${BAR}`} />}
      </span>
      <span className={`block w-24 md:hidden! ${BAR}`} />
    </span>
    <span className={`hidden w-16 md:block! ${BAR}`} />
    <span className={`hidden w-14 md:block! ${BAR}`} />
    <span className={`w-4 md:w-16! ${BAR}`} />
  </li>
);

/** What it reads in an app, in words. */
export const readsOf = ({ kind, topics, types }: BotApp): string => {
  const on = types.filter((type) => type.on).map(({ name }) => name);
  return kind === "VAULT"
    ? !topics
      ? "Reads everything"
      : topics.length > 0
        ? `Reads only notes about ${listed(topics)}`
        : "Reads only some topics"
    : // Only an app with tools of its own can be connected like that.
      types.length === 0
      ? "Reads what its app shows it"
      : on.length === 0
        ? "Reads nothing yet"
        : on.length === types.length
          ? `Reads everything: ${listed(on)}`
          : `Reads ${listed(on)}`;
};

const peopleOf = (people: readonly string[], more: number): string => {
  const { length } = people;
  const named = people.slice(0, NAMED);
  const rest = length - named.length + more;
  if (named.length === 0) return countOf(rest, "more member");
  return listed(rest > 0 ? [...named, `${rest} more`] : named);
};

/** Who can ask about an app that isn't for everyone in a channel. */
const directly = ({ directAskers, ownerName }: Bot): string | null =>
  directAskers === "NOBODY"
    ? null
    : directAskers === "EVERYONE"
      ? "Whoever can open it may ask the bot directly."
      : directAskers === "PEOPLE"
        ? "The people who may message the bot can ask it directly, if they can open it."
        : `${ownerName} can ask the bot directly.`;

/** One sentence on what to do about an app that needs a look. */
const toDo = ({ app, bot, isMine }: RowProps): string | null => {
  const { name } = app;
  const trouble = troubleOf(app);
  return trouble === "GONE"
    ? "Disconnect it: its drive isn't in your workspace any more, so there is nothing left to read."
    : trouble === "AWAY"
      ? "Try again in a moment: it didn't answer just now."
      : trouble === "SHUT"
        ? `Give ${bot.ownerName} access to ${name} again, or disconnect it.`
        : trouble === "CLOSED"
          ? `Let everybody in these channels open ${name}, or take the bot out of them.`
          : trouble === "NOTHING"
            ? isMine
              ? "Tick what it may read there: until then, it finds nothing in it."
              : `Ask ${bot.ownerName} to tick what it may read there: until then, it finds nothing in it.`
            : null;
};

export type RowProps = {
  app: BotApp;
  bot: Bot;
  state: ServerState;
  busy: boolean;
  /** Whether whoever looks runs the bot. */
  isMine: boolean;
  open: boolean;
  /** The one just changed: the keyboard goes on there. */
  focused: boolean;
  onToggle: () => void;
  onChange: () => void;
  onChanges: () => void;
  onRemove: () => void;
  /** Asks how they are now. */
  onAgain: () => void;
  /** Goes to where the channels of the bot are chosen. */
  onChannels: () => void;
};

export function AppRow(props: RowProps) {
  const { app, bot, open, focused, onToggle } = props;
  const inside = useId();
  const trouble = troubleOf(app);
  const line = lineOf(app, bot.ownerName);
  const may = mayShort(app);
  const Mark = trouble ? AlertIcon : CheckIcon;
  const color = trouble ? "text-[var(--pc-amber)]" : "text-[var(--pc-text-3)]";
  const turned = open ? "rotate-180" : "";
  const isNamedSo = app.appName.toLowerCase() === app.name.toLowerCase();
  return (
    <li>
      <button
        type="button"
        ref={focused ? focusIt : undefined}
        aria-expanded={open}
        aria-controls={open ? inside : undefined}
        className={`rounded-xl text-left hover:bg-[var(--pc-hover)]! ${LINE}`}
        onClick={onToggle}
      >
        <AppSign app={app} />
        <span className="min-w-0">
          <span
            title={app.name}
            className="block truncate text-[14px] leading-5 font-medium"
          >
            {app.name}
          </span>
          {!isNamedSo && (
            <span className={`hidden truncate md:block! ${QUIET}`}>
              {app.appName}
            </span>
          )}
          <span className="block truncate text-[12.5px] leading-4 text-[var(--pc-text-2)] md:hidden!">
            {line}
          </span>
        </span>
        <span title={readsOf(app)} className={WIDE}>
          <span className="sr-only">Reads: </span>
          {readsShort(app)}
        </span>
        <span title={maySay(app).join(`\n`)} className={WIDE}>
          <span className="sr-only">May change: </span>
          {may ?? <NothingThere />}
        </span>
        <span
          title={trouble ? line : undefined}
          className={`flex min-w-0 items-center gap-1.5 text-[12.5px] ${color}`}
        >
          <Mark size={15} className="shrink-0" />
          <span className="truncate max-md:sr-only!">{stateOf(app)}</span>
        </span>
        <ChevronIcon
          size={16}
          className={`text-[var(--pc-text-3)] ${turned}`}
        />
      </button>
      {open && <Inside {...props} id={inside} />}
    </li>
  );
}

const NothingThere = () => (
  <>
    <span aria-hidden="true">–</span>
    <span className="sr-only">nothing, as the app offers nothing</span>
  </>
);

const Part = (props: {
  title: string;
  children: ReactNode;
  button: ReactNode;
}) => (
  <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
    <div className="min-w-0 flex-1 basis-40 text-[13px] leading-5">
      <p className="font-medium">{props.title}</p>
      {props.children}
    </div>
    {props.button}
  </div>
);
const Words = ({ children }: { children: ReactNode }) => (
  <p className="break-words text-[var(--pc-text-2)]">{children}</p>
);

/** All there is to it, and what helps where something is wrong. */
function Inside(props: RowProps & { id: string }) {
  const { app, bot, busy, id, onChange, onChanges, onRemove } = props;
  const { name, types, changes = [], changesHidden, open: isOpen } = app;
  const trouble = troubleOf(app);
  const notes = types.flatMap(({ on, note }) => (on && note ? [note] : []));
  const change = `Change what it reads in ${name}`;
  const choose = `Choose what it may change in ${name}`;
  const cannot = busy || !isOpen;
  // With nothing to tick, its app alone decides what it shows.
  const hasChoice = app.kind === "VAULT" || types.length > 0;
  // There it is what helps, and stands with the reason.
  const isUpThere = trouble === "GONE" || trouble === "SHUT";
  const remove = (
    <Confirm
      label="Disconnect"
      describe={`Disconnect ${name}`}
      className={SMALL}
      question={`${bot.name} no longer finds anything in ${name}. The app itself stays as it is.`}
      confirm="Disconnect"
      busy={busy}
      onConfirm={onRemove}
    />
  );
  return (
    <div id={id} className="space-y-3 px-3 pt-1 pb-3 md:pl-[46px]!">
      {trouble && <Helps {...props} remove={remove} />}
      <Part
        title="What it reads"
        button={
          hasChoice && (
            <GhostButton
              className={SMALL}
              aria-label={change}
              disabled={cannot}
              onClick={onChange}
            >
              Change
            </GhostButton>
          )
        }
      >
        <Words>{readsOf(app)}</Words>
        {[...new Set(notes)].map((note) => (
          <p key={note} className={QUIET}>
            {note}
          </p>
        ))}
        <p className={`md:hidden! ${QUIET}`}>{app.appName}</p>
      </Part>
      {(changes.length > 0 || changesHidden) && (
        <Part
          title={MAY_CHANGE}
          button={
            !changesHidden && (
              <GhostButton
                className={SMALL}
                aria-label={choose}
                disabled={cannot}
                onClick={onChanges}
              >
                Choose
              </GhostButton>
            )
          }
        >
          {maySay(app).map((words) => (
            <Words key={words}>{words}</Words>
          ))}
        </Part>
      )}
      {!isUpThere && <div className={ATEND}>{remove}</div>}
    </div>
  );
}

const HELP = "mt-2 px-3! py-1.5! max-md:min-h-11! pointer-coarse:min-h-11!";

/** What is wrong, what to do about it, and the button that does it. */
const Helps = (props: RowProps & { remove: ReactNode }) => {
  const { app, bot, busy, isMine, remove } = props;
  const { onChange, onAgain, onChannels } = props;
  const trouble = troubleOf(app);
  const [label, act] =
    trouble === "AWAY"
      ? (["Try again", onAgain] as const)
      : trouble === "CLOSED"
        ? (["Choose its channels", onChannels] as const)
        : trouble === "NOTHING" && isMine
          ? (["Choose what it reads", onChange] as const)
          : [];
  const why =
    trouble === "SHUT" ? (
      <p className="mt-1">
        {bot.ownerName} can't open {app.name} any more, so the bot can't read it
        either. It works again once {bot.ownerName} has access, or when someone
        with access takes the bot over.
      </p>
    ) : app.open && app.closedIn.length > 0 ? (
      <ClosedIn {...props} />
    ) : null;
  const helps =
    trouble === "GONE" || trouble === "SHUT" ? (
      <div className="mt-2 -ml-2.5">{remove}</div>
    ) : null;
  return (
    <div className="-mb-3">
      <Notice warns>
        <p className="font-medium">{toDo(props)}</p>
        {why}
        {act && (
          <PrimaryButton className={HELP} disabled={busy} onClick={act}>
            {label}
          </PrimaryButton>
        )}
        {helps}
      </Notice>
    </div>
  );
};

/** Where the bot answers, and doesn't use the app. */
const ClosedIn = (props: RowProps) => {
  const { app, bot, state } = props;
  const who = directly(bot);
  return (
    <>
      <p className="mt-1">
        The bot uses {app.name} in a channel only if everybody there can open
        it. Not yet in:
      </p>
      <ul className="mt-1 space-y-1">
        {app.closedIn.map(({ channelId, people, more }) => (
          <li key={channelId}>
            <span className="inline-flex max-w-full align-bottom font-medium">
              <ChannelName state={state} id={channelId} />
            </span>
            <span className="block text-[12.5px] break-words text-[var(--pc-text-2)]">
              {peopleOf(people, more)} can't open it
            </span>
          </li>
        ))}
      </ul>
      {who && <p className={ASIDE}>{who}</p>}
    </>
  );
};
const ASIDE = "mt-1.5 text-[12.5px] text-[var(--pc-text-2)]";
