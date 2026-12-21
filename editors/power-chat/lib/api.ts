/**
 * The browser side of the power-chat-api subgraph: a typed GraphQL client and
 * the live event stream, over server-sent events.
 */
import {
  ambientRenownTokenProvider,
  useDefaultDrivesUrl,
  useSwitchboardUrl,
} from "@powerhousedao/reactor-browser";
import { useMemo } from "react";

export type Reaction = { emoji: string; count: number; userIds: string[] };
export type ReplyPreview = {
  id: string;
  authorId: string;
  authorName: string;
  authorColor: string | null;
  content: string;
  deleted: boolean;
};
export type ChatMessage = {
  id: string;
  serverId: string;
  channelId: string;
  bucketId: string;
  authorId: string;
  authorName: string;
  authorColor: string | null;
  content: string;
  createdAt: string;
  editedAt: string | null;
  deleted: boolean;
  replyToId: string | null;
  reply: ReplyPreview | null;
  reactions: Reaction[];
  /** Client only: posted here, not confirmed yet. */
  pending?: boolean;
  failed?: boolean;
};
export type MessagePage = {
  messages: ChatMessage[];
  hasMore: boolean;
  hasNewer: boolean;
  cursor: string | null;
  totalInChannel: number;
  tookMs: number;
};
export type SearchResult = {
  messages: ChatMessage[];
  total: number;
  totalCapped: boolean;
  tookMs: number;
};
export type BucketInfo = {
  id: string;
  channelId: string;
  sequence: number;
  messageCount: number;
  capacity: number;
  sealed: boolean;
};
export type ChatStats = {
  serverId: string;
  messages: number;
  buckets: number;
  sealedBuckets: number;
  reactions: number;
  bucketCapacity: number;
  channels: Array<{ channelId: string; messages: number; buckets: number }>;
  recentBuckets: BucketInfo[];
  tookMs: number;
};
export type PresenceUser = {
  userId: string;
  userName: string;
  avatarColor: string | null;
  voiceChannelId: string | null;
  muted: boolean;
  lastSeen: string;
};
export type ChatEvent = {
  kind:
    | "MESSAGE_CREATED"
    | "MESSAGE_UPDATED"
    | "MESSAGE_DELETED"
    | "TYPING"
    | "PRESENCE"
    | "SERVER_UPDATED";
  serverId: string;
  channelId: string | null;
  messageId: string | null;
  message: ChatMessage | null;
  user: PresenceUser | null;
  at: string;
};

const REPLY = "id authorId authorName authorColor content deleted";
export const MESSAGE = `id serverId channelId bucketId authorId authorName authorColor content createdAt editedAt deleted replyToId reply { ${REPLY} } reactions { emoji count userIds }`;
const PAGE = `messages { ${MESSAGE} } hasMore hasNewer cursor totalInChannel tookMs`;
const PRESENCE = "userId userName avatarColor voiceChannelId muted lastSeen";

/** Switchboard's GraphQL endpoint, from Connect's settings. */
export function useGraphqlBase(): string {
  const switchboardUrl = useSwitchboardUrl();
  const drivesUrl = useDefaultDrivesUrl();
  return useMemo(() => {
    const override =
      typeof localStorage !== "undefined"
        ? localStorage.getItem("power-chat:graphql")
        : null;
    if (override) return override.replace(/\/$/, "");
    for (const candidate of [switchboardUrl, drivesUrl]) {
      if (!candidate) continue;
      try {
        return `${new URL(candidate).origin}/graphql`;
      } catch {
        // not a URL, try the next one
      }
    }
    return `${window.location.protocol}//${window.location.hostname}:7463/graphql`;
  }, [switchboardUrl, drivesUrl]);
}

export class ChatApiError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

/**
 * Request headers with the signed-in Renown user's token, as Connect's own
 * client sends it, so a Switchboard with auth on knows who is chatting.
 * Logged out, requests go anonymously, which open Switchboards serve.
 */
