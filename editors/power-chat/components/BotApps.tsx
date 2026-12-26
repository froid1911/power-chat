/** The apps next to the chat that a bot reads, such as a knowledge vault. */
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { Bot, BotApp, BotAppChoice, BotAppType } from "../lib/api.js";
import { maySay } from "../lib/bot-changes.js";
import { goesTo } from "../lib/bots.js";
import { useChatEvents } from "../lib/chat.js";
import { useBotFaces } from "../lib/profiles.js";
import { BotAppChanges } from "./BotAppChanges.js";
import { type BotPageProps, Card, Notice } from "./bot-parts.js";
import { BriefcaseIcon, FolderIcon, LayersIcon } from "./icons.js";
import {
  Confirm,
  countOf,
  Heading,
  listed,
  Note,
  useHeld,
} from "./settings-parts.js";
import { ChannelName, focusIt } from "./webhook-parts.js";
import { GhostButton, inputClass, PrimaryButton } from "./ui.js";

/** At most this many for one bot, as the server has it. */
export const MAX_APPS = 20;
/** People are named up to here, more only counted. */
const NAMED = 3;
/** From here on, finding one takes a search. */
const MANY_TOPICS = 8;
/** What someone changes elsewhere comes in one go. */
const GATHER_MS = 400;

/** Who can ask about an app that isn't for everyone in a channel. */
const directly = ({ directAskers, ownerName }: Bot): string =>
  directAskers === "EVERYONE"
    ? "Whoever can open it may ask the bot directly."
    : directAskers === "PEOPLE"
      ? "The people who may message the bot can ask it directly, if they can open it."
      : `${ownerName} can ask the bot directly.`;

/** Choosing another one, or what it reads or may change in one of them. */
type Opened = "NEW" | { driveId: string; changes?: boolean };
type Reads = { topics: string[] | null; types: string[] | null };

