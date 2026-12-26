/** Where a bot reads and speaks, and who may ask it. */
import { useId, useState } from "react";
import type { BotChannel, BotDirectAskers, BotListening } from "../lib/api.js";
import { peopleAmong } from "../lib/bot-faces.js";
import {
  ASKERS,
  DIRECT_ASKERS,
  goesTo,
  LISTENING,
  longDay,
} from "../lib/bots.js";
import { useBotFaces } from "../lib/profiles.js";
import { type Channel, type Member, visibleChannels } from "../lib/server.js";
import { channelChoices } from "../lib/webhooks.js";
import { type BotPageProps, Notice, Setting } from "./bot-parts.js";
import { MemberChecklist } from "./ChannelAccessDialog.js";
import { LockIcon } from "./icons.js";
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

/** Its channels alone, as they are asked for when it is set up. */
export function Places(props: BotPageProps) {
  const { state, me, api, serverId, bot, busy, change } = props;
  const [adding, setAdding] = useState(false);
  const face = useBotFaces().get(bot.memberId);
  const on = new Set(bot.channels.map((c) => c.channelId));
  const visible = visibleChannels(state, me.id, false);
  const free = visible.filter((c) => !on.has(c.id));
  const set = (channelId: string, listening: BotListening, older: boolean) =>
    change(() =>
      api.setBotChannel(serverId, me.id, bot.id, channelId, listening, older),
    );
  return (
    <section>
      <Heading>Channels</Heading>
      <Note>
        It reads only the channels in this list. What it reads for an answer
        goes to {goesTo(bot, face)}.
      </Note>
      {bot.channels.length > 0 && (
        <ul className="mb-3 divide-y divide-[var(--pc-line)] rounded-xl border border-[var(--pc-line)]">
          {bot.channels.map((entry) => (
            <Place
              key={entry.channelId}
              {...props}
              entry={entry}
              name={
                state.channels.find((c) => c.id === entry.channelId)?.name ??
                "a channel that is gone"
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
          company={goesTo(bot, face)}
          busy={busy}
          onAdd={(channel, listening, older) =>
            void set(channel.id, listening, older).then(
              (ok) => ok && setAdding(false),
            )
          }
          onCancel={() => setAdding(false)}
        />
      ) : free.length === 0 ? (
        <Note>It is in every channel that you see.</Note>
      ) : (
        <GhostButton
          className="bg-[var(--pc-raised)] text-[var(--pc-text)]"
          disabled={busy}
          onClick={() => setAdding(true)}
        >
          Add a channel
        </GhostButton>
      )}
    </section>
  );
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
  onSet,
}: BotPageProps & {
  entry: BotChannel;
  name: string;
  onSet: (listening: BotListening, older: boolean) => void;
}) {
  const { channelId, listening, since, quiet } = entry;
  return (
    <li className="px-3 py-2.5 text-[14px]">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <span className="min-w-32 flex-1 font-medium max-md:basis-full!">
          <ChannelName state={state} id={channelId} />
        </span>
        <select
          className={`${smallSelect} min-w-0 max-md:flex-1!`}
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
        <GhostButton
          className="px-1.5! py-1.5!"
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
        {since !== null && (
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
  company,
  busy,
  onAdd,
  onCancel,
}: {
  /** With only the channels it isn't in. */
  state: BotPageProps["state"];
  company: string;
  busy: boolean;
  onAdd: (channel: Channel, listening: BotListening, older: boolean) => void;
  onCancel: () => void;
}) {
  const ids = useId();
  const groups = channelChoices(state);
  const channels = groups.flatMap((group) => group.channels);
  const [wanted, setWanted] = useState("");
  const [listening, setListening] = useState<BotListening>("MENTIONED");
  const [older, setOlder] = useState(false);
  const channel = channels.find((c) => c.id === wanted);
  return (
    <div className="rounded-xl border border-[var(--pc-line)] p-3">
      <h4
        ref={focusIt}
        tabIndex={-1}
        className="mb-2 text-[14px] font-semibold outline-none!"
      >
        Add a channel
      </h4>
      <Field label="Channel">
        <select
          className={inputClass}
          value={channel ? wanted : ""}
          onChange={(e) => setWanted(e.target.value)}
        >
          <option value="">Choose a channel</option>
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
        </select>
      </Field>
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
      <div className="flex flex-wrap gap-2">
        <PrimaryButton
          disabled={busy || !channel}
          onClick={() => channel && onAdd(channel, listening, older)}
        >
          {channel?.private ? "Add the private channel" : "Add"}
        </PrimaryButton>
        <GhostButton onClick={onCancel}>Cancel</GhostButton>
      </div>
    </div>
  );
}

/** Two questions, because what is said directly nobody else in the chat sees. */
function Askers({ state, bot, busy, save }: BotPageProps) {
  const { ownerName } = bot;
  const members = peopleAmong(state.members).filter((m) => m.id !== bot.owner);
  return (
    <>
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
              disabled={busy || !dirty}
              onClick={() =>
                void onSave(now, [...people]).then((ok) => ok && undo())
              }
            >
              Save people
            </PrimaryButton>
            {dirty && (
              <GhostButton disabled={busy} onClick={undo}>
                Undo
              </GhostButton>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
