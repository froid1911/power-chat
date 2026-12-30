/** Where a bot reads and speaks, and who may ask it. */
import { useId, useState } from "react";
import type {
  BotChannel,
  BotDirectAskers,
  BotListening,
  Talk,
} from "../lib/api.js";
import { peopleAmong } from "../lib/bots.js";
import {
  ASKERS,
  DIRECT_ASKERS,
  goesTo,
  LISTENING,
  longDay,
} from "../lib/bots.js";
import { useBotFaces } from "../lib/profiles.js";
import { type Channel, type Member, visibleChannels } from "../lib/server.js";
import { talkTitle } from "../lib/talks.js";
import { useTalks } from "../lib/use-talks.js";
import { channelChoices } from "../lib/webhooks.js";
import { type BotPageProps, Notice, Setting } from "./bot-parts.js";
import { MemberChecklist } from "./ChannelAccessDialog.js";
import { LockIcon, UsersIcon } from "./icons.js";
import { Heading, Note, smallSelect, useHeld } from "./settings-parts.js";
import { ChannelName, focusIt } from "./webhook-parts.js";
import { Field, GhostButton, inputClass, PrimaryButton, Switch } from "./ui.js";

export function BotChannels(props: BotPageProps) {
  return (
    <div className="space-y-6">
      <Places {...props} />
      <Askers {...props} />
    </div>
  );
}

/** Its places alone, as they are asked for when it is set up. */
export function Places(props: BotPageProps) {
  const { state, me, api, serverId, bot, busy, change } = props;
  const [adding, setAdding] = useState(false);
  const face = useBotFaces().get(bot.memberId);
  const on = new Set(bot.channels.map((c) => c.channelId));
  const visible = visibleChannels(state, me.id, false);
  const free = visible.filter((c) => !on.has(c.id));
  /** Null until they are loaded: nothing is said about them before. */
  const talks = useTalks(api);
  const groups = (talks ?? []).filter((talk) => talk.kind === "GROUP");
  const freeGroups = groups.filter((talk) => !on.has(talk.id));
  const isChannel = (id: string) => state.channels.some((c) => c.id === id);
  const set = (channelId: string, listening: BotListening, older: boolean) =>
    change(() =>
      api.setBotChannel(serverId, me.id, bot.id, channelId, listening, older),
    );
  return (
    <section>
      <Heading>Channels and groups</Heading>
      <Note>
        It reads only what is in this list. What it reads for an answer goes to{" "}
        {goesTo(bot, face)}. What is written in a private group, it uses only
        there.
      </Note>
      {bot.channels.length > 0 && (
        <ul className="mb-3 divide-y divide-[var(--pc-line)] rounded-xl border border-[var(--pc-line)]">
          {bot.channels.map((entry) => (
            <Place
              key={entry.channelId}
              {...props}
              entry={entry}
              isGroup={!isChannel(entry.channelId)}
              isIn={
                isChannel(entry.channelId) ||
                groups.some(({ id }) => id === entry.channelId)
              }
              name={
                state.channels.find((c) => c.id === entry.channelId)?.name ??
                (talks
                  ? nameOfGroup(groups, entry.channelId, me.id)
                  : "a private group")
              }
              onSet={(listening, older) =>
                void set(entry.channelId, listening, older)
              }
            />
          ))}
        </ul>
      )}
      {adding ? (
        <AddPlace
          state={{ ...state, channels: free }}
          groups={freeGroups.map((talk) => ({
            id: talk.id,
            name: talkTitle(talk, me.id),
          }))}
          company={goesTo(bot, face)}
          busy={busy}
          onAdd={(id, listening, older) =>
            void set(id, listening, older).then((ok) => ok && setAdding(false))
          }
          onCancel={() => setAdding(false)}
        />
      ) : free.length + freeGroups.length === 0 ? (
        <Note>
          {talks
            ? "It is in every channel and group that you see."
            : "It is in every channel that you see."}
        </Note>
      ) : (
        <GhostButton
          className="bg-[var(--pc-raised)] text-[var(--pc-text)] pointer-coarse:min-h-11"
          disabled={busy}
          onClick={() => setAdding(true)}
        >
          Add a channel or group
        </GhostButton>
      )}
    </section>
  );
}

