/**
 * Where a bot reads along: it gets all that people write there. Only its owner
 * switches that on, and is told first what then goes to their service.
 */
import { isFetched } from "../lib/outgoing.js";
import type { OutgoingWebhook } from "../lib/services-api.js";
import type { ServerState } from "../lib/server.js";
import { Notice } from "./bot-parts.js";
import { Confirm, Heading, Note, type PageProps } from "./settings-parts.js";
import { GhostButton } from "./ui.js";
import { ChannelName, Doing } from "./webhook-parts.js";

const ACT = "shrink-0 pointer-coarse:min-h-11";

export function ReadingAlong({
  webhook,
  state,
  me,
  api,
  serverId,
  busy,
  change,
  provesPeople,
}: Pick<PageProps, "me" | "api" | "serverId" | "busy"> & {
  webhook: OutgoingWebhook;
  state: ServerState;
  change: (work: () => Promise<OutgoingWebhook>) => Promise<boolean>;
  /** Whether the server makes sure who writes: without that, none can. */
  provesPeople: boolean;
}) {
  const { id, name, host, paused, channelIds, readsAlongIn = [] } = webhook;
  const switchTo = (channelId: string, on: boolean) => {
    const isPrivate =
      state.channels.find((one) => one.id === channelId)?.private ?? false;
    void change(() =>
      api.services.readAlong(serverId, me.id, id, channelId, { on, isPrivate }),
    );
  };
  const closed = [
    ...(webhook.quietChannelIds ?? []),
    ...(webhook.turnedPrivateIds ?? []),
  ];
  const goesTo = isFetched(webhook) ? "your program" : host;
  return (
    <section>
      <Heading>Reading along</Heading>
      <Note>
        {name} gets what is written to it. You can also let it read along in
        single channels: then it gets every message that people write there, and
        everyone in the channel is told.
      </Note>
      {!provesPeople ? (
        <Notice>
          This server doesn't check who is writing, so no bot can read along
          here.
        </Notice>
      ) : (
        <ul className="divide-y divide-[var(--pc-line)] rounded-xl border border-[var(--pc-line)]">
          {channelIds.map((channelId) => {
            const isOn = readsAlongIn.includes(channelId);
            const channel = state.channels.find((one) => one.id === channelId);
            const isClosed = closed.includes(channelId);
            return (
              <li
                key={channelId}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-[13.5px]"
              >
                <ChannelName state={state} id={channelId} />
                <Doing
                  text={
                    isOn
                      ? paused
                        ? "Reads along once it isn't paused"
                        : "Reads along"
                      : isClosed
                        ? "Closed to it now"
                        : "Off"
                  }
                  look={isOn && !paused ? "good" : "still"}
                />
                <span className="flex-1" />
                {isOn ? (
                  <GhostButton
                    className={ACT}
                    aria-label={`Stop reading along in ${channel?.name ?? "this channel"}`}
                    disabled={busy}
                    onClick={() => switchTo(channelId, false)}
                  >
                    Stop
                  </GhostButton>
                ) : (
                  channel &&
                  !isClosed && (
                    <Confirm
                      label="Let it read along"
                      describe={`Let it read along in ${channel.name}`}
                      className={ACT}
                      confirm="Let it read along"
                      busy={busy}
                      ready={!!goesTo}
                      question={
                        goesTo ? (
                          <>
                            From now on, every message that people write in{" "}
                            <b className="font-semibold">{channel.name}</b> goes
                            to <b className="font-semibold">{goesTo}</b>, also
                            when it isn't meant for the bot: its text, who wrote
                            it, and the message it replies to if that was
                            written since. Not what was written before, no
                            files, and nothing that other bots write. A note in
                            the channel tells everyone. The service keeps what
                            it got, also when a message is changed or deleted
                            here.
                            {channel.private &&
                              " This channel is private: what is written in it then leaves it."}
                          </>
                        ) : (
                          "It has no address yet. Enter one under Change first."
                        )
                      }
                      onConfirm={() => switchTo(channelId, true)}
                    />
                  )
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
