/**
 * The calls for bots that somebody's own service answers for. The server calls
 * them outgoing webhooks: messages that start with their word go out to an
 * address.
 */
import { type ChatApi, isUnknownThere, type WebhookStanding } from "./api.js";

/** Who may have a message sent by one: its owner, some people, or all. */
export type OutgoingWho = "OWNER" | "CHOSEN" | "EVERYONE";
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
};
/** What is left out stays as it is. */
export type OutgoingInput = Partial<
  Pick<
    OutgoingWebhook,
    | "name"
    | "word"
    | "color"
    | "picture"
    | "channelIds"
    | "who"
    | "people"
    | "answers"
    | "paused"
  > & {
    address: string;
    /** Empty takes it away. */
    secret: string;
  }
>;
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
export type OutgoingSettings = {
  webhooks: OutgoingWebhook[];
  available: boolean;
  /** Why there can't be any. */
  whyNot: string | null;
  /** Whether the server makes sure who writes. */
  provesPeople: boolean;
  /** Without one, no service can answer. */
  hasPublicAddress: boolean;
};
/** One that listens in a channel, as its members see it. */
export type OutgoingHere = Pick<
  OutgoingWebhook,
  "id" | "name" | "color" | "picture" | "word" | "host" | "who"
> & {
  /** Whether it takes messages of the person looking. */
  mayUse: boolean;
  ownerName: string;
};

const OUTGOING =
  "id name color picture word channelIds host hasSecret who people answers paused standing isMine madeBy madeByName createdAt lastAt lastResult";
const OUTGOING_DELIVERY =
  "id at result status reason tries channelId messageId authorName";

export class ServicesApi {
  constructor(private readonly chat: ChatApi) {}

  /** All of a chat, for its administrators; null where there can't be any. */
  async settings(
    serverId: string,
    userId: string,
  ): Promise<OutgoingSettings | null> {
    try {
      const data = await this.chat.call<{
        powerChatOutgoingWebhooks: OutgoingSettings;
      }>(
        `query($serverId:String!,$userId:String!){ powerChatOutgoingWebhooks(serverId:$serverId,userId:$userId){ webhooks { ${OUTGOING} } available whyNot provesPeople hasPublicAddress } }`,
        { serverId, userId },
      );
      return data.powerChatOutgoingWebhooks;
    } catch (error) {
      if (isUnknownThere(error)) return null;
      throw error;
    }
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

  /** Those that listen in a channel, for whoever can see it. */
  async here(serverId: string, channelId: string): Promise<OutgoingHere[]> {
    const data = await this.chat.call<{
      powerChatOutgoingHere: OutgoingHere[];
    }>(
      `query($serverId:String!,$channelId:String!,$viewerId:String!){ powerChatOutgoingHere(serverId:$serverId,channelId:$channelId,viewerId:$viewerId){ id name color picture word host who mayUse ownerName } }`,
      { serverId, channelId, viewerId: this.chat.viewerId },
    );
    return data.powerChatOutgoingHere;
  }

  /** Makes one, or changes the one with that id. */
  async save(
    serverId: string,
    userId: string,
    webhookId: string | null,
    input: OutgoingInput,
  ): Promise<OutgoingWebhook> {
    const data = await this.chat.call<{ saved: OutgoingWebhook }>(
      webhookId === null
        ? `mutation($serverId:String!,$userId:String!,$input:PowerChatOutgoingInput!){ saved: powerChatCreateOutgoingWebhook(serverId:$serverId,userId:$userId,input:$input){ ${OUTGOING} } }`
        : `mutation($serverId:String!,$userId:String!,$webhookId:String!,$input:PowerChatOutgoingInput!){ saved: powerChatUpdateOutgoingWebhook(serverId:$serverId,userId:$userId,webhookId:$webhookId,input:$input){ ${OUTGOING} } }`,
      { serverId, userId, ...(webhookId !== null && { webhookId }), input },
    );
    return data.saved;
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
