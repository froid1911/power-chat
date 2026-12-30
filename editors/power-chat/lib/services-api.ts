/**
 * The calls for bots that somebody's own service answers for. The server calls
 * them outgoing webhooks: messages that start with their word go out to an
 * address.
 */
import {
  type ChatApi,
  ChatApiError,
  DELIVERY,
  isUnknownThere,
  type WebhookDelivery,
  type WebhookStanding,
} from "./api.js";
import type { Directory } from "./bot-directory.js";

/** Who may have a message sent by one: its owner, some people, or all. */
export type OutgoingWho = "OWNER" | "CHOSEN" | "EVERYONE";
/** Its messages are sent to an address, or its program fetches them. */
export type OutgoingVia = "PUSH" | "PULL";
/** What a program may do with a key, beside fetching and answering. */
export type OutgoingScope = "messages:write" | "messages:mention";
/** Never the key itself. */
export type OutgoingKey = {
  id: string;
  /** Its last letters. */
  hint: string;
  madeAt: string;
  /** To a few minutes; null for never. */
  lastUsedAt: string | null;
};
export type OutgoingResult = "WAITING" | "SENT" | "FAILED";
/** Sends the messages that start with its word to a service. */
export type OutgoingWebhook = {
  id: string;
  name: string;
  color: string | null;
  /** A data URL. */
  picture: string | null;
  /** Without the @. */
  word: string;
  /** What it is for, in a line; an older server doesn't say. */
  purpose?: string | null;
  channelIds: string[];
  /** Of its address, which is never given out again. */
  host: string;
  hasSecret: boolean;
  who: OutgoingWho;
  /** Whom its owner chose, besides themselves. */
  people: string[];
  /** Whether the service may answer. */
  answers: boolean;
  paused: boolean;
  standing: WebhookStanding;
  /** Only its owner changes it. */
  isMine: boolean;
  madeBy: string;
  madeByName: string;
  createdAt: string;
  lastAt: string | null;
  lastResult: OutgoingResult | null;
  // An older server has none of these.
  via?: OutgoingVia;
  scopes?: OutgoingScope[];
  /** At most two. */
  keys?: OutgoingKey[];
  /** Whether its program asked for messages just now. */
  isAsking?: boolean;
  /** Where somebody told it to be quiet. */
  quietChannelIds?: string[];
  /** Those that became private since its owner chose them. */
  turnedPrivateIds?: string[];
  /** The administrator who may accept it from its owner. */
  offeredTo?: string | null;
  offeredToName?: string | null;
  /** False: whoever runs it is no administrator any more. */
  hasOwner?: boolean;
  /** Stands for its settings as they are here. */
  mark?: string;
  /** Where its owner lets it read along, also while it is paused. */
  readsAlongIn?: string[];
  /** At which it takes what others send; null for none. */
  ownAddress?: OwnAddress | null;
};
/** An address of its own that a bot has: what arrives there is its message. */
export type OwnAddress = {
  /** Where that appears. */
  channelId: string;
  /** See `ChatApi.webhookUrl`; null for whoever doesn't run the bot. */
  url: string | null;
  /** Whether it also goes to the service. */
  passesOn: boolean;
  madeAt: string;
};
/** What is left out stays as it is. */
export type OutgoingInput = Partial<
  Pick<
    OutgoingWebhook,
    | "name"
    | "word"
    | "purpose"
    | "color"
    | "picture"
    | "channelIds"
    | "who"
    | "people"
    | "answers"
    | "paused"
    | "via"
    | "scopes"
  > & {
    /** With `channelIds`: those among them that the owner saw to be private. */
    privateIds: string[];
    address: string;
    /** Empty takes it away. */
    secret: string;
  }
>;
/**
 * Something it got without being asked to: a message that it read along, or
 * what arrived at its own address, which can be several.
 */
