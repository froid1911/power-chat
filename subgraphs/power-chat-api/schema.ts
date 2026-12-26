/**
 * The types of the power-chat-api subgraph. Every name starts with
 * `PowerChat` so none collides with another subgraph in the supergraph.
 */
import { ph } from "document-model";
import { PLAYER_KINDS } from "./previews.js";
import { NAME_KINDS } from "./renown.js";
import { RESULTS, SIGNATURES } from "./webhook-store.js";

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
    /** How many files the quoted message carries. */
    attachmentCount: ph.Int({ required: true }),
  },
});

export const PowerChatAttachment = ph.object("PowerChatAttachment", {
  description:
    "A file sent with a message. Download it from `filesPath`/<message id>/<file id>, as PowerChatFeatures gives it.",
  fields: {
    id: ph.String({ required: true }),
    ref: ph.String({ required: true }),
    fileName: ph.String({ required: true }),
    mimeType: ph.String({ required: true }),
    sizeBytes: ph.Int({ required: true }),
    width: ph.Int(),
    height: ph.Int(),
  },
});

export const PowerChatGif = ph.object("PowerChatGif", {
  fields: {
    id: ph.String({ required: true }),
    title: ph.String({ required: true }),
    url: ph.String({ required: true }),
    previewUrl: ph.String({ required: true }),
    width: ph.Int({ required: true }),
    height: ph.Int({ required: true }),
  },
});

export const PowerChatGifResult = ph.object("PowerChatGifResult", {
  fields: {
    enabled: ph.Boolean({ required: true }),
    gifs: ph.list(ph.ref(PowerChatGif, { required: true }), { required: true }),
  },
});

/** Fields that an app from before 1.15.0 still asks for. */
const PICTURES_MOVED = "The app gets pictures from Renown itself.";

export const PowerChatFeatures = ph.object("PowerChatFeatures", {
  fields: {
    /** Whether this Switchboard serves message files. */
    files: ph.Boolean({ required: true }),
    /** The path of the file route, below the Switchboard's origin. */
    filesPath: ph.String(),
    /** Where a closing window says so, below the Switchboard's origin. */
    leavePath: ph.String(),
    /** The page that a web page from a message runs in, below the Switchboard's origin. */
    runPath: ph.String(),
    maxFileBytes: ph.Int({ required: true }),
    maxFiles: ph.Int({ required: true }),
    /** Extensions nobody may send here (POWER_CHAT_BLOCKED_FILE_TYPES). */
    blockedFileTypes: ph.list(ph.String({ required: true }), {
      required: true,
    }),
    /** Whether files are scanned for viruses before anyone downloads them (CLAMAV_HOST). */
    virusScan: ph.Boolean({ required: true }),
    /** Whether GIF search is set up (GIPHY_API_KEY). */
    gifs: ph.Boolean({ required: true }),
    /** Whether voice channels carry sound (LIVEKIT_URL and its key). */
    voice: ph.Boolean({ required: true }),
    /** Whether calls can be recorded and transcribed (RECORDING_S3_*, OPENROUTER_API_KEY). */
    recording: ph.Boolean({ required: true }),
    /** The path of a line's sound, below the Switchboard's origin. */
    recordingsPath: ph.String(),
    /** Days until a recording's sound is deleted. */
    recordingDays: ph.Int({ required: true }),
    /** Who turns the sound into text, for those who are asked to agree. */
    transcribedBy: ph.String(),
    picturesPath: ph.String({ deprecated: PICTURES_MOVED }),
    /** Who sums up what goes to a knowledge vault; null without a summary. */
    summarizedBy: ph.String(),
    /** Whether it knows who is calling; an open one believes any id. */
    checksIdentity: ph.Boolean({ required: true }),
    /** Whether services can write into channels through webhooks. */
    webhooks: ph.Boolean({ required: true }),
  },
});

export const PowerChatWebhookSignature = ph.enum("PowerChatWebhookSignature", {
  description:
    "How a delivery proves who sent it: as GitHub signs, as Stripe signs, with the secret itself in a header, or with an HMAC-SHA256 of the body in a header.",
  values: SIGNATURES,
});

