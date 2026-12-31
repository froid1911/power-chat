/** The apps next to the chat that a bot reads, such as a knowledge vault. */
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { BotApp, BotAppChoice, BotAppType } from "../lib/api.js";
import { type BotAppsBook, needALook } from "../lib/bot-apps.js";
import { goesTo } from "../lib/bots.js";
import { useChatEvents } from "../lib/chat.js";
import { useBotFaces } from "../lib/profiles.js";
import { BotAppChanges } from "./BotAppChanges.js";
import { AppHeads, AppRow, AppSign, WaitingRow } from "./BotAppRow.js";
import { type BotPageProps, Card, Notice } from "./bot-parts.js";
import { AlertIcon, PlusIcon } from "./icons.js";
import { countOf, Heading, Note, useHeld } from "./settings-parts.js";
import { focusIt } from "./webhook-parts.js";
import { GhostButton, inputClass, PrimaryButton } from "./ui.js";

/** At most this many for one bot, as the server has it. */
export const MAX_APPS = 20;
/** From here on, finding one takes a search. */
const MANY_TOPICS = 8;
/** What someone changes elsewhere comes in one go. */
const GATHER_MS = 400;
/** Its channels, or who is in them. */
const UPDATED = "SERVER_UPDATED";

/**
 * Choosing another one, or what it reads or may change in one of them. That
 * one is gone when somebody disconnects it meanwhile.
 */
type Opened = "NEW" | "GONE" | { driveId: string; changes?: boolean };
type Reads = { topics: string[] | null; types: string[] | null };

export function BotApps(
  given: BotPageProps & {
    book: BotAppsBook;
    /** Goes to where its channels are chosen. */
    onChannels: () => void;
  },
) {
  const { book, onChannels, ...props } = given;
  const { me, api, serverId, run, busy, bot } = props;
  const face = useBotFaces().get(bot.memberId);
  const { watch, read } = book;
  const { apps, failed } = useSyncExternalStore(watch, read, read);
  const [open, setOpen] = useState<Opened | null>(null);
  /** The rows that are open, by their drives. */
  const [rows, setRows] = useState<ReadonlySet<string>>(new Set());
  /** The one just changed: the keyboard goes on there. */
  const [last, setLast] = useState<string | null>(null);
  const { id } = bot;
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  useChatEvents((event) => {
    if (event.kind !== UPDATED) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void book.look(true), GATHER_MS);
  });
  const change = (work: () => Promise<BotApp[]>) =>
    run(() => book.change(work));
  const close = (driveId: string | null) => {
    setLast(driveId);
    if (driveId !== null) setRows((now) => new Set(now).add(driveId));
    setOpen(null);
  };
  const { driveId: one = null, changes = false } =
    typeof open === "object" && open ? open : {};
  const app = apps?.find(({ driveId }) => driveId === one);
  if (apps && one !== null && !app) setOpen("GONE");
  if (app && changes)
    return (
      <BotAppChanges
        app={app}
        bot={bot}
        isMine={bot.owner === me.id}
        busy={busy}
        onSave={(modes) =>
          void change(() =>
            api.setBotAppChanges(serverId, me.id, id, app.driveId, modes),
          ).then((ok) => ok && close(one))
        }
        onCancel={() => close(one)}
      />
    );
  if (apps && (app || open === "NEW"))
    return (
      <AppChooser
        {...props}
        connected={apps}
        driveId={one}
        company={goesTo(bot, face)}
        onSave={(driveId, reads) =>
          void change(() =>
            api.setBotApp(serverId, me.id, id, driveId, reads),
          ).then((ok) => ok && close(driveId))
        }
        onCancel={() => close(one)}
      />
    );
  return (
    <>
      {open === "GONE" && (
        <p
          ref={focusIt}
          tabIndex={-1}
          role="status"
          className="mb-3 text-[13.5px] outline-none!"
        >
          This app isn't connected any more.
        </p>
      )}
      <AppList
        {...props}
        apps={apps}
        failed={failed}
        rows={rows}
        last={open === "GONE" ? null : last}
        onToggle={(driveId) => setRows((now) => toggled(now, driveId))}
        onOpen={setOpen}
        onRemove={(driveId) =>
          void change(() => api.removeBotApp(serverId, me.id, id, driveId))
        }
        onAgain={() => void book.look(true)}
        onChannels={onChannels}
      />
    </>
  );
}