async function headers(
  extra: Record<string, string> = {},
): Promise<Record<string, string>> {
  const token = await ambientRenownTokenProvider().catch(() => undefined);
  return {
    "content-type": "application/json",
    ...(token ? { authorization: `Bearer ${token}` } : {}),
    ...extra,
  };
}

export class ChatApi {
  readonly endpoint: string;

  constructor(readonly graphqlBase: string) {
    this.endpoint = `${graphqlBase}/power-chat-api`;
  }

  async call<T>(
    query: string,
    variables: Record<string, unknown> = {},
  ): Promise<T> {
    const response = await fetch(this.endpoint, {
      method: "POST",
      headers: await headers(),
      body: JSON.stringify({ query, variables }),
    });
    const type = response.headers.get("content-type") ?? "";
    if (!type.includes("json")) {
      throw new ChatApiError(
        response.status === 404
          ? `${new URL(this.endpoint).host} doesn't run Power Chat yet. Install @froid1911/power-chat on that Switchboard, then try again.`
          : `Switchboard answered ${response.status} instead of chat data.`,
        response.status === 404 ? "API_MISSING" : "BAD_RESPONSE",
      );
    }
    const json = (await response.json()) as {
      data?: T;
      errors?: Array<{ message: string; extensions?: { code?: string } }>;
    };
    if (json.errors?.length) {
      const first = json.errors[0];
      throw new ChatApiError(first.message, first.extensions?.code);
    }
    if (!json.data)
      throw new ChatApiError(`Switchboard answered ${response.status}.`);
    return json.data;
  }

  /** A chat server's current state, read straight from Switchboard. */
  async serverState(
    id: string,
  ): Promise<{ revision: number; global: unknown } | null> {
    const response = await fetch(`${this.graphqlBase}/r`, {
      method: "POST",
      headers: await headers(),
      body: JSON.stringify({
        query:
          "query($id:String!){ document(identifier:$id){ document { revisionsList { scope revision } state } } }",
        variables: { id },
      }),
    });
    const json = (await response.json()) as {
      data?: {
        document?: {
          document?: {
            revisionsList: Array<{ scope: string; revision: number }>;
            state: { global?: unknown };
          };
        };
      };
    };
    const doc = json.data?.document?.document;
    if (!doc?.state.global) return null;
    const revision =
      doc.revisionsList.find((r) => r.scope === "global")?.revision ?? 0;
    return { revision, global: doc.state.global };
  }

  async messages(args: {
    serverId: string;
    channelId: string;
    before?: string | null;
    after?: string | null;
    limit?: number;
  }): Promise<MessagePage> {
    const data = await this.call<{ powerChatMessages: MessagePage }>(
      `query($serverId:String!,$channelId:String!,$before:String,$after:String,$limit:Int){ powerChatMessages(serverId:$serverId,channelId:$channelId,before:$before,after:$after,limit:$limit){ ${PAGE} } }`,
      args,
    );
    return data.powerChatMessages;
  }

  async around(serverId: string, messageId: string): Promise<MessagePage> {
    const data = await this.call<{ powerChatAround: MessagePage }>(
      `query($serverId:String!,$messageId:String!){ powerChatAround(serverId:$serverId,messageId:$messageId,limit:30){ ${PAGE} } }`,
      { serverId, messageId },
    );
    return data.powerChatAround;
  }

  async search(serverId: string, query: string): Promise<SearchResult> {
    const data = await this.call<{ powerChatSearch: SearchResult }>(
      `query($serverId:String!,$query:String!){ powerChatSearch(serverId:$serverId,query:$query,limit:40){ messages { ${MESSAGE} } total totalCapped tookMs } }`,
      { serverId, query },
    );
    return data.powerChatSearch;
  }

  async stats(serverId: string, channelId?: string): Promise<ChatStats> {
    const data = await this.call<{ powerChatStats: ChatStats }>(
      `query($serverId:String!,$channelId:String){ powerChatStats(serverId:$serverId,channelId:$channelId){ serverId messages buckets sealedBuckets reactions bucketCapacity tookMs channels { channelId messages buckets } recentBuckets { id channelId sequence messageCount capacity sealed } } }`,
      { serverId, channelId },
    );
    return data.powerChatStats;
  }

