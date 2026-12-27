/** The card of whoever was clicked, with all that one can do from there. */
import type { PresenceUser } from "../lib/api.js";
import { botIdOf, isBot } from "../lib/bots.js";
import { type CallPlace, calls } from "../lib/calls.js";
import { useChat } from "../lib/chat.js";
import { mentionHandle } from "../lib/mentions.js";
import { useBotFaces } from "../lib/profiles.js";
import { prompts } from "../lib/prompts.js";
import {
  can,
  canPostIn,
  type Channel,
  type ServerState,
} from "../lib/server.js";
import type { Talk } from "../lib/api.js";
import { otherIn } from "../lib/talks.js";
import { ProfileCard, type ShownProfile } from "./ProfileCard.js";

export function PersonCard({
  card,
  state,
  presence,
  checksIdentity,
  canTalk,
  talk,
  channel,
  callPlace,
  directWith,
  onTalk,
  onStartTalk,
  onEdit,
  onClose,
  toast,
}: {
  card: ShownProfile;
  state: ServerState;
  presence: PresenceUser[];
  checksIdentity: boolean;
  canTalk: boolean;
  /** The conversation that is open, over the channel. */
  talk: Talk | null;
  /** The channel that is open; none while that is a conversation. */
  channel?: Channel;
  /** Null where nobody can call. */
  callPlace: CallPlace | null;
  directWith: (userId: string) => Talk | undefined;
  onTalk: (id: string) => void;
  /** Begins a conversation with them, and opens it. */
  onStartTalk: (userId: string) => Promise<string>;
  onEdit: () => void;
  onClose: () => void;
  toast: (text: string) => void;
}) {
  const { api, me, serverId, bots } = useChat();
  const { id, name } = card.person;
  const member = state.members.find((m) => m.id === id);
  const face = useBotFaces().get(id);
  // A bot's card can silence it in the channel that is open. Whoever writes
  // there may; to let it answer again is for administrators.
  const quiet = (() => {
    if (!face || !channel) return null;
    const on = face.quietChannelIds.includes(channel.id);
    if (!face.channelIds.includes(channel.id)) return null;
    if (
      !(on
        ? can(state, me.id, "ADMINISTRATOR")
        : canPostIn(state, me.id, channel))
    )
      return null;
    return {
      on,
      change: (quiet: boolean) =>
        void api
          .quietBot(serverId, botIdOf(face.id), channel.id, quiet)
          .then(() => bots.look(serverId))
          .catch((e: Error) => toast(e.message)),
    };
  })();
  const service = bots.known().get(id);
  /** Where the box is, it would get what one writes there now. */
  const hearsHere =
    service?.kind === "SERVICE" &&
    service.awake &&
    service.mayAsk &&
    !!channel &&
    service.channelIds.includes(channel.id) &&
    canPostIn(state, me.id, channel) &&
    prompts.ready();
  const known = directWith(id);
  /** Opens the direct conversation with them; null for someone who left. */
  const openDirect = known
    ? async () => {
        onTalk(known.id);
        return known.id;
      }
    : member
      ? () => onStartTalk(id)
      : null;
  return (
    <ProfileCard
      profile={card}
      state={state}
      presence={presence}
      me={me}
      checksIdentity={checksIdentity}
      canWrite={canTalk}
      onClose={onClose}
      onEdit={onEdit}
      onMessage={
        openDirect &&
        (() => {
          onClose();
          void openDirect().catch((e: Error) => toast(e.message));
        })
      }
      onAsk={
        !isBot(id) || !prompts.ready()
          ? null
          : (question) => {
              onClose();
              const alone = talk && otherIn(talk, me.id)?.userId === id;
              prompts.put(
                alone
                  ? question
                  : `@${mentionHandle(member?.name ?? name)} ${question}`,
              );
            }
      }
      onCallService={
        hearsHere
          ? () => {
              onClose();
              prompts.put(`@${service.handle} `);
            }
          : null
      }
      quiet={quiet}
      onCall={
        openDirect && callPlace && !isBot(id)
          ? (video) => {
              onClose();
              void openDirect()
                .then((id) => calls.call(callPlace, { id, title: name }, video))
                .catch((e: Error) => toast(e.message));
            }
          : null
      }
    />
  );
}