export const PowerChatWebhookStanding = ph.enum("PowerChatWebhookStanding", {
  description:
    "Only one that is ON writes messages. MAKER_GONE: whoever is responsible for it is no longer an administrator.",
  values: ["ON", "PAUSED", "MAKER_GONE", "CHANNEL_GONE"],
});

export const PowerChatWebhookResult = ph.enum("PowerChatWebhookResult", {
  description:
    "TAKEN became a message; IGNORED was understood and isn't shown in the chat; REFUSED can't be taken as it is; FAILED may come again.",
  values: RESULTS,
});

export const PowerChatWebhook = ph.object("PowerChatWebhook", {
  description:
    "Lets a service write into one channel. For the chat's administrators.",
  fields: {
    id: ph.String({ required: true }),
    name: ph.String({ required: true }),
    color: ph.String(),
    /** A small picture, as a data URL. */
    picture: ph.String(),
    channelId: ph.String({ required: true }),
    /**
     * The address for the service. Only a path when the Switchboard doesn't
     * know its public address: then its origin goes in front.
     */
    url: ph.String({ required: true }),
    signature: ph.ref(PowerChatWebhookSignature, { required: true }),
    /** The header a TOKEN or HMAC is read from; null for the usual one. */
    signatureHeader: ph.String(),
    /** The secret itself is never given out again. */
    hasSecret: ph.Boolean({ required: true }),
    /** Whether @names, @everyone and @here in its messages notify people. */
    mentions: ph.Boolean({ required: true }),
    standing: ph.ref(PowerChatWebhookStanding, { required: true }),
    /** The administrator it writes for. */
    madeBy: ph.String({ required: true }),
    madeByName: ph.String({ required: true }),
    createdAt: ph.String({ required: true }),
    /** The newest delivery. */
    lastAt: ph.String(),
    lastResult: ph.ref(PowerChatWebhookResult),
  },
});

export const PowerChatWebhookDelivery = ph.object("PowerChatWebhookDelivery", {
  description: "What became of something a service sent. Never what was in it.",
  fields: {
    id: ph.String({ required: true }),
    at: ph.String({ required: true }),
    result: ph.ref(PowerChatWebhookResult, { required: true }),
    /** Why it didn't become a message, for people. */
    reason: ph.String(),
    /** Such as "Discord", "Slack", "GitHub: push", "Text" or "Test". */
    kind: ph.String(),
    bytes: ph.Int({ required: true }),
    /** How many alike this stands for: refusals in a flood share one. */
    count: ph.Int({ required: true }),
    /** The message it became. */
    messageId: ph.String(),
  },
});

export const PowerChatWebhookFace = ph.object("PowerChatWebhookFace", {
  description: "How a webhook looks beside its messages.",
  fields: {
    /** The author id of its messages. */
    id: ph.String({ required: true }),
    name: ph.String({ required: true }),
    color: ph.String(),
    picture: ph.String(),
  },
});

export const PowerChatVoicePass = ph.object("PowerChatVoicePass", {
  description: "Lets one person into one voice room.",
  fields: {
    /** The LiveKit server to connect to. */
    url: ph.String({ required: true }),
    token: ph.String({ required: true }),
    /** False for someone who may only listen. */
    canTalk: ph.Boolean({ required: true }),
  },
});

export const PowerChatRecordedPerson = ph.object("PowerChatRecordedPerson", {
  fields: {
    id: ph.String({ required: true }),
    name: ph.String({ required: true }),
  },
});

export const PowerChatRecordingVault = ph.object("PowerChatRecordingVault", {
  description: "The knowledge vault a meeting's people were told about.",
  fields: {
    /**
     * NOT_TOLD was recorded before a vault was chosen, and stays here. TOLD
     * goes there by itself when it is ready; HAND waits for someone to send it; COMING is on its way; LATE should be there; SENT is; EMPTY has
     * no words; OFF: that vault isn't set up any more.
     */
    state: ph.String({ required: true }),
    driveId: ph.String({ required: true }),
    driveName: ph.String({ required: true }),
    /** The document it is there, once it is. */
    sourceId: ph.String(),
  },
});

