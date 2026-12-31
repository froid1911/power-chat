/** Making a bot that one's own service answers for, or changing it. */
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import type {
  OutgoingInput,
  OutgoingSettings,
  OutgoingWebhook,
  OutgoingWho,
} from "../lib/services-api.js";
import { freeWord, MAX_WORD, wordOf, wordProblem } from "../lib/bot-names.js";
import { MAX_PURPOSE, peopleAmong } from "../lib/bots.js";
import type { GuideId } from "../lib/connect-guide.js";
import { AVATAR_COLORS } from "../lib/identity.js";
import { nameProblem, shortWallet } from "../lib/names.js";
import {
  addressProblem,
  chosenChannels,
  closedSince,
  onlyArrivalsClosed,
  hostIn,
  MAX_ADDRESS,
  WHO,
} from "../lib/outgoing.js";
import { type ServerState, visibleChannels } from "../lib/server.js";
import { useUnsaved } from "../lib/unsaved.js";
import { channelChoices, MAX_NAME, secretProblem } from "../lib/webhooks.js";
import { Notice, Setting } from "./bot-parts.js";
import { MemberChecklist } from "./MemberChecklist.js";
import { LockIcon } from "./icons.js";
import { OutgoingGuide } from "./OutgoingGuide.js";
import { ServiceWay } from "./ServiceWay.js";
import { listed, useHeld } from "./settings-parts.js";
import {
  Field,
  GhostButton,
  inputClass,
  PrimaryButton,
  Swatches,
  Switch,
  TechnicalDetails,
} from "./ui.js";
import { Hint, PictureField, Problem, SecretField } from "./WebhookForm.js";
import { ChannelName, focusIt } from "./webhook-parts.js";

const KINDS = Object.keys(WHO) as OutgoingWho[];
const LEGEND = "mb-1.5 text-[13px] font-medium text-[var(--pc-text-2)]";
const CHOICE = "flex items-center gap-2.5 py-1 pointer-coarse:min-h-11";