/** Only who is in a group learns which one it is. */
function nameOfGroup(groups: readonly Talk[], id: string, me: string): string {
  const talk = groups.find((one) => one.id === id);
  return talk ? talkTitle(talk, me) : "a private group that you aren't in";
}

const sinceOf = ({ since }: BotChannel): string =>
  since ? `since ${longDay(since)}` : "everything, also older messages";

function Place({
  state,
  me,
  api,
  serverId,
  bot,
  busy,
  change,
  entry,
  name,
  isGroup,
  isIn,
  onSet,
}: BotPageProps & {
  entry: BotChannel;
  name: string;
  isGroup: boolean;
  /** Only who is in a group can let a bot read more of it. */
  isIn: boolean;
  onSet: (listening: BotListening, older: boolean) => void;
}) {
  const { channelId, listening, since, quiet } = entry;
  return (
    <li className="px-3 py-2.5 text-[14px]">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <span className="min-w-32 flex-1 font-medium max-md:basis-full!">
          {isGroup ? (
            <span className="flex max-w-full min-w-0 items-center gap-1">
              <UsersIcon
                size={14}
                className="shrink-0 text-[var(--pc-text-3)]"
              />
              <span className="truncate first-letter:uppercase">{name}</span>
              <span className="sr-only">, a private group</span>
            </span>
          ) : (
            <ChannelName state={state} id={channelId} />
          )}
        </span>
        {isGroup ? (
          <span className="text-[13px] text-[var(--pc-text-2)]">
            {LISTENING.MENTIONED}
          </span>
        ) : (
          <select
            className={`${smallSelect} min-w-0 max-md:flex-1! pointer-coarse:min-h-11`}
            aria-label={`What it does in ${name}`}
            value={listening}
            disabled={busy}
            onChange={(e) =>
              onSet(e.target.value as BotListening, since === null)
            }
          >
            {(Object.keys(LISTENING) as BotListening[]).map((kind) => (
              <option key={kind} value={kind}>
                {LISTENING[kind]}
              </option>
            ))}
          </select>
        )}
        <GhostButton
          className="px-1.5! py-1.5! pointer-coarse:min-h-11"
          aria-label={`Remove it from ${name}`}
          disabled={busy}
          onClick={() =>
            void change(() =>
              api.removeBotChannel(serverId, me.id, bot.id, channelId),
            )
          }
        >
          Remove
        </GhostButton>
      </div>
      <p className="flex flex-wrap items-center gap-x-2 text-[12.5px] text-[var(--pc-text-2)]">
        <span>Reads {sinceOf(entry)}</span>
        {since !== null && isIn && (
          <button
            type="button"
            disabled={busy}
            className="rounded py-1 text-[var(--pc-amber)] hover:underline"
            aria-label={`Let it read older messages in ${name}`}
            onClick={() => onSet(listening, true)}
          >
            Also older ones
          </button>
        )}
      </p>
      {quiet && (
        <p className="flex flex-wrap items-center gap-x-2 text-[12.5px] text-[var(--pc-text-2)]">
          <span>Someone made it quiet here.</span>
          <button
            type="button"
            disabled={busy}
            className="rounded py-1 text-[var(--pc-amber)] hover:underline"
            aria-label={`Let it answer in ${name} again`}
            onClick={() =>
              void change(async () => {
                await api.quietBot(serverId, bot.id, channelId, false);
                return {
                  ...bot,
                  channels: bot.channels.map((c) =>
                    c.channelId === channelId ? { ...c, quiet: false } : c,
                  ),
                };
              })
            }
          >
            Let it answer again
          </button>
        </p>
      )}
    </li>
  );
}

