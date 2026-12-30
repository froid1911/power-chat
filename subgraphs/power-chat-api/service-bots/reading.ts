/**
 * Services that read along: they get every message that people write in some
 * channels, and not only what is written to them. How a channel is told of
 * it, and what ends it, is in told-channels.ts.
 */
import { isBotMember } from "../bots/author.js";
import type { ReadMessage } from "../bots/message.js";
import type { OutgoingDeps } from "../outgoing.js";
import { BODY_VERSION, type ChannelMessageBody } from "../outgoing-bodies.js";
import { placeIn, short } from "../outgoing-request.js";
import { isPulled, type OutgoingRow } from "../outgoing-store.js";
import { isMember, visibleChannelIds } from "../permissions.js";
import type { Said } from "../spoken/todo.js";
import {
  hasArrived,
  isWebhookAuthor,
  webhookAuthor,
} from "../webhook-author.js";
import { reasonOf } from "../webhook-intake.js";
import {
  EVENT_TOO_LATE_MS,
  type KindOfEvent,
  type NewEvent,
  type Ready,
} from "./events.js";
import type { ServiceEventRow } from "./events-store.js";
import {
  goesTo,
  ToldChannels,
  type ToldParts,
  turnedPrivate,
} from "./told-channels.js";
import { toldIn } from "./told-store.js";

/** What Outgoing does for this. */
export type ReadingParts = ToldParts & {
  note(events: readonly NewEvent[]): Promise<() => void>;
  /** What a service calls a person; null when its key can't be opened. */
  aliasFor(row: OutgoingRow, userId: string): string | null;
};

const MOST_A_MINUTE = 120;
const A_MINUTE = 60_000;
const cantOpen = (row: OutgoingRow) =>
  `This server can't open the bot's settings any more. Whoever runs it has to ${isPulled(row) ? "save its settings again" : "enter its address again, and its secret if it has one"}.`;
const NOT_THERE = "It doesn't read along there any more.";
const nothing = () => undefined;

export class ReadingAlong extends ToldChannels {
  protected readonly table = "service_reading";
  protected readonly needsSignIn =
    "This server doesn't check who is writing, so no bot can read along here.";
  protected readonly ended = {
    sure: NOT_THERE,
    unclear:
      "It isn't clear whether this arrived: it doesn't read along there any more.",
  };

  constructor(
    deps: OutgoingDeps,
    protected override readonly parts: ReadingParts,
  ) {
    super(deps, parts);
  }

  protected begins = ({ name }: OutgoingRow, where: string) =>
    `${name} reads along here from now on. Every message that people write in this channel goes to ${where}. What was written before doesn't.`;
  protected ends = ({ name }: OutgoingRow) =>
    `${name} no longer reads along here`;

  // ── what people write ───────────────────────────────────────────────────

  /**
   * Notes a message for those that read along where it is written, before it
   * is stored; what this answers is called once it is. `meant` are those that
   * it is an order to: they get it as that and not twice. Never throws, as no
   * message has to wait for this or fails because of it.
   */
  async heard(
    { message, state, conversation }: Said,
    meant: readonly string[],
  ): Promise<() => void> {
    const { authorId, serverId, channelId } = message;
    if (!this.parts.isOn()) return nothing;
    if (conversation || !message.content.trim()) return nothing;
    if (isBotMember(authorId) || isWebhookAuthor(authorId)) return nothing;
    try {
      const all = (await this.known()).filter(
        (one) =>
          one.state === "ON" &&
          one.server_id === serverId &&
          one.channel_id === channelId,
      );
      if (all.some((one) => turnedPrivate(one, state)))
        this.settleSoon(serverId);
      const here = all.filter(
        (one) =>
          !turnedPrivate(one, state) &&
          !meant.includes(webhookAuthor(one.webhook_id)),
      );
      if (here.length === 0) return nothing;
      return await this.parts.note(
        here.map(({ webhook_id: webhookId }) => ({
          ...{ webhookId, event: "channel_message", channelId },
          subject: message.id,
        })),
      );
    } catch (error) {
      this.deps.warn(
        `a message isn't read along: it couldn't be noted: ${reasonOf(error)}`,
      );
      return nothing;
    }
  }

  /** What {@link ServiceEvents} asks about each one that is to go out. */
  readonly kind: KindOfEvent = {
    most: {
      ...{ count: MOST_A_MINUTE, withinMs: A_MINUTE },
      why: `At most ${MOST_A_MINUTE} messages a minute go out. Those that came after that in this minute don't.`,
    },
    ready: (row, event) => this.ready(row, event),
  };

  private async ready(
    row: OutgoingRow,
    event: ServiceEventRow,
  ): Promise<Ready> {
    const { channel_id: channelId, subject } = event;
    const { server_id: serverId } = row;
    const db = await this.deps.db();
    const place = { webhook_id: row.id, channel_id: channelId };
    const reading = await toldIn(db, this.table, place);
    if (reading?.state !== "ON" || !reading.since) return { ended: NOT_THERE };
    const state = await this.deps.chat(serverId);
    if (!state) return { ended: "This chat was deleted." };
    const isMoved = reading.goes_to !== goesTo(row);
    if (isMoved || (await this.whyOff(row, state, reading))) {
      this.settleSoon(serverId);
      return { ended: NOT_THERE };
    }
    const message = await this.deps.find(subject);
    if (!message) return "LATER";
    const isHere = (one: ReadMessage) =>
      !one.deleted && one.serverId === serverId && one.channelId === channelId;
    if (!isHere(message)) return { ended: "The message was deleted." };
    if (message.createdAt < reading.since) {
      return { ended: "It was written before the bot read along there." };
    }
    const { authorId, replyToId } = message;
    if (
      !isMember(state, authorId) ||
      !visibleChannelIds(state, authorId).has(channelId) ||
      (await this.deps.isShutOut(serverId, authorId))
    ) {
      return { ended: "Its author is no longer in this channel." };
    }
    const alias = this.parts.aliasFor(row, authorId);
    if (alias === null) return { ended: cantOpen(row) };
    const quoted = replyToId ? await this.deps.find(replyToId) : undefined;
    const mayQuote =
      quoted !== undefined &&
      isHere(quoted) &&
      // What others sent to its address is only passed on where that is on.
      !hasArrived(quoted.id) &&
      (quoted.authorId === webhookAuthor(row.id) ||
        // Nothing older, and nothing of the others, comes in by a reply.
        (quoted.createdAt >= reading.since &&
          !isBotMember(quoted.authorId) &&
          !isWebhookAuthor(quoted.authorId)));
    const body: ChannelMessageBody = {
      ...{ version: BODY_VERSION, event: "channel_message" },
      delivery: event.id,
      bot: { id: row.id, name: row.name },
      ...placeIn(state, serverId, channelId),
      sentAt: event.at,
      expiresAt: new Date(
        Date.parse(event.at) + EVENT_TOO_LATE_MS,
      ).toISOString(),
      messages: [
        {
          id: message.id,
          url: await this.deps.linkTo(message),
          sentAt: message.createdAt,
          text: short(message.content),
          saidBy: "member",
          author: { id: alias, name: message.authorName },
          inReplyTo: mayQuote
            ? { text: short(quoted.content), author: quoted.authorName }
            : null,
        },
      ],
    };
    return { body };
  }
}