export function OutgoingForm({
  state,
  meId,
  settings: {
    webhooks,
    provesPeople,
    hasPublicAddress,
    keepsPurpose,
    keysAvailable,
  },
  webhook,
  busy,
  guide,
  onGuide,
  onSave,
  onCancel,
}: {
  state: ServerState;
  meId: string;
  settings: OutgoingSettings;
  /** Null for a new one. */
  webhook: OutgoingWebhook | null;
  busy: boolean;
  /** Which way of connecting a service is explained. */
  guide: GuideId;
  onGuide: (guide: GuideId) => void;
  onSave: (input: OutgoingInput) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(webhook?.name ?? "");
  const [purpose, setPurpose] = useState(webhook?.purpose ?? "");
  const [picture, setPicture] = useState(webhook?.picture ?? null);
  /** Null for a bot that was made without one, until one is chosen. */
  const [color, setColor] = useState(
    webhook ? webhook.color : AVATAR_COLORS[4],
  );
  const shownColor = color ?? AVATAR_COLORS[4];
  /** Null as long as it follows the name. */
  const [typed, setTyped] = useState<string | null>(webhook?.word ?? null);
  const groups = channelChoices({
    ...state,
    channels: visibleChannels(state, meId, false),
  });
  const channels = groups.flatMap((group) => group.channels);
  const [picked, setPicked] = useState<ReadonlySet<string>>(
    new Set(webhook?.channelIds),
  );
  /** To send them again allows those that became private. */
  const [choseAgain, setChoseAgain] = useState(false);
  const [via, setVia] = useState(webhook?.via ?? "PUSH");
  const fetches = via === "PULL";
  const [address, setAddress] = useState("");
  const [secret, setSecret] = useState("");
  /** The one that is set is to be taken away. */
  const [drops, setDrops] = useState(false);
  // Where nobody is checked, all is the only choice, and still one to make.
  const [who, setWho] = useState<OutgoingWho | null>(
    webhook?.who ?? (provesPeople ? "OWNER" : null),
  );
  const [people, setPeople] = useState(new Set(webhook?.people));
  const [answers, setAnswers] = useState(webhook?.answers ?? true);
  /** How often it was sent with something missing. */
  const [tried, setTried] = useState(0);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (tried)
      form.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
  }, [tried]);
  // Nothing here is kept anywhere else.
  useUnsaved(true);
  const filled = JSON.stringify([
    name,
    purpose,
    picture,
    color,
    typed,
    [...picked].sort(),
    via,
    address,
    secret,
    drops,
    who,
    [...people].sort(),
    answers,
  ]);
  const [before] = useState(filled);
  useHeld(filled !== before);
  const ids = useId();

  const word = typed ?? wordOf(name);
  // One that is gone, or can't be seen any more, falls out.
  const chosen = channels.filter((channel) => picked.has(channel.id));
  const closed = chosen.filter((channel) => channel.private);
  const waiting = webhook ? closedSince(webhook) : [];
  const shut = closed.filter(
    ({ id }) => waiting.includes(id) && !onlyArrivalsClosed(webhook!, id),
  );
  const others = peopleAmong(state.members).filter((m) => m.id !== meId);
  // Whoever is no more than a guest can't be made sure of.
  const sure = others.filter((m) => shortWallet(m.id) !== null);
  const kept = !!webhook?.hasSecret && !drops;

  const badName = name.trim()
    ? nameProblem(state.members, null, name, webhook?.name)
    : "Give it a name.";
  const otherWords = webhooks.filter((other) => other.id !== webhook?.id);
  const badWord = wordProblem(word, state, otherWords);
  const freeOne = badWord && freeWord(word, state, otherWords);
  const keepsAddress = !!webhook?.host && !address;
  const badAddress = fetches || keepsAddress ? null : addressProblem(address);
  const badSecret = secret && !fetches ? secretProblem(secret) : null;
  const badWho =
    who === null
      ? "Choose who may ask it."
      : who === "CHOSEN" && people.size === 0
        ? "Choose at least one person."
        : null;
  const noChannel = chosen.length === 0;
  const host = hostIn(address);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (
      badName ||
      badWord ||
      noChannel ||
      badAddress ||
      badSecret ||
      badWho ||
      who === null
    ) {
      setTried(tried + 1);
      return;
    }
    onSave({
      name: name.trim(),
      word,
      ...(keepsPurpose && { purpose: purpose.trim() }),
      color,
      picture,
      ...((!webhook || choseAgain) &&
        chosenChannels(chosen, webhook, keysAvailable !== undefined)),
      ...(keysAvailable && { via }),
      ...(address && !fetches && { address: address.trim() }),
      ...((secret || drops) && !fetches && { secret }),
      who,
      people: who === "CHOSEN" ? [...people] : [],
      answers,
    });
  };
  return (
    <form ref={form} onSubmit={submit} className="max-w-md">
      <h3
        ref={focusIt}
        tabIndex={-1}
        className="mb-3 text-[15px] font-semibold outline-none!"
      >
        {webhook ? "Change the bot" : "A new bot that your service answers for"}
      </h3>
      <Field label="Name">
        <input
          className={inputClass}
          value={name}
          maxLength={MAX_NAME}
          placeholder="Fleet"
          autoComplete="off"
          aria-invalid={(name || tried) && badName ? true : undefined}
          aria-describedby={`${ids}-name`}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      {(name || tried > 0) && badName ? (
        <Problem id={`${ids}-name`}>{badName}</Problem>
      ) : (
        <Hint id={`${ids}-name`}>Shown beside the answers.</Hint>
      )}
      <PictureField
        name={name}
        color={shownColor}
        picture={picture}
        onChange={setPicture}
      />
      <div className="mb-4">
        <span className="mb-1.5 block text-[13px] font-medium text-[var(--pc-text-2)]">
          Color
        </span>
        <Swatches value={shownColor} onChange={setColor} />
      </div>
      {keepsPurpose && (
        <>
          <Field label="What it is for">
            <input
              className={inputClass}
              value={purpose}
              maxLength={MAX_PURPOSE}
              placeholder="Looks up orders in our shop"
              autoComplete="off"
              aria-describedby={`${ids}-purpose`}
              onChange={(e) => setPurpose(e.target.value)}
            />
          </Field>
          <Hint id={`${ids}-purpose`}>
            What people can ask it, in one line. Everyone sees it on the bot's
            card.
          </Hint>
        </>
      )}
      <Field label="Called with">
        <span className="relative block">
          <span
            aria-hidden="true"
            className="absolute top-1/2 left-3 -translate-y-1/2 text-[15px] text-[var(--pc-text-2)]"
          >
            @
          </span>
          <input
            className={`${inputClass} pl-7!`}
            value={word}
            maxLength={MAX_WORD + 1}
            placeholder="fleet"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            aria-invalid={(word || tried) && badWord ? true : undefined}
            aria-describedby={`${ids}-word`}
            onChange={(e) => setTyped(wordOf(e.target.value))}
          />
        </span>
      </Field>
      {(word || tried > 0) && badWord ? (
        <>
          <Problem id={`${ids}-word`}>{badWord}</Problem>
          {freeOne && (
            <GhostButton
              className="-mt-3 mb-4 -ml-3 px-3! py-1.5! text-[var(--pc-amber)]! pointer-coarse:min-h-11"
              onClick={() => setTyped(freeOne)}
            >
              Take @{freeOne}
            </GhostButton>
          )}
        </>
      ) : (
        <Hint id={`${ids}-word`}>
          Your service gets the messages that begin with @{word || "fleet"}, and
          replies to them and to its answers. Letters from a to z, digits and
          dashes.
        </Hint>
      )}
      <fieldset aria-describedby={`${ids}-channels`}>
        <legend className={LEGEND}>Channels</legend>
        <div className="pc-scroll max-h-56 overflow-y-auto rounded-lg border border-[var(--pc-line)] px-3 py-1.5">
          {groups.map((group) => (
            <div key={group.id ?? ""}>
              {group.id && (
                <p className="pt-1.5 text-[12.5px] text-[var(--pc-text-3)]">
                  {group.name}
                </p>
              )}
              {group.channels.map((channel) => (
                <label
                  key={channel.id}
                  className={`${CHOICE} cursor-pointer text-[14px]`}
                >
                  <input
                    type="checkbox"
                    className="h-4 w-4 shrink-0 accent-[var(--pc-amber)]"
                    checked={picked.has(channel.id)}
                    aria-invalid={tried > 0 && noChannel ? true : undefined}
                    onChange={() => {
                      const next = new Set(picked);
                      if (!next.delete(channel.id)) next.add(channel.id);
                      setPicked(next);
                      setChoseAgain(true);
                    }}
                  />
                  <ChannelName state={state} id={channel.id} />
                </label>
              ))}
            </div>
          ))}
        </div>
        <div id={`${ids}-channels`} className="pt-4">
          {tried > 0 && noChannel ? (
            <Problem>Choose at least one channel.</Problem>
          ) : closed.length > 0 ? (
            <Hint>
              <LockIcon size={13} className="mr-1 inline align-[-2px]" />
              {listed(closed.map((channel) => channel.name))}{" "}
              {closed.length === 1 ? "is" : "are"} private. What is sent from
              there leaves this chat. People with access see that it listens.
            </Hint>
          ) : (
            <Hint>It listens only in the channels you choose.</Hint>
          )}
          {shut.length > 0 && (
            <Hint>
              It gets nothing from {listed(shut.map((channel) => channel.name))}{" "}
              yet, which became private later. You can allow that on its page.
            </Hint>
          )}
        </div>
      </fieldset>
      {keysAvailable && (
        <ServiceWay value={via} webhook={webhook} onChange={setVia} />
      )}
      {!webhook && !fetches && (
        // Its address is only known once the other end is set up.
        <div className="mb-4">
          <OutgoingGuide
            now={{
              word: word || "fleet",
              hasSecret: !!secret && !badSecret,
              answers: answers && hasPublicAddress,
              at: "form",
            }}
            guide={guide}
            onGuide={onGuide}
          />
        </div>
      )}
      {!fetches && (
        <>
          <SecretField
            label="Address"
            makes={false}
            longest={MAX_ADDRESS}
            hint={
              host ? (
                <>
                  Goes to <b>{host}</b>. Once saved, only that much of it is
                  shown.
                </>
              ) : webhook?.host ? (
                `It goes to ${webhook.host}, and can't be shown again. Leave this empty to keep it.`
              ) : (
                "Where the messages go: the web address of your service, often called a webhook URL there. It is kept like a password: nobody sees it here again."
              )
            }
            value={address}
            problem={address || tried ? badAddress : null}
            onChange={setAddress}
          />
          <SecretField
            label="Secret (optional)"
            what="secret"
            makes
            hint={
              kept
                ? "One is set, and can't be shown again. Leave this empty to keep it."
                : drops && !secret
                  ? "The one that is set goes away when you save."
                  : `A password that only this chat and your service know. With it, each message is signed, so the service can check that it comes from here. Enter the same one there. Not every service can check it: the guide ${webhook ? "on the bot's page" : "above"} says which.`
            }
            value={secret}
            problem={badSecret}
            onChange={setSecret}
          />
          {webhook?.hasSecret && !secret && (
            <GhostButton
              className="-mt-2 mb-4 -ml-3 px-3! py-1.5! pointer-coarse:min-h-11"
              onClick={() => setDrops(!drops)}
            >
              {drops ? "Keep the secret" : "Take the secret away"}
            </GhostButton>
          )}
        </>
      )}
      <fieldset className="mb-4 text-[14px]" aria-describedby={`${ids}-who`}>
        <legend className={LEGEND}>Who may ask it</legend>
        <div id={`${ids}-who`}>
          <Notice warns>
            Whoever may ask it gives orders to{" "}
            {fetches ? "your program" : "what is behind the address"}.
          </Notice>
          {!provesPeople && (
            <Notice>
              Your workspace doesn't check who people are, so anyone could claim
              to be you or somebody you choose. That leaves only everyone.
            </Notice>
          )}
        </div>
        {KINDS.map((kind) => (
          <label key={kind} className={CHOICE}>
            <input
              type="radio"
              name={`${ids}-who`}
              className="shrink-0 accent-[var(--pc-amber)]"
              checked={who === kind}
              disabled={!provesPeople && kind !== "EVERYONE"}
              aria-invalid={
                tried > 0 && badWho && (who ?? kind) === kind ? true : undefined
              }
              onChange={() => setWho(kind)}
            />
            <span
              className={
                provesPeople || kind === "EVERYONE"
                  ? ""
                  : "text-[var(--pc-text-3)]"
              }
            >
              {WHO[kind]}
            </span>
          </label>
        ))}
        {who === "CHOSEN" && provesPeople && (
          <div className="mt-2">
            <MemberChecklist
              members={sure}
              selected={people}
              onChange={setPeople}
            />
            <p className="mt-2 text-[12.5px] text-[var(--pc-text-2)]">
              You always may.
              {sure.length < others.length &&
                " Guests aren't in the list: anyone could claim to be them."}
            </p>
          </div>
        )}
        {tried > 0 && badWho && (
          <div className="pt-4">
            <Problem>{badWho}</Problem>
          </div>
        )}
      </fieldset>
      <div className="mb-5">
        <Setting
          title="Answers"
          hint="What the service sends back appears as a reply to the message. It gets an address for that with each one, good for 30 answers within 7 days. Switch this off if it only has to do something."
        >
          <Switch label="Answers" checked={answers} onChange={setAnswers} />
        </Setting>
        {answers && !hasPublicAddress && !fetches && <NoAnswers />}
      </div>
      <div className="flex flex-wrap gap-2">
        <PrimaryButton
          type="submit"
          className="pointer-coarse:min-h-11"
          disabled={busy}
        >
          {busy ? "Saving…" : webhook ? "Save changes" : "Add the bot"}
        </PrimaryButton>
        <GhostButton className="pointer-coarse:min-h-11" onClick={onCancel}>
          Cancel
        </GhostButton>
      </div>
    </form>
  );
}

export function NoAnswers() {
  return (
    <Notice warns>
      Answers aren't set up here yet. Ask whoever looks after your workspace.
      <TechnicalDetails>PUBLIC_URL isn't set.</TechnicalDetails>
    </Notice>
  );
}