export function BotApps(props: BotPageProps) {
  const { me, api, serverId, run, busy, bot } = props;
  const face = useBotFaces().get(bot.memberId);
  const [apps, setApps] = useState<BotApp[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<Opened | null>(null);
  /** The one just changed: the keyboard goes on there. */
  const [last, setLast] = useState<string | null>(null);
  /** Counts what is changed here: a slower answer can't undo it. */
  const changes = useRef(0);
  const { id } = bot;
  const load = useCallback(async () => {
    const before = changes.current;
    const all = await api.botApps(serverId, me.id, id);
    setApps((now) => (before === changes.current || !now ? all : now));
  }, [api, serverId, me.id, id]);
  const loadFirst = useCallback(() => {
    void run(load).then((ok) => setFailed(!ok));
  }, [run, load]);
  useEffect(loadFirst, [loadFirst]);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  useChatEvents((event) => {
    // Its channels, or who is in them.
    if (event.kind !== "SERVER_UPDATED") return;
    clearTimeout(timer.current);
    timer.current = setTimeout(
      () => void load().catch(() => undefined),
      GATHER_MS,
    );
  });
  const change = (work: () => Promise<BotApp[]>) =>
    run(async () => {
      changes.current++;
      setApps(await work().finally(() => changes.current++));
    });

  if (!apps)
    return failed && !busy ? (
      <GhostButton onClick={loadFirst}>Try again</GhostButton>
    ) : (
      <Note>Loading…</Note>
    );
  const close = (driveId: string | null) => {
    setLast(driveId);
    setOpen(null);
  };
  const changing =
    open !== null &&
    open !== "NEW" &&
    open.changes &&
    apps.find(({ driveId }) => driveId === open.driveId);
  if (changing)
    return (
      <BotAppChanges
        app={changing}
        bot={bot}
        isMine={bot.owner === me.id}
        busy={busy}
        onSave={(modes) =>
          void change(() =>
            api.setBotAppChanges(serverId, me.id, id, changing.driveId, modes),
          ).then((ok) => ok && close(changing.driveId))
        }
        onCancel={() => close(changing.driveId)}
      />
    );
  if (open)
    return (
      <AppChooser
        {...props}
        connected={apps}
        driveId={open === "NEW" ? null : open.driveId}
        company={goesTo(bot, face)}
        onSave={(driveId, reads) =>
          void change(() =>
            api.setBotApp(serverId, me.id, id, driveId, reads),
          ).then((ok) => ok && close(driveId))
        }
        onCancel={() => close(open === "NEW" ? null : open.driveId)}
      />
    );
  return (
    <AppList
      {...props}
      apps={apps}
      last={last}
      onOpen={setOpen}
      onRemove={(driveId) =>
        void change(() => api.removeBotApp(serverId, me.id, id, driveId))
      }
    />
  );
}

/** Those it reads, or what connecting one is good for. */
export function AppList({
  apps,
  last,
  onOpen,
  onRemove,
  ...props
}: BotPageProps & {
  apps: BotApp[];
  /** The one just changed: the keyboard goes on there. */
  last: string | null;
  onOpen: (what: Opened) => void;
  onRemove: (driveId: string) => void;
}) {
  const { bot, busy, me } = props;
  const face = useBotFaces().get(bot.memberId);
  // It opens them with the rights of whoever runs it.
  const isMine = bot.owner === me.id;
  return (
    <section>
      <Heading>Connected apps</Heading>
      {!isMine && (
        <Note>
          The bot opens other apps with the rights of {bot.ownerName}, so only
          they can let it do more there. You can let it do less, pause it, or
          take it over: pause it and let it go on, and it has your rights.
        </Note>
      )}
      {apps.length === 0 ? (
        <div className="mt-2 rounded-xl border border-[var(--pc-line)] px-4 py-8 text-center">
          <p className="mx-auto mb-4 max-w-md text-[14.5px] text-balance text-[var(--pc-text-2)]">
            {bot.name} reads only this chat. Connect a knowledge vault or
            another app, and it finds answers there too, and says where they
            come from.
          </p>
          {isMine && (
            <PrimaryButton
              className="pointer-coarse:min-h-11"
              disabled={busy}
              onClick={() => onOpen("NEW")}
            >
              Connect an app
            </PrimaryButton>
          )}
        </div>
      ) : (
        <>
          <Note>
            It reads these apps for its answers, and{" "}
            {apps.some(({ changes }) => changes?.some((c) => c.mode !== "OFF"))
              ? "changes in them only what you let it."
              : "changes nothing in them."}{" "}
            What it reads goes to {goesTo(bot, face)}. It can open what{" "}
            {bot.ownerName} can open.
          </Note>
          <ul className="mb-3 divide-y divide-[var(--pc-line)] rounded-xl border border-[var(--pc-line)]">
            {apps.map((app) => (
              <Line
                key={app.driveId}
                {...props}
                app={app}
                focused={app.driveId === last}
                onChange={() => onOpen({ driveId: app.driveId })}
                onChanges={() =>
                  onOpen({ driveId: app.driveId, changes: true })
                }
                onRemove={() => onRemove(app.driveId)}
              />
            ))}
          </ul>
          {apps.length >= MAX_APPS ? (
            <Note>It reads {MAX_APPS} apps, and can't read more.</Note>
          ) : (
            isMine && (
              <GhostButton
                className="bg-[var(--pc-raised)] text-[var(--pc-text)] pointer-coarse:min-h-11"
                disabled={busy}
                onClick={() => onOpen("NEW")}
              >
                Connect another app
              </GhostButton>
            )
          )}
        </>
      )}
    </section>
  );
}

function AppIcon({ app }: { app: Pick<BotApp, "kind" | "known"> }) {
  const Icon =
    app.kind === "VAULT" ? LayersIcon : app.known ? BriefcaseIcon : FolderIcon;
  return (
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--pc-raised)] text-[var(--pc-text-2)]">
      <Icon size={18} />
    </span>
  );
}

/** What it reads in an app, in words. */
export function readsOf({ kind, topics, types }: BotApp): string {
  if (kind === "VAULT")
    return topics?.length
      ? `Reads only notes about ${listed(topics)}`
      : "Reads everything";
  // Only an app with tools of its own can be connected like that.
  if (types.length === 0) return "Reads what its app shows it";
  const on = types.filter((type) => type.on);
  if (on.length === 0) return "Reads nothing yet";
  return on.length === types.length
    ? `Reads everything: ${listed(on.map(({ name }) => name))}`
    : `Reads ${listed(on.map(({ name }) => name))}`;
}

const peopleOf = (people: readonly string[], more: number): string => {
  const named = people.slice(0, NAMED);
  const rest = people.length - named.length + more;
  if (named.length === 0) return countOf(rest, "more member");
  return listed(rest > 0 ? [...named, `${rest} more`] : named);
};