export const PowerChatVaultChoice = ph.object("PowerChatVaultChoice", {
  fields: {
    id: ph.String({ required: true }),
    name: ph.String({ required: true }),
  },
});

export const PowerChatMeetingVault = ph.object("PowerChatMeetingVault", {
  fields: {
    /** Null while meetings stay in Power Chat. */
    driveId: ph.String(),
    driveName: ph.String(),
    /** Whose workflow brings the meetings there. */
    setBy: ph.String(),
    /** False once that person may no longer manage the server or the vault. */
    allowed: ph.Boolean({ required: true }),
    /** Whether that workflow asked for meetings in the last minutes. */
    runs: ph.Boolean({ required: true }),
    workflowId: ph.String(),
    /** The caller's own, to use again. */
    ownWorkflowId: ph.String(),
    /** The vaults the caller manages. */
    choices: ph.list(ph.ref(PowerChatVaultChoice, { required: true }), {
      required: true,
    }),
  },
});

export const PowerChatMeetingForVault = ph.object("PowerChatMeetingForVault", {
  fields: {
    recordingId: ph.String({ required: true }),
    serverId: ph.String({ required: true }),
    driveId: ph.String({ required: true }),
    sourceId: ph.String({ required: true }),
  },
});

export const PowerChatMeetingText = ph.object("PowerChatMeetingText", {
  fields: {
    /** Of the document to create, as JSON: its id is made from it. */
    header: ph.String({ required: true }),
    title: ph.String({ required: true }),
    description: ph.String({ required: true }),
    content: ph.String({ required: true }),
    author: ph.String({ required: true }),
    startedAt: ph.String({ required: true }),
  },
});

export const PowerChatRecording = ph.object("PowerChatRecording", {
  description: "A recorded call, or one that is being recorded.",
  fields: {
    id: ph.String({ required: true }),
    title: ph.String({ required: true }),
    /** RECORDING, TRANSCRIBING, READY or INCOMPLETE. */
    state: ph.String({ required: true }),
    startedBy: ph.String({ required: true }),
    startedAt: ph.String({ required: true }),
    endedAt: ph.String(),
    /** Why the text is late or lacks something. */
    problem: ph.String(),
    /** Until when its sound is kept; null when it is gone. */
    audioUntil: ph.String(),
    /** Who agreed to be recorded. */
    people: ph.list(ph.ref(PowerChatRecordedPerson, { required: true }), {
      required: true,
    }),
    /** Whether the viewer agreed; null while they haven't said. */
    agreed: ph.Boolean(),
    /** Whether the viewer may stop, delete and retry it. */
    mine: ph.Boolean({ required: true }),
    /** Null when no vault was set up as it started. */
    vault: ph.ref(PowerChatRecordingVault),
  },
});

export const PowerChatRecordings = ph.object("PowerChatRecordings", {
  fields: {
    /** Whether the viewer may start one here. */
    canRecord: ph.Boolean({ required: true }),
    /** The newest first. */
    items: ph.list(ph.ref(PowerChatRecording, { required: true }), {
      required: true,
    }),
  },
});

export const PowerChatMeetingLine = ph.object("PowerChatMeetingLine", {
  fields: {
    id: ph.String({ required: true }),
    speakerId: ph.String({ required: true }),
    speakerName: ph.String({ required: true }),
    /** Milliseconds since the recording started. */
    startMs: ph.Int({ required: true }),
    endMs: ph.Int({ required: true }),
    text: ph.String({ required: true }),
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
    attachments: ph.list(ph.ref(PowerChatAttachment, { required: true }), {
      required: true,
    }),
  },
});

export const PowerChatLinkPicture = ph.object("PowerChatLinkPicture", {
  fields: {
    /** Where to load it, below the Switchboard's origin. */
    path: ph.String({ required: true }),
    width: ph.Int({ required: true }),
    height: ph.Int({ required: true }),
    /** Worth the room under the text; otherwise a small one beside it. */
    large: ph.Boolean({ required: true }),
  },
});