  async presence(serverId: string): Promise<PresenceUser[]> {
    const data = await this.call<{ powerChatPresence: PresenceUser[] }>(
      `query($serverId:String!){ powerChatPresence(serverId:$serverId){ ${PRESENCE} } }`,
      { serverId },
    );
    return data.powerChatPresence;
  }

  async post(args: {
    serverId: string;
    channelId: string;
    content: string;
    authorId: string;
    authorName: string;
    authorColor?: string | null;
    replyToId?: string | null;
    id: string;
  }): Promise<ChatMessage> {
    const data = await this.call<{ powerChatPost: ChatMessage }>(
      `mutation($serverId:String!,$channelId:String!,$content:String!,$authorId:String!,$authorName:String!,$authorColor:String,$replyToId:String,$id:String){ powerChatPost(serverId:$serverId,channelId:$channelId,content:$content,authorId:$authorId,authorName:$authorName,authorColor:$authorColor,replyToId:$replyToId,id:$id){ ${MESSAGE} } }`,
      args,
    );
    return data.powerChatPost;
  }

  async edit(
    serverId: string,
    messageId: string,
    content: string,
    actorId: string,
  ) {
    const data = await this.call<{ powerChatEdit: ChatMessage }>(
      `mutation($serverId:String!,$messageId:String!,$content:String!,$actorId:String!){ powerChatEdit(serverId:$serverId,messageId:$messageId,content:$content,actorId:$actorId){ ${MESSAGE} } }`,
      { serverId, messageId, content, actorId },
    );
    return data.powerChatEdit;
  }

  async remove(serverId: string, messageId: string, actorId: string) {
    const data = await this.call<{ powerChatDelete: ChatMessage }>(
      `mutation($serverId:String!,$messageId:String!,$actorId:String!){ powerChatDelete(serverId:$serverId,messageId:$messageId,actorId:$actorId){ ${MESSAGE} } }`,
      { serverId, messageId, actorId },
    );
    return data.powerChatDelete;
  }

  async react(
    serverId: string,
    messageId: string,
    emoji: string,
    userId: string,
    add: boolean,
  ) {
    const data = await this.call<{ powerChatReact: ChatMessage }>(
      `mutation($serverId:String!,$messageId:String!,$emoji:String!,$userId:String!,$add:Boolean!){ powerChatReact(serverId:$serverId,messageId:$messageId,emoji:$emoji,userId:$userId,add:$add){ ${MESSAGE} } }`,
      { serverId, messageId, emoji, userId, add },
    );
    return data.powerChatReact;
  }

  async typing(
    serverId: string,
    channelId: string,
    userId: string,
    userName: string,
  ) {
    await this.call(
      `mutation($serverId:String!,$channelId:String!,$userId:String!,$userName:String!){ powerChatTyping(serverId:$serverId,channelId:$channelId,userId:$userId,userName:$userName) }`,
      { serverId, channelId, userId, userName },
    );
  }

  async heartbeat(args: {
    serverId: string;
    userId: string;
    userName: string;
    avatarColor?: string | null;
    voiceChannelId?: string | null;
    muted?: boolean;
    leaving?: boolean;
  }): Promise<PresenceUser[]> {
    const data = await this.call<{ powerChatHeartbeat: PresenceUser[] }>(
      `mutation($serverId:String!,$userId:String!,$userName:String!,$avatarColor:String,$voiceChannelId:String,$muted:Boolean,$leaving:Boolean){ powerChatHeartbeat(serverId:$serverId,userId:$userId,userName:$userName,avatarColor:$avatarColor,voiceChannelId:$voiceChannelId,muted:$muted,leaving:$leaving){ ${PRESENCE} } }`,
      args,
    );
    return data.powerChatHeartbeat;
  }

