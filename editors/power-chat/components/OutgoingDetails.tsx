/** One bot that a service answers for: what it does, a test, what it sent, and ending it. */
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  OutgoingDelivery,
  OutgoingEvent,
  OutgoingKeyUse,
  OutgoingSettings,
  OutgoingWebhook,
} from "../lib/services-api.js";
import { useClock24h } from "../lib/clock.js";
import type { GuideId } from "../lib/connect-guide.js";
import { stamp } from "../lib/format.js";
import {
  OUTGOING_RESULTS,
  deliveryPlace,
  isFetched,
  outgoingTestText,
  reasonOf,
  WHO,
} from "../lib/outgoing.js";
import { pollWhileSeen } from "../lib/poll.js";
import type { ServerState } from "../lib/server.js";
import { Notice } from "./bot-parts.js";
import { ChevronIcon } from "./icons.js";
import { HandOver, Offered, TakeOver } from "./HandOver.js";
import { NoAnswers } from "./OutgoingForm.js";
import { OwnAddress } from "./OwnAddress.js";
import { OutgoingGuide } from "./OutgoingGuide.js";
import { ReadingAlong } from "./ReadingAlong.js";
import { ServiceChannels } from "./ServiceChannels.js";
import { askingText, KeyUses, ServiceKeys } from "./ServiceKeys.js";
import {
  Confirm,
  Heading,
  listed,
  Note,
  type PageProps,
} from "./settings-parts.js";
import { GhostButton, PrimaryButton } from "./ui.js";
import { WebhookHead } from "./WebhookHead.js";
import { ChannelName, Doing, OutgoingStanding } from "./webhook-parts.js";

const AGAIN_MS = 5000;
/** The rest would only be more of the same. */
const MOST_EVENTS = 10;
/** What arrived at its own address, as the server calls it. */
const ARRIVED = "trigger";