export const PowerChatPlayerKind = ph.enum("PowerChatPlayerKind", {
  description: "Whose player plays a video; FILE is a video by itself.",
  values: PLAYER_KINDS,
});

export const PowerChatPlayer = ph.object("PowerChatPlayer", {
  fields: {
    kind: ph.ref(PowerChatPlayerKind, { required: true }),
    /** The video's id on its site, or the address of a file. */
    id: ph.String({ required: true }),
    /** The second to start at. */
    start: ph.Int(),
    /** Whether it was filmed upright. */
    tall: ph.Boolean({ required: true }),
  },
});

export const PowerChatLinkPreview = ph.object("PowerChatLinkPreview", {
  description:
    "What a link in a message leads to: a web page, or a message in a chat of this Switchboard.",
  fields: {
    /** The link as the message has it. */
    link: ph.String({ required: true }),
    site: ph.String(),
    author: ph.String(),
    title: ph.String(),
    text: ph.String(),
    /** When it was published. */
    at: ph.String(),
    picture: ph.ref(PowerChatLinkPicture),
    player: ph.ref(PowerChatPlayer),
    /** The message, for a link to one that the caller may read. */
    message: ph.ref(PowerChatMessage),
  },
});

export const PowerChatMessageLinks = ph.object("PowerChatMessageLinks", {
  fields: {
    messageId: ph.String({ required: true }),
    /** In the order of the links. One without anything to show is left out. */
    previews: ph.list(ph.ref(PowerChatLinkPreview, { required: true }), {
      required: true,
    }),
    /** Whether some are still being looked up: ask again in a moment. */
    pending: ph.Boolean({ required: true }),
  },
});

export const PowerChatPin = ph.object("PowerChatPin", {
  description: "A message that someone pinned.",
  fields: {
    messageId: ph.String({ required: true }),
    pinnedById: ph.String({ required: true }),
    /** As they are called now, or were when they pinned it if they left. */
    pinnedByName: ph.String({ required: true }),
    pinnedAt: ph.String({ required: true }),
    /** Null unless the messages were asked for. */
    message: ph.ref(PowerChatMessage),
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
    catchingUp: ph.Boolean({
      description:
        "Messages of this channel are stored and not listed yet, as after an update of the Switchboard. Nothing is lost.",
    }),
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
    /** Since when their hand is up in the voice room. */
    handSince: ph.String(),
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
    /** What a CALL_REACTION shows. */
    emoji: ph.String(),
    at: ph.String({ required: true }),
  },
});

export const PowerChatChannelUnread = ph.object("PowerChatChannelUnread", {
  fields: {
    channelId: ph.String({ required: true }),
    /** Messages by others since the caller last read the channel. */
    unread: ph.Int({ required: true }),
    /** Of those, the ones that @mention the caller, @everyone, or reply to them. */
    mentions: ph.Int({ required: true }),
    /** Muted by the caller, with its server or alone: shows mentions only. */
    muted: ph.Boolean({ required: true }),
  },
});

export const PowerChatMutedChannel = ph.object("PowerChatMutedChannel", {
  description: "A channel the caller muted.",
  fields: {
    channelId: ph.String({ required: true }),
    until: ph.String({ required: true }),
  },
});

export const PowerChatPushSettings = ph.object("PowerChatPushSettings", {
  description:
    "What the signed-in caller wants to be notified of in a server, and the key their browser subscribes with.",
  fields: {
    publicKey: ph.String({ required: true }),
    level: ph.String({
      required: true,
      description: "ALL, MENTIONS or NOTHING.",
    }),
    chosen: ph.Boolean({
      required: true,
      description: "Whether they chose the level; else it is the usual one.",
    }),
    mutedUntil: ph.String({
      description:
        "When the server's mute ends, or `forever`. Null: not muted.",
    }),
    mutedChannels: ph.list(ph.ref(PowerChatMutedChannel, { required: true }), {
      required: true,
    }),
  },
});

