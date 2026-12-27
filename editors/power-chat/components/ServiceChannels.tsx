/** The channels in which a bot takes nothing now, and what one can do about it. */
import type { OutgoingWebhook } from "../lib/services-api.js";
import {
  chosenChannels,
  closedSince,
  onlyArrivalsClosed,
} from "../lib/outgoing.js";
import type { ServerState } from "../lib/server.js";
import { Notice } from "./bot-parts.js";
import type { PageProps } from "./settings-parts.js";
import { GhostButton } from "./ui.js";

const ACT =
  "bg-[var(--pc-raised)] px-3! py-1.5! text-[var(--pc-text)]! pointer-coarse:min-h-11";

export function ServiceChannels({
  webhook,
  state,
  me,
  api,
  serverId,
  busy,
  owner,
  change,
}: Pick<PageProps, "me" | "api" | "serverId" | "busy"> & {
  webhook: OutgoingWebhook;
  state: ServerState;
  owner: string;
  change: (work: () => Promise<OutgoingWebhook>) => Promise<boolean>;
}) {
  const { id, name, channelIds, quietChannelIds = [], isMine } = webhook;
  const nameOf = (id: string) =>
    state.channels.find((channel) => channel.id === id)?.name ?? "A channel";
  const answerAgain = (channelId: string) =>
    void change(async () => {
      await api.services.quiet(serverId, id, channelId, false);
      return {
        ...webhook,
        quietChannelIds: quietChannelIds.filter((one) => one !== channelId),
      };
    });
  /** Saves its channels again: without this one, or with it allowed. */
  const decide = (channelId: string, isAllowed: boolean) =>
    void change(() => {
      const chosen = channelIds
        .filter((one) => isAllowed || one !== channelId)
        .map((id) => ({
          id,
          private: state.channels.find((one) => one.id === id)?.private,
        }));
      return api.services.save(
        serverId,
        me.id,
        id,
        chosenChannels(chosen, webhook, true, channelId),
      );
    });
  return (
    <>
      {closedSince(webhook).map((channelId) => (
        <Notice key={channelId} warns>
          <p>
            <b className="font-semibold">{nameOf(channelId)}</b> became private
            after {name} was put there.{" "}
            {onlyArrivalsClosed(webhook, channelId)
              ? "What others send to its own address doesn't appear in it"
              : "The bot gets and writes nothing in it"}{" "}
            until {isMine ? "you allow" : `${owner} allows`} it.
          </p>
          {isMine && (
            <div className="mt-2 flex flex-wrap gap-2">
              <GhostButton
                className={ACT}
                disabled={busy}
                onClick={() => decide(channelId, true)}
              >
                Allow it there
              </GhostButton>
              {channelIds.length > 1 && (
                <GhostButton
                  className={ACT}
                  disabled={busy}
                  onClick={() => decide(channelId, false)}
                >
                  Remove the channel
                </GhostButton>
              )}
            </div>
          )}
        </Notice>
      ))}
      {quietChannelIds.map((channelId) => (
        <Notice key={channelId}>
          <p>
            Someone made it quiet in{" "}
            <b className="font-semibold">{nameOf(channelId)}</b>. It gets and
            writes nothing there.
          </p>
          <GhostButton
            className={`mt-2 border border-[var(--pc-line)] ${ACT}`}
            aria-label={`Let it answer in ${nameOf(channelId)} again`}
            disabled={busy}
            onClick={() => answerAgain(channelId)}
          >
            Let it answer again
          </GhostButton>
        </Notice>
      ))}
    </>
  );
}