export type OutgoingEvent = {
  id: string;
  event: string;
  at: string;
  result: OutgoingResult;
  status: number | null;
  reason: string | null;
  channelId: string;
  messageId: string | null;
};
export type OutgoingDelivery = {
  id: string;
  at: string;
  result: OutgoingResult;
  /** What the service answered with, where it did. */
  status: number | null;
  /** Why not, for people. */
  reason: string | null;
  tries: number;
  channelId: string | null;
  messageId: string | null;
  authorName: string | null;
};
/** A message that its program wrote or changed with a key. */
export type OutgoingKeyUse = {
  messageId: string;
  channelId: string;
  /** Of the key that was used last for it. */
  hint: string;
  writtenAt: string | null;
  changedAt: string | null;
};
export type OutgoingSettings = {
  webhooks: OutgoingWebhook[];
  available: boolean;
  /** Why there can't be any. */
  whyNot: string | null;
  /** Whether the server makes sure who writes. */
  provesPeople: boolean;
  /** Without one, no service can answer. */
  hasPublicAddress: boolean;
  /** Whether it keeps what each is for; an older server doesn't. */
  keepsPurpose?: boolean;
  /** Whether keys can be made here; undefined from an older server. */
  keysAvailable?: boolean;
  /** Where programs call with a key; null when the server doesn't know. */
  callsAt?: string | null;
};
/** One that listens in a channel, as its members see it. */
export type OutgoingHere = Pick<
  OutgoingWebhook,
  "id" | "name" | "color" | "picture" | "word" | "purpose" | "host" | "who"
> & {
  /** Whether it takes messages of the person looking. */
  mayUse: boolean;
  ownerName: string;
};

const OUTGOING =
  "id name color picture word channelIds host hasSecret who people answers paused standing isMine madeBy madeByName createdAt lastAt lastResult";
const OUTGOING_DELIVERY =
  "id at result status reason tries channelId messageId authorName";
/** A bot of either kind. What only the other has is empty. */
const LISTED =
  "kind id name color picture handle purpose owner ownerName awake awayWhy mayAsk channelIds textsGoTo who examples directMessages quietChannelIds apps modelName";
const KEY = "id hint madeAt lastUsedAt";
/** Of a webhook, and of the settings, from a server that has keys. */
const WITH_KEYS = ` via scopes keys { ${KEY} } isAsking quietChannelIds turnedPrivateIds offeredTo offeredToName hasOwner mark readsAlongIn ownAddress { channelId url passesOn madeAt }`;
const KEYS_THERE = " keysAvailable callsAt";
const LISTED_NEWER =
  " isPulled turnedPrivateIds readsAlongIn arrivesIn passesOnIn";
const HERE = "id name color picture word host who mayUse ownerName";
/** Asked for where the server has it. */
const PURPOSE = " purpose";
const ON_SERVICE: [string, string] = ["PowerChatOutgoingWebhook", "purpose"];
const KEYS_ON_SERVICE: [string, string] = ["PowerChatOutgoingWebhook", "via"];
const ON_BOT: [string, string] = ["PowerChatListedBot", "turnedPrivateIds"];
const COMPUTER_ON_BOT: [string, string] = ["PowerChatListedBot", "onComputer"];
const ON_LISTED: [string, string] = ["PowerChatOutgoingHere", "purpose"];

/** The server answered, and said no. */
const isRefused = (error: unknown): boolean =>
  error instanceof ChatApiError && error.code !== "UNREACHABLE";

export class ServicesApi {
  constructor(private readonly chat: ChatApi) {}

  /**
   * All bots of a chat at once, of both kinds; null from an older server. That
   * is found out once while the page is open.
   */
  async directory(serverId: string): Promise<Directory | null> {
    return this.chat.withNewer("powerChatBotDirectory", async (name) => {
      if (!name) return null;
      return this.chat.withNewer(
        LISTED_NEWER,
        (newer) =>
          this.chat.withNewer(
            " onComputer",
            async (on) => {
              const { all } = await this.chat.call<{ all: Directory }>(
                `query($serverId:String!,$viewerId:String!){ all: ${name}(serverId:$serverId,viewerId:$viewerId){ bots { ${LISTED}${newer}${on} } unread } }`,
                { serverId, viewerId: this.chat.viewerId },
              );
              return all;
            },
            COMPUTER_ON_BOT,
          ),
        ON_BOT,
      );
    });
  }

  /** All of a chat, for its administrators; null where there can't be any. */
  async settings(
    serverId: string,
    userId: string,
  ): Promise<OutgoingSettings | null> {
    try {
      return await this.withFields(async (fields, purpose) => {
        const more = fields.includes(WITH_KEYS) ? KEYS_THERE : "";
        const data = await this.chat.call<{
          powerChatOutgoingWebhooks: OutgoingSettings;
        }>(
          `query($serverId:String!,$userId:String!){ powerChatOutgoingWebhooks(serverId:$serverId,userId:$userId){ webhooks { ${fields} } available whyNot provesPeople hasPublicAddress${more} } }`,
          { serverId, userId },
        );
        return {
          ...data.powerChatOutgoingWebhooks,
          keepsPurpose: purpose !== "",
        };
      });
    } catch (error) {
      if (isUnknownThere(error)) return null;
      throw error;
    }
  }

