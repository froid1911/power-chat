/** All bots of a chat, whoever answers for them, and adding one. */
import { type ReactNode, useState } from "react";
import type { Bot } from "../lib/api.js";
import { MAX_BOTS } from "../lib/bots.js";
import { useClock24h } from "../lib/clock.js";
import { stamp } from "../lib/format.js";
import {
  MAX_OUTGOING,
  OUTGOING_RESULTS,
  isFetched,
  OUTGOING_STANDINGS,
  whoText,
} from "../lib/outgoing.js";
import type { ServerState } from "../lib/server.js";
import type { OutgoingWebhook } from "../lib/services-api.js";
import { BotAvatar, BotStandingLine, spentOf } from "./bot-parts.js";
import { Confirm, countOf, listed, Note } from "./settings-parts.js";
import { GhostButton, PrimaryButton } from "./ui.js";
import { Doing, focusIt, WebhookAvatar } from "./webhook-parts.js";

/** What became of the bot whose page was open. */
export type Gone = "DELETED" | "DELETED_WITH_KEY" | "BY_SOMEONE";
const GONE: Record<Gone, string> = {
  DELETED: "Deleted.",
  DELETED_WITH_KEY: "Deleted, along with its key.",
  BY_SOMEONE: "Someone else deleted this bot.",
};

type Row = { id: string; createdAt: string } & (
  | { bot: Bot; service?: undefined }
  | { bot?: undefined; service: OutgoingWebhook }
);

