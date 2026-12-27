/**
 * The calls for bots that somebody's own service answers for. The server calls
 * them outgoing webhooks: messages that start with their word go out to an
 * address.
 */
import {
  type ChatApi,
  ChatApiError,
  isUnknownThere,
  type WebhookStanding,
} from "./api.js";
import type { Directory } from "./bot-directory.js";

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
  /** Whether it keeps what each is for; an older server doesn't. */
  keepsPurpose?: boolean;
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
const HERE = "id name color picture word host who mayUse ownerName";
/** Asked for where the server has it. */
const PURPOSE = " purpose";
const ON_SERVICE: [string, string] = ["PowerChatOutgoingWebhook", "purpose"];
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
      const { all } = await this.chat.call<{ all: Directory }>(
        `query($serverId:String!,$viewerId:String!){ all: ${name}(serverId:$serverId,viewerId:$viewerId){ bots { ${LISTED} } unread } }`,
        { serverId, viewerId: this.chat.viewerId },
      );
      return all;
    });
  }

  /** All of a chat, for its administrators; null where there can't be any. */
  async settings(
    serverId: string,
    userId: string,
  ): Promise<OutgoingSettings | null> {
    try {
      return await this.chat.withNewer(
        PURPOSE,
        async (purpose) => {
          const data = await this.chat.call<{
            powerChatOutgoingWebhooks: OutgoingSettings;
          }>(
            `query($serverId:String!,$userId:String!){ powerChatOutgoingWebhooks(serverId:$serverId,userId:$userId){ webhooks { ${OUTGOING}${purpose} } available whyNot provesPeople hasPublicAddress } }`,
            { serverId, userId },
          );
          return {
            ...data.powerChatOutgoingWebhooks,
            keepsPurpose: purpose !== "",
          };
        },
        ON_SERVICE,
      );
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
        each.flatMap((one) =>
          one.status === "fulfilled" ? [...one.value] : [],
        ),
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
    return this.chat.withNewer(
      PURPOSE,
      async (purpose) => {
        const fields = `${OUTGOING}${purpose}`;
        const data = await this.chat.call<{ saved: OutgoingWebhook }>(
          webhookId === null
            ? `mutation($serverId:String!,$userId:String!,$input:PowerChatOutgoingInput!){ saved: powerChatCreateOutgoingWebhook(serverId:$serverId,userId:$userId,input:$input){ ${fields} } }`
            : `mutation($serverId:String!,$userId:String!,$webhookId:String!,$input:PowerChatOutgoingInput!){ saved: powerChatUpdateOutgoingWebhook(serverId:$serverId,userId:$userId,webhookId:$webhookId,input:$input){ ${fields} } }`,
          { serverId, userId, ...(webhookId !== null && { webhookId }), input },
        );
        return data.saved;
      },
      ON_SERVICE,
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
