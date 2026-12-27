/**
 * An address of its own for a bot that a service answers for. What GitHub,
 * Grafana or anything else sends there appears in one channel as a message of
 * the bot. Whether it also goes to the service is another switch: passing.ts.
 *
 * Only the owner of the bot sees the address, renews it and takes it away. It
 * is always a new one, and none that others may know: it isn't made out of a
 * webhook, and it ends when somebody else gets the bot.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { generateId } from "document-model";
import { randomUUID } from "node:crypto";
import { listIn, refused } from "../bots/input.js";
import type { DeliveryRow } from "../delivery-list.js";
import type { Coming } from "../events/gathering.js";
import type { OutgoingBy, OutgoingDeps } from "../outgoing.js";
import {
  channelsOf,
  offIn,
  privateAmong,
  turnedPrivate,
} from "../outgoing-standing.js";
import {
  changeOutgoing,
  type OutgoingDB,
  outgoingById,
  type OutgoingRow,
} from "../outgoing-store.js";
import type { ServerState } from "../permissions.js";
import { webhookAuthor } from "../webhook-author.js";
import {
  type Hook,
  Intake,
  messageIdOf,
  type NewMessage,
  reachable,
  reasonOf,
  shownDelivery,
} from "../webhook-intake.js";
import {
  addressById,
  addressIds,
  addressOf,
  type AddressRow,
  arrivalsIn,
  putAddress,
} from "./addresses-store.js";
import { assertItsChannel, type ToldParts } from "./told-channels.js";

type Db = IRelationalDb<OutgoingDB>;
type AddressHook = Hook & { bot: OutgoingRow; by: string };

/** What Outgoing does for this. */
export type AddressParts = Pick<
  ToldParts,
  "assertOn" | "assertProved" | "changing" | "own"
> & {
  /** Notes what is to follow from a message, before it is stored. */
  coming(message: Coming): Promise<() => Promise<void>>;
};

const ENDED = {
  sure: "It arrived at an address that this bot doesn't have any more.",
  unclear:
    "It isn't clear whether this arrived: the bot got another address meanwhile.",
};
const NO_SIGN_IN =
  "This server doesn't check who is writing, so no bot can have an address of its own here.";

/** So that its messages aren't taken for what the service itself wrote. */
const ARRIVED = "wh-bot-";

/** Whether anybody may have written it who knew the address of a bot. */
export const hasArrived = (messageId: string) => messageId.startsWith(ARRIVED);

export class ServiceAddresses extends Intake<AddressHook> {
  protected readonly family = "bot-addresses";
  protected readonly noun = "address";

  constructor(
    private readonly bots: OutgoingDeps,
    private readonly parts: AddressParts,
  ) {
    super({
      now: () => bots.now(),
      chat: (serverId) => bots.chat(serverId),
      people: (serverId, state) => bots.people(serverId, state),
      canPost: () => bots.canPost(),
      post: (message) => bots.post({ ...message, replyToId: null }),
      warn: (text) => bots.warn(text),
    });
  }

  // ── what the intake asks ────────────────────────────────────────────────

  protected async find(id: string): Promise<AddressHook | undefined> {
    const db = await this.bots.db();
    const address = await addressById(db, id);
    const bot = address && (await outgoingById(db, address.webhook_id));
    if (!bot) return undefined;
    const { server_id, channel_id, by_id: by } = address;
    const { name, color } = bot;
    // Strangers write this: whatever the owner allows the service, it notifies
    // nobody.
    return {
      ...{ id, server_id, channel_id, name, color, mentions: false, bot, by },
    };
  }

  protected authorOf({ bot }: AddressHook): string {
    return webhookAuthor(bot.id);
  }

  protected async whyNot(
    { bot, by, channel_id: channelId }: AddressHook,
    state: ServerState,
  ): Promise<string | null> {
    if (!this.bots.provesPeople()) return NO_SIGN_IN;
    if (bot.made_by !== by) return "Somebody else runs this bot now.";
    // As whatever it writes by itself: not where it was told to be quiet, and
    // not in a channel that became private since.
    const off = await offIn(this.bots, bot, state, channelId, true);
    return off && off.why.replaceAll("webhook", "bot");
  }

  protected verification(): undefined {
    return undefined;
  }

  protected coming({ id }: AddressHook, message: NewMessage) {
    return this.parts.coming({ ...message, address: id });
  }

  protected async note(row: DeliveryRow): Promise<void> {
    const db = await this.bots.db();
    const address = await addressById(db, row.webhook_id);
    // Its address is another one by now, or it has none.
    if (!address) return;
    await arrivalsIn(db).put({ ...row, webhook_id: address.webhook_id });
  }

  protected async wasTaken(id: string, key: string): Promise<boolean> {
    const db = await this.bots.db();
    const address = await addressById(db, id);
    return !!address && arrivalsIn(db).wasTaken(address.webhook_id, key);
  }

  protected override messageIdFor(id: string, key: string | null): string {
    const own = key === null ? randomUUID() : messageIdOf(id, key).slice(3);
    return `${ARRIVED}${own}`;
  }

  // ── the settings ────────────────────────────────────────────────────────

