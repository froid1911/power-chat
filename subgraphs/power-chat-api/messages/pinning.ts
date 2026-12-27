/** Pinned messages: reading them, pinning one, and taking it off again. */
import { ForbiddenError, type Subgraph } from "@powerhousedao/reactor-api";
import { GraphQLError } from "graphql";
import { isCallNote } from "../../../editors/power-chat/lib/call-note.js";
import type { Access } from "../access/access.js";
import { publish } from "../bus.js";
import { cache, withLock } from "../core/cache.js";
import { changed } from "../core/events.js";
import { now } from "../core/time.js";
import type { MessageDto, Reads } from "../core/types.js";
import { can, visibleChannelIds } from "../permissions.js";
import { type PinPlace, Pins, PINS_NAMESPACE, type PinsDB } from "../pins.js";
import type { Servers } from "../places/servers.js";
import { Pace } from "../voice.js";
import type { Finding } from "./finding.js";

/** The same for messages that one person pins or unpins. */
const PIN_CHANGES_A_MINUTE = 60;

/** What {@link Pinning} needs of the rest of the chat. */
export type PinningDeps = {
  readonly relationalDb: Subgraph["relationalDb"];
  readonly servers: Pick<Servers, "loadServer">;
  readonly finding: Pick<Finding, "messagesNow">;
  readonly access: Pick<Access, "assertNotBlocked" | "requireMember">;
};

/** Pins messages. */
export class Pinning {
  constructor(private readonly deps: PinningDeps) {}

  readonly pins = new Pins<MessageDto>(
    () => this.deps.relationalDb.createNamespace<PinsDB>(PINS_NAMESPACE),
    (ids) => this.deps.finding.messagesNow(ids),
  );

  /** What is pinned in a channel, for someone who may read it. */
  async pinsIn(
    read: Reads,
    place: PinPlace,
    withMessages: boolean,
  ): Promise<
    Array<{
      messageId: string;
      pinnedById: string;
      pinnedByName: string;
      pinnedAt: string;
      message: MessageDto | null;
    }>
  > {
    const pins = await this.pins.of(place);
    if (pins.length === 0) return [];
    const { state } = await this.deps.servers.loadServer(read, place.serverId);
    const names = new Map(state.members.map((m) => [m.id, m.name]));
    return pins.map(({ pin, message }) => ({
      messageId: message.id,
      pinnedById: pin.pinned_by,
      pinnedByName: names.get(pin.pinned_by) ?? pin.pinned_by_name,
      pinnedAt: pin.pinned_at,
      message: withMessages ? message : null,
    }));
  }

  /**
   * Pins a message, or takes its pin away: for whoever may manage messages in
   * a chat server, and for everyone in a conversation. Says whether that
   * changed anything; only then are the others told.
   */
  async setPin(
    read: Reads,
    serverId: string,
    messageId: string,
    pinned: boolean,
    actor: string,
  ): Promise<boolean> {
    const state = await this.deps.access.requireMember(read, serverId, actor);
    const { conversation } = await this.deps.servers.loadServer(read, serverId);
    if (conversation)
      await this.deps.access.assertNotBlocked(conversation, actor);
    else if (!can(state, actor, "MANAGE_MESSAGES")) {
      throw new ForbiddenError("to pin messages here");
    }
    const pace = (cache().pinChanges ??= new Pace(
      PIN_CHANGES_A_MINUTE,
      60_000,
    ));
    if (!pace.allows(actor, Date.now())) {
      throw new GraphQLError(
        "That's a lot of pins in a minute. Try again a little later.",
        { extensions: { code: "TOO_MANY_PINS" } },
      );
    }
    const [message] = await this.deps.finding.messagesNow([messageId]);
    if (
      message?.serverId !== serverId ||
      message.deleted ||
      !visibleChannelIds(state, actor).has(message.channelId)
    ) {
      throw new GraphQLError("This message isn't there any more.", {
        extensions: { code: "MESSAGE_NOT_FOUND" },
      });
    }
    if (pinned && isCallNote(messageId)) {
      throw new GraphQLError("What a call left here can't be pinned.", {
        extensions: { code: "NOT_PINNABLE" },
      });
    }
    const { channelId } = message;
    const changed = await withLock(`pins:${serverId}:${channelId}`, () =>
      pinned
        ? this.pins.add({
            message_id: messageId,
            server_id: serverId,
            channel_id: channelId,
            pinned_by: actor,
            pinned_by_name:
              state.members.find((m) => m.id === actor)?.name ?? "",
            pinned_at: now(),
          })
        : this.pins.remove(messageId),
    );
    if (changed) {
      publish({ kind: "PINS", serverId, channelId, messageId, at: now() });
    }
    return changed;
  }
}