  /** The drive's chat server: every drive is one server, created on first use. */
  async ensureServer(
    driveId: string,
    owner: { id: string; name: string; color: string },
  ) {
    const data = await this.call<{ powerChatEnsureServer: string }>(
      `mutation($driveId:String!,$ownerId:String!,$ownerName:String!,$ownerColor:String){ powerChatEnsureServer(driveId:$driveId,ownerId:$ownerId,ownerName:$ownerName,ownerColor:$ownerColor) }`,
      {
        driveId,
        ownerId: owner.id,
        ownerName: owner.name,
        ownerColor: owner.color,
      },
    );
    return data.powerChatEnsureServer;
  }

  async join(
    serverId: string,
    user: { id: string; name: string; color: string },
  ) {
    await this.call(
      `mutation($serverId:String!,$userId:String!,$userName:String!,$avatarColor:String){ powerChatJoin(serverId:$serverId,userId:$userId,userName:$userName,avatarColor:$avatarColor) }`,
      {
        serverId,
        userId: user.id,
        userName: user.name,
        avatarColor: user.color,
      },
    );
  }

  async manage(
    serverId: string,
    actorId: string,
    actions: Array<{ type: string; input: Record<string, unknown> }>,
  ) {
    await this.call(
      `mutation($serverId:String!,$actorId:String!,$actions:String!){ powerChatManage(serverId:$serverId,actorId:$actorId,actions:$actions) }`,
      { serverId, actorId, actions: JSON.stringify(actions) },
    );
  }

  async seed(serverId: string, count: number, actorId: string) {
    const data = await this.call<{
      powerChatSeed: { written: number; buckets: number; tookMs: number };
    }>(
      `mutation($serverId:String!,$count:Int!,$actorId:String!){ powerChatSeed(serverId:$serverId,count:$count,actorId:$actorId){ written buckets tookMs } }`,
      { serverId, count, actorId },
    );
    return data.powerChatSeed;
  }

  /**
   * Streams a server's live events. Reconnects after a drop. Returns a
   * function that stops the stream.
   */
  events(
    serverId: string,
    onEvent: (event: ChatEvent) => void,
    onStatus?: (connected: boolean) => void,
  ): () => void {
    let stopped = false;
    let controller: AbortController | undefined;
    const query = `subscription($serverId:String!){ powerChatEvents(serverId:$serverId){ kind serverId channelId messageId at message { ${MESSAGE} } user { ${PRESENCE} } } }`;

    const connect = async () => {
      while (!stopped) {
        controller = new AbortController();
        try {
          const response = await fetch(`${this.endpoint}/stream`, {
            method: "POST",
            headers: await headers({ accept: "text/event-stream" }),
            body: JSON.stringify({ query, variables: { serverId } }),
            signal: controller.signal,
          });
          if (!response.ok || !response.body)
            throw new Error(String(response.status));
          onStatus?.(true);
          const reader = response.body
            .pipeThrough(new TextDecoderStream())
            .getReader();
          let buffer = "";
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += value;
            let boundary = buffer.indexOf("\n\n");
            while (boundary !== -1) {
              const block = buffer.slice(0, boundary);
              buffer = buffer.slice(boundary + 2);
              boundary = buffer.indexOf("\n\n");
              const data = block
                .split("\n")
                .filter((line) => line.startsWith("data:"))
                .map((line) => line.slice(5).trimStart())
                .join("\n");
              if (!data) continue;
              try {
                const parsed = JSON.parse(data) as {
                  data?: { powerChatEvents?: ChatEvent };
                };
                const event = parsed.data?.powerChatEvents;
                if (event) onEvent(event);
              } catch {
                // a keep-alive or a partial frame
              }
            }
          }
        } catch {
          // dropped: wait and reconnect
        }
        onStatus?.(false);
        if (!stopped) await new Promise((resolve) => setTimeout(resolve, 1500));
      }
    };
    void connect();
    return () => {
      stopped = true;
      controller?.abort();
    };
  }
}