function Line({
  app,
  bot,
  state,
  busy,
  focused,
  onChange,
  onChanges,
  onRemove,
}: BotPageProps & {
  app: BotApp;
  focused: boolean;
  onChange: () => void;
  onChanges: () => void;
  onRemove: () => void;
}) {
  const notes = app.types.flatMap(({ on, note }) => (on && note ? [note] : []));
  return (
    <li className="px-3 py-3 text-[14px]">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <AppIcon app={app} />
        <div className="min-w-0 flex-1 basis-40">
          <p
            ref={focused ? focusIt : undefined}
            tabIndex={-1}
            className="font-medium break-words outline-none!"
          >
            {app.name}
          </p>
          <p className="text-[12.5px] text-[var(--pc-text-3)]">{app.appName}</p>
          <p className="mt-1 text-[13px] break-words text-[var(--pc-text-2)]">
            {readsOf(app)}
          </p>
          {[...new Set(notes)].map((note) => (
            <p key={note} className="text-[12.5px] text-[var(--pc-text-3)]">
              {note}
            </p>
          ))}
        </div>
        <div className="flex flex-wrap gap-1 max-md:w-full! max-md:pl-12!">
          <GhostButton
            className="px-2.5! py-1.5! max-md:-ml-2.5! pointer-coarse:min-h-11"
            aria-label={`Change what it reads in ${app.name}`}
            disabled={busy || !app.open}
            onClick={onChange}
          >
            Change
          </GhostButton>
          <Confirm
            label="Disconnect"
            describe={`Disconnect ${app.name}`}
            className="px-2.5! py-1.5! pointer-coarse:min-h-11"
            question={`${bot.name} no longer finds anything in ${app.name}. The app itself stays as it is.`}
            confirm="Disconnect"
            busy={busy}
            onConfirm={onRemove}
          />
        </div>
      </div>
      {!!app.changes?.length && (
        <div className="mt-2.5 ml-12 flex flex-wrap items-start gap-x-3 gap-y-1 border-t border-[var(--pc-line)] pt-2.5">
          <div className="min-w-0 flex-1 basis-40 text-[13px]">
            <p className="font-medium">What it may change</p>
            {maySay(app).map((words) => (
              <p key={words} className="break-words text-[var(--pc-text-2)]">
                {words}
              </p>
            ))}
          </div>
          <GhostButton
            className="px-2.5! py-1.5! max-md:-ml-2.5! pointer-coarse:min-h-11"
            aria-label={`Choose what it may change in ${app.name}`}
            disabled={busy || !app.open}
            onClick={onChanges}
          >
            Choose
          </GhostButton>
        </div>
      )}
      {(!app.open || app.closedIn.length > 0) && (
        <div className="mt-2.5 -mb-1">
          {!app.open && (
            <Notice warns>
              {bot.ownerName} can't open {app.name} any more, so the bot can't
              read it either. It works again once {bot.ownerName} has access, or
              when someone with access takes the bot over.
            </Notice>
          )}
          {app.open && app.closedIn.length > 0 && (
            <Notice warns>
              <p>
                The bot uses {app.name} in a channel only if everybody there can
                open it. Not yet in:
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
              {bot.directAskers !== "NOBODY" && (
                <p className="mt-1.5 text-[12.5px] text-[var(--pc-text-2)]">
                  {directly(bot)}
                </p>
              )}
            </Notice>
          )}
        </div>
      )}
    </li>
  );
}