export const PowerChatPushTest = ph.object("PowerChatPushTest", {
  description: "What became of a test notification.",
  fields: {
    result: ph.String({
      required: true,
      description:
        "SENT: the push service took it. ENDED: this address no longer works, the browser needs a new one. UNKNOWN: nothing is sent to this device. BUSY: the push service can't take it now. REFUSED: it won't, for the reason in the server's log.",
    }),
    service: ph.String({
      required: true,
      description:
        "Whose push service it is: Google, Mozilla, Apple, Microsoft.",
    }),
  },
});

export const PowerChatUnread = ph.object("PowerChatUnread", {
  description:
    "What waits for the caller in a server: per channel they may read, and in all.",
  fields: {
    serverId: ph.String({ required: true }),
    channels: ph.list(ph.ref(PowerChatChannelUnread, { required: true }), {
      required: true,
    }),
    unread: ph.Int({ required: true }),
    mentions: ph.Int({ required: true }),
    level: ph.String({
      required: true,
      description:
        "What the caller wants to be notified of: ALL, MENTIONS or NOTHING.",
    }),
  },
});

export const PowerChatBan = ph.object("PowerChatBan", {
  fields: {
    userId: ph.String({ required: true }),
    /** What they were called when they were banned; may be empty. */
    userName: ph.String({ required: true }),
    reason: ph.String(),
    bannedBy: ph.String({ required: true }),
    bannedAt: ph.String({ required: true }),
    /** READ, WRITE or ADMIN: the access to the drive they still have, though banned. */
    driveAccess: ph.String(),
    /** STAYS_OWNER or STAYS_SWITCHBOARD: why they can read stored documents, whatever is done here. */
    driveStays: ph.String(),
    /** Whether they can open the chat's document though its drive is closed to them, as when it was linked to another; null if that can't be told. */
    otherWay: ph.Boolean(),
    /** The access to the drive that lifting the ban gives back. */
    givesBack: ph.String(),
  },
});

export const PowerChatBanEffect = ph.object("PowerChatBanEffect", {
  description: "What banning someone would do, before it is done.",
  fields: {
    /**
     * What becomes of their access to the drive: TAKEN (it goes, and comes
     * back when the ban is lifted), NONE (they have none), STAYS_OWNER,
     * STAYS_SWITCHBOARD (they run it and read everything), or NO_LISTS (this
     * Switchboard keeps no access lists).
     */
    drive: ph.String({ required: true }),
    /** READ, WRITE or ADMIN: what they hold now. */
    level: ph.String(),
    /** Why the caller can't ban them: they administer the drive more. */
    refused: ph.String(),
    /** Whether anyone can open the drive, signed in or not. */
    driveOpen: ph.Boolean({ required: true }),
    /** Whether they aren't signed in with Renown. */
    guest: ph.Boolean({ required: true }),
    guestsAllowed: ph.Boolean({ required: true }),
    checksIdentity: ph.Boolean({ required: true }),
    /** Other chats on this Switchboard that have them as a member, as far as the caller has been there. */
    otherChats: ph.Int({ required: true }),
  },
});

export const PowerChatModeration = ph.object("PowerChatModeration", {
  fields: {
    bans: ph.list(ph.ref(PowerChatBan, { required: true }), {
      required: true,
    }),
    /** Whether people who aren't signed in may use the chat. */
    guests: ph.Boolean({ required: true }),
    /** False on an open Switchboard, which believes whatever id it is told. */
    checksIdentity: ph.Boolean({ required: true }),
  },
});

export const PowerChatProfile = ph.object("PowerChatProfile", {
  description: "A signed-in member, with what Renown says about them.",
  fields: {
    userId: ph.String({ required: true }),
    /** What they are called in this server. */
    name: ph.String({ required: true }),
    /** Whether that name comes from Renown. */
    fromRenown: ph.Boolean({ required: true }),
    picture: ph.String({ deprecated: PICTURES_MOVED }),
  },
});