  /** Asks for a webhook with all the fields that this server has. */
  private withFields<T>(
    ask: (fields: string, purpose: string) => Promise<T>,
  ): Promise<T> {
    return this.chat.withNewer(
      PURPOSE,
      (purpose) =>
        this.chat.withNewer(
          WITH_KEYS,
          (keys) => ask(`${OUTGOING}${purpose}${keys}`, purpose),
          KEYS_ON_SERVICE,
        ),
      ON_SERVICE,
    );
  }

  /** What one sent lately, the newest first. */
  async deliveries(
    serverId: string,
    userId: string,
    webhookId: string,
  ): Promise<OutgoingDelivery[]> {
    const data = await this.chat.call<{
      powerChatOutgoingDeliveries: OutgoingDelivery[];
    }>(
      `query($serverId:String!,$userId:String!,$webhookId:String!){ powerChatOutgoingDeliveries(serverId:$serverId,userId:$userId,webhookId:$webhookId){ ${OUTGOING_DELIVERY} } }`,
      { serverId, userId, webhookId },
    );
    return data.powerChatOutgoingDeliveries;
  }

  /**
   * Those that listen in each of these channels, for whoever can see them.
   * One of them may be closed by now: then the others count.
   */
  async hereIn(
    serverId: string,
    channelIds: readonly string[],
  ): Promise<Map<string, OutgoingHere[]>> {
    if (channelIds.length === 0) return new Map();
    try {
      return await this.hereAtOnce(serverId, channelIds);
    } catch (error) {
      if (channelIds.length === 1 || !isRefused(error)) throw error;
      const each = await Promise.allSettled(
        channelIds.map((id) => this.hereAtOnce(serverId, [id])),
      );
      return new Map(
        each.flatMap((one) => {
          if (one.status === "fulfilled") return [...one.value];
          // Not an answer: what was known counts until one comes.
          if (!isRefused(one.reason)) throw one.reason;
          return [];
        }),
      );
    }
  }

  private hereAtOnce(
    serverId: string,
    channelIds: readonly string[],
  ): Promise<Map<string, OutgoingHere[]>> {
    const names = channelIds.map((_, i) => `c${i}`);
    return this.chat.withNewer(
      PURPOSE,
      async (purpose) => {
        const data = await this.chat.call<Record<string, OutgoingHere[]>>(
          `query($serverId:String!,$viewerId:String!,${names.map((c) => `$${c}:String!`).join()}){ ${names
            .map(
              (c) =>
                `${c}:powerChatOutgoingHere(serverId:$serverId,channelId:$${c},viewerId:$viewerId){ ${HERE}${purpose} }`,
            )
            .join(" ")} }`,
          {
            serverId,
            viewerId: this.chat.viewerId,
            ...Object.fromEntries(channelIds.map((id, i) => [names[i], id])),
          },
        );
        return new Map(channelIds.map((id, i) => [id, data[names[i]]]));
      },
      ON_LISTED,
    );
  }

  /** Makes one, or changes the one with that id. */
  async save(
    serverId: string,
    userId: string,
    webhookId: string | null,
    input: OutgoingInput,
  ): Promise<OutgoingWebhook> {
    return this.withFields(async (fields) => {
      const data = await this.chat.call<{ saved: OutgoingWebhook }>(
        webhookId === null
          ? `mutation($serverId:String!,$userId:String!,$input:PowerChatOutgoingInput!){ saved: powerChatCreateOutgoingWebhook(serverId:$serverId,userId:$userId,input:$input){ ${fields} } }`
          : `mutation($serverId:String!,$userId:String!,$webhookId:String!,$input:PowerChatOutgoingInput!){ saved: powerChatUpdateOutgoingWebhook(serverId:$serverId,userId:$userId,webhookId:$webhookId,input:$input){ ${fields} } }`,
        { serverId, userId, ...(webhookId !== null && { webhookId }), input },
      );
      return data.saved;
    });
  }

  // ── with a key, and other owners: only a server with keys has these ─────

  /** Makes a key. This is the only time that the server tells it. */
  async makeKey(
    serverId: string,
    userId: string,
    webhookId: string,
  ): Promise<{ key: OutgoingKey; secret: string }> {
    const { made } = await this.chat.call<{
      made: { key: OutgoingKey; secret: string };
    }>(
      `mutation($serverId:String!,$userId:String!,$webhookId:String!){ made: powerChatMakeOutgoingKey(serverId:$serverId,userId:$userId,webhookId:$webhookId){ key { ${KEY} } secret } }`,
      { serverId, userId, webhookId },
    );
    return made;
  }

