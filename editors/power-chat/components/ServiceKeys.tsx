/** The keys of a bot that a service answers for, and what they are good for. */
import { useState } from "react";
import type {
  OutgoingKey,
  OutgoingKeyUse,
  OutgoingScope,
  OutgoingWebhook,
} from "../lib/services-api.js";
import { useClock24h } from "../lib/clock.js";
import { stamp } from "../lib/format.js";
import { isFetched } from "../lib/outgoing.js";
import type { ServerState } from "../lib/server.js";
import { Setting } from "./bot-parts.js";
import { CopyButton } from "./CopyButton.js";
import { Confirm, Heading, Note, type PageProps } from "./settings-parts.js";
import { GhostButton, Switch } from "./ui.js";
import { focusIt } from "./webhook-parts.js";

/** As the server has it: so one can be changed without a gap. */
const MOST_KEYS = 2;

const RIGHTS: Record<OutgoingScope, { title: string; hint: string }> = {
  "messages:write": {
    title: "Write by itself",
    hint: "Not only answers: with a key, it can write into its channels whenever it wants.",
  },
  "messages:mention": {
    title: "Mention people",
    hint: "An @ with a name notifies them. Otherwise it is only text.",
  },
};

type Change = (work: () => Promise<OutgoingWebhook>) => Promise<boolean>;

export function ServiceKeys({
  webhook,
  me,
  api,
  serverId,
  busy,
  change,
}: Pick<PageProps, "me" | "api" | "serverId" | "busy"> & {
  webhook: OutgoingWebhook;
  change: Change;
}) {
  const { id, keys = [], scopes = [] } = webhook;
  /** Shown until it is put away, or the page is left. */
  const [secret, setSecret] = useState<string | null>(null);
  const make = () =>
    void change(async () => {
      const made = await api.services.makeKey(serverId, me.id, id);
      setSecret(made.secret);
      return { ...webhook, keys: [...keys, made.key] };
    });
  const revoke = (key: OutgoingKey, endAnswers: boolean) =>
    void change(async () => {
      await api.services.revokeKey(serverId, me.id, id, key.id, endAnswers);
      if (secret?.endsWith(key.hint)) setSecret(null);
      return { ...webhook, keys: keys.filter((one) => one.id !== key.id) };
    });
  const allow = (scope: OutgoingScope, isOn: boolean) =>
    void change(() =>
      api.services.save(serverId, me.id, id, {
        scopes: isOn
          ? [...scopes, scope]
          : scopes.filter((one) => one !== scope),
      }),
    );
  return (
    <section>
      <Heading>Keys</Heading>
      <Note>
        {isFetched(webhook)
          ? "With a key, your program fetches the messages and answers them."
          : "With a key, a program of yours can also write here and change what it wrote. To answer, it needs none."}{" "}
        There can be two, so that you can change one without a gap.
      </Note>
      {secret && <NewKey secret={secret} onDone={() => setSecret(null)} />}
      {keys.length > 0 && (
        <ul className="mb-3 divide-y divide-[var(--pc-line)] rounded-xl border border-[var(--pc-line)]">
          {keys.map((key) => (
            <Key
              key={key.id}
              made={key}
              busy={busy}
              onRevoke={(endAnswers) => revoke(key, endAnswers)}
            />
          ))}
        </ul>
      )}
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1">
        <GhostButton
          className="bg-[var(--pc-raised)] text-[var(--pc-text)]! pointer-coarse:min-h-11"
          disabled={busy || keys.length >= MOST_KEYS}
          onClick={make}
        >
          {keys.length === 0 ? "Make a key" : "Make another key"}
        </GhostButton>
        {keys.length >= MOST_KEYS && (
          <span className="text-[13px] text-[var(--pc-text-2)]">
            There are two. Revoke one first.
          </span>
        )}
      </div>
      <h4 className="text-[13px] font-medium text-[var(--pc-text-2)]">
        What it may do besides answering
      </h4>
      {(Object.keys(RIGHTS) as OutgoingScope[]).map((scope) => (
        <Setting key={scope} {...RIGHTS[scope]}>
          <Switch
            label={RIGHTS[scope].title}
            checked={scopes.includes(scope)}
            disabled={busy}
            onChange={(isOn) => allow(scope, isOn)}
          />
        </Setting>
      ))}
    </section>
  );
}

/** "today at 14:05" */
const inSentence = (iso: string, is24h: boolean) =>
  stamp(iso, is24h).replace(/^[TY]/, (first) => first.toLowerCase());