/** Which app, and what in it. */
function AppChooser({
  me,
  api,
  serverId,
  run,
  busy,
  bot,
  connected,
  driveId,
  company,
  onSave,
  onCancel,
}: BotPageProps & {
  connected: BotApp[];
  /** The one that is changed; null to connect another. */
  driveId: string | null;
  company: string;
  onSave: (driveId: string, reads: Reads) => void;
  onCancel: () => void;
}) {
  const [choices, setChoices] = useState<BotAppChoice[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [wanted, setWanted] = useState(driveId);
  const load = useCallback(() => {
    void run(async () =>
      setChoices(await api.botAppChoices(serverId, me.id, bot.id)),
    ).then((ok) => setFailed(!ok));
  }, [run, api, serverId, me.id, bot.id]);
  useEffect(load, [load]);
  const now = connected.find((app) => app.driveId === driveId);
  const free = choices?.filter(
    (choice) => !connected.some((app) => app.driveId === choice.driveId),
  );
  const choice = choices?.find((c) => c.driveId === wanted);
  return (
    <section>
      <h3
        ref={focusIt}
        tabIndex={-1}
        className="mb-1 text-[15px] font-semibold break-words outline-none!"
      >
        {now ? `What it reads in ${now.name}` : "Connect an app"}
      </h3>
      {!now && (
        <Note>
          These are the apps on this Switchboard that {bot.ownerName} can open.
          What the bot reads in one goes to {company}.
        </Note>
      )}
      {!choices ? (
        failed && !busy ? (
          <GhostButton onClick={load}>Try again</GhostButton>
        ) : (
          <Note>Loading…</Note>
        )
      ) : driveId === null && free?.length === 0 ? (
        <Note>
          {connected.length > 0
            ? `It reads every app that ${bot.ownerName} can open here.`
            : `There is no other app here that ${bot.ownerName} can open.`}
        </Note>
      ) : driveId !== null && !choice ? (
        <Note>This app can't be opened now.</Note>
      ) : (
        driveId === null && (
          <div
            role="group"
            aria-label="Apps"
            className="mb-4 grid gap-2 sm:grid-cols-2!"
          >
            {free?.map((app) => (
              <Card
                key={app.driveId}
                chosen={app.driveId === wanted}
                disabled={busy}
                onChoose={() => setWanted(app.driveId)}
              >
                <span className="flex items-start gap-3">
                  <AppIcon app={app} />
                  <span className="min-w-0">
                    <span className="block text-[14px] font-medium break-words">
                      {app.name}
                    </span>
                    <span className="block text-[12.5px] text-[var(--pc-text-2)]">
                      {app.appName}
                    </span>
                    {app.about && (
                      <span className="block text-[12.5px] text-[var(--pc-text-3)]">
                        {app.about}
                      </span>
                    )}
                  </span>
                </span>
              </Card>
            ))}
          </div>
        )
      )}
      {choice ? (
        <WhatItReads
          key={choice.driveId}
          choice={choice}
          now={now}
          busy={busy}
          onSave={(reads) => onSave(choice.driveId, reads)}
          onCancel={onCancel}
        />
      ) : (
        <GhostButton
          className="-ml-2 px-3! pointer-coarse:min-h-11"
          onClick={onCancel}
        >
          Cancel
        </GhostButton>
      )}
    </section>
  );
}

const same = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
  a.size === b.size && [...a].every((one) => b.has(one));

export function WhatItReads({
  choice,
  now,
  busy,
  onSave,
  onCancel,
}: {
  choice: BotAppChoice;
  /** What it reads there already. */
  now: BotApp | undefined;
  busy: boolean;
  onSave: (reads: Reads) => void;
  onCancel: () => void;
}) {
  const ids = useId();
  const vault = choice.kind === "VAULT";
  const [some, setSome] = useState(!!now?.topics?.length);
  const keptTopics = new Set(now?.topics ?? []);
  const [topics, setTopics] = useState(keptTopics);
  // An app that nobody has looked at begins with nothing.
  const keptTypes = new Set(
    (now?.types ?? choice.types)
      .filter(({ on }) => on && (now || choice.known))
      .map(({ type }) => type),
  );
  const [types, setTypes] = useState(keptTypes);
  const changed = vault
    ? some !== keptTopics.size > 0 || (some && !same(topics, keptTopics))
    : !same(types, keptTypes);
  useHeld(changed);
  const itsOwn = !vault && choice.types.length === 0;
  const enough = vault ? !some || topics.size > 0 : itsOwn || types.size > 0;
  // A topic that is in no note any more can still be taken out.
  const gone = [...keptTopics].filter(
    (name) => !choice.topics.some((topic) => topic.name === name),
  );
  return (
    <div>
      {vault ? (
        <fieldset className="mb-3 text-[14px]" disabled={busy}>
          <legend className={legendClass(!!now)}>What it reads</legend>
          {[false, true].map((only) => (
            <label
              key={String(only)}
              className="flex items-center gap-2.5 py-1 pointer-coarse:min-h-11"
            >
              <input
                type="radio"
                name={`${ids}-some`}
                className="accent-[var(--pc-amber)]"
                checked={some === only}
                disabled={only && choice.topics.length + gone.length === 0}
                onChange={() => setSome(only)}
              />
              {only ? "Only some topics" : "Everything"}
            </label>
          ))}
        </fieldset>
      ) : itsOwn ? (
        <Note>
          {choice.appName} decides itself what it shows a bot: only what
          everybody who reads the answer may open there. There is nothing to
          choose here.
        </Note>
      ) : (
        <Types
          types={choice.types}
          titled={!!now}
          chosen={types}
          busy={busy}
          warning={
            choice.known
              ? null
              : `Power Chat doesn't know ${choice.appName}, and so not which of its fields are private. Tick only what everybody who may ask the bot may know.`
          }
          onChange={setTypes}
        />
      )}
      {vault && some && (
        <>
          <Topics
            topics={[
              ...choice.topics,
              ...gone.map((name) => ({ name, count: 0 })),
            ]}
            chosen={topics}
            busy={busy}
            onChange={setTopics}
          />
          <Note>
            It finds only notes with one of these topics. Maps and sources have
            no topics, so it doesn't read them then. Something that nobody
            should hear of belongs in a vault of its own.
          </Note>
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <PrimaryButton
          className="pointer-coarse:min-h-11"
          disabled={busy || !enough || (!!now && !changed)}
          onClick={() =>
            onSave({
              topics: vault && some ? [...topics] : null,
              types: vault ? null : [...types],
            })
          }
        >
          {now ? "Save" : `Connect ${choice.name}`}
        </PrimaryButton>
        <GhostButton className="pointer-coarse:min-h-11" onClick={onCancel}>
          Cancel
        </GhostButton>
      </div>
    </div>
  );
}

const toggled = (chosen: ReadonlySet<string>, one: string) => {
  const next = new Set(chosen);
  if (!next.delete(one)) next.add(one);
  return next;
};

const legendClass = (titled: boolean) =>
  titled ? "sr-only" : "mb-1.5 text-[13px] font-medium text-[var(--pc-text-2)]";
const box = "h-4 w-4 shrink-0 accent-[var(--pc-amber)]";

function Types({
  types,
  titled,
  chosen,
  busy,
  warning,
  onChange,
}: {
  types: BotAppType[];
  /** Whether the page says it already. */
  titled: boolean;
  chosen: ReadonlySet<string>;
  busy: boolean;
  warning: string | null;
  onChange: (chosen: Set<string>) => void;
}) {
  return (
    <>
      {warning && <Notice warns>{warning}</Notice>}
      <fieldset className="mb-3 text-[14px]" disabled={busy}>
        <legend className={legendClass(titled)}>What it reads</legend>
        <ul className="divide-y divide-[var(--pc-line)] rounded-xl border border-[var(--pc-line)]">
          {types.map(({ type, name, count, note }) => (
            <li key={type}>
              <label className="flex cursor-pointer items-center gap-3 px-3 py-2 pointer-coarse:min-h-11">
                <input
                  type="checkbox"
                  className={box}
                  checked={chosen.has(type)}
                  onChange={() => onChange(toggled(chosen, type))}
                />
                <span className="min-w-0 flex-1 break-words">
                  {name}
                  {note && (
                    <span className="block text-[12.5px] text-[var(--pc-text-3)]">
                      {note}
                    </span>
                  )}
                </span>
                <span className="text-[12.5px] text-[var(--pc-text-3)]">
                  {count}
                </span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
    </>
  );
}

function Topics({
  topics,
  chosen,
  busy,
  onChange,
}: {
  topics: BotAppChoice["topics"];
  chosen: ReadonlySet<string>;
  busy: boolean;
  onChange: (chosen: Set<string>) => void;
}) {
  const [query, setQuery] = useState("");
  const asked = query.trim().toLowerCase();
  const shown = topics.filter(({ name }) => name.toLowerCase().includes(asked));
  return (
    <fieldset className="mb-2 max-w-md" disabled={busy}>
      <legend className="sr-only">Topics</legend>
      {topics.length > MANY_TOPICS && (
        <input
          className={`${inputClass} mb-2`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search topics"
          aria-label="Search topics"
        />
      )}
      <ul className="pc-scroll max-h-60 overflow-y-auto rounded-lg border border-[var(--pc-line)]">
        {shown.length === 0 && (
          <li className="px-3 py-3 text-[13px] text-[var(--pc-text-3)]">
            No topic by that name.
          </li>
        )}
        {shown.map(({ name, count }) => (
          <li key={name}>
            <label className="flex cursor-pointer items-center gap-3 px-3 py-1.5 text-[14px] hover:bg-[var(--pc-hover)] pointer-coarse:min-h-11">
              <input
                type="checkbox"
                className={box}
                checked={chosen.has(name)}
                onChange={() => onChange(toggled(chosen, name))}
              />
              <span className="min-w-0 flex-1 break-words">{name}</span>
              <span className="text-[12.5px] text-[var(--pc-text-3)]">
                {countOf(count, "note")}
              </span>
            </label>
          </li>
        ))}
      </ul>
      <p role="status" className="mt-1.5 text-[12.5px] text-[var(--pc-text-3)]">
        {chosen.size === 0
          ? "Choose at least one."
          : `${countOf(chosen.size, "topic")} chosen`}
      </p>
    </fieldset>
  );
}
