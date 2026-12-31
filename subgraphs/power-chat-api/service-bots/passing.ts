/**
 * What arrives at a bot's own address goes on to its service, where the owner
 * switched that on: as `trigger`, which is no order. It begins no talk and has
 * no address to answer at, and it says that strangers may have written it.
 *
 * events/ writes each down before its message is stored, waits half a minute,
 * and makes one of what came by then. This says for whom that is, how often,
 * and, right before it goes out, whether everything still is as it was: the
 * address, the owner, the channel and the switch. Of these, events/ knows only
 * the id of the address, which another address never has.
 */
import type { ReadMessage } from "../bots/message.js";
import type { Batch, Coming, Follower, Takes } from "../events/gathering.js";
import type { OutgoingBy, OutgoingDeps } from "../outgoing.js";
import { BODY_VERSION, type TriggerBody } from "../outgoing-bodies.js";
import { placeIn, short } from "../outgoing-request.js";
import type { OutgoingRow } from "../outgoing-store.js";
import { webhookAuthor } from "../webhook-author.js";
import { noAddress, notYours } from "./addresses.js";
import { addressById, addressOf } from "./addresses-store.js";
import {
  EVENT_TOO_LATE_MS,
  type KindOfEvent,
  type NewEvent,
  type Ready,
} from "./events.js";
import type { ServiceEventRow } from "./events-store.js";
import { goesTo, ToldChannels, type ToldParts } from "./told-channels.js";
import { toldIn, type ToldRow, type WhyNot } from "./told-store.js";

/** Its listeners' names begin with this, in events/. */
export const PASSING = "address";
/**
 * Power Chat can't see what a service spends on one. And what an agent does
 * may come back as an event, such as its own push.
 */
export const PASSED_AN_HOUR = 6;

/** What Outgoing does for this. */
export type PassingParts = ToldParts & {
  note(events: readonly NewEvent[]): Promise<() => void>;
  /** What came in together, as it is now; null once it is forgotten. */
  batch(id: string): Promise<Batch | null>;
};

const NOT_PASSED = "What arrives doesn't go to the service any more.";

export class PassingOn extends ToldChannels implements Follower {
  protected readonly table = "service_passing";
  protected readonly needsSignIn =
    "Your workspace doesn't check who is writing, so nothing from outside goes to a service here.";
  protected readonly ended = {
    sure: NOT_PASSED,
    unclear:
      "It isn't clear whether this arrived: what arrives doesn't go to the service any more.",
  };

  constructor(
    deps: OutgoingDeps,
    protected override readonly parts: PassingParts,
  ) {
    super(deps, parts);
  }

  protected begins = ({ name }: OutgoingRow, where: string) =>
    `${name} has an address of its own, and what others send there appears in this channel. From now on it also goes to ${where}. What came before doesn't.`;
  protected ends = ({ name }: OutgoingRow) =>
    `What arrives at the address of ${name} no longer goes to its service`;

  protected override async offBeside(
    row: OutgoingRow,
    { channel_id }: ToldRow,
  ): Promise<WhyNot | null> {
    const address = await addressOf(await this.deps.db(), row.id);
    const isThere =
      address?.by_id === row.made_by && address.channel_id === channel_id;
    return isThere ? null : "NO_ADDRESS";
  }

  /** In the channel where it appears, as its owner sees that. */
  async switch(
    by: OutgoingBy,
    webhookId: string,
    how: { on: boolean; isPrivate: boolean },
  ): Promise<void> {
    const db = await this.deps.db();
    const row = await this.parts.own(db, by.serverId, webhookId);
    if (row.made_by !== by.actor) throw notYours();
    const address = await addressOf(db, webhookId);
    if (address?.by_id !== by.actor) throw noAddress();
    await this.change(by, webhookId, address.channel_id, how);
  }

  /** Nobody has to look while there is none: tidying up looks again. */
  override async look(): Promise<void> {
    if ((await this.known()).length > 0) await super.look();
  }