  /** What administrators see of one. The address itself, only its owner. */
  async shown(address: AddressRow | undefined, bot: OutgoingRow, by: By) {
    if (!address || address.by_id !== bot.made_by) return null;
    const isTheirs = by.proved && by.actor === bot.made_by;
    const { endpoints } = this;
    const { url } =
      isTheirs && endpoints
        ? await endpoints.endpointFor(address.id)
        : { url: null };
    return {
      channelId: address.channel_id,
      url: url && reachable(url),
      madeAt: address.made_at,
    };
  }

  /** What came in lately, the newest first. */
  async lately(webhookId: string) {
    await this.writeDown();
    const rows = await arrivalsIn(await this.bots.db()).of(
      webhookId,
      this.bots.now(),
    );
    return rows.map(shownDelivery);
  }

  /**
   * Gives a bot an address, or lets what comes in at the one it has appear in
   * another channel. `isPrivate` is how its owner saw that channel.
   */
  async put(
    by: OutgoingBy,
    webhookId: string,
    channelId: string,
    isPrivate: boolean,
  ): Promise<void> {
    await this.owned(by, webhookId, async (db, row, before) => {
      await assertItsChannel(this.bots, row, by, { channelId, isPrivate });
      await this.allow(db, row, by.state, channelId);
      if (before?.channel_id === channelId) return;
      const after = before
        ? { ...before, channel_id: channelId }
        : this.newOne(by, webhookId, channelId);
      await putAddress(db, webhookId, after, ENDED);
    });
  }

  /**
   * Its owner saw that the channel is private, and has it write there. One
   * that is only sent its orders may never have been asked for that: without
   * this, all that arrives would be refused, and nothing would say how to
   * change it.
   */
  private async allow(
    db: Db,
    row: OutgoingRow,
    state: ServerState,
    channelId: string,
  ): Promise<void> {
    if (!turnedPrivate(row, state).includes(channelId)) return;
    const private_given =
      row.private_given === null
        ? // From before there were keys: as when it gets its first one.
          privateAmong(channelsOf(row, state), state)
        : JSON.stringify([...listIn(row.private_given), channelId]);
    await changeOutgoing(db, row.id, { private_given });
  }

  /** The old one is dead at once. */
  async renew(by: OutgoingBy, webhookId: string): Promise<void> {
    await this.owned(by, webhookId, async (db, _, before) => {
      if (!before) throw noAddress();
      const after = this.newOne(by, webhookId, before.channel_id);
      await putAddress(db, webhookId, after, ENDED);
    });
  }

  /** To end it, nobody has to prove more than for the other settings. */
  async remove(by: OutgoingBy, webhookId: string): Promise<void> {
    await this.parts.changing(by.serverId, async (db) => {
      const row = await this.parts.own(db, by.serverId, webhookId);
      if (row.made_by !== by.actor) throw notYours();
      await putAddress(db, webhookId, null, ENDED);
    });
    await this.sweep();
  }

  private newOne(
    { serverId, actor }: OutgoingBy,
    webhookId: string,
    channelId: string,
  ): AddressRow {
    return {
      ...{ id: generateId(), webhook_id: webhookId, server_id: serverId },
      ...{ channel_id: channelId, by_id: actor, made_at: this.at() },
    };
  }

  /** Something that only the owner does, who signed in for it. */
  private async owned(
    by: OutgoingBy,
    webhookId: string,
    change: (
      db: Db,
      row: OutgoingRow,
      before: AddressRow | undefined,
    ) => Promise<void>,
  ): Promise<void> {
    this.parts.assertOn();
    if (!this.bots.provesPeople()) throw refused(NO_SIGN_IN, "NEEDS_SIGN_IN");
    this.parts.assertProved(by);
    await this.parts.changing(by.serverId, async (db) => {
      const row = await this.parts.own(db, by.serverId, webhookId);
      if (row.made_by !== by.actor) throw notYours();
      if (!this.isOn) {
        throw refused("This Switchboard can't take webhooks.", "WEBHOOKS_OFF");
      }
      const found = await addressOf(db, webhookId);
      const isTheirs = found?.by_id === by.actor;
      await change(db, row, isTheirs ? found : undefined);
    });
    await this.sweep();
  }

  /** What was believed of them isn't true any more. */
  changed(): void {
    this.forgetKnown();
  }

  /**
   * Has Switchboard forget the addresses that no bot has any more. They lead
   * nowhere already: this only leaves nothing behind.
   */
  async sweep(): Promise<void> {
    try {
      const listed = (await this.endpoints?.list()) ?? [];
      if (listed.length === 0) return;
      const ids = await addressIds(await this.bots.db());
      for (const { key } of listed) {
        if (ids.has(key)) continue;
        this.forgetCounted(key);
        await this.endpoints?.revoke(key);
      }
    } catch (error) {
      this.bots.warn(`couldn't take away an old address: ${reasonOf(error)}`);
    }
  }
}

type By = Pick<OutgoingBy, "actor" | "proved">;

export const notYours = () =>
  refused("Only whoever runs this bot can do that.", "NOT_YOURS");
export const noAddress = () =>
  refused("This bot has no address of its own here.", "NO_ADDRESS");
