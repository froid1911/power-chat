/**
 * The types of the power-chat-api subgraph. Every name starts with
 * `PowerChat` so none collides with another subgraph in the supergraph.
 */
import { ph } from "document-model";

export const PowerChatReaction = ph.object("PowerChatReaction", {
  fields: {
    emoji: ph.String({ required: true }),
    count: ph.Int({ required: true }),
    userIds: ph.list(ph.String({ required: true }), { required: true }),
  },
});

export const PowerChatReplyPreview = ph.object("PowerChatReplyPreview", {
  fields: {
    id: ph.String({ required: true }),
    authorId: ph.String({ required: true }),
    authorName: ph.String({ required: true }),
    authorColor: ph.String(),
    content: ph.String({ required: true }),
    deleted: ph.Boolean({ required: true }),
  },
});

export const PowerChatMessage = ph.object("PowerChatMessage", {
  fields: {
    id: ph.String({ required: true }),
    serverId: ph.String({ required: true }),
    channelId: ph.String({ required: true }),
    bucketId: ph.String({ required: true }),
    authorId: ph.String({ required: true }),
    authorName: ph.String({ required: true }),
    authorColor: ph.String(),
    content: ph.String({ required: true }),
    createdAt: ph.String({ required: true }),
    editedAt: ph.String(),
    deleted: ph.Boolean({ required: true }),
    replyToId: ph.String(),
    reply: ph.ref(PowerChatReplyPreview),
    reactions: ph.list(ph.ref(PowerChatReaction, { required: true }), {
      required: true,
    }),
  },
});

export const PowerChatMessagePage = ph.object("PowerChatMessagePage", {
  fields: {
    messages: ph.list(ph.ref(PowerChatMessage, { required: true }), {
      required: true,
    }),
    hasMore: ph.Boolean({ required: true }),
    hasNewer: ph.Boolean({ required: true }),
    cursor: ph.String(),
    totalInChannel: ph.Int({ required: true }),
    tookMs: ph.Float({ required: true }),
  },
});

export const PowerChatSearchResult = ph.object("PowerChatSearchResult", {
  fields: {
    messages: ph.list(ph.ref(PowerChatMessage, { required: true }), {
      required: true,
    }),
    total: ph.Int({ required: true }),
    totalCapped: ph.Boolean({ required: true }),
    tookMs: ph.Float({ required: true }),
  },
});

export const PowerChatChannelStats = ph.object("PowerChatChannelStats", {
  fields: {
    channelId: ph.String({ required: true }),
    messages: ph.Int({ required: true }),
    buckets: ph.Int({ required: true }),
  },
});

export const PowerChatBucketInfo = ph.object("PowerChatBucketInfo", {
  fields: {
    id: ph.String({ required: true }),
    channelId: ph.String({ required: true }),
    sequence: ph.Int({ required: true }),
    messageCount: ph.Int({ required: true }),
    capacity: ph.Int({ required: true }),
    sealed: ph.Boolean({ required: true }),
  },
});

export const PowerChatStats = ph.object("PowerChatStats", {
  fields: {
    serverId: ph.String({ required: true }),
    messages: ph.Int({ required: true }),
    buckets: ph.Int({ required: true }),
    sealedBuckets: ph.Int({ required: true }),
    reactions: ph.Int({ required: true }),
    bucketCapacity: ph.Int({ required: true }),
    channels: ph.list(ph.ref(PowerChatChannelStats, { required: true }), {
      required: true,
    }),
    recentBuckets: ph.list(ph.ref(PowerChatBucketInfo, { required: true }), {
      required: true,
    }),
    tookMs: ph.Float({ required: true }),
  },
});

export const PowerChatSeedResult = ph.object("PowerChatSeedResult", {
  fields: {
    written: ph.Int({ required: true }),
    buckets: ph.Int({ required: true }),
    tookMs: ph.Float({ required: true }),
  },
});

export const PowerChatPresenceUser = ph.object("PowerChatPresenceUser", {
  fields: {
    userId: ph.String({ required: true }),
    userName: ph.String({ required: true }),
    avatarColor: ph.String(),
    voiceChannelId: ph.String(),
    muted: ph.Boolean({ required: true }),
    lastSeen: ph.String({ required: true }),
  },
});

export const PowerChatEvent = ph.object("PowerChatEvent", {
  fields: {
    kind: ph.String({ required: true }),
    serverId: ph.String({ required: true }),
    channelId: ph.String(),
    messageId: ph.String(),
    message: ph.ref(PowerChatMessage),
    user: ph.ref(PowerChatPresenceUser),
    at: ph.String({ required: true }),
  },
});