  /** `endAnswers`: also the addresses for answers that are out there. */
  async revokeKey(
    serverId: string,
    userId: string,
    webhookId: string,
    keyId: string,
    endAnswers: boolean,
  ): Promise<void> {
    await this.chat.call(
      `mutation($serverId:String!,$userId:String!,$webhookId:String!,$keyId:String!,$endAnswers:Boolean){ powerChatRevokeOutgoingKey(serverId:$serverId,userId:$userId,webhookId:$webhookId,keyId:$keyId,endAnswers:$endAnswers) }`,
      { serverId, userId, webhookId, keyId, endAnswers },
    );
  }

  /** What its program wrote and changed with keys lately, the newest first. */
  async keyUses(
    serverId: string,
    userId: string,
    webhookId: string,
  ): Promise<OutgoingKeyUse[]> {
    const { uses } = await this.chat.call<{ uses: OutgoingKeyUse[] }>(
      `query($serverId:String!,$userId:String!,$webhookId:String!){ uses: powerChatOutgoingKeyUses(serverId:$serverId,userId:$userId,webhookId:$webhookId){ messageId channelId hint writtenAt changedAt } }`,
      { serverId, userId, webhookId },
    );
    return uses;
  }

  /**
   * Offers it to an administrator. Null takes the offer back, or declines it
   * for whom it is offered to.
   */
  async offer(
    serverId: string,
    userId: string,
    webhookId: string,
    toId: string | null,
  ): Promise<OutgoingWebhook> {
    return this.withFields(async (fields) => {
      const { now } = await this.chat.call<{ now: OutgoingWebhook }>(
        `mutation($serverId:String!,$userId:String!,$webhookId:String!,$toId:String){ now: powerChatHandOverOutgoingWebhook(serverId:$serverId,userId:$userId,webhookId:$webhookId,toId:$toId){ ${fields} } }`,
        { serverId, userId, webhookId, toId },
      );
      return now;
    });
  }

  /**
   * Runs it from now on: one that was offered, as whoever accepts it saw it,
   * or one whose owner is gone.
   */
  async take(
    serverId: string,
    userId: string,
    webhookId: string,
    how: { seen: string } | "OWNER_GONE",
  ): Promise<OutgoingWebhook> {
    const [name, declared, given, mark] =
      how === "OWNER_GONE"
        ? ["TakeOver", "", "", {}]
        : ["Accept", ",$mark:String!", ",mark:$mark", { mark: how.seen }];
    return this.withFields(async (fields) => {
      const { now } = await this.chat.call<{ now: OutgoingWebhook }>(
        `mutation($serverId:String!,$userId:String!,$webhookId:String!${declared}){ now: powerChat${name}OutgoingWebhook(serverId:$serverId,userId:$userId,webhookId:$webhookId${given}){ ${fields} } }`,
        { serverId, userId, webhookId, ...mark },
      );
      return now;
    });
  }

  /**
   * Lets it read along in a channel, or ends that. `isPrivate` is how its
   * owner sees the channel: if that changed, the server says so.
   */
  async readAlong(
    serverId: string,
    userId: string,
    webhookId: string,
    channelId: string,
    { on, isPrivate }: { on: boolean; isPrivate: boolean },
  ): Promise<OutgoingWebhook> {
    return this.withFields(async (fields) => {
      const { now } = await this.chat.call<{ now: OutgoingWebhook }>(
        `mutation($serverId:String!,$userId:String!,$webhookId:String!,$channelId:String!,$on:Boolean!,$isPrivate:Boolean!){ now: powerChatReadAlongOutgoingWebhook(serverId:$serverId,userId:$userId,webhookId:$webhookId,channelId:$channelId,on:$on,isPrivate:$isPrivate){ ${fields} } }`,
        { serverId, userId, webhookId, channelId, on, isPrivate },
      );
      return now;
    });
  }

  /**
   * Gives it an address of its own, or has what arrives there appear in
   * another channel. `isPrivate` is as above.
   */
  putAddress(
    serverId: string,
    userId: string,
    webhookId: string,
    channelId: string,
    isPrivate: boolean,
  ): Promise<OutgoingWebhook> {
    return this.ownAddress(
      "powerChatPutOutgoingAddress",
      { serverId, userId, webhookId },
      { channelId, isPrivate },
    );
  }