export const PowerChatProfiles = ph.object("PowerChatProfiles", {
  fields: {
    people: ph.list(ph.ref(PowerChatProfile, { required: true }), {
      required: true,
    }),
    /** What the caller was called here before; @mentions of it still count. */
    former: ph.list(ph.String({ required: true }), { required: true }),
  },
});

export const PowerChatNameKind = ph.enum("PowerChatNameKind", {
  description: "The names a Renown profile can have.",
  values: NAME_KINDS,
});

export const PowerChatOwnName = ph.object("PowerChatOwnName", {
  fields: {
    kind: ph.ref(PowerChatNameKind, { required: true }),
    name: ph.String({ required: true }),
  },
});

export const PowerChatOwnProfile = ph.object("PowerChatOwnProfile", {
  description: "The caller's own profile at Renown.",
  fields: {
    /** False until Renown has answered once: then nothing is known. */
    known: ph.Boolean({ required: true }),
    /** The name there that they go by, or null. */
    name: ph.String(),
    /** All their real names there, which powerChatChooseName chooses among. */
    names: ph.list(ph.ref(PowerChatOwnName, { required: true }), {
      required: true,
    }),
    hasPicture: ph.Boolean({ required: true, deprecated: PICTURES_MOVED }),
  },
});

export const PowerChatParticipant = ph.object("PowerChatParticipant", {
  fields: {
    userId: ph.String({ required: true }),
    userName: ph.String({ required: true }),
    avatarColor: ph.String(),
    /** Whether they have any chat open. */
    online: ph.Boolean({ required: true }),
    /** Whether the caller blocked them. */
    blocked: ph.Boolean({ required: true }),
    /** Whether a ban keeps them out of this conversation: they get nothing. */
    banned: ph.Boolean(),
    picture: ph.String({ deprecated: PICTURES_MOVED }),
  },
});

export const PowerChatCallReach = ph.object("PowerChatCallReach", {
  description: "Whether a call reached someone it rings for.",
  fields: {
    userId: ph.String({ required: true }),
    /**
     * FINDING until it is known. RINGING: one of their windows shows the
     * call. NOTIFIED: their devices were told, and no window shows it.
     * NOWHERE: neither.
     */
    state: ph.String({ required: true }),
    /** They use Power Chat right now in an app that doesn't show calls. */
    unheard: ph.Boolean({ required: true }),
  },
});

export const PowerChatConversationCall = ph.object(
  "PowerChatConversationCall",
  {
    description: "A call in a direct conversation or a group.",
    fields: {
      id: ph.String({ required: true }),
      conversationId: ph.String({ required: true }),
      /** DIRECT or GROUP. */
      kind: ph.String({ required: true }),
      /** What the conversation is called for the person looking. */
      title: ph.String({ required: true }),
      callerId: ph.String({ required: true }),
      callerName: ph.String({ required: true }),
      callerColor: ph.String(),
      video: ph.Boolean({ required: true }),
      startedAt: ph.String({ required: true }),
      /** Null until someone took it. */
      answeredAt: ph.String(),
      /** Whom it still rings for. */
      ringing: ph.list(ph.String({ required: true }), { required: true }),
      /** Who is in it, or on the way in. */
      people: ph.list(ph.String({ required: true }), { required: true }),
      /** Whom it reached of those it rings for; empty for whoever isn't in it. */
      reach: ph.list(ph.ref(PowerChatCallReach, { required: true }), {
        required: true,
      }),
    },
  },
);

export const PowerChatConversation = ph.object("PowerChatConversation", {
  description:
    "A direct conversation or a group. Its id is the serverId and the channelId of its messages.",
  fields: {
    id: ph.String({ required: true }),
    /** DIRECT or GROUP. */
    kind: ph.String({ required: true }),
    /** Only for a group that was given one. */
    name: ph.String(),
    createdBy: ph.String({ required: true }),
    createdAt: ph.String({ required: true }),
    lastMessageAt: ph.String(),
    participants: ph.list(ph.ref(PowerChatParticipant, { required: true }), {
      required: true,
    }),
    unread: ph.Int({ required: true }),
    muted: ph.Boolean({ required: true }),
  },
});