function AddPlace({
  state,
  groups: talks,
  company,
  busy,
  onAdd,
  onCancel,
}: {
  /** With only the channels it isn't in. */
  state: BotPageProps["state"];
  /** The caller's private groups that it isn't in. */
  groups: ReadonlyArray<{ id: string; name: string }>;
  company: string;
  busy: boolean;
  onAdd: (id: string, listening: BotListening, older: boolean) => void;
  onCancel: () => void;
}) {
  const ids = useId();
  const groups = channelChoices(state);
  const channels = groups.flatMap((group) => group.channels);
  const [wanted, setWanted] = useState("");
  const [listening, setListening] = useState<BotListening>("MENTIONED");
  const [older, setOlder] = useState(false);
  const channel: Channel | undefined = channels.find((c) => c.id === wanted);
  const talk = talks.find((one) => one.id === wanted);
  const place = channel ?? talk;
  const isPrivate = !!talk || !!channel?.private;
  return (
    <div className="rounded-xl border border-[var(--pc-line)] p-3">
      <h4
        ref={focusIt}
        tabIndex={-1}
        className="mb-2 text-[14px] font-semibold outline-none!"
      >
        Add a channel or group
      </h4>
      <Field label="Channel or group">
        <select
          className={inputClass}
          value={place ? wanted : ""}
          onChange={(e) => setWanted(e.target.value)}
        >
          <option value="">Choose one</option>
          {groups.map((group) => {
            const options = group.channels.map((c) => (
              <option key={c.id} value={c.id}>
                {c.private ? `🔒 ${c.name} (private)` : `# ${c.name}`}
              </option>
            ));
            return group.id ? (
              <optgroup key={group.id} label={group.name}>
                {options}
              </optgroup>
            ) : (
              options
            );
          })}
          {talks.length > 0 && (
            <optgroup label="Your private groups">
              {talks.map(({ id, name }) => (
                <option key={id} value={id}>
                  {`🔒 ${name}`}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </Field>
      {!talk && (
        <fieldset className="mb-3 space-y-1.5 text-[14px]">
          <legend className="mb-1.5 text-[13px] font-medium text-[var(--pc-text-2)]">
            What it does there
          </legend>
          {(
            [
              ["MENTIONED", "People ask it with @ and its name"],
              ["READS", "For answers elsewhere. It never writes there"],
            ] as const
          ).map(([kind, text]) => (
            <label key={kind} className="flex items-baseline gap-2.5 py-0.5">
              <input
                type="radio"
                name={`${ids}-listening`}
                className="accent-[var(--pc-amber)]"
                checked={listening === kind}
                onChange={() => setListening(kind)}
              />
              <span className="min-w-0">
                {LISTENING[kind]}
                <span className="block text-[12.5px] text-[var(--pc-text-2)]">
                  {text}
                </span>
              </span>
            </label>
          ))}
        </fieldset>
      )}
      <Setting
        title="Also older messages"
        hint={
          older
            ? "It can read everything that was ever written there."
            : "It reads only what is written from now on."
        }
      >
        <Switch
          label="Also older messages"
          checked={older}
          onChange={setOlder}
        />
      </Setting>
      {channel?.private && (
        <Notice warns>
          <LockIcon size={13} className="mr-1 inline align-[-2px]" />
          {channel.name} is private. When you add the bot, what people write
          there goes to {company}. People with access will see that the bot is
          there.
        </Notice>
      )}
      {talk && (
        <Notice warns>
          <LockIcon size={13} className="mr-1 inline align-[-2px]" />
          What people write in this group goes to {company} when somebody asks
          the bot there. It tells everybody in the group that you added it, and
          each of them can remove it.
        </Notice>
      )}
      <div className="flex flex-wrap gap-2">
        <PrimaryButton
          className="pointer-coarse:min-h-11"
          disabled={busy || !place}
          onClick={() =>
            place && onAdd(place.id, talk ? "MENTIONED" : listening, older)
          }
        >
          {isPrivate ? `Add the private ${talk ? "group" : "channel"}` : "Add"}
        </PrimaryButton>
        <GhostButton className="pointer-coarse:min-h-11" onClick={onCancel}>
          Cancel
        </GhostButton>
      </div>
    </div>
  );
}

/** Two questions, because what is said directly nobody else in the chat sees. */
function Askers({ state, me, bot, busy: isBusy, save }: BotPageProps) {
  const { ownerName } = bot;
  const members = peopleAmong(state.members).filter((m) => m.id !== bot.owner);
  if (bot.ai?.provider === "CHATGPT")
    return (
      <section>
        <Heading>Who may ask it</Heading>
        <p className="mb-1 text-[14px]">
          {bot.owner === me.id
            ? "Answers only you"
            : `Answers only ${ownerName}`}
        </p>
        <Note>
          It thinks with a ChatGPT plan, and OpenAI lets nobody share one. For
          other people, give it another AI.
        </Note>
      </section>
    );
  /** What somebody's own computer is used for is theirs to say. */
  const computer = bot.ai?.computer;
  const isTheirs = computer?.isMine === false;
  const busy = isBusy || isTheirs;
  return (
    <>
      {isTheirs && (
        <Notice>
          It thinks on the computer of {computer.ownerName}, so only they choose
          who may ask it.
        </Notice>
      )}
      <WhoMay
        title="Who may ask it in its channels"
        choices={ASKERS}
        chosen={bot.askers}
        ids={bot.askerIds}
        onSave={(askers, askerIds) => save({ askers, askerIds })}
        {...{ members, ownerName, busy }}
      />
      <WhoMay
        title="Who may message it directly"
        hint="In a direct message, nobody else sees what is asked and answered."
        choices={DIRECT_ASKERS}
        chosen={bot.directAskers}
        ids={bot.directAskerIds}
        onSave={(directAskers, directAskerIds) =>
          save({ directAskers, directAskerIds })
        }
        {...{ members, ownerName, busy }}
      />
    </>
  );
}

function WhoMay<Kind extends BotDirectAskers>({
  title,
  hint,
  choices,
  chosen,
  ids,
  members,
  ownerName,
  busy,
  onSave,
}: {
  title: string;
  hint?: string;
  choices: Readonly<Record<Kind, string>>;
  chosen: Kind;
  /** The people chosen, where it is some. */
  ids: readonly string[];
  members: Member[];
  ownerName: string;
  busy: boolean;
  onSave: (kind: Kind, ids: string[]) => Promise<boolean>;
}) {
  const group = useId();
  /** Chosen here and not saved yet: it needs people first. */
  const [choosing, setChoosing] = useState(false);
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const some = (kind: Kind) => kind === "PEOPLE";
  const kinds = Object.keys(choices) as Kind[];
  const now = choosing ? kinds.find(some) : chosen;
  const kept = new Set(ids);
  const people = picked ?? kept;
  const dirty =
    now === "PEOPLE" &&
    (choosing ||
      people.size !== kept.size ||
      [...people].some((id) => !kept.has(id)));
  useHeld(dirty);
  const undo = () => {
    setChoosing(false);
    setPicked(null);
  };
  const choose = (next: Kind) => {
    setPicked(null);
    setChoosing(some(next) && !some(chosen));
    if (!some(next) && next !== chosen) void onSave(next, []);
  };
  return (
    <section>
      <Heading>{title}</Heading>
      {hint && (
        <p className="mb-1.5 text-[12.5px] text-[var(--pc-text-2)]">{hint}</p>
      )}
      <fieldset className="mb-2 space-y-1 text-[14px]" disabled={busy}>
        <legend className="sr-only">{title}</legend>
        {kinds.map((kind) => (
          <label
            key={kind}
            className="flex items-center gap-2.5 py-1 pointer-coarse:min-h-11"
          >
            <input
              type="radio"
              name={group}
              className="accent-[var(--pc-amber)]"
              checked={now === kind}
              onChange={() => choose(kind)}
            />
            <span className="min-w-0 break-words">
              {kind === "OWNER"
                ? `Only ${ownerName}, who runs it`
                : choices[kind]}
            </span>
          </label>
        ))}
      </fieldset>
      {now === "PEOPLE" && (
        <div className="mb-3 max-w-md">
          <MemberChecklist
            members={members}
            selected={people}
            onChange={setPicked}
          />
          <p className="mt-2 mb-2 text-[12.5px] text-[var(--pc-text-2)]">
            {`${ownerName} runs it and always may.`}
          </p>
          <div className="flex flex-wrap gap-2">
            <PrimaryButton
              className="pointer-coarse:min-h-11"
              disabled={busy || !dirty}
              onClick={() =>
                void onSave(now, [...people]).then((ok) => {
                  if (!ok) return;
                  setChoosing(false);
                  // Who was chosen since then isn't saved yet.
                  setPicked((later) => (later === picked ? null : later));
                })
              }
            >
              Save people
            </PrimaryButton>
            {dirty && (
              <GhostButton
                className="pointer-coarse:min-h-11"
                disabled={busy}
                onClick={undo}
              >
                Undo
              </GhostButton>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