function NewKey({ secret, onDone }: { secret: string; onDone: () => void }) {
  return (
    <div className="mb-3 rounded-xl bg-[var(--pc-amber-glow)] p-3">
      <p
        ref={focusIt}
        tabIndex={-1}
        className="mb-2 text-[13.5px] outline-none!"
      >
        <b className="font-semibold">Copy the key now.</b> It won't be shown
        again. Keep it like a password: whoever has it can do what the bot may.
      </p>
      <code className="mb-2 block rounded-lg border border-[var(--pc-line)] bg-[var(--pc-rail)] px-3 py-2 font-[family-name:var(--pc-mono)] text-[12.5px] [font-variant-ligatures:none] [overflow-wrap:anywhere] select-all">
        {secret}
      </code>
      <div className="flex flex-wrap items-center gap-2">
        <CopyButton text={secret} describe="Copy the key" isRaised>
          Copy the key
        </CopyButton>
        <GhostButton className="pointer-coarse:min-h-11" onClick={onDone}>
          I have it
        </GhostButton>
      </div>
    </div>
  );
}

function Key({
  made: { hint, madeAt, lastUsedAt },
  busy,
  onRevoke,
}: {
  made: OutgoingKey;
  busy: boolean;
  onRevoke: (endAnswers: boolean) => void;
}) {
  const is24h = useClock24h();
  const [endAnswers, setEndAnswers] = useState(false);
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2 text-[13.5px]">
      <span className="min-w-0 flex-1">
        <code className="font-[family-name:var(--pc-mono)] text-[12.5px] [font-variant-ligatures:none]">
          pcb_…{hint}
        </code>
        <span className="block text-[12.5px] text-[var(--pc-text-2)]">
          Made {inSentence(madeAt, is24h)},{" "}
          {lastUsedAt
            ? `last used ${inSentence(lastUsedAt, is24h)}`
            : "never used"}
        </span>
      </span>
      <Confirm
        label="Revoke"
        describe={`Revoke the key that ends in ${hint}`}
        className="px-3! py-1.5! pointer-coarse:min-h-11"
        confirm="Revoke the key"
        busy={busy}
        question={
          <>
            A program that uses it can do nothing from then on.
            <label className="mt-2 flex items-baseline gap-2.5 pointer-coarse:min-h-11">
              <input
                type="checkbox"
                className="shrink-0 accent-[var(--pc-amber)]"
                checked={endAnswers}
                onChange={(e) => setEndAnswers(e.target.checked)}
              />
              <span>
                Somebody else may have it
                <span className="block text-[12.5px] leading-[1.45] text-[var(--pc-text-2)]">
                  Then the addresses for answers end, too, that came with
                  earlier messages. What still waits ends with a note in the
                  chat.
                </span>
              </span>
            </label>
          </>
        }
        onConfirm={() => onRevoke(endAnswers)}
      />
    </li>
  );
}

/** What was written with the keys. Without a text, as with the deliveries. */
export function KeyUses({
  uses,
  state,
  onOpen,
}: {
  uses: readonly OutgoingKeyUse[];
  state: ServerState;
  onOpen?: (channelId: string, messageId: string) => void;
}) {
  const is24h = useClock24h();
  return (
    <section>
      <Heading>Written with a key</Heading>
      {uses.length === 0 ? (
        <Note>Nothing was written with a key lately.</Note>
      ) : (
        <ul className="divide-y divide-[var(--pc-line)] rounded-xl border border-[var(--pc-line)]">
          {uses.map(({ messageId, channelId, hint, writtenAt, changedAt }) => {
            const channel = state.channels.find(({ id }) => id === channelId);
            const at = changedAt ?? writtenAt ?? "";
            return (
              <li
                key={messageId}
                className="flex flex-wrap items-center gap-x-3 px-3 py-2 text-[13.5px]"
              >
                <span className="font-medium">
                  {!changedAt
                    ? "Written"
                    : writtenAt
                      ? "Written, then changed"
                      : "Changed"}
                </span>
                <span className="min-w-0 truncate text-[var(--pc-text-2)]">
                  {channel
                    ? `in #${channel.name}`
                    : "in a channel that is gone"}
                  {`, with …${hint}`}
                </span>
                <span className="ml-auto flex items-center gap-2">
                  <time
                    dateTime={at}
                    className="shrink-0 text-[12.5px] text-[var(--pc-text-3)]"
                  >
                    {stamp(at, is24h)}
                  </time>
                  {onOpen && channel && (
                    <GhostButton
                      className="px-2! py-1! text-[13px]! pointer-coarse:min-h-11"
                      aria-label={`Open the message in ${channel.name}, ${stamp(at, is24h)}`}
                      onClick={() => onOpen(channelId, messageId)}
                    >
                      Open
                    </GhostButton>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** For a bot whose program fetches: whether it does so now. */
export const askingText = (isAsking: boolean | undefined): string =>
  isAsking
    ? "Is asking for messages"
    : "Isn't asking now. What people write waits 15 minutes for it";
