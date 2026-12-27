/** All bots of a chat, and adding one. */
import { useState } from "react";
import type { Bot } from "../lib/api.js";
import { MAX_BOTS } from "../lib/bots.js";
import type { ServerState } from "../lib/server.js";
import { BotAvatar, BotStandingLine, spentOf } from "./bot-parts.js";
import { countOf, listed, Note } from "./settings-parts.js";
import { GhostButton, PrimaryButton } from "./ui.js";
import { focusIt } from "./webhook-parts.js";

export function BotList({
  state,
  bots,
  busy,
  from,
  vanished,
  hadKey,
  onOpen,
  onNew,
  onPauseAll,
}: {
  state: ServerState;
  bots: Bot[];
  busy: boolean;
  from?: string;
  vanished: boolean;
  hadKey: boolean;
  onOpen: (bot: Bot) => void;
  onNew: () => void;
  onPauseAll: (paused: boolean) => void;
}) {
  const full = bots.length >= MAX_BOTS;
  const gone = from !== undefined && !bots.some((bot) => bot.id === from);
  const works = bots.some(
    ({ standing }) => standing !== "PAUSED" && standing !== "NO_AI",
  );
  const paused = bots.some(({ standing }) => standing === "PAUSED");
  const [stopped, setStopped] = useState(false);
  return (
    <>
      {gone && (
        <p
          ref={focusIt}
          tabIndex={-1}
          role="status"
          className="mb-3 text-[13.5px] outline-none!"
        >
          {vanished
            ? "Someone else deleted this bot."
            : hadKey
              ? "Deleted, along with its key."
              : "Deleted."}
        </p>
      )}
      {bots.length === 0 ? (
        <div className="rounded-xl border border-[var(--pc-line)] px-4 py-8 text-center">
          <p className="mx-auto mb-4 max-w-md text-[14.5px] text-balance text-[var(--pc-text-2)]">
            A bot is a member of this chat with an AI behind it. When someone
            mentions it, it reads the channels you gave it and answers.
          </p>
          <PrimaryButton
            className="pointer-coarse:min-h-11"
            disabled={busy}
            onClick={onNew}
          >
            Add a bot
          </PrimaryButton>
        </div>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <PrimaryButton
              className="pointer-coarse:min-h-11"
              disabled={busy || full}
              onClick={onNew}
            >
              Add a bot
            </PrimaryButton>
            {(works || paused) && (
              <GhostButton
                className="pointer-coarse:min-h-11"
                disabled={busy}
                onClick={() => {
                  setStopped(works);
                  onPauseAll(works);
                }}
              >
                {works ? "Pause all" : "Let all work again"}
              </GhostButton>
            )}
            {full && (
              <span className="text-[13px] text-[var(--pc-text-2)]">
                There are {MAX_BOTS}, and no more fit in one chat.
              </span>
            )}
          </div>
          {!works && paused && (
            <Note>
              {stopped ? "All bots are paused. " : "No bot works now. "}
              “Let all work again” leaves out those that someone paused one by
              one.
            </Note>
          )}
          <ul className="space-y-1">
            {bots.map((bot) => (
              <li key={bot.id}>
                <button
                  type="button"
                  ref={bot.id === from ? focusIt : undefined}
                  onClick={() => onOpen(bot)}
                  className="flex w-full items-start gap-3 rounded-xl border border-[var(--pc-line)] px-3 py-2.5 text-left hover:bg-[var(--pc-hover)]"
                >
                  <BotAvatar bot={bot} size={36} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14.5px] font-semibold">
                      {bot.name}
                    </span>
                    <span className="block text-[13px] break-words text-[var(--pc-text-2)]">
                      {bot.purpose || channelsOf(bot, state)}
                    </span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[13px] text-[var(--pc-text-2)]">
                      <BotStandingLine bot={bot} />
                      {bot.modelName && <span>{bot.modelName}</span>}
                    </span>
                    {!!bot.apps?.length && (
                      <span className="block text-[12.5px] break-words text-[var(--pc-text-3)]">
                        Also reads {listed(bot.apps)}
                      </span>
                    )}
                    <span className="block text-[12.5px] text-[var(--pc-text-3)]">
                      {[spentOf(bot), "run by"]
                        .filter(Boolean)
                        .join(", ")
                        .replace(/^r/, "R")}{" "}
                      {bot.ownerName}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

function channelsOf(bot: Bot, state: ServerState): string {
  const names = bot.channels.flatMap(
    ({ channelId }) =>
      state.channels.find((c) => c.id === channelId)?.name ?? [],
  );
  if (names.length === 0) return "In no channel yet";
  return names.length > 3
    ? `In ${countOf(names.length, "channel")}`
    : `In ${names.join(", ")}`;
}