  /** The old address is dead at once. */
  renewAddress(
    serverId: string,
    userId: string,
    webhookId: string,
  ): Promise<OutgoingWebhook> {
    const of = { serverId, userId, webhookId };
    return this.ownAddress("powerChatRenewOutgoingAddress", of);
  }

  removeAddress(
    serverId: string,
    userId: string,
    webhookId: string,
  ): Promise<OutgoingWebhook> {
    const of = { serverId, userId, webhookId };
    return this.ownAddress("powerChatDeleteOutgoingAddress", of);
  }

  /** Has what arrives there go to its service, too, or ends that. */
  passOn(
    serverId: string,
    userId: string,
    webhookId: string,
    how: { on: boolean; isPrivate: boolean },
  ): Promise<OutgoingWebhook> {
    const of = { serverId, userId, webhookId };
    return this.ownAddress("powerChatPassOnOutgoingWebhook", of, how);
  }

  private ownAddress(
    name: string,
    of: { serverId: string; userId: string; webhookId: string },
    more: Record<string, string | boolean> = {},
  ): Promise<OutgoingWebhook> {
    const kinds = Object.entries(more).map(
      ([key, value]) =>
        `,$${key}:${typeof value === "boolean" ? "Boolean" : "String"}!`,
    );
    const given = Object.keys(more).map((key) => `,${key}:$${key}`);
    return this.withFields(async (fields) => {
      const { now } = await this.chat.call<{ now: OutgoingWebhook }>(
        `mutation($serverId:String!,$userId:String!,$webhookId:String!${kinds.join("")}){ now: ${name}(serverId:$serverId,userId:$userId,webhookId:$webhookId${given.join("")}){ ${fields} } }`,
        { ...of, ...more },
      );
      return now;
    });
  }

  /** What arrived there lately, the newest first, without what it said. */
  async arrivals(
    serverId: string,
    userId: string,
    webhookId: string,
  ): Promise<WebhookDelivery[]> {
    const { arrived } = await this.chat.call<{ arrived: WebhookDelivery[] }>(
      `query($serverId:String!,$userId:String!,$webhookId:String!){ arrived: powerChatOutgoingArrivals(serverId:$serverId,userId:$userId,webhookId:$webhookId){ ${DELIVERY} } }`,
      { serverId, userId, webhookId },
    );
    return arrived;
  }

  /** What it got beside its orders lately, the newest first, without a text. */
  async events(
    serverId: string,
    userId: string,
    webhookId: string,
  ): Promise<OutgoingEvent[]> {
    const { events } = await this.chat.call<{ events: OutgoingEvent[] }>(
      `query($serverId:String!,$userId:String!,$webhookId:String!){ events: powerChatOutgoingEvents(serverId:$serverId,userId:$userId,webhookId:$webhookId){ id event at result status reason channelId messageId } }`,
      { serverId, userId, webhookId },
    );
    return events;
  }

  /** Has it be quiet in a channel, or answer there again. */
  async quiet(
    serverId: string,
    webhookId: string,
    channelId: string,
    quiet: boolean,
  ): Promise<void> {
    await this.chat.call(
      `mutation($serverId:String!,$userId:String!,$webhookId:String!,$channelId:String!,$quiet:Boolean!){ powerChatQuietOutgoingWebhook(serverId:$serverId,userId:$userId,webhookId:$webhookId,channelId:$channelId,quiet:$quiet) }`,
      { serverId, userId: this.chat.viewerId, webhookId, channelId, quiet },
    );
  }

  /** Has it send a test, and says how the first try went. */
  async test(
    serverId: string,
    userId: string,
    webhookId: string,
  ): Promise<OutgoingDelivery> {
    const data = await this.chat.call<{
      powerChatTestOutgoingWebhook: OutgoingDelivery;
    }>(
      `mutation($serverId:String!,$userId:String!,$webhookId:String!){ powerChatTestOutgoingWebhook(serverId:$serverId,userId:$userId,webhookId:$webhookId){ ${OUTGOING_DELIVERY} } }`,
      { serverId, userId, webhookId },
    );
    return data.powerChatTestOutgoingWebhook;
  }

  async remove(
    serverId: string,
    userId: string,
    webhookId: string,
  ): Promise<void> {
    await this.chat.call(
      `mutation($serverId:String!,$userId:String!,$webhookId:String!){ powerChatDeleteOutgoingWebhook(serverId:$serverId,userId:$userId,webhookId:$webhookId) }`,
      { serverId, userId, webhookId },
    );
  }
}