export function OutgoingDetails({
  state,
  me,
  api,
  serverId,
  run,
  busy,
  openMessage,
  webhook,
  settings: { provesPeople, hasPublicAddress, keysAvailable = false, callsAt },
  made,
  guide,
  onGuide,
  change,
  onEdit,
  onDelete,
  onBack,
}: PageProps & {
  webhook: OutgoingWebhook;
  settings: OutgoingSettings;
  /** Just now. */
  made: boolean;
  /** Which way of connecting a service is explained. */
  guide: GuideId;
  onGuide: (guide: GuideId) => void;
  change: (work: () => Promise<OutgoingWebhook>) => Promise<boolean>;
  onEdit: () => void;
  onDelete: () => void;
  onBack: () => void;
}) {
  const { id, standing, isMine, host } = webhook;
  const fetches = isFetched(webhook);
  const shared = { webhook, me, api, serverId, busy, change };
  const [deliveries, setDeliveries] = useState<OutgoingDelivery[] | null>(null);
  const [said, setSaid] = useState<{ text: string; wrong: boolean } | null>(
    null,
  );
  const [uses, setUses] = useState<OutgoingKeyUse[] | null>(null);
  const [events, setEvents] = useState<OutgoingEvent[]>([]);
  const hasKeys = webhook.keys !== undefined;
  const canRead = webhook.readsAlongIn !== undefined;
  const load = useCallback(
    () =>
      Promise.all([
        api.services.deliveries(serverId, me.id, id),
        hasKeys ? api.services.keyUses(serverId, me.id, id) : null,
        canRead ? api.services.events(serverId, me.id, id) : [],
      ]).then(([deliveries, uses, events]) => {
        setDeliveries(deliveries);
        setUses(uses);
        setEvents(events);
      }),
    [api, serverId, me.id, id, hasKeys, canRead],
  );
  useEffect(() => {
    // Through `run`, so that the reason shows.
    load().catch((e: Error) => run(() => Promise.reject(e), "load this page"));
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
    void change(() => api.services.save(serverId, me.id, id, { paused })).then(
      (ok) => {
        if (!ok) return;
        setSaid({
          text: paused ? "Paused. Nothing is sent now." : "It listens again.",
          wrong: false,
        });
        // Where only its owner can go on with it, the button is gone.
        if (paused && !isMine) heading.current?.focus();
      },
    );
  };
  const test = () => {
    setSaid(null);
    void run(async () => {
      const delivery = await api.services.test(serverId, me.id, id);
      setSaid({
        text: outgoingTestText(delivery, host),
        wrong:
          delivery.result !== "SENT" &&
          !(fetches && delivery.result === "WAITING"),
      });
      await load().catch(() => undefined);
    });
  };
  const keys = isMine && keysAvailable && <ServiceKeys {...shared} />;
  return (
    <div className="space-y-5">
      <section>
        <GhostButton
          className="mb-2 -ml-2 flex items-center gap-1 px-2! py-1! pointer-coarse:min-h-11"
          onClick={onBack}
        >
          <ChevronIcon size={16} className="rotate-90" /> All bots
        </GhostButton>
        <WebhookHead
          webhook={webhook}
          heading={heading}
          busy={busy}
          onPicture={(picture) => {
            setSaid(null);
            void change(() =>
              api.services.save(serverId, me.id, id, { picture }),
            );
          }}
          onEdit={isMine ? onEdit : undefined}
        >
          <OutgoingStanding webhook={webhook} state={state} />
        </WebhookHead>
        <div className="mt-3 empty:hidden">
          {webhook.offeredTo === me.id && webhook.hasOwner && (
            <Offered {...shared} owner={owner} />
          )}
          {!isMine && keysAvailable && webhook.hasOwner === false && (
            <TakeOver {...shared} state={state} owner={owner} />
          )}
          <ServiceChannels {...shared} state={state} owner={owner} />
          {isMine && !fetches && !host && (
            <Notice warns>
              It has no address yet. Enter one under Change, or let a program of
              yours fetch its messages.
            </Notice>
          )}
        </div>
        {!isMine && webhook.hasOwner !== false && (
          <div className="mt-3">
            <Notice>
              {owner} runs it, and{" "}
              {fetches
                ? "a program of theirs fetches its messages"
                : "the address leads to a service of theirs"}
              . So only they can change what it does, send a test, or let it go
              on after a pause. You can give it a picture
              {standing === "ON" && ", pause it"} or delete it.
            </Notice>
          </div>
        )}
        <Facts state={state} webhook={webhook} owner={owner} />
        {webhook.answers && !hasPublicAddress && !fetches && <NoAnswers />}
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

      {/* The first that its program needs, and what the guide begins with. */}
      {fetches && keys}

      {isMine && (
        <OutgoingGuide
          now={{
            word: webhook.word,
            hasSecret: webhook.hasSecret,
            answers: webhook.answers && (fetches || hasPublicAddress),
            at: "page",
            ...{ fetches, callsAt },
          }}
          first={made}
          guide={guide}
          onGuide={onGuide}
        />
      )}

      {!fetches && keys}

      {uses && (uses.length > 0 || !!webhook.keys?.length) && (
        <KeyUses uses={uses} state={state} onOpen={openMessage} />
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

      {canRead && isMine && (
        <ReadingAlong {...shared} state={state} provesPeople={provesPeople} />
      )}
      <Events
        title="Last messages it read along"
        events={events.filter(({ event }) => event !== ARRIVED)}
        state={state}
      />

      {webhook.ownAddress !== undefined && (isMine || webhook.ownAddress) && (
        <OwnAddress
          {...{ ...shared, state, provesPeople, owner }}
          address={webhook.ownAddress}
          run={run}
        />
      )}
      <Events
        title="Last things its service got of that"
        events={events.filter(({ event }) => event === ARRIVED)}
        state={state}
      />

      {isMine && keysAvailable && <HandOver {...shared} state={state} />}

      <Confirm
        label="Delete"
        describe={`Delete ${webhook.name}`}
        className="pointer-coarse:min-h-11"
        confirm="Delete the bot"
        busy={busy}
        question={`Nothing is sent any more, and the service can't answer what it got.${hasKeys ? " Its keys end, and messages that still wait end with a note in the chat." : ""} This can't be undone. The answers it wrote stay.`}
        onConfirm={onDelete}
      />
    </div>
  );
}

/** What it got beside its orders. */
function Events({
  title,
  events,
  state,
}: {
  title: string;
  events: readonly OutgoingEvent[];
  state: ServerState;
}) {
  if (events.length === 0) return null;
  return (
    <section>
      <Heading>{title}</Heading>
      <Note>Each is tried once. The chat is told nothing of it.</Note>
      <Deliveries
        state={state}
        deliveries={events.slice(0, MOST_EVENTS).map((event) => ({
          ...event,
          ...{ tries: 1, authorName: null },
        }))}
      />
    </section>
  );
}

function Facts({
  state,
  webhook,
  owner,
}: {
  state: ServerState;
  webhook: OutgoingWebhook;
  owner: string;
}) {
  const {
    purpose,
    word,
    host,
    hasSecret,
    channelIds,
    who,
    people,
    isMine,
    answers,
    madeBy,
    readsAlongIn,
  } = webhook;
  const fetches = isFetched(webhook);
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
    ...(purpose && { "What it is for": purpose }),
    "Run by": isMine ? "You" : owner,
    Gets: `Messages that begin with @${word}, and replies to them and to its answers`,
    "Goes to": fetches
      ? `A program that ${isMine ? "you run" : `${owner} runs`}, which fetches it`
      : host
        ? `${host}, ${hasSecret ? "signed with a secret" : "without a signature"}`
        : "Nowhere yet",
    ...(fetches && {
      "Its program": (
        <Doing
          text={askingText(webhook.isAsking)}
          look={webhook.isAsking ? "good" : "still"}
        />
      ),
    }),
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
    ...(!!readsAlongIn?.length && {
      "Reads along in": (
        <span className="flex flex-wrap gap-x-3">
          {readsAlongIn.map((id) => (
            <ChannelName key={id} state={state} id={id} />
          ))}
        </span>
      ),
    }),
    "Who may ask it":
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
        Whoever may ask it gives orders to{" "}
        {fetches ? "that program" : "what is behind the address"}. It stops when{" "}
        {isMine ? "you are" : `${owner} is`} no longer an administrator. A 📨 on
        a message says that it arrived there, not that somebody works on it.
      </Note>
    </>
  );
}

function Deliveries({
  state,
  deliveries,
}: {
  state: ServerState;
  deliveries: Array<OutgoingDelivery & { event?: string }>;
}) {
  const is24h = useClock24h();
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
                {[authorName, deliveryPlace(delivery, state.channels)]
                  .filter(Boolean)
                  .join(", ")}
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