  // ── for events/ ─────────────────────────────────────────────────────────

  async listenersTo({
    address: id,
  }: Pick<Coming, "address">): Promise<string[]> {
    if (!id) return [];
    const db = await this.deps.db();
    const address = await addressById(db, id);
    const told = address && (await toldIn(db, this.table, address));
    return told?.state === "ON" ? [id] : [];
  }

  async takes(id: string): Promise<Takes> {
    if (!this.parts.isOn()) return { now: "LATER" };
    const db = await this.deps.db();
    const address = await addressById(db, id);
    const told = address && (await toldIn(db, this.table, address));
    // What waited when it was switched off isn't sent once it is on again.
    return told?.state === "ON"
      ? { now: "YES", anHour: PASSED_AN_HOUR }
      : { now: "NEVER" };
  }

  async follow(batch: Batch): Promise<"DONE" | "LATER"> {
    if (!this.parts.isOn()) return "LATER";
    const address = await addressById(await this.deps.db(), batch.listener);
    if (!address) return "DONE";
    const goOn = await this.parts.note([
      {
        ...{ webhookId: address.webhook_id, event: "trigger" },
        ...{ subject: batch.id, channelId: address.channel_id },
        // It is late 15 minutes after this, whenever the server is back.
        at: batch.at,
      },
    ]);
    goOn();
    return "DONE";
  }

  // ── for the line that sends it ──────────────────────────────────────────

  /** How many there may be, events/ has counted. */
  readonly kind: KindOfEvent = {
    ready: (row, event) => this.ready(row, event),
  };

  private async ready(
    row: OutgoingRow,
    event: ServiceEventRow,
  ): Promise<Ready> {
    const { channel_id: channelId } = event;
    const { server_id: serverId } = row;
    const db = await this.deps.db();
    const batch = await this.parts.batch(event.subject);
    const address = batch && (await addressById(db, batch.listener));
    const isIts =
      address?.webhook_id === row.id && address.by_id === row.made_by;
    if (!batch || !isIts) {
      return {
        ended: "It arrived at an address that this bot doesn't have any more.",
      };
    }
    if (address.channel_id !== channelId) return { ended: NOT_PASSED };
    const told = await toldIn(db, this.table, address);
    const { since } = told ?? {};
    if (told?.state !== "ON" || !since) return { ended: NOT_PASSED };
    const state = await this.deps.chat(serverId);
    if (!state) return { ended: "This chat was deleted." };
    const isMoved = told.goes_to !== goesTo(row);
    if (isMoved || (await this.whyOff(row, state, told))) {
      this.settleSoon(serverId);
      return { ended: NOT_PASSED };
    }
    const isFromThere = (one: ReadMessage) =>
      one.serverId === serverId &&
      one.channelId === channelId &&
      one.authorId === webhookAuthor(row.id);
    const here = batch.messages.filter(isFromThere);
    if (here.length === 0) {
      // A batch is without what was deleted: the rest came in elsewhere.
      const isElsewhere = batch.messages.length > 0;
      return { ended: isElsewhere ? NOT_PASSED : "The message was deleted." };
    }
    const messages = here.filter(({ createdAt }) => createdAt >= since);
    if (messages.length === 0) {
      return { ended: "It arrived before this was switched on." };
    }
    const body: TriggerBody = {
      ...{ version: BODY_VERSION, event: "trigger" },
      delivery: event.id,
      bot: { id: row.id, name: row.name },
      ...placeIn(state, serverId, channelId),
      sentAt: event.at,
      expiresAt: new Date(
        Date.parse(event.at) + EVENT_TOO_LATE_MS,
      ).toISOString(),
      leftOut: batch.leftOut,
      messages: await Promise.all(
        messages.map(async (message) => ({
          id: message.id,
          url: await this.deps.linkTo(message),
          sentAt: message.createdAt,
          text: short(message.content),
          ...{ saidBy: "stranger" as const, author: null, inReplyTo: null },
        })),
      ),
    };
    return { body };
  }
}
