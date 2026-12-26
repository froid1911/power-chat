/** One outgoing webhook: what it does, a test, what it sent, and ending it. */
import { useCallback, useEffect, useRef, useState } from "react";
import type { OutgoingDelivery, OutgoingWebhook } from "../lib/api.js";
import { useClock24h } from "../lib/clock.js";
import { stamp } from "../lib/format.js";
import {
  OUTGOING_RESULTS,
  OUTGOING_STANDINGS,
  outgoingTestText,
  reasonOf,
  WHO,
} from "../lib/outgoing.js";
import { pollWhileSeen } from "../lib/poll.js";
import type { ServerState } from "../lib/server.js";
import { Notice } from "./bot-parts.js";
import { ChevronIcon } from "./icons.js";
import { NoAnswers } from "./OutgoingForm.js";
import { OutgoingGuide } from "./OutgoingGuide.js";
import {
  Confirm,
  Heading,
  listed,
  Note,
  type PageProps,
} from "./settings-parts.js";
import { GhostButton, PrimaryButton } from "./ui.js";
import { ChannelName, Doing, WebhookAvatar } from "./webhook-parts.js";

const AGAIN_MS = 5000;

export function OutgoingDetails({
  state,
  me,
  api,
  serverId,
  run,
  busy,
  webhook,
  hasPublicAddress,
  made,
  change,
  onEdit,
  onDelete,
  onBack,
}: PageProps & {
  webhook: OutgoingWebhook;
  /** Without one, no service can answer. */
  hasPublicAddress: boolean;
  /** Just now. */
  made: boolean;
  change: (work: () => Promise<OutgoingWebhook>) => Promise<boolean>;
  onEdit: () => void;
  onDelete: () => void;
  onBack: () => void;
}) {
  const { id, standing, isMine, host, word } = webhook;
  const [deliveries, setDeliveries] = useState<OutgoingDelivery[] | null>(null);
  const [said, setSaid] = useState<{ text: string; wrong: boolean } | null>(
    null,
  );
  const load = useCallback(
    () => api.outgoingDeliveries(serverId, me.id, id).then(setDeliveries),
    [api, serverId, me.id, id],
  );
  useEffect(() => {
    // Through `run`, so that the reason shows.
    load().catch((e: Error) => run(() => Promise.reject(e)));
    const timer = pollWhileSeen(
      () => void load().catch(() => undefined),
      AGAIN_MS,
    );
    return () => clearInterval(timer);
  }, [run, load]);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);

  const owner =
    state.members.find((m) => m.id === webhook.madeBy)?.name ??
    webhook.madeByName;
  const pause = (paused: boolean) => {
    setSaid(null);
    void change(() =>
      api.saveOutgoingWebhook(serverId, me.id, id, { paused }),
    ).then((ok) => {
      if (!ok) return;
      setSaid({
        text: paused ? "Paused. Nothing is sent now." : "It listens again.",
        wrong: false,
      });
      // Where only its owner can go on with it, the button is gone.
      if (paused && !isMine) heading.current?.focus();
    });
  };
  const test = () => {
    setSaid(null);
    void run(async () => {
      const delivery = await api.testOutgoingWebhook(serverId, me.id, id);
      setSaid({
        text: outgoingTestText(delivery, host),
        wrong: delivery.result !== "SENT",
      });
      await load().catch(() => undefined);
    });
  };
  return (
    <div className="space-y-5">
      <section>
        <GhostButton
          className="mb-2 -ml-2 flex items-center gap-1 px-2! py-1! pointer-coarse:min-h-11"
          onClick={onBack}
        >
          <ChevronIcon size={16} className="rotate-90" /> All webhooks
        </GhostButton>
        <div className="flex items-start gap-3">
          <WebhookAvatar webhook={webhook} size={48} />
          <div className="min-w-0 flex-1">
            <h3
              ref={heading}
              tabIndex={-1}
              className="text-[16px] leading-tight font-semibold break-words outline-none!"
            >
              {webhook.name}
            </h3>
            <div className="mt-0.5 text-[13px] text-[var(--pc-text-2)]">
              <Doing {...OUTGOING_STANDINGS[standing]} />
            </div>
          </div>
          {isMine && (
            <GhostButton
              className="px-3! py-1.5! pointer-coarse:min-h-11"
              aria-label={`Change ${webhook.name}`}
              disabled={busy}
              onClick={onEdit}
            >
              Change
            </GhostButton>
          )}
        </div>
        {!isMine && (
          <div className="mt-3">
            <Notice>
              {owner} made it, and the address leads to a service of theirs. So
              only they can change it, send a test, or let it go on after a
              pause. You can pause it or delete it.
            </Notice>
          </div>
        )}
        <Facts state={state} webhook={webhook} owner={owner} />
        {webhook.answers && !hasPublicAddress && <NoAnswers />}
        <div className="flex flex-wrap items-center gap-2">
          {isMine && (
            <PrimaryButton
              className="pointer-coarse:min-h-11"
              disabled={busy}
              onClick={test}
            >
              Send a test
            </PrimaryButton>
          )}
          {(standing === "ON" || (standing === "PAUSED" && isMine)) && (
            <GhostButton
              className="pointer-coarse:min-h-11"
              disabled={busy}
              onClick={() => pause(standing === "ON")}
            >
              {standing === "ON" ? "Pause" : "Resume"}
            </GhostButton>
          )}
        </div>
        {isMine && (
          <p className="mt-2 text-[12.5px] text-[var(--pc-text-2)]">
            A test is a request like any other: the service may act on it.
          </p>
        )}
        <p
          role="status"
          className={`mt-2 text-[13.5px] [overflow-wrap:anywhere] empty:hidden ${said?.wrong ? "text-[var(--pc-danger)]" : ""}`}
        >
          {said?.text}
        </p>
      </section>

      {isMine && (
        <OutgoingGuide
          word={word}
          hasSecret={webhook.hasSecret}
          answers={webhook.answers && hasPublicAddress}
          first={made}
          then="put it in here as the address, under Change"
        />
      )}

      <section>
        <Heading>Last deliveries</Heading>
        {deliveries === null ? (
          <Note>Loading…</Note>
        ) : deliveries.length === 0 ? (
          <Note>Nothing was sent yet.</Note>
        ) : (
          <Deliveries state={state} deliveries={deliveries} />
        )}
      </section>

      <Confirm
        label="Delete"
        describe={`Delete ${webhook.name}`}
        className="pointer-coarse:min-h-11"
        confirm="Delete the webhook"
        busy={busy}
        question="Nothing is sent any more, and the service can't answer what it got. This can't be undone. The answers it wrote stay."
        onConfirm={onDelete}
      />
    </div>
  );
}