export function BotList({
  state,
  meId,
  bots,
  services,
  mayAdd,
  whyNone,
  knowsAll,
  busy,
  from,
  gone,
  onOpen,
  onOpenService,
  onNew,
  onPauseAll,
}: {
  state: ServerState;
  meId: string;
  bots: readonly Bot[];
  services: readonly OutgoingWebhook[];
  /** Which kinds there can be more of, but for how many fit. */
  mayAdd: { ai: boolean; service: boolean };
  /** Why there can be none of either; null where there can. */
  whyNone: string | null;
  /** Whether both kinds could be loaded. */
  knowsAll: boolean;
  busy: boolean;
  /** The one that was open. */
  from?: string;
  /** Said once it isn't in the list any more. */
  gone: Gone;
  onOpen: (bot: Bot) => void;
  onOpenService: (service: OutgoingWebhook) => void;
  onNew: () => void;
  onPauseAll: (paused: boolean) => void;
}) {
  const rows: Row[] = [
    ...bots.map((bot) => ({ id: bot.id, createdAt: bot.createdAt, bot })),
    ...services.map((service) => ({
      id: service.id,
      createdAt: service.createdAt,
      service,
    })),
  ].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  // What somebody waits for an answer to comes first.
  const isForMe = ({ service }: Row) =>
    !!service?.offeredTo && service.offeredTo === meId;
  rows.sort((a, b) => Number(isForMe(b)) - Number(isForMe(a)));
  const isFull =
    (!mayAdd.ai || bots.length >= MAX_BOTS) &&
    (!mayAdd.service || services.length >= MAX_OUTGOING);
  const isGone = from !== undefined && !rows.some(({ id }) => id === from);
  const works =
    bots.some(
      ({ standing }) => standing !== "PAUSED" && standing !== "NO_AI",
    ) || services.some(({ standing }) => standing === "ON");
  const paused = bots.some(({ standing }) => standing === "PAUSED");
  // Not as long as one of them works: it would bring back nothing then.
  const mayGoOn =
    paused &&
    bots.every(({ standing }) => standing === "PAUSED" || standing === "NO_AI");
  const others = services.filter(
    ({ standing, isMine }) => standing === "ON" && !isMine,
  );
  const pausedServices = services.some(({ standing }) => standing === "PAUSED");
  const [stopped, setStopped] = useState(false);
  const pauseAll = (paused: boolean) => {
    setStopped(paused);
    onPauseAll(paused);
  };
  return (
    <>
      {isGone && (
        <p
          ref={focusIt}
          tabIndex={-1}
          role="status"
          className="mb-3 text-[13.5px] outline-none!"
        >
          {GONE[gone]}
        </p>
      )}
      {rows.length === 0 ? (
        <div className="rounded-xl border border-[var(--pc-line)] px-4 py-8 text-center">
          <p className="mx-auto mb-4 max-w-md text-[14.5px] text-balance text-[var(--pc-text-2)]">
            {mayAdd.service
              ? "People write to a bot with an @, and it answers in the chat. Behind it is an AI, or a service of your own."
              : "A bot is a member of this chat with an AI behind it. When someone mentions it, it reads the channels you gave it and answers."}
          </p>
          <PrimaryButton
            className="pointer-coarse:min-h-11"
            disabled={busy || isFull}
            onClick={onNew}
          >
            Add bot
          </PrimaryButton>
          {whyNone && (
            <p className="mx-auto mt-3 max-w-md text-[13px] [overflow-wrap:anywhere] text-[var(--pc-text-2)]">
              {whyNone}
            </p>
          )}
        </div>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <PrimaryButton
              className="pointer-coarse:min-h-11"
              disabled={busy || isFull}
              onClick={onNew}
            >
              Add bot
            </PrimaryButton>
            {works &&
              (others.length === 0 ? (
                <GhostButton
                  className="pointer-coarse:min-h-11"
                  disabled={busy}
                  onClick={() => pauseAll(true)}
                >
                  Pause all
                </GhostButton>
              ) : (
                <Confirm
                  label="Pause all"
                  className="pointer-coarse:min-h-11"
                  question={`This also pauses ${byOwner(others)}. Only they can let those work again.`}
                  confirm="Pause all bots"
                  busy={busy}
                  onConfirm={() => pauseAll(true)}
                />
              ))}
            {mayGoOn && (
              <GhostButton
                className="pointer-coarse:min-h-11"
                disabled={busy}
                onClick={() => pauseAll(false)}
              >
                Let all work again
              </GhostButton>
            )}
            {isFull && knowsAll && (
              <span className="min-w-0 text-[13px] [overflow-wrap:anywhere] text-[var(--pc-text-2)]">
                {whyNone ??
                  `There are ${rows.length}, and no more fit in one chat.`}
              </span>
            )}
          </div>
          {(mayGoOn || (!works && pausedServices)) && (
            <Note>
              {works || !knowsAll
                ? mayGoOn && "The bots that an AI answers for are paused. "
                : stopped
                  ? "All bots are paused. "
                  : "No bot works now. "}
              {mayGoOn &&
                "“Let all work again” leaves out those that someone paused one by one. "}
              {pausedServices &&
                "A bot with a service behind it only goes on when whoever runs it resumes it."}
            </Note>
          )}
          <ul className="space-y-1">
            {rows.map((row) => (
              <li key={row.id}>
                <button
                  type="button"
                  ref={row.id === from ? focusIt : undefined}
                  onClick={() =>
                    row.bot ? onOpen(row.bot) : onOpenService(row.service)
                  }
                  className="flex w-full items-start gap-3 rounded-xl border border-[var(--pc-line)] px-3 py-2.5 text-left hover:bg-[var(--pc-hover)]"
                >
                  {row.bot ? (
                    <AiRow bot={row.bot} state={state} />
                  ) : (
                    <ServiceRow
                      service={row.service}
                      state={state}
                      isForMe={isForMe(row)}
                    />
                  )}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

function AiRow({ bot, state }: { bot: Bot; state: ServerState }) {
  return (
    <>
      <BotAvatar bot={bot} size={36} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14.5px] font-semibold">
          {bot.name}
        </span>
        <span className="block text-[13px] break-words text-[var(--pc-text-2)]">
          {bot.purpose ||
            placesOf(
              bot.channels.map(({ channelId }) => channelId),
              state,
            )}
        </span>
        <Facts>
          <BotStandingLine bot={bot} />
          {bot.modelName && <span>{bot.modelName}</span>}
        </Facts>
        {!!bot.apps?.length && <Aside>Also reads {listed(bot.apps)}</Aside>}
        <Aside>
          {[spentOf(bot), `run by ${bot.ownerName}`]
            .filter(Boolean)
            .join(", ")
            .replace(/^r/, "R")}
        </Aside>
      </span>
    </>
  );
}

function ServiceRow({
  service,
  state,
  isForMe,
}: {
  service: OutgoingWebhook;
  state: ServerState;
  /** Its owner offers it to whoever looks. */
  isForMe: boolean;
}) {
  const is24h = useClock24h();
  const { lastAt, lastResult } = service;
  return (
    <>
      <WebhookAvatar webhook={service} size={36} />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-baseline gap-x-2">
          <span className="max-w-full truncate text-[14.5px] font-semibold">
            {service.name}
          </span>
          <span className="text-[13.5px] [overflow-wrap:anywhere] text-[#ffd08a]">
            @{service.word}
          </span>
        </span>
        <span className="block text-[13px] break-words text-[var(--pc-text-2)]">
          {service.purpose ||
            (service.standing === "CHANNEL_GONE"
              ? "In no channel"
              : placesOf(service.channelIds, state))}
        </span>
        <Facts>
          <Doing {...OUTGOING_STANDINGS[service.standing]} />
          <span className="min-w-0 [overflow-wrap:anywhere]">
            {!isFetched(service)
              ? `Goes to ${service.host || "no address yet"}`
              : service.isAsking
                ? "Its program is asking for messages"
                : "Its program isn't asking for messages"}
          </span>
          {!!service.readsAlongIn?.length && (
            <span className="min-w-0 [overflow-wrap:anywhere]">
              Reads along{" "}
              {placesOf(service.readsAlongIn, state).replace(/^I/, "i")}
            </span>
          )}
          {service.ownAddress && (
            <span className="min-w-0 [overflow-wrap:anywhere]">
              Has an address of its own
              {service.ownAddress.passesOn && ", which its service gets, too"}
            </span>
          )}
        </Facts>
        <Aside>
          {lastAt ? (
            <>
              Last delivery {stamp(lastAt, is24h)}
              {lastResult && (
                <>
                  ,{" "}
                  <span
                    className={
                      lastResult === "FAILED" ? "text-[var(--pc-danger)]" : ""
                    }
                  >
                    {OUTGOING_RESULTS[lastResult].toLowerCase()}
                  </span>
                </>
              )}
            </>
          ) : (
            "Nothing was sent yet"
          )}
        </Aside>
        <Aside>
          Run by {service.isMine ? "you" : service.madeByName}.{" "}
          {mayAsk(service)}
        </Aside>
        {isForMe ? (
          <span className="mt-1 block text-[13px] font-medium break-words text-[var(--pc-amber)]">
            {service.madeByName} offers it to you. Open it to accept or decline.
          </span>
        ) : service.offeredTo ? (
          <Aside>Offered to {service.offeredToName ?? "someone"}.</Aside>
        ) : (
          service.hasOwner === false && <Aside>You can take it over.</Aside>
        )}
      </span>
    </>
  );
}

/** "Fleet and Roamer, which Ana runs", for each who runs some. */
function byOwner(services: readonly OutgoingWebhook[]): string {
  const owners = [...new Set(services.map(({ madeBy }) => madeBy))];
  return owners
    .map((owner) => {
      const theirs = services.filter(({ madeBy }) => madeBy === owner);
      return `${listed(theirs.map(({ name }) => name))}, which ${theirs[0].madeByName} runs`;
    })
    .join("; ");
}

const mayAsk = (service: OutgoingWebhook) =>
  service.who === "EVERYONE"
    ? "Everyone who may write there may ask it."
    : `${whoText(service)} may ask it.`;

const Facts = ({ children }: { children: ReactNode }) => (
  <span className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[13px] text-[var(--pc-text-2)]">
    {children}
  </span>
);
const Aside = ({ children }: { children: ReactNode }) => (
  <span className="block text-[12.5px] break-words text-[var(--pc-text-3)]">
    {children}
  </span>
);

function placesOf(channelIds: readonly string[], state: ServerState): string {
  const names = channelIds.flatMap(
    (id) => state.channels.find((c) => c.id === id)?.name ?? [],
  );
  if (names.length === 0) return "In no channel yet";
  return names.length > 3
    ? `In ${countOf(names.length, "channel")}`
    : `In ${names.join(", ")}`;
}