/** Those it reads, or what connecting one is good for. */
export function AppList(
  given: BotPageProps & {
    /** Null until they are known. */
    apps: BotApp[] | null;
    failed: boolean;
    /** The rows that are open, by their drives. */
    rows: ReadonlySet<string>;
    /** The one just changed: the keyboard goes on there. */
    last: string | null;
    onToggle: (driveId: string) => void;
    onOpen: (what: Opened) => void;
    onRemove: (driveId: string) => void;
    onAgain: () => void;
    onChannels: () => void;
  },
) {
  const { apps, failed, rows, last, ...rest } = given;
  const { onToggle, onOpen, onRemove, onAgain, onChannels, ...props } = rest;
  const { bot, busy, me } = props;
  const face = useBotFaces().get(bot.memberId);
  // It opens them with the rights of whoever runs it.
  const isMine = bot.owner === me.id;
  const connect = () => onOpen("NEW");
  // Its names are known before the rest.
  const names = bot.apps?.length ? bot.apps : [undefined];
  const count = apps ? apps.length : (bot.apps?.length ?? 0);
  const looks = apps && needALook(apps);
  const changes = apps?.some((app) =>
    app.changes?.some(({ mode }) => mode !== "OFF"),
  )
    ? "changes in them only what you let it"
    : apps?.some(({ changesHidden }) => changesHidden)
      ? `changes in them only what ${bot.ownerName} lets it`
      : "changes nothing in them";
  const rights = !isMine && (
    <Note>
      The bot opens other apps with the rights of {bot.ownerName}, so only they
      can let it do more there. You can let it do less, pause it, or take it
      over: pause it and let it go on, and it has your rights.
    </Note>
  );
  if (apps?.length === 0)
    return (
      <section>
        <Heading>Connected apps</Heading>
        {rights}
        <div className="mt-2 rounded-xl border border-[var(--pc-line)] px-4 py-8 text-center">
          <p className="mx-auto mb-4 max-w-md text-[14.5px] text-balance text-[var(--pc-text-2)]">
            {bot.name} reads only this chat. Connect a knowledge vault or
            another app, and it finds answers there too, and says where they
            come from.
          </p>
          {isMine && (
            <PrimaryButton className={TAP} disabled={busy} onClick={connect}>
              Connect an app
            </PrimaryButton>
          )}
        </div>
      </section>
    );
  return (
    <section>
      {/* As high with the second line as without: nothing moves below it. */}
      <div className="mb-2 flex min-h-11 items-center justify-between gap-3">
        <div className="min-w-0">
          <Heading>Connected apps</Heading>
          {looks && <NeedALook words={looks} />}
        </div>
        {isMine && count > 0 && count < MAX_APPS && (
          <GhostButton
            className={CONNECT}
            disabled={busy || !apps}
            onClick={connect}
          >
            <PlusIcon size={16} /> Connect an app
          </GhostButton>
        )}
      </div>
      {!apps && failed ? (
        <Failed onAgain={onAgain} />
      ) : (
        <>
          <AppHeads />
          <ul aria-busy={!apps} className={LIST}>
            {apps
              ? apps.map((app) => (
                  <AppRow
                    key={app.driveId}
                    {...props}
                    app={app}
                    isMine={isMine}
                    open={rows.has(app.driveId)}
                    focused={app.driveId === last}
                    onToggle={() => onToggle(app.driveId)}
                    onChange={() => onOpen({ driveId: app.driveId })}
                    onChanges={() =>
                      onOpen({ driveId: app.driveId, changes: true })
                    }
                    onRemove={() => onRemove(app.driveId)}
                    onAgain={onAgain}
                    onChannels={onChannels}
                  />
                ))
              : names.map((name, at) => <WaitingRow key={at} name={name} />)}
          </ul>
          {!apps && <Loading />}
        </>
      )}
      {rights}
      {apps && (
        <Note>
          It reads these apps for its answers, and {changes}. What it reads goes
          to {goesTo(bot, face)}. It can open what {bot.ownerName} can open.
        </Note>
      )}
      {count >= MAX_APPS && (
        <Note>It reads {MAX_APPS} apps, and can't read more.</Note>
      )}
    </section>
  );
}

const TAP = "max-md:min-h-11! pointer-coarse:min-h-11!";
const CONNECT = `flex shrink-0 items-center gap-1.5 bg-[var(--pc-raised)] px-3! text-[var(--pc-text)] ${TAP}`;
const LIST =
  "mb-3 divide-y divide-[var(--pc-line)] rounded-xl border border-[var(--pc-line)]";

const NeedALook = ({ words }: { words: string }) => (
  <p className="flex items-center gap-1.5 text-[13px] leading-4 text-[var(--pc-amber)]">
    <AlertIcon size={14} className="shrink-0" />
    {words}
  </p>
);
const Loading = () => (
  <p role="status" className="sr-only">
    Loading…
  </p>
);
const Failed = ({ onAgain }: { onAgain: () => void }) => (
  <>
    <Note>The apps couldn't be loaded.</Note>
    <GhostButton className={TAP} onClick={onAgain}>
      Try again
    </GhostButton>
  </>
);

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
    void run(async () => {
      const [server, by] = [serverId, me.id];
      if (driveId === null) {
        setChoices(await api.botAppChoices(server, by, bot.id));
        return;
      }
      const one = await api.botAppChoice(server, by, bot.id, driveId);
      setChoices(one ? [one] : []);
    }, "load the apps").then((ok) => setFailed(!ok));
  }, [run, api, serverId, me.id, bot.id, driveId]);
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
          These are the apps in your workspace that {bot.ownerName} can open.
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
                  <AppSign app={app} size={32} />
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
  // So can a kind that nothing in the drive is of any more.
  const goneTypes = (now?.types ?? []).filter(
    ({ type, on }) => on && !choice.types.some((one) => one.type === type),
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
          types={[...choice.types, ...goneTypes]}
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
