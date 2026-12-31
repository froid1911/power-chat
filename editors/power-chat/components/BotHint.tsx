/**
 * Above the box: which bots read along in the channel, that what is written
 * goes to somebody's service, or why the bot that someone writes to won't
 * answer here.
 */
import { useState } from "react";
import type { BotFace, ChatMessage } from "../lib/api.js";
import {
  readsAlongHint,
  type ServiceBot,
  serviceHint,
} from "../lib/bot-directory.js";
import { botIdOf, isBot, botsMentioned, obstacleOf } from "../lib/bots.js";
import { useBotsHere, useChat, useIsUnsureOfBots } from "../lib/chat.js";
import { plainError } from "../lib/plain-error.js";
import { useBotFaces } from "../lib/profiles.js";
import { webhookIdOf } from "../lib/webhooks.js";
import { can, type Channel, type ServerState } from "../lib/server.js";
import { ShareIcon } from "./icons.js";

type Props = {
  /** What is being written. */
  text: string;
  /** The message it replies to. */
  replyTo: ChatMessage | null;
  /** What that one replies to, if it is loaded. */
  quoted?: ChatMessage;
  state: ServerState;
  /** Null in a direct conversation and in a group. */
  channel: Channel | null;
  groupId: string | null;
  /** The other one in it. */
  talkWith: string | null;
  notify: (text: string) => void;
};

export function BotHint(props: Props) {
  const { me } = useChat();
  const here = useBotsHere();
  const isUnsure = useIsUnsureOfBots();
  // It is there before anybody writes, and stays: a note scrolls away.
  const reading =
    props.channel && readsAlongHint(here, props.channel.id, me.id, isUnsure);
  return (
    <>
      {reading && (
        <div role="note" className={LINE}>
          <ShareIcon size={15} className="shrink-0 text-[var(--pc-amber)]" />
          <span className="min-w-0 flex-1 py-1 [overflow-wrap:anywhere]">
            {reading}
          </span>
        </div>
      )}
      <WhileWriting {...props} />
    </>
  );
}

function WhileWriting({
  text,
  replyTo,
  quoted,
  state,
  channel,
  groupId,
  talkWith,
  notify,
}: Props) {
  const { me } = useChat();
  const faces = useBotFaces();
  const here = useBotsHere();
  // It goes to somebody's program: that comes before all else.
  const hint =
    channel && serviceHint(text, replyTo, here, channel.id, me.id, quoted);
  if (hint)
    return (
      <div role="status" className={LINE}>
        {hint.leaves && (
          <ShareIcon size={15} className="shrink-0 text-[var(--pc-amber)]" />
        )}
        <span
          className={`min-w-0 flex-1 py-1 [overflow-wrap:anywhere] ${hint.leaves ? "text-[var(--pc-text)]" : ""}`}
        >
          {hint.text}
        </span>
        {hint.quiet && (
          <LetAnswer
            service={hint.quiet}
            channel={channel}
            state={state}
            notify={notify}
          />
        )}
      </div>
    );
  if (faces.size === 0) return null;
  const ids =
    talkWith !== null
      ? isBot(talkWith)
        ? [talkWith]
        : []
      : [
          ...(replyTo && isBot(replyTo.authorId) ? [replyTo.authorId] : []),
          ...botsMentioned(text, state.members).map((bot) => bot.id),
        ];
  for (const id of ids) {
    const face = faces.get(id);
    const obstacle =
      face && obstacleOf(face, channel?.id ?? groupId, groupId !== null);
    if (!obstacle) continue;
    return (
      <Hint
        key={`${id} ${obstacle.why}`}
        face={face}
        why={obstacle.why}
        text={obstacle.text}
        channel={channel}
        state={state}
        notify={notify}
      />
    );
  }
  return null;
}

export const LINE =
  "mb-1.5 flex flex-wrap items-center gap-x-2 rounded-xl bg-[#231e33] px-4 py-1.5 text-[13px] text-[var(--pc-text-2)]";
const ACT =
  "shrink-0 rounded-md px-2 py-1 font-semibold text-[var(--pc-amber)] hover:bg-[var(--pc-hover)] disabled:opacity-50 pointer-coarse:min-h-11! pointer-coarse:px-3!";

/** For administrators: a service that is quiet here answers again. */
function LetAnswer({
  service,
  channel,
  state,
  notify,
}: {
  service: ServiceBot;
  channel: Channel;
  state: ServerState;
  notify: (text: string) => void;
}) {
  const { api, me, serverId, bots } = useChat();
  const [busy, setBusy] = useState(false);
  if (!can(state, me.id, "ADMINISTRATOR")) return null;
  const letIt = () => {
    setBusy(true);
    void api.services
      .quiet(serverId, webhookIdOf(service.id), channel.id, false)
      .then(() => bots.look(serverId))
      .catch((e: Error) => notify(plainError(e, "change this bot")))
      .finally(() => setBusy(false));
  };
  return (
    <button type="button" className={ACT} disabled={busy} onClick={letIt}>
      Let it answer here again
    </button>
  );
}

function Hint({
  face,
  why,
  text,
  channel,
  state,
  notify,
}: {
  face: BotFace;
  why: NonNullable<ReturnType<typeof obstacleOf>>["why"];
  text: string;
  channel: Channel | null;
  state: ServerState;
  notify: (text: string) => void;
}) {
  const { api, me, serverId, bots } = useChat();
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const admin = can(state, me.id, "ADMINISTRATOR");
  const act = (work: () => Promise<unknown>) => {
    setBusy(true);
    void work()
      .then(() => bots.look(serverId))
      .catch((e: Error) => notify(plainError(e, "change this bot")))
      .finally(() => setBusy(false));
  };
  const add = (to: Channel) =>
    act(() =>
      api.setBotChannel(
        serverId,
        me.id,
        botIdOf(face.id),
        to.id,
        "MENTIONED",
        false,
      ),
    );
  return (
    <div role="status" className={LINE}>
      <span className="min-w-0 py-1 [overflow-wrap:anywhere]">
        {asking
          ? `${channel?.name} is private. What people write there from now on then goes to ${face.textsGoTo ?? "the company whose AI it uses"}.`
          : text}
      </span>
      {admin && channel && why === "ELSEWHERE" && (
        <>
          <button
            type="button"
            className={ACT}
            disabled={busy}
            onClick={() =>
              channel.private && !asking ? setAsking(true) : add(channel)
            }
          >
            {asking ? "Add it anyway" : "Add it"}
          </button>
          {asking && (
            <button
              type="button"
              className={ACT}
              onClick={() => setAsking(false)}
            >
              No
            </button>
          )}
        </>
      )}
      {admin && channel && why === "QUIET" && (
        <button
          type="button"
          className={ACT}
          disabled={busy}
          onClick={() =>
            act(() =>
              api.quietBot(serverId, botIdOf(face.id), channel.id, false),
            )
          }
        >
          Let it answer here again
        </button>
      )}
    </div>
  );
}
