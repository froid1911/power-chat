/**
 * The types of the power-chat-api subgraph. Every name starts with
 * `PowerChat` so none collides with another subgraph in the supergraph.
 */
import { ph } from "document-model";
import {
  APP_KINDS,
  ASKERS,
  DIRECT_ASKERS,
  ENTRY_KINDS,
  LISTENING,
  PROVIDERS,
  RUN_RESULTS,
  STANDINGS,
  STEP_STATES,
  TASK_STATES,
  WORK_STATES,
} from "./bots/kinds.js";
import { CHANGE_MODES } from "./bots/change-modes.js";
import { CHANGE_STATES } from "./bots/changes-store.js";
import { JOB_STATES } from "./bots/jobs-store.js";
import { DAYS, WHEN_KINDS } from "./bots/when.js";
import { OUTGOING_RESULTS, OUTGOING_VIAS, WHO } from "./outgoing-store.js";
import { PLAYER_KINDS } from "./previews.js";
import { NAME_KINDS } from "./renown.js";
import { RESULTS } from "./delivery-list.js";
import { SIGNATURES } from "./webhook-store.js";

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
    /** Whether bots can work on longer tasks, with a card and a room. */
    botTasks: ph.Boolean({ required: true }),
    /** Whether bots can do something when a webhook writes. */
    botTriggers: ph.Boolean({ required: true }),
    /** Whether services can write into channels through webhooks. */
    webhooks: ph.Boolean({ required: true }),
    /** Whether messages can go out to services through webhooks. */
    outgoingWebhooks: ph.Boolean({ required: true }),
    /** Whether administrators can make bots here. */
    bots: ph.Boolean({ required: true }),
    /** Whether it can keep a bot's key; false without PH_WORKFLOWS_SECRETS_MASTER_KEY. */
    botKeys: ph.Boolean({ required: true }),
    /** Whether bots can read other apps on this Switchboard. */
    botApps: ph.Boolean({ required: true }),
    /** Whether bots can have standing jobs. */
    botJobs: ph.Boolean({ required: true }),
    /** Whether bots can propose changes in other apps. */
    botChanges: ph.Boolean({ required: true }),
  },
});

export const PowerChatWebhookSignature = ph.enum("PowerChatWebhookSignature", {
  description:
    "How a delivery proves who sent it: as GitHub signs, as Stripe signs, with the secret itself in a header, or with an HMAC-SHA256 of the body in a header.",
  values: SIGNATURES,
});