function Facts({
  state,
  webhook: {
    word,
    host,
    hasSecret,
    channelIds,
    who,
    people,
    isMine,
    answers,
    madeBy,
  },
  owner,
}: {
  state: ServerState;
  webhook: OutgoingWebhook;
  owner: string;
}) {
  const names = [
    isMine ? "You" : owner,
    ...people
      .filter((id) => id !== madeBy)
      .map(
        (id) =>
          state.members.find((m) => m.id === id)?.name ?? "someone who left",
      ),
  ];
  const rows = {
    Sends: `Messages that start with @${word}, and replies to them and to the answers`,
    To: `${host}, ${hasSecret ? "signed with a secret" : "without a signature"}`,
    "Listens in":
      channelIds.length === 0 ? (
        "No channel"
      ) : (
        <span className="flex flex-wrap gap-x-3">
          {channelIds.map((id) => (
            <ChannelName key={id} state={state} id={id} />
          ))}
        </span>
      ),
    "Who may use it":
      who === "EVERYONE"
        ? WHO.EVERYONE
        : who === "OWNER"
          ? `Only ${isMine ? "you" : owner}`
          : listed(names),
    Answers: answers ? "Come back as replies" : "Off",
  };
  return (
    <>
      <dl className="mt-3 mb-3 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-[13.5px] leading-5 max-sm:grid-cols-1! max-sm:gap-y-0!">
        {Object.entries(rows).map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-[var(--pc-text-2)]">{label}</dt>
            <dd className="[overflow-wrap:anywhere] max-sm:mb-2!">{value}</dd>
          </div>
        ))}
      </dl>
      <Note>
        Whoever may use it gives orders to what is behind the address. It stops
        when {isMine ? "you are" : `${owner} is`} no longer an administrator. A
        📨 on a message says that it arrived there, not that somebody works on
        it.
      </Note>
    </>
  );
}

function Deliveries({
  state,
  deliveries,
}: {
  state: ServerState;
  deliveries: OutgoingDelivery[];
}) {
  const is24h = useClock24h();
  const placeOf = ({ channelId }: OutgoingDelivery) => {
    if (channelId === null) return "a test";
    const channel = state.channels.find((c) => c.id === channelId);
    return channel ? `in #${channel.name}` : "in a channel that is gone";
  };
  return (
    <ul className="divide-y divide-[var(--pc-line)] rounded-xl border border-[var(--pc-line)]">
      {deliveries.map((delivery) => {
        const { result, authorName, tries, at } = delivery;
        const reason = result === "SENT" ? null : reasonOf(delivery);
        const tried = tries > 1 ? `Tried ${tries} times.` : null;
        return (
          <li key={delivery.id} className="px-3 py-2 text-[13.5px]">
            <span className="flex items-baseline gap-x-3 max-md:flex-wrap!">
              <span
                className={`shrink-0 font-medium ${result === "FAILED" ? "text-[var(--pc-danger)]" : ""}`}
              >
                {OUTGOING_RESULTS[result]}
              </span>
              <span className="min-w-0 truncate text-[var(--pc-text-2)] max-md:order-last! max-md:basis-full!">
                {[authorName, placeOf(delivery)].filter(Boolean).join(", ")}
              </span>
              <time
                dateTime={at}
                className="ml-auto shrink-0 text-[12.5px] text-[var(--pc-text-3)]"
              >
                {stamp(at, is24h)}
              </time>
            </span>
            {(reason ?? tried) && (
              <span className="block text-[12.5px] break-words text-[var(--pc-text-2)]">
                {[reason, tried].filter(Boolean).join(" ")}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