export const PowerChatWebhookStanding = ph.enum("PowerChatWebhookStanding", {
  description:
    "Only one that is ON writes messages. MAKER_GONE: whoever is responsible for it is no longer an administrator, or can't open the chat any more.",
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

export const PowerChatOutgoingWho = ph.enum("PowerChatOutgoingWho", {
  description:
    "Whose messages go out: those of whoever made the webhook, of the people picked too, or of everyone who may write there. The first two only count for people who signed in.",
  values: WHO,
});

export const PowerChatOutgoingResult = ph.enum("PowerChatOutgoingResult", {
  description: "WAITING is sent again by itself.",
  values: OUTGOING_RESULTS,
});

export const PowerChatOutgoingVia = ph.enum("PowerChatOutgoingVia", {
  description:
    "PUSH: its orders are sent to its address. PULL: its program asks for them with a key, and there is no address.",
  values: OUTGOING_VIAS,
});

export const PowerChatOutgoingKey = ph.object("PowerChatOutgoingKey", {
  description: "A key that a bot's program calls with. Never the key itself.",
  fields: {
    id: ph.String({ required: true }),
    /** Its last letters. */
    hint: ph.String({ required: true }),
    madeAt: ph.String({ required: true }),
    /** To 5 minutes; null for never. */
    lastUsedAt: ph.String(),
  },
});

export const PowerChatNewOutgoingKey = ph.object("PowerChatNewOutgoingKey", {
  description: "A key that was just made.",
  fields: {
    key: ph.ref(PowerChatOutgoingKey, { required: true }),
    /** The key itself. It is shown now and never again. */
    secret: ph.String({ required: true }),
  },
});

export const PowerChatOutgoingKeyUse = ph.object("PowerChatOutgoingKeyUse", {
  description:
    "A message that a bot's program wrote or changed with a key. Never what is in it.",
  fields: {
    messageId: ph.String({ required: true }),
    channelId: ph.String({ required: true }),
    /** The last letters of the key that was used last for it. */
    hint: ph.String({ required: true }),
    /** Null for an answer that came over its address, and was changed. */
    writtenAt: ph.String(),
    /** The last time. */
    changedAt: ph.String(),
  },
});

export const PowerChatOutgoingOwnAddress = ph.object(
  "PowerChatOutgoingOwnAddress",
  {
    description:
      "An address of its own that a bot has: what GitHub, Grafana or another service sends there appears as its message.",
    fields: {
      /** Where it appears. */
      channelId: ph.String({ required: true }),
      /** Only for whoever runs the bot, once they signed in. */
      url: ph.String(),
      /**
       * Whether it also goes to the bot's service, as `trigger`. While the bot
       * is paused nothing does, and it goes on afterwards.
       */
      passesOn: ph.Boolean({ required: true }),
      madeAt: ph.String({ required: true }),
    },
  },
);

export const PowerChatOutgoingWebhook = ph.object("PowerChatOutgoingWebhook", {
  description:
    "Sends messages that start with its word to a service. For the chat's administrators; only whoever made it changes it.",
  fields: {
    id: ph.String({ required: true }),
    name: ph.String({ required: true }),
    color: ph.String(),
    /** A small picture, as a data URL. */
    picture: ph.String(),
    /** Without the @. */
    word: ph.String({ required: true }),
    /** What it is for, in a line; null where nobody has said. */
    purpose: ph.String(),
    /** Those of its channels that are still there. */
    channelIds: ph.list(ph.String({ required: true }), { required: true }),
    /** The address itself is never given out again. Empty for PULL. */
    host: ph.String({ required: true }),
    hasSecret: ph.Boolean({ required: true }),
    who: ph.ref(PowerChatOutgoingWho, { required: true }),
    /** For CHOSEN, besides whoever made it. */
    people: ph.list(ph.String({ required: true }), { required: true }),
    /** Whether the service gets an address to answer at. */
    answers: ph.Boolean({ required: true }),
    paused: ph.Boolean({ required: true }),
    standing: ph.ref(PowerChatWebhookStanding, { required: true }),
    /** Whether the caller made it. */
    isMine: ph.Boolean({ required: true }),
    madeBy: ph.String({ required: true }),
    madeByName: ph.String({ required: true }),
    createdAt: ph.String({ required: true }),
    /** The newest delivery. */
    lastAt: ph.String(),
    lastResult: ph.ref(PowerChatOutgoingResult),
    via: ph.ref(PowerChatOutgoingVia, { required: true }),
    /** `messages:write` to write by itself, `messages:mention` to mention. */
    scopes: ph.list(ph.String({ required: true }), { required: true }),
    /** At most two. */
    keys: ph.list(ph.ref(PowerChatOutgoingKey, { required: true }), {
      required: true,
    }),
    /** Whether its program asked for orders within the last 40 seconds. */
    isAsking: ph.Boolean({ required: true }),
    /** Where somebody told it to be quiet: it hears and writes nothing. */
    quietChannelIds: ph.list(ph.String({ required: true }), {
      required: true,
    }),
    /**
     * Those that became private since its owner chose them. Its program gets
     * and writes nothing there until they set the channels again.
     */
    turnedPrivateIds: ph.list(ph.String({ required: true }), {
      required: true,
    }),
    /** The administrator who may accept it. */
    offeredTo: ph.String(),
    offeredToName: ph.String(),
    /** False: another administrator can take it over. */
    hasOwner: ph.Boolean({ required: true }),
    /** Stands for its settings as they are here, for whoever accepts it. */
    mark: ph.String({ required: true }),
    /**
     * Where its owner lets it read along: it gets all that people write there.
     * While it is paused it reads nothing, and goes on with it afterwards.
     */
    readsAlongIn: ph.list(ph.String({ required: true }), { required: true }),
    /** At which it takes what others send; null for none. */
    ownAddress: ph.ref(PowerChatOutgoingOwnAddress),
  },
});

export const PowerChatOutgoingDelivery = ph.object(
  "PowerChatOutgoingDelivery",
  {
    description:
      "What became of a message that went out. Never what was in it.",
    fields: {
      id: ph.String({ required: true }),
      at: ph.String({ required: true }),
      result: ph.ref(PowerChatOutgoingResult, { required: true }),
      /** What the service answered last, such as 200. */
      status: ph.Int(),
      /** Why it didn't arrive, for people. */
      reason: ph.String(),
      tries: ph.Int({ required: true }),
      channelId: ph.String(),
      messageId: ph.String(),
      authorName: ph.String(),
      /** `message` or `test`. */
      event: ph.String({ required: true }),
      /** While its program has it and hasn't said so yet. */
      lentUntil: ph.String(),
      acknowledgedAt: ph.String(),
    },
  },
);

export const PowerChatOutgoingEvent = ph.object("PowerChatOutgoingEvent", {
  description:
    "Something that a service got without being asked to do anything, such as a message in a channel where it reads along. Never what was in it, or who wrote it.",
  fields: {
    id: ph.String({ required: true }),
    /** `channel_message` or `trigger`; there may be others one day. */
    event: ph.String({ required: true }),
    at: ph.String({ required: true }),
    /** It is tried once: WAITING hasn't been yet, or is being so now. */
    result: ph.ref(PowerChatOutgoingResult, { required: true }),
    status: ph.Int(),
    /** Why it didn't arrive, for people. */
    reason: ph.String(),
    channelId: ph.String({ required: true }),
    /** Null for a `trigger`, which can have several. */
    messageId: ph.String(),
    acknowledgedAt: ph.String(),
  },
});

export const PowerChatOutgoingSettings = ph.object(
  "PowerChatOutgoingSettings",
  {
    description: "A chat's outgoing webhooks, and what this server allows.",
    fields: {
      webhooks: ph.list(ph.ref(PowerChatOutgoingWebhook, { required: true }), {
        required: true,
      }),
      available: ph.Boolean({ required: true }),
      whyNot: ph.String(),
      /** Whether it knows who is writing; without that, only EVERYONE works. */
      provesPeople: ph.Boolean({ required: true }),
      /** Whether PUBLIC_URL is set; without it no service can answer. */
      hasPublicAddress: ph.Boolean({ required: true }),
      /** Whether keys, scopes and PULL can be set: only where people sign in. */
      keysAvailable: ph.Boolean({ required: true }),
      /** What programs put before `/me` and the others; null without PUBLIC_URL. */
      callsAt: ph.String(),
    },
  },
);

export const PowerChatOutgoingHere = ph.object("PowerChatOutgoingHere", {
  description: "Which service listens in a channel, for everyone who sees it.",
  fields: {
    id: ph.String({ required: true }),
    name: ph.String({ required: true }),
    color: ph.String(),
    picture: ph.String(),
    word: ph.String({ required: true }),
    /** What it is for, in a line; null where nobody has said. */
    purpose: ph.String(),
    /** Empty for PULL. */
    host: ph.String({ required: true }),
    via: ph.ref(PowerChatOutgoingVia, { required: true }),
    who: ph.ref(PowerChatOutgoingWho, { required: true }),
    /** Whether the caller's messages go out. */
    mayUse: ph.Boolean({ required: true }),
    ownerName: ph.String({ required: true }),
    /** Whether it gets all that people write there. */
    readsAlong: ph.Boolean({ required: true }),
    /** Whether it gets what arrives at its own address and appears there. */
    passesOn: ph.Boolean({ required: true }),
  },
});

export const PowerChatOutgoingInput = ph.input("PowerChatOutgoingInput", {
  description:
    "What is set for an outgoing webhook. What is left out stays as it is.",
  fields: {
    name: ph.String(),
    /** 2 to 24 letters from a to z, digits or -, without the @. */
    word: ph.String(),
    /** What it is for, in a line. An empty one takes it away. */
    purpose: ph.String(),
    color: ph.String(),
    /** A PNG, JPEG or WebP of at most 48 KB, as a data URL. */
    picture: ph.String(),
    channelIds: ph.list(ph.String({ required: true })),
    /**
     * With `channelIds`: those of them that the owner saw to be private. The
     * others stay closed to its program if they are. Left out: all of them.
     */
    privateIds: ph.list(ph.String({ required: true })),
    address: ph.String(),
    /** An empty one takes it away. */
    secret: ph.String(),
    who: ph.ref(PowerChatOutgoingWho),
    people: ph.list(ph.String({ required: true })),
    answers: ph.Boolean(),
    paused: ph.Boolean(),
    /**
     * PULL takes no address and forgets the one there was; PUSH after PULL
     * needs one. What waits ends, and the chat is told.
     */
    via: ph.ref(PowerChatOutgoingVia),
    /** All that it is allowed: `messages:write`, `messages:mention`. */
    scopes: ph.list(ph.String({ required: true })),
  },
});

export const PowerChatBotProvider = ph.enum("PowerChatBotProvider", {
  description:
    "Whose AI a bot thinks with, at a fixed address. CHATGPT and LOCAL are lent by its owner's own computer: their ChatGPT plan, or a model that runs there.",
  values: PROVIDERS,
});

export const PowerChatBotListening = ph.enum("PowerChatBotListening", {
  description:
    "MENTIONED answers whoever speaks to it there; READS only reads, and never writes or reacts there.",
  values: LISTENING,
});

export const PowerChatBotAskers = ph.enum("PowerChatBotAskers", {
  description:
    "Who may ask a bot: everyone, some people, or its owner alone. The owner always may.",
  values: ASKERS,
});

export const PowerChatBotDirectAskers = ph.enum("PowerChatBotDirectAskers", {
  description:
    "Who may write to a bot directly: nobody, its owner alone, its owner and some people, or everyone who may ask it in one of its channels.",
  values: DIRECT_ASKERS,
});

export const PowerChatBotStanding = ph.enum("PowerChatBotStanding", {
  description:
    "Only one that is ON answers. OWNER_GONE: whoever is responsible for it is no longer an administrator. LIMIT_REACHED: its money for the day or the month is used up. COMPUTER_OFF: the computer that it thinks on is off. On a computer, KEY_REFUSED says that its AI isn't ready there, and NO_CREDIT that the plan is used up.",
  values: STANDINGS,
});

export const PowerChatBotResult = ph.enum("PowerChatBotResult", {
  description:
    "What became of a question. SILENT: the bot found that there is nothing to say. REFUSED: it wasn't asked at all, for the reason given.",
  values: RUN_RESULTS,
});

export const PowerChatBotWorkState = ph.enum("PowerChatBotWorkState", {
  description:
    "WAITING for its turn, THINKING, WORKING with one of its tools, or DONE.",
  values: WORK_STATES,
});

export const PowerChatBotComputer = ph.object("PowerChatBotComputer", {
  description:
    "The computer that a bot thinks on, for all administrators. What is null for others is for its owner alone.",
  fields: {
    id: ph.String({ required: true }),
    name: ph.String({ required: true }),
    ownerName: ph.String({ required: true }),
    isOn: ph.Boolean({ required: true }),
    isMine: ph.Boolean({ required: true }),
    offerId: ph.String(),
    /** Such as "ChatGPT Plus" or "Ollama". */
    title: ph.String(),
    ready: ph.Boolean(),
    /** Why it isn't, for people. */
    problem: ph.String(),
  },
});

export const PowerChatComputerOffer = ph.object("PowerChatComputerOffer", {
  fields: {
    id: ph.String({ required: true }),
    kind: ph.ref(PowerChatBotProvider, { required: true }),
    title: ph.String({ required: true }),
    ready: ph.Boolean({ required: true }),
    problem: ph.String(),
    /** How many. */
    models: ph.Int({ required: true }),
  },
});

export const PowerChatComputer = ph.object("PowerChatComputer", {
  description:
    "A computer of the caller's that is linked with a chat, or waits for their yes. It works for the bots they run there and nobody else's.",
  fields: {
    id: ph.String({ required: true }),
    name: ph.String({ required: true }),
    system: ph.String({ required: true }),
    /** Of the program on it. */
    version: ph.String({ required: true }),
    linkedAt: ph.String(),
    lastSeenAt: ph.String(),
    isOn: ph.Boolean({ required: true }),
    /** Its person said yes there: powerChatAllowComputer is what is missing. */
    isWaiting: ph.Boolean({ required: true }),
    /** Known while it is on. */
    offers: ph.list(ph.ref(PowerChatComputerOffer, { required: true }), {
      required: true,
    }),
    /** The names of the bots that think on it. */
    bots: ph.list(ph.String({ required: true }), { required: true }),
  },
});

export const PowerChatComputerCode = ph.object("PowerChatComputerCode", {
  description: "Links one computer, once.",
  fields: {
    code: ph.String({ required: true }),
    until: ph.String({ required: true }),
  },
});

export const PowerChatBotAi = ph.object("PowerChatBotAi", {
  description: "What a bot thinks with. The key itself is never given out.",
  fields: {
    provider: ph.ref(PowerChatBotProvider, { required: true }),
    /** Its beginning and its end; empty with a computer. */
    keyHint: ph.String({ required: true }),
    keySetByName: ph.String(),
    keySetAt: ph.String(),
    keyExpiresAt: ph.String(),
    /** What the key itself may spend, as its company says. */
    keyLimitUsd: ph.Float(),
    /** Where the key can be changed or deleted. */
    keyPage: ph.String(),
    /** Null with a key. */
    computer: ph.ref(PowerChatBotComputer),
  },
});

export const PowerChatBotChannel = ph.object("PowerChatBotChannel", {
  fields: {
    channelId: ph.String({ required: true }),
    listening: ph.ref(PowerChatBotListening, { required: true }),
    /** It reads nothing from before; null for everything. */
    since: ph.String(),
    /** Someone there told it to be quiet: it doesn't answer. */
    quiet: ph.Boolean({ required: true }),
  },
});

export const PowerChatBot = ph.object("PowerChatBot", {
  description: "A bot with its settings. For the chat's administrators.",
  fields: {
    id: ph.String({ required: true }),
    /** Its id among the members and as an author: `bot:<id>`. */
    memberId: ph.String({ required: true }),
    name: ph.String({ required: true }),
    color: ph.String(),
    /** A small picture, as a data URL. */
    picture: ph.String(),
    purpose: ph.String({ required: true }),
    instructions: ph.String({ required: true }),
    examples: ph.list(ph.String({ required: true }), { required: true }),
    /** The administrator it works for. */
    owner: ph.String({ required: true }),
    ownerName: ph.String({ required: true }),
    standing: ph.ref(PowerChatBotStanding, { required: true }),
    createdAt: ph.String({ required: true }),
    /** When it was last asked. */
    lastAt: ph.String(),
    /** Null without a key and without a computer. */
    ai: ph.ref(PowerChatBotAi),
    /** Null until one is chosen. */
    model: ph.String(),
    modelName: ph.String(),
    /** Only services that keep nothing and train on nothing. */
    strictPrivacy: ph.Boolean({ required: true }),
    makesPictures: ph.Boolean({ required: true }),
    /** Where it reads, as far as those channels are open to it. */
    channels: ph.list(ph.ref(PowerChatBotChannel, { required: true }), {
      required: true,
    }),
    /** The other apps that it reads now, by name. */
    apps: ph.list(ph.String({ required: true }), { required: true }),
    askers: ph.ref(PowerChatBotAskers, { required: true }),
    askerIds: ph.list(ph.String({ required: true }), { required: true }),
    directAskers: ph.ref(PowerChatBotDirectAskers, { required: true }),
    directAskerIds: ph.list(ph.String({ required: true }), { required: true }),
    monthlyLimitUsd: ph.Float({ required: true }),
    dailyLimitUsd: ph.Float({ required: true }),
    /** Of each person, a day. */
    questionsPerPerson: ph.Int({ required: true }),
    /** What one longer task may cost. */
    taskLimitUsd: ph.Float({ required: true }),
    /** How long one may work, without the time that it waits for people. */
    taskMinutes: ph.Int({ required: true }),
    spentMonthUsd: ph.Float({ required: true }),
    spentTodayUsd: ph.Float({ required: true }),
    questionsToday: ph.Int({ required: true }),
  },
});

export const PowerChatBotAppKind = ph.enum("PowerChatBotAppKind", {
  description:
    "How a bot reads another app: a knowledge vault by its search, all others record by record.",
  values: APP_KINDS,
});

export const PowerChatBotAppType = ph.object("PowerChatBotAppType", {
  description: "A kind of document in another app.",
  fields: {
    type: ph.String({ required: true }),
    /** Such as "Leads". */
    name: ph.String({ required: true }),
    count: ph.Int({ required: true }),
    /** Whether the bot reads them, or would to begin with. */
    on: ph.Boolean({ required: true }),
    /** A plain sentence to read before it is ticked. */
    note: ph.String(),
  },
});

export const PowerChatBotAppClosed = ph.object("PowerChatBotAppClosed", {
  description:
    "A channel where a bot answers but can't use an app, because not everybody there can open it.",
  fields: {
    channelId: ph.String({ required: true }),
    /** Who can't open it, at most 20 of them. */
    people: ph.list(ph.String({ required: true }), { required: true }),
    more: ph.Int({ required: true }),
  },
});

export const PowerChatBotChangeMode = ph.enum("PowerChatBotChangeMode", {
  description:
    "OFF: never. ASK: once somebody who may do it themselves says yes on the card. DIRECT: at once, if whoever asks may do it themselves and wrote all of it in the question; else as ASK.",
  values: CHANGE_MODES,
});

const appChange = () => ({
  /** What the app calls it. */
  name: ph.String({ required: true }),
  mode: ph.ref(PowerChatBotChangeMode, { required: true }),
});
export const PowerChatBotAppChange = ph.object("PowerChatBotAppChange", {
  description: "A kind of change that an app lets bots propose.",
  fields: {
    ...appChange(),
    /** Such as "Add a source". */
    label: ph.String({ required: true }),
    about: ph.String({ required: true }),
    /** Much depends on it, or it can't be undone: never DIRECT. */
    careful: ph.Boolean({ required: true }),
  },
});
export const PowerChatBotAppChangeInput = ph.input(
  "PowerChatBotAppChangeInput",
  {
    description: "Whether a bot may propose a kind of change.",
    fields: appChange(),
  },
);

export const PowerChatBotApp = ph.object("PowerChatBotApp", {
  description: "Another app on this Switchboard that a bot reads.",
  fields: {
    driveId: ph.String({ required: true }),
    /** The drive's name. */
    name: ph.String({ required: true }),
    /** Such as "Power BD". */
    appName: ph.String({ required: true }),
    kind: ph.ref(PowerChatBotAppKind, { required: true }),
    /** Whether the bot's owner can read it now. Without that, the bot can't. */
    open: ph.Boolean({ required: true }),
    /** Whether its drive isn't there any more; null when that couldn't be looked up. */
    gone: ph.Boolean(),
    /** Of a vault, only what has one of these; null for everything. Empty where the caller can't open it. */
    topics: ph.list(ph.String({ required: true })),
    types: ph.list(ph.ref(PowerChatBotAppType, { required: true }), {
      required: true,
    }),
    /** Whether Power Chat knows which of its fields are private. */
    known: ph.Boolean({ required: true }),
    closedIn: ph.list(ph.ref(PowerChatBotAppClosed, { required: true }), {
      required: true,
    }),
    /** What the app lets bots change. Empty where only some topics are read, and where the caller can't open it. */
    changes: ph.list(ph.ref(PowerChatBotAppChange, { required: true }), {
      required: true,
    }),
    /** Whether `changes` is left out, as the caller can't open what the bot's owner can. */
    changesHidden: ph.Boolean(),
    addedAt: ph.String({ required: true }),
    addedByName: ph.String({ required: true }),
  },
});

export const PowerChatBotAppTopic = ph.object("PowerChatBotAppTopic", {
  description: "A topic of a knowledge vault, with how many notes have it.",
  fields: {
    name: ph.String({ required: true }),
    count: ph.Int({ required: true }),
  },
});

export const PowerChatBotAppChoice = ph.object("PowerChatBotAppChoice", {
  description:
    "An app that a bot can be let into: both its owner and the caller can open it.",
  fields: {
    driveId: ph.String({ required: true }),
    name: ph.String({ required: true }),
    appName: ph.String({ required: true }),
    kind: ph.ref(PowerChatBotAppKind, { required: true }),
    known: ph.Boolean({ required: true }),
    /** Such as "38 notes, 5 maps". */
    about: ph.String({ required: true }),
    topics: ph.list(ph.ref(PowerChatBotAppTopic, { required: true }), {
      required: true,
    }),
    types: ph.list(ph.ref(PowerChatBotAppType, { required: true }), {
      required: true,
    }),
  },
});

export const PowerChatBotModel = ph.object("PowerChatBotModel", {
  description: "A model that a bot can think with.",
  fields: {
    id: ph.String({ required: true }),
    name: ph.String({ required: true }),
    company: ph.String({ required: true }),
    /** Whether it can be had from someone who keeps nothing, as strictPrivacy asks; null when that isn't known. */
    keepsNothing: ph.Boolean(),
    readsPictures: ph.Boolean({ required: true }),
    readsPdfs: ph.Boolean({ required: true }),
    /** One that doesn't can't look anything up: it only knows what is written around the question. */
    usesTools: ph.Boolean({ required: true }),
    contextTokens: ph.Int(),
    /** For a million tokens. */
    inUsd: ph.Float(),
    outUsd: ph.Float(),
    /** About what one answer costs. */
    perAnswerUsd: ph.Float(),
    /** CHEAP, GOOD or BEST for the few worth pointing out. */
    suggested: ph.String(),
    free: ph.Boolean({ required: true }),
  },
});

export const PowerChatBotRun = ph.object("PowerChatBotRun", {
  description:
    "A question to a bot and what became of it. Never what was said.",
  fields: {
    id: ph.String({ required: true }),
    at: ph.String({ required: true }),
    askerId: ph.String({ required: true }),
    askerName: ph.String({ required: true }),
    /** Null for a direct message. */
    channelId: ph.String(),
    result: ph.ref(PowerChatBotResult, { required: true }),
    /** A plain sentence. */
    reason: ph.String(),
    steps: ph.Int({ required: true }),
    /** How many messages it read. */
    read: ph.Int({ required: true }),
    /** How many documents of other apps it found or read. */
    documents: ph.Int({ required: true }),
    /** The names of the apps that it asked. */
    apps: ph.list(ph.String({ required: true }), { required: true }),
    files: ph.Int({ required: true }),
    costUsd: ph.Float({ required: true }),
    seconds: ph.Int({ required: true }),
    model: ph.String(),
    /** Its answer. */
    messageId: ph.String(),
    /** Whether it became a longer task, with a card. */
    task: ph.Boolean({ required: true }),
    /** Whether a webhook started it, and nobody asked. */
    byWebhook: ph.Boolean({ required: true }),
  },
});

export const PowerChatBotTrialFile = ph.object("PowerChatBotTrialFile", {
  fields: {
    fileName: ph.String({ required: true }),
    mimeType: ph.String({ required: true }),
    dataUrl: ph.String({ required: true }),
  },
});

export const PowerChatBotTrial = ph.object("PowerChatBotTrial", {
  description: "What a bot would have answered. Nothing of it is in the chat.",
  fields: {
    text: ph.String(),
    reaction: ph.String(),
    files: ph.list(ph.ref(PowerChatBotTrialFile, { required: true }), {
      required: true,
    }),
    /** Why it would say nothing. */
    silent: ph.String(),
    /** Why it couldn't answer, for people. */
    failed: ph.String(),
    read: ph.Int({ required: true }),
    /** How many documents of other apps it found or read. */
    documents: ph.Int({ required: true }),
    costUsd: ph.Float({ required: true }),
    seconds: ph.Int({ required: true }),
  },
});

export const PowerChatBotFace = ph.object("PowerChatBotFace", {
  description: "What every member may know of a bot.",
  fields: {
    /** Its id among the members: `bot:` and more. */
    id: ph.String({ required: true }),
    name: ph.String({ required: true }),
    color: ph.String(),
    picture: ph.String(),
    purpose: ph.String({ required: true }),
    examples: ph.list(ph.String({ required: true }), { required: true }),
    owner: ph.String({ required: true }),
    ownerName: ph.String({ required: true }),
    /** Whether it answers at all just now. */
    awake: ph.Boolean({ required: true }),
    /** Why not, for people. */
    awayWhy: ph.String(),
    /** Whether the viewer may ask it in its channels. */
    mayAsk: ph.Boolean({ required: true }),
    /** Whether they may write to it directly. */
    directMessages: ph.Boolean({ required: true }),
    /** The channels it reads, but only those that the viewer sees. */
    channelIds: ph.list(ph.String({ required: true }), { required: true }),
    /** Those of them where it doesn't answer. */
    quietChannelIds: ph.list(ph.String({ required: true }), {
      required: true,
    }),
    /** The other apps that it reads now, by name. */
    apps: ph.list(ph.String({ required: true }), { required: true }),
    /** Such as "Anthropic, through OpenRouter". */
    textsGoTo: ph.String(),
    /** The model that answers, such as "Claude Haiku 5.5". */
    modelName: ph.String(),
    /** Whether it thinks on somebody's own computer. */
    onComputer: ph.Boolean({ required: true }),
  },
});

export const PowerChatBotKind = ph.enum("PowerChatBotKind", {
  description:
    "Who answers for a bot: an AI, or somebody's own service, to which an outgoing webhook takes its messages.",
  values: ["AI", "SERVICE"],
});

export const PowerChatListedBot = ph.object("PowerChatListedBot", {
  description:
    "A bot as the caller may know it, whoever answers for it. What only one kind has is empty for the other.",
  fields: {
    kind: ph.ref(PowerChatBotKind, { required: true }),
    /** As messages name their author: `bot:` or `webhook:`, and more. */
    id: ph.String({ required: true }),
    name: ph.String({ required: true }),
    color: ph.String(),
    /** A data URL. */
    picture: ph.String(),
    /** What calls it, without the @. */
    handle: ph.String({ required: true }),
    /** Empty where nobody has said. */
    purpose: ph.String({ required: true }),
    owner: ph.String({ required: true }),
    ownerName: ph.String({ required: true }),
    awake: ph.Boolean({ required: true }),
    /** Why not, for people. */
    awayWhy: ph.String(),
    /** Whether the caller may ask it in one of these channels. */
    mayAsk: ph.Boolean({ required: true }),
    /** Where it listens, but only the channels that the caller sees. */
    channelIds: ph.list(ph.String({ required: true }), { required: true }),
    /**
     * Such as "Anthropic, through OpenRouter", or the host of a service. A
     * host is only for those who see one of its channels.
     */
    textsGoTo: ph.String(),
    /** Its texts go to a program of its owner, which asks for them. */
    isPulled: ph.Boolean({ required: true }),
    /** Only for SERVICE: whom it takes messages of. */
    who: ph.ref(PowerChatOutgoingWho),
    quietChannelIds: ph.list(ph.String({ required: true }), {
      required: true,
    }),
    /** Only for SERVICE: closed until its owner allows them again. */
    turnedPrivateIds: ph.list(ph.String({ required: true }), {
      required: true,
    }),
    /** Only for SERVICE: those where it gets all that people write now. */
    readsAlongIn: ph.list(ph.String({ required: true }), { required: true }),
    /**
     * Only for SERVICE: where what others send to its own address appears as
     * its message.
     */
    arrivesIn: ph.list(ph.String({ required: true }), { required: true }),
    /** Those of them from which it also goes to its service. */
    passesOnIn: ph.list(ph.String({ required: true }), { required: true }),
    /** This and the rest: only for AI, as in PowerChatBotFace. */
    examples: ph.list(ph.String({ required: true }), { required: true }),
    directMessages: ph.Boolean({ required: true }),
    apps: ph.list(ph.String({ required: true }), { required: true }),
    modelName: ph.String(),
    onComputer: ph.Boolean({ required: true }),
  },
});

export const PowerChatBotDirectory = ph.object("PowerChatBotDirectory", {
  fields: {
    bots: ph.list(ph.ref(PowerChatListedBot, { required: true }), {
      required: true,
    }),
    /** The kinds that couldn't be read just now, and so are missing. */
    unread: ph.list(ph.ref(PowerChatBotKind, { required: true }), {
      required: true,
    }),
  },
});

export const PowerChatBotWork = ph.object("PowerChatBotWork", {
  description: "A question that a bot is busy with. Nothing of it is stored.",
  fields: {
    runId: ph.String({ required: true }),
    /** Its id among the members: `bot:` and more. */
    botId: ph.String({ required: true }),
    /** For a direct message, the conversation. */
    serverId: ph.String({ required: true }),
    channelId: ph.String({ required: true }),
    questionId: ph.String({ required: true }),
    askerId: ph.String({ required: true }),
    state: ph.ref(PowerChatBotWorkState, { required: true }),
    /** Such as "reads older messages". */
    text: ph.String(),
    startedAt: ph.String({ required: true }),
  },
});

export const PowerChatBotJobKind = ph.enum("PowerChatBotJobKind", {
  description: "WEEKLY with all seven days is every day.",
  values: WHEN_KINDS,
});
export const PowerChatBotJobDay = ph.enum("PowerChatBotJobDay", {
  values: DAYS,
});
export const PowerChatBotJobState = ph.enum("PowerChatBotJobState", {
  description:
    "PROPOSED waits for somebody to set it up, and DONE has nothing more to do.",
  values: JOB_STATES,
});

const jobWhen = () => ({
  kind: ph.ref(PowerChatBotJobKind, { required: true }),
  /** Of ONCE: "2026-12-31". */
  date: ph.String(),
  /** Of WEEKLY. */
  days: ph.list(ph.ref(PowerChatBotJobDay, { required: true })),
  /** Of MONTHLY: 1 to 28, or 31 for the last day of each month. */
  dayOfMonth: ph.Int(),
  /** "16:00", on the clocks of the zone, whatever they do in spring. */
  time: ph.String({ required: true }),
  /** "Europe/Berlin" */
  zone: ph.String({ required: true }),
});
export const PowerChatBotJobWhen = ph.object("PowerChatBotJobWhen", {
  description: "When a standing job is due, as people say it.",
  fields: jobWhen(),
});
export const PowerChatBotJobWhenInput = ph.input("PowerChatBotJobWhenInput", {
  description: "When a standing job is due, as people say it.",
  fields: jobWhen(),
});

export const PowerChatBotJob = ph.object("PowerChatBotJob", {
  description:
    "What a bot does by itself, at a time that somebody set. Everybody sees it who sees its channel.",
  fields: {
    id: ph.String({ required: true }),
    /** Its id among the members: `bot:` and more. */
    botId: ph.String({ required: true }),
    /** For a direct message, the conversation. */
    serverId: ph.String({ required: true }),
    channelId: ph.String({ required: true }),
    title: ph.String({ required: true }),
    task: ph.String({ required: true }),
    /** While it is only proposed, on the clocks of the zone asked for. */
    when: ph.ref(PowerChatBotJobWhen, { required: true }),
    /** Such as "Every Friday at 16:00", without the place. */
    inWords: ph.String({ required: true }),
    /** Null when it won't run, as things are. */
    nextAt: ph.String(),
    lastAt: ph.String(),
    lastResult: ph.ref(PowerChatBotResult),
    /** Why nothing came of it last time, where nothing did. */
    lastWhy: ph.String(),
    /** The last message that it wrote. */
    lastMessageId: ph.String(),
    state: ph.ref(PowerChatBotJobState, { required: true }),
    /** Why it is paused or came to nothing, as a sentence. */
    pausedWhy: ph.String(),
    /** Whether it is at it right now. */
    running: ph.Boolean({ required: true }),
    /** Whom it acts for: it reaches no further than they do. */
    madeBy: ph.String({ required: true }),
    madeByName: ph.String({ required: true }),
    madeAt: ph.String({ required: true }),
    /** Whether the viewer can set it up, pause it and delete it. */
    mayChange: ph.Boolean({ required: true }),
  },
});

export const PowerChatBotTriggerState = ph.enum("PowerChatBotTriggerState", {
  description:
    "PAUSED also when nothing would come of it, as things are: `pausedWhy` says why.",
  values: ["ON", "PAUSED"],
});

export const PowerChatBotTrigger = ph.object("PowerChatBotTrigger", {
  description:
    "What a bot does whenever an incoming webhook writes. Only administrators see it.",
  fields: {
    id: ph.String({ required: true }),
    /** Its id among the members: `bot:` and more. */
    botId: ph.String({ required: true }),
    serverId: ph.String({ required: true }),
    webhookId: ph.String({ required: true }),
    /** Null once the webhook is deleted. */
    webhookName: ph.String(),
    /** Where the webhook wrote when somebody last said yes to it. */
    channelId: ph.String({ required: true }),
    /** Where it writes now, if that is another channel. */
    movesTo: ph.String(),
    title: ph.String({ required: true }),
    task: ph.String({ required: true }),
    dailyLimitUsd: ph.Float({ required: true }),
    spentTodayUsd: ph.Float({ required: true }),
    runsAnHour: ph.Int({ required: true }),
    state: ph.ref(PowerChatBotTriggerState, { required: true }),
    /** Why it stands still, as a sentence. */
    pausedWhy: ph.String(),
    /** Whether it is at it right now. */
    running: ph.Boolean({ required: true }),
    lastAt: ph.String(),
    lastResult: ph.ref(PowerChatBotResult),
    /** Why nothing came of it last time, where nothing did. */
    lastWhy: ph.String(),
    lastMessageId: ph.String(),
    /** The administrator that it acts for. */
    madeBy: ph.String({ required: true }),
    madeByName: ph.String({ required: true }),
    madeAt: ph.String({ required: true }),
  },
});

export const PowerChatBotChangeState = ph.enum("PowerChatBotChangeState", {
  description:
    "PROPOSED waits for somebody's yes. RUNNING, DONE and FAILED say how it went after one, and UNKNOWN that it was interrupted. DECLINED and EXPIRED never happened.",
  values: CHANGE_STATES,
});

export const PowerChatBotChangeLine = ph.object("PowerChatBotChangeLine", {
  description: "One thing that a change does.",
  fields: {
    label: ph.String({ required: true }),
    before: ph.String(),
    after: ph.String({ required: true }),
  },
});

export const PowerChatBotDocument = ph.object("PowerChatBotDocument", {
  description: "A document of another app.",
  fields: {
    id: ph.String({ required: true }),
    title: ph.String({ required: true }),
    driveId: ph.String({ required: true }),
    /**
     * Its document type. Empty for a page of the app, such as a call: `id` is
     * then what follows the address of its drive, `?…` or `#…`.
     */
    kind: ph.String({ required: true }),
  },
});

export const PowerChatBotChange = ph.object("PowerChatBotChange", {
  description:
    "What a bot would change in another app, or has changed. Everybody sees it who sees its channel; `lines`, `result` and `documents` are empty for whoever can't open the app.",
  fields: {
    id: ph.String({ required: true }),
    /** Its id among the members: `bot:` and more. */
    botId: ph.String({ required: true }),
    /** For a direct message, the conversation. */
    serverId: ph.String({ required: true }),
    channelId: ph.String({ required: true }),
    /** The message with its card. */
    messageId: ph.String({ required: true }),
    askerId: ph.String({ required: true }),
    askerName: ph.String({ required: true }),
    driveId: ph.String({ required: true }),
    /** The drive's name. */
    appName: ph.String({ required: true }),
    /** What kind of change: "Add a source". */
    label: ph.String({ required: true }),
    title: ph.String({ required: true }),
    lines: ph.list(ph.ref(PowerChatBotChangeLine, { required: true }), {
      required: true,
    }),
    careful: ph.Boolean({ required: true }),
    needsSignature: ph.Boolean({ required: true }),
    state: ph.ref(PowerChatBotChangeState, { required: true }),
    at: ph.String({ required: true }),
    /** Until when somebody can decide; null once that is over. */
    endsAt: ph.String(),
    /** Whether the viewer can say yes or no to it, as the app's rights are now. */
    mayDecide: ph.Boolean({ required: true }),
    /** Why they can't, as a sentence. */
    whyNot: ph.String(),
    decidedBy: ph.String(),
    decidedByName: ph.String(),
    decidedAt: ph.String(),
    /** What came of it, or why nothing did, as a sentence. */
    result: ph.String(),
    /** What it made or changed. */
    documents: ph.list(ph.ref(PowerChatBotDocument, { required: true }), {
      required: true,
    }),
  },
});

export const PowerChatBotTaskState = ph.enum("PowerChatBotTaskState", {
  description:
    "WAITING for a free place, WORKING, ASKING a person, or how it ended.",
  values: TASK_STATES,
});

export const PowerChatBotStepState = ph.enum("PowerChatBotStepState", {
  values: STEP_STATES,
});

export const PowerChatBotEntryKind = ph.enum("PowerChatBotEntryKind", {
  description:
    "What is in a task's room: a NOTE of the bot, what it ASKED and who ANSWERED, what people ADDED, a FILE that it made, and how it ENDED.",
  values: ENTRY_KINDS,
});

export const PowerChatBotStep = ph.object("PowerChatBotStep", {
  fields: {
    text: ph.String({ required: true }),
    state: ph.ref(PowerChatBotStepState, { required: true }),
  },
});

export const PowerChatBotAsk = ph.object("PowerChatBotAsk", {
  description: "What a task asks a person, and waits for.",
  fields: {
    id: ph.String({ required: true }),
    question: ph.String({ required: true }),
    options: ph.list(ph.String({ required: true }), { required: true }),
    /** Whether everybody may answer who may ask the bot and write there. */
    anyone: ph.Boolean({ required: true }),
    at: ph.String({ required: true }),
  },
});

export const PowerChatBotTask = ph.object("PowerChatBotTask", {
  description: "A question to a bot that became longer work, as its card.",
  fields: {
    /** The same as the run's. */
    id: ph.String({ required: true }),
    /** Its id among the members: `bot:` and more. */
    botId: ph.String({ required: true }),
    /** The chat, or the conversation. */
    serverId: ph.String({ required: true }),
    channelId: ph.String({ required: true }),
    /** The card. */
    messageId: ph.String({ required: true }),
    /** Null for a standing job. */
    questionId: ph.String(),
    jobId: ph.String(),
    askerId: ph.String({ required: true }),
    askerName: ph.String({ required: true }),
    title: ph.String({ required: true }),
    state: ph.ref(PowerChatBotTaskState, { required: true }),
    steps: ph.list(ph.ref(PowerChatBotStep, { required: true }), {
      required: true,
    }),
    /** Such as "reads older messages"; null while it doesn't work. */
    doing: ph.String(),
    startedAt: ph.String({ required: true }),
    /** Up to `updatedAt`. */
    workedSeconds: ph.Int({ required: true }),
    updatedAt: ph.String({ required: true }),
    endedAt: ph.String(),
    /** A plain sentence for STOPPED and FAILED. */
    endedWhy: ph.String(),
    files: ph.Int({ required: true }),
    costUsd: ph.Float({ required: true }),
    /** The message with the result. */
    resultId: ph.String(),
    /** Only while it is ASKING. */
    ask: ph.ref(PowerChatBotAsk),
    /** Grows with whatever changes in the room; not with `doing` and the cost. */
    revision: ph.Int({ required: true }),
  },
});

export const PowerChatBotEntry = ph.object("PowerChatBotEntry", {
  fields: {
    id: ph.String({ required: true }),
    at: ph.String({ required: true }),
    kind: ph.ref(PowerChatBotEntryKind, { required: true }),
    authorId: ph.String({ required: true }),
    authorName: ph.String({ required: true }),
    /** Markdown for a NOTE; a FILE's name; plain words for the others. */
    text: ph.String({ required: true }),
    /** Of what it ASKED. */
    options: ph.list(ph.String({ required: true })),
    /** Of what it ASKED, and of the answer to it. */
    askId: ph.String(),
    /** Under the card's id: `filesPath`/<messageId of the task>/<file id>. */
    file: ph.ref(PowerChatAttachment),
  },
});

export const PowerChatBotRoom = ph.object("PowerChatBotRoom", {
  description: "A task with all that is in its room, the oldest first.",
  fields: {
    task: ph.ref(PowerChatBotTask, { required: true }),
    entries: ph.list(ph.ref(PowerChatBotEntry, { required: true }), {
      required: true,
    }),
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

export const PowerChatChannelPicture = ph.object("PowerChatChannelPicture", {
  fields: {
    channelId: ph.String({ required: true }),
    picture: ph.String({ required: true }),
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
    /** What a BOT_WORK tells. */
    botWork: ph.ref(PowerChatBotWork),
    /** What a BOT_TASK tells. */
    botTask: ph.ref(PowerChatBotTask),
    /** What a BOT_CHANGE tells, as the viewer may see it. */
    botChange: ph.ref(PowerChatBotChange),
    at: ph.String({ required: true }),
  },
});

export const PowerChatChannelUnread = ph.object("PowerChatChannelUnread", {
  fields: {
    channelId: ph.String({ required: true }),
    /** Messages by others since the caller last read the channel. */
    unread: ph.Int({ required: true }),
    /** Of those, the ones that @mention the caller, @everyone or @here, or reply to them. */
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
