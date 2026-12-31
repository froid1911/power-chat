/**
 * The browser side of the power-chat-api subgraph: a typed GraphQL client and
 * the live event stream, over server-sent events.
 */
import { meetingLinkIn } from "./meeting-link.js";
import type { Meeting } from "./meetings.js";
import type { JobWhen } from "../../../subgraphs/power-chat-api/bots/when.js";
import type { ToSign } from "../../../subgraphs/power-chat-api/bots/assistants.js";
import {
  ambientRenownTokenProvider,
  useDefaultDrivesUrl,
  useSwitchboardUrl,
} from "@powerhousedao/reactor-browser";
import { useMemo } from "react";
import { type CallReach, REACH_AGAIN_MS } from "./call-reach.js";
import { loginWatch } from "./session.js";
import { type BanEffect, refusals } from "./bans.js";
import { ServicesApi } from "./services-api.js";
import { videoBlob } from "./playback.js";
import { keepStream } from "./stream.js";
import type { TestResult } from "./push-test.js";

export type Reaction = { emoji: string; count: number; userIds: string[] };
export type ReplyPreview = {
  id: string;
  authorId: string;
  authorName: string;
  authorColor: string | null;
  content: string;
  deleted: boolean;
  attachmentCount: number;
};
/** A file sent with a message. */
export type Attachment = {
  id: string;
  ref: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
};
/** What the Switchboard offers: message files, and GIF search. */
export type ChannelUnread = {
  channelId: string;
  unread: number;
  mentions: number;
  /** Shows its mentions only. */
  muted?: boolean;
};
export type Unread = {
  serverId: string;
  channels: ChannelUnread[];
  unread: number;
  mentions: number;
  /** What they want to be notified of here. */
  level?: PushLevel;
};

export type PushLevel = "ALL" | "MENTIONS" | "NOTHING";
/** What the signed-in person wants to be notified of in a server. */
export type PushSettings = {
  /** The key this browser subscribes with. */
  publicKey: string;
  level: PushLevel;
  /** Whether they chose the level; else it is the usual one. */
  chosen: boolean;
  /** A time, `forever`, or null when not muted. */
  mutedUntil: string | null;
  mutedChannels: Array<{ channelId: string; until: string }>;
};

export type ChatFeatures = {
  files: boolean;
  filesPath: string | null;
  /** Where a closing window says so. */
  leavePath: string | null;
  maxFileBytes: number;
  maxFiles: number;
  /** Extensions nobody may send here. */
  blockedFileTypes: string[];
  /** Whether files are scanned for viruses before anyone downloads them. */
  virusScan: boolean;
  gifs: boolean;
  /** Whether voice channels carry sound. */
  voice: boolean;
  /** Whether calls can be recorded and transcribed. */
  recording: boolean;
  recordingsPath: string | null;
  /** Days until a recording's sound is deleted. */
  recordingDays: number;
  /** Who turns the sound into text. */
  transcribedBy: string | null;
  /** Who sums up what goes to a knowledge vault; null without a summary. */
  summarizedBy: string | null;
  /** Whether it knows who is calling; an open one believes any id. */
  checksIdentity: boolean;
  /**
   * Whether services can write into a channel over a webhook. An older
   * Switchboard, which has none, doesn't say.
   */
  webhooks?: boolean;
  /** Whether bots can take part; an older Switchboard doesn't say. */
  bots?: boolean;
  /** Whether it can keep the keys of their AIs. */
  botKeys?: boolean;
  /** Whether they can read other apps; one from before that doesn't say. */
  botApps?: boolean;
  /** Whether bots can have standing jobs. */
  botJobs?: boolean;
  /** Whether longer work gets a card and a room; an older one doesn't say. */
  botTasks?: boolean;
  /** Whether bots can change something in other apps. */
  botChanges?: boolean;
  /** Whether messages can go to a service; an older one doesn't say. */
  outgoingWebhooks?: boolean;
  /** Whether bots can do something when a webhook writes. */
  botTriggers?: boolean;
};
/** How a webhook makes sure that a message comes from its service. */
export type WebhookSignature = "NONE" | "GITHUB" | "STRIPE" | "TOKEN" | "HMAC";
/** Whether it writes; only one that is ON does. */
export type WebhookStanding = "ON" | "PAUSED" | "MAKER_GONE" | "CHANNEL_GONE";
export type WebhookResult = "TAKEN" | "IGNORED" | "REFUSED" | "FAILED";
/** An address over which a service writes into one channel. */
export type Webhook = {
  id: string;
  name: string;
  color: string | null;
  /** A data URL. */
  picture: string | null;
  channelId: string;
  /** Whole, or a path on the Switchboard: see `ChatApi.webhookUrl`. */
  url: string;
  signature: WebhookSignature;
  /** Where a token or signature is read from; null for the usual one. */
  signatureHeader: string | null;
  /** The secret itself is never given out again. */
  hasSecret: boolean;
  /** Whether @names, @everyone and @here in its messages notify people. */
  mentions: boolean;
  standing: WebhookStanding;
  /** Who answers for it: it stops when they are no administrator any more. */
  madeBy: string;
  madeByName: string;
  createdAt: string;
  lastAt: string | null;
  lastResult: WebhookResult | null;
};
/** What someone sets; the rest is the server's. */
export type WebhookInput = Pick<
  Webhook,
  | "name"
  | "color"
  | "picture"
  | "channelId"
  | "signature"
  | "signatureHeader"
  | "mentions"
> & {
  /** Null keeps the one there is. */
  secret: string | null;
};
export type WebhookDelivery = {
  id: string;
  at: string;
  result: WebhookResult;
  /** Why not, for people; null when it was taken. */
  reason: string | null;
  /** "GitHub: push", "Text"; null when that can't be told. */
  kind: string | null;
  bytes: number;
  /** How many alike this one stands for. */
  count: number;
  messageId: string | null;
};
/** How a webhook looks beside its messages. */
export type WebhookFace = {
  /** As messages name their author: `webhook:` and its id. */
  id: string;
  name: string;
  color: string | null;
  picture: string | null;
};

/** A call in a conversation that rings or runs now. */
export type TalkCall = {
  id: string;
  conversationId: string;
  kind: "DIRECT" | "GROUP";
  /** What the conversation is called for the person looking. */
  title: string;
  callerId: string;
  callerName: string;
  callerColor: string | null;
  video: boolean;
  startedAt: string;
  /** Null until someone took it. */
  answeredAt: string | null;
  /** Whom it still rings for. */
  ringing: string[];
  /** Who is in it, or on the way in. */
  people: string[];
  /** Whom it reached, for those in it; absent from a server before 1.17. */
  reach?: CallReach[];
};
/** A direct conversation or a group; its id is its serverId and channelId. */
export type Talk = {
  id: string;
  kind: "DIRECT" | "GROUP";
  name: string | null;
  createdBy: string;
  createdAt: string;
  lastMessageAt: string | null;
  participants: Array<{
    userId: string;
    userName: string;
    avatarColor: string | null;
    online: boolean;
    /** Blocked by the person looking. */
    blocked: boolean;
    /** A ban keeps them out: they get nothing. A server from before 1.17.0 doesn't say. */
    banned?: boolean;
  }>;
  unread: number;
  muted: boolean;
};
export type Moderation = {
  bans: Array<{
    userId: string;
    userName: string;
    reason: string | null;
    bannedBy: string;
    bannedAt: string;
    // A server from before 1.17.0 says none of these.
    /** What they may still do with the drive, though banned. */
    driveAccess?: AccessLevel | null;
    /** Why they can read stored documents, whatever is done here. */
    driveStays?: "STAYS_OWNER" | "STAYS_SWITCHBOARD" | null;
    /** Whether they can open the chat's document though its drive is closed to them; null if that can't be told. */
    otherWay?: boolean | null;
    /** The access to the drive that lifting the ban gives back. */
    givesBack?: AccessLevel | null;
  }>;
  /** Whether people who aren't signed in may use the chat. */
  guests: boolean;
  /** False on an open Switchboard, which believes any id. */
  checksIdentity: boolean;
};
export type AccessLevel = "READ" | "WRITE" | "ADMIN";
/** Who may open the drive, from Switchboard's authorization tables. */
export type DriveAccess = {
  protected: boolean;
  owner: string | null;
  entries: Array<{
    userAddress: string;
    permission: AccessLevel;
    grantedBy: string;
    createdAt: string;
  }>;
};
/** A recorded call, or one that is being recorded. */
export type Recording = {
  id: string;
  title: string;
  state: "RECORDING" | "TRANSCRIBING" | "READY" | "INCOMPLETE";
  startedBy: string;
  startedAt: string;
  endedAt: string | null;
  /** Why the text is late or lacks something. */
  problem: string | null;
  /** Until when its sound is kept; null when it is gone. */
  audioUntil: string | null;
  /** Who agreed to be recorded. */
  people: Array<{ id: string; name: string }>;
  /** Whether one agreed oneself; null while one hasn't said. */
  agreed: boolean | null;
  /** Whether one may stop, delete and retry it. */
  mine: boolean;
  /** Null while nothing goes to a knowledge vault. */
  vault: RecordingVault | null;
};
export type RecordingVault = {
  state:
    | "NOT_TOLD"
    | "TOLD"
    | "HAND"
    | "COMING"
    | "LATE"
    | "SENT"
    | "EMPTY"
    | "OFF";
  driveId: string;
  driveName: string;
  /** The document it is there, once it is. */
  sourceId: string | null;
};
/** Where a server's meetings go. */
export type MeetingVault = {
  driveId: string | null;
  driveName: string | null;
  setBy: string | null;
  /** Whether who chose it still may. */
  allowed: boolean;
  /** Whether their workflow has been at work in the last minutes. */
  runs: boolean;
  workflowId: string | null;
  /** One's own, from an earlier time. */
  ownWorkflowId: string | null;
  choices: Array<{ id: string; name: string }>;
};
export type Recordings = { canRecord: boolean; items: Recording[] };
export type MeetingLine = {
  id: string;
  speakerId: string;
  speakerName: string;
  startMs: number;
  endMs: number;
  text: string;
};
export type VoicePass = { url: string; token: string; canTalk: boolean };
export type Gif = {
  id: string;
  title: string;
  url: string;
  previewUrl: string;
  width: number;
  height: number;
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
  attachments: Attachment[];
  /** Client only: posted here, not confirmed yet. */
  pending?: boolean;
  failed?: boolean;
  /** Not sent so far, and tried again by itself; see outbox.ts. */
  waiting?: boolean;
  /** The last of many at once, which go out little by little. */
  held?: boolean;
  /** Why the server refused it. */
  reason?: string;
};
/** A message that someone pinned in its channel or conversation. */
export type Pin = {
  messageId: string;
  pinnedById: string;
  pinnedByName: string;
  pinnedAt: string;
  /** Null until the messages were asked for. */
  message: ChatMessage | null;
};
/** What a link in a message leads to: a page, or a message in the chat. */
export type LinkPreview = {
  link: string;
  site: string | null;
  author: string | null;
  title: string | null;
  text: string | null;
  /** When it was published. */
  at: string | null;
  picture: {
    path: string;
    width: number;
    height: number;
    large: boolean;
  } | null;
  /** What plays its video; X shows a post's photos with it, too. */
  player: {
    kind: "X" | "YOUTUBE" | "VIMEO" | "LOOM" | "FILE";
    id: string;
    start: number | null;
    tall: boolean;
  } | null;
  message: ChatMessage | null;
};
export type MessageLinks = {
  messageId: string;
  previews: LinkPreview[];
  /** Some are still being looked up. */
  pending: boolean;
};
export type MessagePage = {
  messages: ChatMessage[];
  hasMore: boolean;
  hasNewer: boolean;
  cursor: string | null;
  totalInChannel: number;
  /** Newer messages are stored, and the server can't list them yet. */
  catchingUp?: boolean | null;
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
// ── bots ──────────────────────────────────────────────────────────────────

/** Those that take a key. */
export type BotKeyProvider =
  | "OPENROUTER"
  | "OPENAI"
  | "ANTHROPIC"
  | "GOOGLE"
  | "XAI";
/** Or what somebody's own computer lends: a ChatGPT plan, or a model there. */
export type ComputerAiKind = "CHATGPT" | "LOCAL";
export type BotProvider = BotKeyProvider | ComputerAiKind;
/** In one channel: it answers when mentioned, or reads and never writes. */
export type BotListening = "MENTIONED" | "READS";
export type BotAskers = "EVERYONE" | "PEOPLE" | "OWNER";
export type BotDirectAskers = "NOBODY" | BotAskers;
/** Whether it works, and why not; only one that is ON does. */
export type BotStanding =
  | "ON"
  | "NO_AI"
  | "PAUSED"
  | "OWNER_GONE"
  | "KEY_REFUSED"
  | "NO_CREDIT"
  | "LIMIT_REACHED"
  | "COMPUTER_OFF";
export type BotResult =
  | "WAITING"
  | "RUNNING"
  | "ANSWERED"
  | "REACTED"
  | "SILENT"
  | "STOPPED"
  | "FAILED"
  | "REFUSED";
/**
 * What is known of a bot's key. The key itself never comes back. Without one,
 * as with a computer, the hint is empty and the rest is null.
 */
export type BotAi = {
  provider: BotProvider;
  /** Its beginning and end, such as sk-or-v1-…abcd. */
  keyHint: string;
  keySetByName: string | null;
  keySetAt: string | null;
  keyExpiresAt: string | null;
  /** What it may spend at its provider; null without a limit, or unknown. */
  keyLimitUsd: number | null;
  /** The provider's page about this key. */
  keyPage: string | null;
  /** The computer it thinks through; an older server doesn't say. */
  computer?: BotComputer | null;
};
/** The computer behind a bot, as every administrator may know of it. */
export type BotComputer = {
  id: string;
  name: string;
  ownerName: string;
  isOn: boolean;
  /** Whether it is the caller's. Of others, the rest may be left out. */
  isMine: boolean;
  offerId: string | null;
  /** "ChatGPT Plus", "Ollama" */
  title: string | null;
  ready: boolean | null;
  problem: string | null;
};
/** One AI that a computer lends. */
export type ComputerOffer = {
  id: string;
  kind: ComputerAiKind;
  title: string;
  ready: boolean;
  /** For people. */
  problem: string | null;
  /** How many. */
  models: number;
};
/** A computer of the caller, linked with this chat. */
export type Computer = {
  id: string;
  name: string;
  system: string;
  version: string;
  linkedAt: string | null;
  lastSeenAt: string | null;
  isOn: boolean;
  /** Its person said yes in the terminal, and not here yet. */
  isWaiting: boolean;
  offers: ComputerOffer[];
  /** The names of the bots that think through it. */
  bots: string[];
};
export type BotChannel = {
  channelId: string;
  listening: BotListening;
  /** It reads from then on; null for everything, also older messages. */
  since: string | null;
  quiet: boolean;
};
/** A bot as administrators see it. */
export type Bot = {
  /** Without the `bot:` that its member id begins with. */
  id: string;
  memberId: string;
  name: string;
  color: string | null;
  /** A data URL. */
  picture: string | null;
  purpose: string;
  instructions: string;
  examples: string[];
  owner: string;
  ownerName: string;
  standing: BotStanding;
  createdAt: string;
  lastAt: string | null;
  ai: BotAi | null;
  model: string | null;
  modelName: string | null;
  strictPrivacy: boolean;
  makesPictures: boolean;
  channels: BotChannel[];
  askers: BotAskers;
  askerIds: string[];
  /** Who may write to it directly. */
  directAskers: BotDirectAskers;
  directAskerIds: string[];
  monthlyLimitUsd: number;
  dailyLimitUsd: number;
  questionsPerPerson: number;
  /** What one longer task may cost and take, where there are tasks. */
  taskLimitUsd?: number;
  taskMinutes?: number;
  spentMonthUsd: number;
  spentTodayUsd: number;
  questionsToday: number;
  /** The names of the apps it reads, where there is such a thing. */
  apps?: string[];
};
/** What someone sets; the rest is the server's, or set on its own. */
export type BotInput = Pick<
  Bot,
  | "name"
  | "color"
  | "picture"
  | "purpose"
  | "instructions"
  | "examples"
  | "model"
  | "strictPrivacy"
  | "makesPictures"
  | "askers"
  | "askerIds"
  | "directAskers"
  | "directAskerIds"
  | "monthlyLimitUsd"
  | "dailyLimitUsd"
  | "questionsPerPerson"
  | "taskLimitUsd"
  | "taskMinutes"
>;
export type BotModel = {
  id: string;
  name: string;
  company: string;
  /** Whether it is offered without anyone keeping what is sent. */
  keepsNothing: boolean | null;
  readsPictures: boolean;
  readsPdfs: boolean;
  contextTokens: number | null;
  /** Dollars for a million tokens. */
  inUsd: number | null;
  outUsd: number | null;
  /** What a usual answer costs, in dollars. */
  perAnswerUsd: number | null;
  suggested: "CHEAP" | "GOOD" | "BEST" | null;
  free: boolean;
  /** Without them it can't look anything up; an older server doesn't say. */
  usesTools?: boolean;
};
/** One question to a bot and what came of it, without anybody's words. */
export type BotRun = {
  id: string;
  at: string;
  askerId: string;
  askerName: string;
  /** Null for a direct message. */
  channelId: string | null;
  result: BotResult;
  /** A sentence for people. */
  reason: string | null;
  steps: number;
  /** Messages it read for it. */
  read: number;
  files: number;
  costUsd: number;
  seconds: number;
  model: string | null;
  messageId: string | null;
  /** Documents of other apps it read, and the names of those apps. */
  documents?: number;
  apps?: string[];
  /** Whether it was longer work, with a card. */
  task?: boolean;
  /** Whether a webhook started it, and nobody asked. */
  byWebhook?: boolean;
};
/** An answer that only the person trying it out sees. */
export type BotTrial = {
  text: string | null;
  reaction: string | null;
  files: Array<{ fileName: string; mimeType: string; dataUrl: string }>;
  /** Why it said nothing. */
  silent: string | null;
  failed: string | null;
  read: number;
  /** Documents of other apps. */
  documents?: number;
  costUsd: number;
  seconds: number;
};
/** A knowledge vault, which is searched, or an app full of records. */
export type BotAppKind = "VAULT" | "RECORDS";
/** One kind of record in an app. */
export type BotAppType = {
  /** Its document type. */
  type: string;
  /** In words: "Leads". */
  name: string;
  count: number;
  /** Whether the bot reads these. */
  on: boolean;
  /** Something to know about them, such as what stays out. */
  note: string | null;
};
/** An app that a bot reads. */
export type BotApp = {
  driveId: string;
  /** What the drive is called: "Team vault". */
  name: string;
  /** What kind of app it is: "Knowledge vault". */
  appName: string;
  kind: BotAppKind;
  /** Whether the bot's owner may open it now; else the bot can't read it. */
  open: boolean;
  /** Whether its drive is there no more; null when it gave no answer. An older server doesn't say. */
  gone?: boolean | null;
  /** Of a vault: only notes with one of these; null for everything. */
  topics: string[] | null;
  types: BotAppType[];
  /** Whether Power Chat knows which of its fields are private. */
  known: boolean;
  /** Channels it answers in where not everybody can open the app. */
  closedIn: Array<{ channelId: string; people: string[]; more: number }>;
  addedAt: string;
  addedByName: string;
  /** What the app lets bots change; an older server doesn't say. */
  changes?: BotAppChange[];
  /** Whether they are left out, as the viewer can't open the app. */
  changesHidden?: boolean | null;
};
/** Never, only once somebody says yes, or at once when they are asked to. */
export type BotChangeMode = "OFF" | "ASK" | "DIRECT";
/** One kind of change that an app offers. */
export type BotAppChange = {
  name: string;
  /** "Add a source" */
  label: string;
  /** One sentence. */
  about: string;
  /** Can't be undone, or much depends on it: never at once. */
  careful: boolean;
  mode: BotChangeMode;
};
/** An app that a bot could read, or reads already. */
export type BotAppChoice = Pick<
  BotApp,
  "driveId" | "name" | "appName" | "kind" | "known" | "types"
> & {
  /** What is in it: "38 notes, 5 maps". */
  about: string;
  topics: Array<{ name: string; count: number }>;
};
/** A bot as every member sees it. */
export type BotFace = {
  /** As messages name their author: `bot:` and its id. */
  id: string;
  name: string;
  color: string | null;
  picture: string | null;
  purpose: string;
  examples: string[];
  owner: string;
  ownerName: string;
  /** Whether it answers now, and if not, why. */
  awake: boolean;
  awayWhy: string | null;
  /** Whether the person looking may ask it. */
  /** In its channels. */
  mayAsk: boolean;
  /** Whether the viewer may write to it directly. */
  directMessages: boolean;
  /** Only those that the person looking can see. */
  channelIds: string[];
  quietChannelIds: string[];
  /** Who gets to read what it reads: "Anthropic, through OpenRouter". */
  textsGoTo: string | null;
  /** Whether it thinks on somebody's own computer; not told by an older one. */
  onComputer?: boolean;
  /** Left out by a Switchboard that doesn't tell members. */
  modelName?: string | null;
  /** The names of the apps it reads besides the chat. */
  apps?: string[];
};
/** What a bot does at the moment, for one question. */
export type BotWork = {
  runId: string;
  /** With its `bot:`. */
  botId: string;
  serverId: string;
  channelId: string;
  questionId: string;
  askerId: string;
  state: "WAITING" | "THINKING" | "WORKING" | "DONE";
  /** What comes after its name: "reads older messages". */
  text: string | null;
  startedAt: string;
};
/** Longer work of a bot, as its card shows it. */
export type BotTask = {
  id: string;
  /** With its `bot:`. */
  botId: string;
  serverId: string;
  channelId: string;
  /** The card. */
  messageId: string;
  /** Null for a standing job. */
  questionId: string | null;
  jobId: string | null;
  askerId: string;
  askerName: string;
  title: string;
  state: "WAITING" | "WORKING" | "ASKING" | "DONE" | "FAILED" | "STOPPED";
  steps: Array<{ text: string; state: "TODO" | "NOW" | "DONE" | "SKIPPED" }>;
  /** What comes after its name, as in the line under the box. */
  doing: string | null;
  startedAt: string;
  /** Up to `updatedAt`; while it works, the time goes on. */
  workedSeconds: number;
  updatedAt: string;
  endedAt: string | null;
  /** A sentence for people, where it was stopped or failed. */
  endedWhy: string | null;
  files: number;
  costUsd: number;
  /** The message with what came of it. */
  resultId: string | null;
  /** What it wants to know, while it is `ASKING`. */
  ask: BotAsk | null;
  /** Grows with every change, those in its room included. */
  revision: number;
};
export type BotAsk = {
  id: string;
  question: string;
  options: string[];
  /** Whether everybody who may ask the bot may answer. */
  anyone: boolean;
  at: string;
};
export type BotEntry = {
  id: string;
  at: string;
  kind: "NOTE" | "ASKED" | "ANSWERED" | "ADDED" | "FILE" | "ENDED";
  authorId: string;
  authorName: string;
  text: string;
  options: string[] | null;
  /** Of a question and its answer. */
  askId: string | null;
  file: Attachment | null;
};
/** What a bot wrote down while it worked, the oldest first. */
export type BotRoom = { task: BotTask; entries: BotEntry[] };

/** What a bot would change in another app, or has changed, as its card shows it. */
export type BotChange = {
  id: string;
  /** With its `bot:`. */
  botId: string;
  serverId: string;
  channelId: string;
  /** The card. */
  messageId: string;
  askerId: string;
  askerName: string;
  driveId: string;
  /** "Team vault" */
  appName: string;
  /** What kind of change: "Add a source". */
  label: string;
  title: string;
  /** Exactly what happens; empty for whoever can't open the app. */
  lines: Array<{ label: string; before: string | null; after: string }>;
  careful: boolean;
  needsSignature?: boolean;
  state:
    | "PROPOSED"
    | "RUNNING"
    | "DONE"
    | "DECLINED"
    | "FAILED"
    /** Interrupted: it may have happened or not. */
    | "UNKNOWN"
    | "EXPIRED";
  at: string;
  /** Until when somebody can decide. */
  endsAt: string | null;
  /** Whether the viewer can let it happen or decline it, and if not, why. */
  mayDecide: boolean;
  whyNot: string | null;
  decidedBy: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  /** A sentence: what came of it, or why nothing did. */
  result: string | null;
  documents: Array<{
    id: string;
    title: string;
    driveId: string;
    /** Its document type. */
    kind: string | null;
  }>;
};

/** What a bot does by itself, at a time that somebody set. */
export type BotJob = {
  id: string;
  /** With its `bot:`. */
  botId: string;
  serverId: string;
  channelId: string;
  title: string;
  task: string;
  when: JobWhen;
  nextAt: string | null;
  lastAt: string | null;
  lastResult: BotResult | null;
  lastWhy: string | null;
  lastMessageId: string | null;
  state: "PROPOSED" | "ON" | "PAUSED" | "DONE";
  pausedWhy: string | null;
  running: boolean;
  madeBy: string;
  madeByName: string;
  madeAt: string;
  /** Whether the viewer can set it up, pause it and delete it. */
  mayChange: boolean;
};
export type BotJobInput = {
  botId: string;
  channelId: string;
  title: string;
  task: string;
  when: JobWhen;
};

/** What a bot does whenever an incoming webhook writes. */
export type BotTrigger = {
  id: string;
  /** With its `bot:`. */
  botId: string;
  webhookId: string;
  /** Null once it is deleted. */
  webhookName: string | null;
  channelId: string;
  /** Where the webhook writes now, if that is another channel. */
  movesTo: string | null;
  title: string;
  task: string;
  dailyLimitUsd: number;
  spentTodayUsd: number;
  runsAnHour: number;
  state: "ON" | "PAUSED";
  /** Why it stands still. */
  pausedWhy: string | null;
  running: boolean;
  lastAt: string | null;
  lastResult: BotResult | null;
  lastWhy: string | null;
  lastMessageId: string | null;
  madeBy: string;
  madeByName: string;
};
export type BotTriggerInput = {
  botId: string;
  webhookId: string;
  title: string;
  task: string;
  dailyLimitUsd: number;
};

export type PresenceUser = {
  userId: string;
  userName: string;
  avatarColor: string | null;
  voiceChannelId: string | null;
  muted: boolean;
  /** Since when their hand is up in the voice room. */
  handSince: string | null;
  lastSeen: string;
};
export type ChatEvent = {
  kind:
    | "MESSAGE_CREATED"
    | "MESSAGE_UPDATED"
    | "MESSAGE_DELETED"
    /** A preview on a message was closed, or put back. */
    | "PREVIEWS"
    /** A message was pinned, or its pin taken away. */
    | "PINS"
    | "TYPING"
    | "PRESENCE"
    | "CALL_REACTION"
    | "RECORDING"
    | "CHANNEL_PICTURE"
    | "SERVER_UPDATED"
    | "CONVERSATION_UPDATED"
    | "CALL"
    /** Read by the viewer, on this device or another. */
    | "READ"
    /** A channel's message mentions the viewer: their count is another now. */
    | "MENTIONED"
    /** The viewer is using the chat, in this window or another. */
    | "IN_USE"
    /** A bot works on an answer; told again until it is done. */
    | "BOT_WORK"
    /** Something about a bot's longer work changed. */
    | "BOT_TASK"
    /** A standing job of a bot changed: ask again. */
    | "BOT_JOB"
    /** A change that a bot proposed went on: decided, done, or over. */
    | "BOT_CHANGE";
  serverId: string;
  channelId: string | null;
  messageId: string | null;
  message: ChatMessage | null;
  user: PresenceUser | null;
  /** What a CALL_REACTION shows. */
  emoji: string | null;
  /** What BOT_WORK is about; only asked for where there are bots. */
  botWork?: BotWork | null;
  /** What BOT_TASK is about; only asked for where there are tasks. */
  botTask?: BotTask | null;
  /** What BOT_CHANGE is about; only asked for where there are changes. */
  botChange?: BotChange | null;
  at: string;
};

const RECORDING =
  "id title state startedBy startedAt endedAt problem audioUntil people { id name } agreed mine vault { state driveId driveName sourceId }";
const MEETING_VAULT =
  "driveId driveName setBy allowed runs workflowId ownWorkflowId choices { id name }";
const WEBHOOK =
  "id name color picture channelId url signature signatureHeader hasSecret mentions standing madeBy madeByName createdAt lastAt lastResult";
export const DELIVERY = "id at result reason kind bytes count messageId";
const BOT =
  "id memberId name color picture purpose instructions examples owner ownerName standing createdAt lastAt ai { provider keyHint keySetByName keySetAt keyExpiresAt keyLimitUsd keyPage } model modelName strictPrivacy makesPictures channels { channelId listening since quiet } askers askerIds directAskers directAskerIds monthlyLimitUsd dailyLimitUsd questionsPerPerson spentMonthUsd spentTodayUsd questionsToday";
/** Beside the `ai` above, which a server from before computers knows too. */
const BOT_COMPUTER =
  " ai { computer { id name ownerName isOn isMine offerId title ready problem } }";
const COMPUTER =
  "id name system version linkedAt lastSeenAt isOn isWaiting offers { id kind title ready problem models } bots";
const BOT_APP =
  "driveId name appName kind open topics types { type name count on note } known closedIn { channelId people more } addedAt addedByName";
const BOT_APP_CHANGES = " changes { name label about careful mode }";
const BOT_APP_CHOICE =
  "driveId name appName kind known about topics { name count } types { type name count on note }";
const ONE_CHOICE = "powerChatBotAppChoice";
const BOT_FACE =
  "id name color picture purpose examples owner ownerName awake awayWhy mayAsk directMessages channelIds quietChannelIds textsGoTo";
const BOT_WORK =
  "runId botId serverId channelId questionId askerId state text startedAt";
const FILE = "id ref fileName mimeType sizeBytes width height";
const BOT_TASK =
  "id botId serverId channelId messageId questionId jobId askerId askerName title state steps { text state } doing startedAt workedSeconds updatedAt endedAt endedWhy files costUsd resultId ask { id question options anyone at } revision";
const BOT_ENTRY = `id at kind authorId authorName text options askId file { ${FILE} }`;
// Streams tell of decisions already taken. Ask for the new field on cards.
const NEEDS_SIGNATURE = " needsSignature";
const BOT_CHANGE =
  "id botId serverId channelId messageId askerId askerName driveId appName label title lines { label before after } careful state at endsAt mayDecide whyNot decidedBy decidedByName decidedAt result documents { id title driveId kind }";
const BOT_JOB =
  "id botId serverId channelId title task when { kind date days dayOfMonth time zone } nextAt lastAt lastResult lastWhy lastMessageId state pausedWhy running madeBy madeByName madeAt mayChange";
const BOT_TRIGGER =
  "id botId webhookId webhookName channelId movesTo title task dailyLimitUsd spentTodayUsd runsAnHour state pausedWhy running lastAt lastResult lastWhy lastMessageId madeBy madeByName";
const REPLY =
  "id authorId authorName authorColor content deleted attachmentCount";
const MESSAGE = `id serverId channelId bucketId authorId authorName authorColor content createdAt editedAt deleted replyToId reply { ${REPLY} } reactions { emoji count userIds } attachments { ${FILE} }`;
const PAGE = `messages { ${MESSAGE} } hasMore hasNewer cursor totalInChannel tookMs catchingUp`;
const PRESENCE =
  "userId userName avatarColor voiceChannelId muted handSince lastSeen";
const EVENT = `kind serverId channelId messageId emoji at message { ${MESSAGE} } user { ${PRESENCE} }`;

/** Switchboard's GraphQL endpoint, from Connect's settings. */
export function useGraphqlBase(): string {
  const switchboardUrl = useSwitchboardUrl();
  const drivesUrl = useDefaultDrivesUrl();
  return useMemo(
    () => graphqlBaseOf(switchboardUrl, drivesUrl),
    [switchboardUrl, drivesUrl],
  );
}

/** The same from the settings' values, for what isn't a component. */
export function graphqlBaseOf(
  switchboardUrl: string | undefined,
  drivesUrl: string | undefined,
): string {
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
}

/** What Renown says about a signed-in member. */
export type Profile = {
  userId: string;
  /** What they are called here. */
  name: string;
  /** Whether that name comes from Renown. */
  fromRenown: boolean;
};
/** A name someone has at Renown. */
export type OwnName = {
  kind: "DISPLAY_NAME" | "HANDLE" | "USERNAME";
  name: string;
};
export type OwnProfile = {
  /** False when Renown has never answered. */
  known: boolean;
  /** The name there that they go by, or null. */
  name: string | null;
  /** All their names there. A server from before 1.15.0 doesn't say. */
  names?: OwnName[];
};

export class ChatApiError extends Error {
  /** Where `plainError` looks for the code, as in an answer. Not a getter: it copies what is the error's own. */
  readonly extensions: { code?: string };

  constructor(
    message: string,
    readonly code?: string,
    /** What the answer's status was; 0 when none came. */
    readonly status?: number,
  ) {
    super(message);
    this.extensions = { code };
  }
}

/** The server takes it, only not yet: it was a lot at once. */
export class TooMuchAtOnce extends ChatApiError {
  constructor(
    message: string,
    code: string | undefined,
    /** How long until there is room again. */
    readonly waitMs: number,
  ) {
    super(message, code);
  }
}

/**
 * Request headers with the signed-in Renown user's token, as Connect's own
 * client sends it, so a Switchboard with auth on knows who is chatting.
 * Logged out, requests go anonymously, which open Switchboards serve.
 */
async function authorization(): Promise<Record<string, string>> {
  const token = await ambientRenownTokenProvider().catch(() => undefined);
  return token ? { authorization: `Bearer ${token}` } : {};
}

/** Long enough for a busy server on a bad connection; then it's tried again. */
const ANSWER_MS = 30_000;
/** Made-up history takes the time it takes. */
const SEED_MS = 10 * 60_000;
/** A bot may take five minutes for an answer. */
const BOT_MS = 6 * 60_000;

/**
 * No answer from the chat itself: worth trying again. The text is for the
 * console; `plainError` makes the one that people read.
 */
const unreachable = (status = 0) =>
  new ChatApiError(
    `No answer from the chat${status ? ` (${status})` : ""}`,
    "UNREACHABLE",
    status,
  );

/** What the permissions are called in the settings. */
const PERMISSION_NAMES: Record<string, string> = {
  ADMINISTRATOR: "Administrator",
  MANAGE_SERVER: "Manage server",
  MANAGE_CHANNELS: "Manage channels",
  MANAGE_ROLES: "Manage roles",
  MANAGE_MESSAGES: "Manage messages",
};
/** What somebody else deleted meanwhile; its own words have only an id. */
const DELETED: Record<string, string> = {
  MISSING_CHANNEL: "This channel isn't there any more.",
  MISSING_CATEGORY: "This category isn't there any more.",
  MISSING_ROLE: "This role isn't there any more.",
  MISSING_MEMBER: "This person isn't in the chat any more.",
};
/**
 * "Forbidden: insufficient permissions to post in this channel" reads better
 * as "You don't have permission to post in this channel."
 */
function refusalOf(message: string, code?: string): string {
  if (code !== "FORBIDDEN") return DELETED[code ?? ""] ?? message;
  const why = /^Forbidden: insufficient permissions (.+?)\.?$/i.exec(message);
  if (!why) return message;
  const missing = /^without the (\w+) permission$/.exec(why[1])?.[1];
  if (!missing) return `You don't have permission ${why[1]}.`;
  const name = PERMISSION_NAMES[missing];
  return name
    ? `You need the ${name} permission to do this.`
    : "You don't have permission to do this.";
}

const HEARTBEAT = `mutation($serverId:String!,$userId:String!,$userName:String!,$avatarColor:String,$voiceChannelId:String,$muted:Boolean,$hand:Boolean,$leaving:Boolean,$windowId:String,$active:Boolean,$chimes:String){ powerChatHeartbeat(serverId:$serverId,userId:$userId,userName:$userName,avatarColor:$avatarColor,voiceChannelId:$voiceChannelId,muted:$muted,hand:$hand,leaving:$leaving,windowId:$windowId,active:$active,chimes:$chimes){ ${PRESENCE} } }`;
const PUSH_SETTINGS =
  "publicKey level chosen mutedUntil mutedChannels { channelId until }";

/** What an older Switchboard answers when it is asked for something new. */
export const isUnknownThere = (error: unknown) =>
  /cannot query field/i.test((error as Error).message);
/** The field it doesn't know; null for anything else that went wrong. */
const unknownIn = (error: unknown): string | null =>
  /cannot query field "(\w+)"/i.exec((error as Error).message)?.[1] ?? null;

type Answer<T> = {
  data?: T;
  errors?: Array<{
    message: string;
    extensions?: { code?: string; retryAfterMs?: unknown };
  }>;
};

/** Longer than this nobody waits without asking again. */
const LONGEST_WAIT_MS = 60_000;

/** What a Switchboard's schema has in a type; asked again after a reload. */
const fieldsAt = new Map<string, Promise<ReadonlySet<string> | null>>();
/** Switchboards from before 1.17.0, without pins; asked again after a reload. */
const withoutPins = new Set<string>();
/** Those whose bots can read other apps; only they are asked about it. */
const withBotApps = new Set<string>();
/** Those whose bots do longer work, likewise. */
const withBotTasks = new Set<string>();
/** Those whose bots do something when a webhook writes, likewise. */
const withBotTriggers = new Set<string>();
/** Those whose bots can change something in other apps, likewise. */
const withBotChanges = new Set<string>();
/** Those whose bots can think through somebody's own computer, likewise. */
const withComputers = new Set<string>();
/** What a server offers, in the order in which it learned to. */
const NEWER_FEATURES = [
  "webhooks",
  "bots",
  "botKeys",
  "botApps",
  "botTasks",
  "botJobs",
  "botChanges",
  "outgoingWebhooks",
  "botTriggers",
];
/** Fields that a server turned out not to have; asked for again after a reload. */
const withoutNewer = new Set<string>();

/**
 * Which Switchboards can tell of something newer in a stream: only they may be
 * asked for it, as any other would refuse the stream whole. Kept, so that the
 * next visit's first stream asks for the right thing already.
 */
const botsAt = createKnownAt("power-chat:bots-at");
const tasksAt = createKnownAt("power-chat:bot-tasks-at");
const changesAt = createKnownAt("power-chat:bot-changes-at");
/** What a stream is asked for besides, in the order a server learned it. */
const MORE_EVENTS = [
  { at: botsAt, field: "botWork", fields: `botWork { ${BOT_WORK} }` },
  { at: tasksAt, field: "botTask", fields: `botTask { ${BOT_TASK} }` },
  {
    at: changesAt,
    field: "botChange",
    fields: `botChange { ${BOT_CHANGE} }`,
  },
];
function createKnownAt(key: string) {
  const listeners = new Set<() => void>();
  let known: string[] | null = null;
  const read = (): string[] => {
    try {
      const kept: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
      if (Array.isArray(kept))
        return kept.filter((at): at is string => typeof at === "string");
    } catch {
      // Unreadable, or no storage: it is found out again.
    }
    return [];
  };
  return {
    has: (base: string): boolean => (known ??= read()).includes(base),
    set(base: string, has: boolean): void {
      known ??= read();
      if (known.includes(base) === has) return;
      known = has ? [...known, base] : known.filter((at) => at !== base);
      try {
        localStorage.setItem(key, JSON.stringify(known));
      } catch {
        // It lasts as long as the page then.
      }
      for (const listener of [...listeners]) listener();
    },
    watch(listener: () => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

export class ChatApi {
  readonly endpoint: string;

  /**
   * `viewerId` says who is looking, so private channels they aren't on stay
   * hidden. A Switchboard with auth on takes it from the token instead.
   */
  constructor(
    readonly graphqlBase: string,
    readonly viewerId?: string,
    subgraph = "power-chat-api",
  ) {
    this.endpoint = `${graphqlBase}/${subgraph}`;
  }

  /** What there is to ask about bots that somebody's own service answers for. */
  readonly services = new ServicesApi(this);

  /** The same client, reading as one person. */
  forViewer(viewerId: string): ChatApi {
    return new ChatApi(this.graphqlBase, viewerId);
  }

  async call<T>(
    query: string,
    variables: Record<string, unknown> = {},
    withinMs = ANSWER_MS,
  ): Promise<T> {
    const { status, json } = await this.ask<T>(
      this.endpoint,
      query,
      variables,
      withinMs,
    );
    if (status === 401) {
      loginWatch.rejected();
      throw new ChatApiError(
        "Your sign-in wasn't accepted. Please sign in again.",
        "SIGNED_OUT",
      );
    }
    // Not from the chat: it is starting, or what's in front of it answered.
    if (!json) throw unreachable(status);
    loginWatch.accepted();
    if (json.errors?.length) {
      const { retryAfterMs: wait } = json.errors[0].extensions ?? {};
      const first = json.errors[0];
      const code = first.extensions?.code;
      if (typeof wait === "number" && wait > 0) {
        const waitMs = Math.min(wait, LONGEST_WAIT_MS);
        throw new TooMuchAtOnce(first.message, code, waitMs);
      }
      refusals.tell(code, variables);
      throw new ChatApiError(refusalOf(first.message, code), code);
    }
    if (!json.data) throw new ChatApiError(`No data in the answer (${status})`);
    return json.data;
  }

  /**
   * Asks with newer fields, and without them where the server has none yet:
   * its schema tells that without an error, by one field of a type. A server
   * that says it doesn't know a field has done nothing yet. After any other
   * failure it may have, and nothing is asked a second time.
   */
  async withNewer<T>(
    fields: string,
    ask: (fields: string) => Promise<T>,
    [type, field]: [type: string, field: string] | [] = [],
  ): Promise<T> {
    const key = `${this.graphqlBase} ${fields}`;
    if (withoutNewer.has(key)) return ask("");
    const there = type ? await this.fieldsOf(type) : null;
    if (field && there && !there.has(field)) return ask("");
    try {
      return await ask(fields);
    } catch (error) {
      // Another field may be the new one: whoever asked for that knows.
      const unknown = unknownIn(error);
      if (unknown === null || !fields.split(/\W+/).includes(unknown))
        throw error;
      withoutNewer.add(key);
      return ask("");
    }
  }

  /**
   * What the server's schema has in a type, asked once while the page is open;
   * null where that can't be told.
   */
  private fieldsOf(type: string): Promise<ReadonlySet<string> | null> {
    const key = `${this.graphqlBase} ${type}`;
    let fields = fieldsAt.get(key);
    if (!fields) {
      fields = this.call<{ __type: { fields: { name: string }[] } | null }>(
        `query($type:String!){ __type(name:$type){ fields { name } } }`,
        { type },
      ).then(
        ({ __type }) =>
          __type ? new Set(__type.fields.map(({ name }) => name)) : null,
        () => {
          fieldsAt.delete(key);
          return null;
        },
      );
      fieldsAt.set(key, fields);
    }
    return fields;
  }

  /** Only whether the server takes this login, which the watch then knows. */
  async greet(): Promise<void> {
    await this.call("{ __typename }");
  }

  /** Asks Switchboard; without `json` something else than GraphQL answered. */
  private async ask<T>(
    endpoint: string,
    query: string,
    variables: Record<string, unknown>,
    withinMs = ANSWER_MS,
  ): Promise<{ status: number; json: Answer<T> | null }> {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(await authorization()),
        },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(withinMs),
      });
      const type = response.headers.get("content-type") ?? "";
      return {
        status: response.status,
        json: type.includes("json")
          ? ((await response.json()) as Answer<T>)
          : null,
      };
    } catch {
      throw unreachable();
    }
  }

  /**
   * What is in a document now, read straight from Switchboard: a chat server,
   * or a document of another app. Null if whoever asks can't have it.
   */
  async documentState(
    id: string,
  ): Promise<{ kind: string; revision: number; global: unknown } | null> {
    const { status, json } = await this.ask<{
      document?: {
        document?: {
          documentType: string;
          revisionsList: Array<{ scope: string; revision: number }>;
          state: { global?: unknown };
        };
      };
    }>(
      `${this.graphqlBase}/r`,
      "query($id:String!){ document(idOrSlug:$id){ document { documentType revisionsList { scope revision } state } } }",
      { id },
    );
    if (!json) throw unreachable(status);
    const doc = json.data?.document?.document;
    if (!doc?.state.global) return null;
    const revision =
      doc.revisionsList.find((r) => r.scope === "global")?.revision ?? 0;
    return { kind: doc.documentType, revision, global: doc.state.global };
  }

  async messages(args: {
    serverId: string;
    channelId: string;
    before?: string | null;
    after?: string | null;
    limit?: number;
  }): Promise<MessagePage> {
    const data = await this.call<{ powerChatMessages: MessagePage }>(
      `query($serverId:String!,$channelId:String!,$before:String,$after:String,$limit:Int,$viewerId:String){ powerChatMessages(serverId:$serverId,channelId:$channelId,before:$before,after:$after,limit:$limit,viewerId:$viewerId){ ${PAGE} } }`,
      { ...args, viewerId: this.viewerId },
    );
    return data.powerChatMessages;
  }

  async around(serverId: string, messageId: string): Promise<MessagePage> {
    const data = await this.call<{ powerChatAround: MessagePage }>(
      `query($serverId:String!,$messageId:String!,$viewerId:String){ powerChatAround(serverId:$serverId,messageId:$messageId,limit:30,viewerId:$viewerId){ ${PAGE} } }`,
      { serverId, messageId, viewerId: this.viewerId },
    );
    return data.powerChatAround;
  }

  async search(serverId: string, query: string): Promise<SearchResult> {
    const data = await this.call<{ powerChatSearch: SearchResult }>(
      `query($serverId:String!,$query:String!,$viewerId:String){ powerChatSearch(serverId:$serverId,query:$query,limit:40,viewerId:$viewerId){ messages { ${MESSAGE} } total totalCapped tookMs } }`,
      { serverId, query, viewerId: this.viewerId },
    );
    return data.powerChatSearch;
  }

  async stats(serverId: string, channelId?: string): Promise<ChatStats> {
    const data = await this.call<{ powerChatStats: ChatStats }>(
      `query($serverId:String!,$channelId:String,$viewerId:String){ powerChatStats(serverId:$serverId,channelId:$channelId,viewerId:$viewerId){ serverId messages buckets sealedBuckets reactions bucketCapacity tookMs channels { channelId messages buckets } recentBuckets { id channelId sequence messageCount capacity sealed } } }`,
      { serverId, channelId, viewerId: this.viewerId },
    );
    return data.powerChatStats;
  }

  /** What waits for the viewer: unread messages and mentions per channel. */
  async unread(serverId: string): Promise<Unread> {
    const data = await this.call<{ powerChatUnread: Unread }>(
      `query($serverId:String!,$viewerId:String){ powerChatUnread(serverId:$serverId,viewerId:$viewerId){ serverId unread mentions level channels { channelId unread mentions muted } } }`,
      { serverId, viewerId: this.viewerId },
    );
    return data.powerChatUnread;
  }

  /**
   * Asks for something with push settings. Up to 1.16.0 a server doesn't say
   * whether they were chosen; taken as chosen, nobody is asked for nothing.
   */
  private async withPushSettings<K extends string>(
    query: string,
    variables: Record<string, unknown>,
    name: K,
  ): Promise<PushSettings> {
    const ask = async (fields: string) =>
      (
        await this.call<Record<K, PushSettings>>(
          `${query}{ ${fields} } }`,
          variables,
        )
      )[name];
    try {
      return await ask(PUSH_SETTINGS);
    } catch (error) {
      if (!isUnknownThere(error)) throw error;
      const fields = PUSH_SETTINGS.replace(" chosen", "");
      return { ...(await ask(fields)), chosen: true };
    }
  }

  pushSettings(serverId: string): Promise<PushSettings> {
    return this.withPushSettings(
      `query($serverId:String!){ powerChatPushSettings(serverId:$serverId)`,
      { serverId },
      "powerChatPushSettings",
    );
  }

  pushLevel(serverId: string, level: PushLevel): Promise<PushSettings> {
    return this.withPushSettings(
      `mutation($serverId:String!,$level:String!){ powerChatPushLevel(serverId:$serverId,level:$level)`,
      { serverId, level },
      "powerChatPushLevel",
    );
  }

  /** Mutes a server, or one channel: -1 minutes has no end, 0 unmutes. */
  mute(
    serverId: string,
    channelId: string | null,
    minutes: number,
  ): Promise<PushSettings> {
    return this.withPushSettings(
      `mutation($serverId:String!,$channelId:String,$minutes:Int!){ powerChatMute(serverId:$serverId,channelId:$channelId,minutes:$minutes)`,
      { serverId, channelId, minutes },
      "powerChatMute",
    );
  }

  async pushSubscribe(args: {
    serverId: string;
    endpoint: string;
    p256dh: string;
    auth: string;
    drivePath: string;
    hideText: boolean;
  }): Promise<boolean> {
    const data = await this.call<{ powerChatPushSubscribe: boolean }>(
      `mutation($serverId:String!,$endpoint:String!,$p256dh:String!,$auth:String!,$drivePath:String!,$hideText:Boolean){ powerChatPushSubscribe(serverId:$serverId,endpoint:$endpoint,p256dh:$p256dh,auth:$auth,drivePath:$drivePath,hideText:$hideText) }`,
      args,
    );
    return data.powerChatPushSubscribe;
  }

  /**
   * Whether this page may tell the viewer of a message now: of a browser's
   * pages and its push, only one does.
   */
  async mayTell(args: {
    messageId: string;
    device: string;
    windowId: string;
    inFront: boolean;
  }): Promise<boolean> {
    const data = await this.call<{ powerChatMayTell: boolean }>(
      `mutation($messageId:String!,$device:String!,$windowId:String!,$inFront:Boolean){ powerChatMayTell(messageId:$messageId,device:$device,windowId:$windowId,inFront:$inFront) }`,
      args,
    );
    return data.powerChatMayTell;
  }

  /** Sends this browser a notification, to see whether it arrives. */
  async pushTest(
    serverId: string,
    endpoint: string,
  ): Promise<{ result: TestResult; service: string }> {
    const data = await this.call<{
      powerChatPushTest: { result: TestResult; service: string };
    }>(
      `mutation($serverId:String!,$endpoint:String!){ powerChatPushTest(serverId:$serverId,endpoint:$endpoint){ result service } }`,
      { serverId, endpoint },
    ).catch((error: unknown) => {
      if (!isUnknownThere(error)) throw error;
      throw new ChatApiError("Test notifications aren't available here yet.");
    });
    return data.powerChatPushTest;
  }

  async pushUnsubscribe(endpoint: string, serverId: string): Promise<boolean> {
    const data = await this.call<{ powerChatPushUnsubscribe: boolean }>(
      `mutation($endpoint:String!,$serverId:String){ powerChatPushUnsubscribe(endpoint:$endpoint,serverId:$serverId) }`,
      { endpoint, serverId },
    );
    return data.powerChatPushUnsubscribe;
  }

  /** Marks a channel read up to `at`, the newest message's time. */
  async markRead(
    serverId: string,
    channelId: string,
    at?: string,
  ): Promise<boolean> {
    const data = await this.call<{ powerChatMarkRead: boolean }>(
      `mutation($serverId:String!,$channelId:String!,$at:String,$viewerId:String){ powerChatMarkRead(serverId:$serverId,channelId:$channelId,at:$at,viewerId:$viewerId) }`,
      { serverId, channelId, at: at ?? null, viewerId: this.viewerId },
    );
    return data.powerChatMarkRead;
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
    attachments?: Attachment[];
  }): Promise<ChatMessage> {
    const { attachments, ...rest } = args;
    const data = await this.call<{ powerChatPost: ChatMessage }>(
      `mutation($serverId:String!,$channelId:String!,$content:String!,$authorId:String!,$authorName:String!,$authorColor:String,$replyToId:String,$id:String,$attachments:String){ powerChatPost(serverId:$serverId,channelId:$channelId,content:$content,authorId:$authorId,authorName:$authorName,authorColor:$authorColor,replyToId:$replyToId,id:$id,attachments:$attachments){ ${MESSAGE} } }`,
      {
        ...rest,
        attachments: attachments?.length
          ? JSON.stringify(
              attachments.map((a) => ({
                id: a.id,
                ref: a.ref,
                fileName: a.fileName,
                mimeType: a.mimeType,
                sizeBytes: a.sizeBytes,
                ...(a.width ? { width: a.width } : {}),
                ...(a.height ? { height: a.height } : {}),
              })),
            )
          : null,
      },
    );
    return data.powerChatPost;
  }

  /**
   * What this Switchboard offers; an older one without the query offers
   * nothing. Fails when anything else goes wrong: that says nothing about it.
   */
  async features(): Promise<ChatFeatures> {
    const ask = async (newer: string[]) => {
      const data = await this.call<{ powerChatFeatures: ChatFeatures }>(
        `{ powerChatFeatures { ${["files filesPath leavePath maxFileBytes maxFiles blockedFileTypes virusScan gifs voice recording recordingsPath recordingDays transcribedBy summarizedBy checksIdentity", ...newer].join(" ")} } }`,
      );
      return data.powerChatFeatures;
    };
    try {
      // One that doesn't know the newest refuses to tell the rest, too. It is
      // asked for it again next time: it may have been updated since.
      const features = await ask(NEWER_FEATURES).catch((error: unknown) => {
        if (!isUnknownThere(error)) throw error;
        // It has all that came before what it doesn't know.
        const at = NEWER_FEATURES.indexOf(unknownIn(error) ?? "");
        return ask(NEWER_FEATURES.slice(0, Math.max(0, at)));
      });
      botsAt.set(this.graphqlBase, features.bots !== undefined);
      if (features.botApps) withBotApps.add(this.graphqlBase);
      else withBotApps.delete(this.graphqlBase);
      if (features.botTasks) withBotTasks.add(this.graphqlBase);
      else withBotTasks.delete(this.graphqlBase);
      tasksAt.set(this.graphqlBase, features.botTasks !== undefined);
      if (features.botChanges) withBotChanges.add(this.graphqlBase);
      else withBotChanges.delete(this.graphqlBase);
      changesAt.set(this.graphqlBase, features.botChanges !== undefined);
      if (features.botTriggers) withBotTriggers.add(this.graphqlBase);
      else withBotTriggers.delete(this.graphqlBase);
      return features;
    } catch (error) {
      if (!isUnknownThere(error)) throw error;
      return {
        files: false,
        filesPath: null,
        leavePath: null,
        maxFileBytes: 0,
        maxFiles: 0,
        blockedFileTypes: [],
        virusScan: false,
        gifs: false,
        voice: false,
        recording: false,
        recordingsPath: null,
        recordingDays: 0,
        transcribedBy: null,
        summarizedBy: null,
        checksIdentity: true,
      };
    }
  }

  /**
   * Where a web page from a message runs; null on a Switchboard from before
   * that. Asked on its own, as one that doesn't know it would refuse to tell
   * the rest of what it offers.
   */
  async runUrl(): Promise<string | null> {
    try {
      const data = await this.call<{
        powerChatFeatures: { runPath: string | null };
      }>(`{ powerChatFeatures { runPath } }`);
      const { runPath } = data.powerChatFeatures;
      // Without saying who is looking: the page there knows nobody.
      return runPath && new URL(runPath, this.graphqlBase).toString();
    } catch (error) {
      if (isUnknownThere(error)) return null;
      throw error;
    }
  }

  /** Null on a Switchboard from before channel pictures. */
  async channelPictures(serverId: string): Promise<Map<string, string> | null> {
    try {
      const data = await this.call<{
        powerChatChannelPictures: Array<{ channelId: string; picture: string }>;
      }>(
        `query($serverId:String!,$viewerId:String){ powerChatChannelPictures(serverId:$serverId,viewerId:$viewerId){ channelId picture } }`,
        { serverId, viewerId: this.viewerId },
      );
      return new Map(
        data.powerChatChannelPictures.map(({ channelId, picture }) => [
          channelId,
          picture,
        ]),
      );
    } catch (error) {
      if (isUnknownThere(error)) return null;
      throw error;
    }
  }

  async setChannelPicture(
    serverId: string,
    channelId: string,
    picture: string | null,
  ) {
    await this.call(
      `mutation($serverId:String!,$actorId:String!,$channelId:String!,$picture:String){ powerChatSetChannelPicture(serverId:$serverId,actorId:$actorId,channelId:$channelId,picture:$picture) }`,
      { serverId, actorId: this.viewerId, channelId, picture },
    );
  }

  /** The signed-in people here; `fresh` waits a moment for one's own changes. */
  async profiles(
    serverId: string,
    fresh: boolean,
  ): Promise<{ people: Profile[]; former: string[] }> {
    const data = await this.call<{
      powerChatProfiles: { people: Profile[]; former: string[] };
    }>(
      `query($serverId:String!,$viewerId:String,$fresh:Boolean){ powerChatProfiles(serverId:$serverId,viewerId:$viewerId,fresh:$fresh){ people { userId name fromRenown } former } }`,
      { serverId, viewerId: this.viewerId, fresh },
    );
    return data.powerChatProfiles;
  }

  /** The caller at Renown; null where names don't come from there. */
  async ownProfile(): Promise<OwnProfile | null> {
    const ask = async (fields: string) => {
      const data = await this.call<{ powerChatOwnProfile: OwnProfile | null }>(
        `{ powerChatOwnProfile { ${fields} } }`,
      );
      return data.powerChatOwnProfile;
    };
    return ask("known name names { kind name }").catch(() => ask("known name"));
  }

  /** Has the caller go by another of their names at Renown. */
  async chooseName(serverId: string, kind: OwnName["kind"]): Promise<void> {
    await this.call(
      `mutation($serverId:String!,$kind:PowerChatNameKind!){ powerChatChooseName(serverId:$serverId,kind:$kind) }`,
      { serverId, kind },
    );
  }

  async gifs(serverId: string, query: string): Promise<Gif[]> {
    const data = await this.call<{
      powerChatGifs: { enabled: boolean; gifs: Gif[] };
    }>(
      `query($serverId:String!,$query:String,$viewerId:String){ powerChatGifs(serverId:$serverId,query:$query,viewerId:$viewerId,limit:24){ enabled gifs { id title url previewUrl width height } } }`,
      { serverId, query, viewerId: this.viewerId },
    );
    return data.powerChatGifs.gifs;
  }

  /** An address on this Switchboard that says who is looking. */
  private urlOf(path: string): string {
    const url = new URL(path, new URL(this.graphqlBase).origin);
    if (this.viewerId) url.searchParams.set("viewer", this.viewerId);
    return url.toString();
  }

  /** The URL a message's file is served from. */
  fileUrl(filesPath: string, messageId: string, fileId: string): string {
    return this.urlOf(
      `${filesPath}/${encodeURIComponent(messageId)}/${encodeURIComponent(fileId)}`,
    );
  }

  /**
   * Where a player can load a film by itself, piece by piece; null from a
   * server that has no such address, or not for this film.
   */
  async filmUrl(
    filesPath: string,
    messageId: string,
    fileId: string,
  ): Promise<string | null> {
    const response = await fetch(
      this.urlOf(
        `${filesPath}/${encodeURIComponent(messageId)}/${encodeURIComponent(fileId)}/pass`,
      ),
      { method: "POST", headers: await authorization() },
    );
    if (!response.ok) return null;
    const { path } = (await response.json()) as { path?: string };
    return path ? new URL(path, new URL(this.graphqlBase).origin).href : null;
  }

  /** Whether a player gets anything there, asking as it does: unknown. */
  async isFilmThere(url: string): Promise<boolean> {
    try {
      const response = await fetch(url, {
        headers: { range: "bytes=0-0" },
        cache: "no-store",
      });
      await response.body?.cancel();
      return response.status === 206;
    } catch {
      return false;
    }
  }

  /** What the links in messages lead to; null from a server that can't say. */
  async previews(messageIds: string[]): Promise<MessageLinks[] | null> {
    try {
      const data = await this.call<{ powerChatPreviews: MessageLinks[] }>(
        `query($messageIds:[String!]!,$viewerId:String){ powerChatPreviews(messageIds:$messageIds,viewerId:$viewerId){ messageId pending previews { link site author title text at picture { path width height large } player { kind id start tall } message { ${MESSAGE} } } } }`,
        { messageIds, viewerId: this.viewerId },
      );
      return data.powerChatPreviews;
    } catch (error) {
      if (isUnknownThere(error)) return null;
      throw error;
    }
  }

  /**
   * Closes one of them, or puts it back: for everyone on one's own message,
   * and only for oneself on someone else's. Says whether that changed
   * anything, or null on a Switchboard from before previews could be closed.
   */
  async closePreview(
    messageId: string,
    link: string,
    closed: boolean,
  ): Promise<boolean | null> {
    try {
      const data = await this.call<{ powerChatClosePreview: boolean }>(
        `mutation($messageId:String!,$link:String!,$closed:Boolean!,$viewerId:String){ powerChatClosePreview(messageId:$messageId,link:$link,closed:$closed,viewerId:$viewerId) }`,
        { messageId, link, closed, viewerId: this.viewerId },
      );
      return data.powerChatClosePreview;
    } catch (error) {
      if (/cannot query field/i.test((error as Error).message)) return null;
      throw error;
    }
  }

  /** What is pinned there, the newest first; null from a server without pins. */
  async pins(
    serverId: string,
    channelId: string,
    withMessages: boolean,
  ): Promise<Pin[] | null> {
    if (withoutPins.has(this.graphqlBase)) return null;
    try {
      const data = await this.call<{ powerChatPins: Pin[] }>(
        `query($serverId:String!,$channelId:String!,$messages:Boolean,$viewerId:String){ powerChatPins(serverId:$serverId,channelId:$channelId,messages:$messages,viewerId:$viewerId){ messageId pinnedById pinnedByName pinnedAt message { ${MESSAGE} } } }`,
        {
          serverId,
          channelId,
          messages: withMessages,
          viewerId: this.viewerId,
        },
      );
      return data.powerChatPins;
    } catch (error) {
      if (!isUnknownThere(error)) throw error;
      withoutPins.add(this.graphqlBase);
      return null;
    }
  }

  /** Pins a message, or takes its pin away. Says whether that changed anything. */
  async pin(
    serverId: string,
    messageId: string,
    pinned: boolean,
    actorId: string,
  ): Promise<boolean> {
    const data = await this.call<{ powerChatPin: boolean }>(
      `mutation($serverId:String!,$messageId:String!,$pinned:Boolean!,$actorId:String!){ powerChatPin(serverId:$serverId,messageId:$messageId,pinned:$pinned,actorId:$actorId) }`,
      { serverId, messageId, pinned, actorId },
    );
    return data.powerChatPin;
  }

  /**
   * The meeting behind a guest link of this Switchboard's Calendar, or null.
   * Nothing about the reader goes along: whoever has the link may know this.
   */
  async meetingBehind(link: string): Promise<Meeting | null> {
    const meeting = meetingLinkIn(link);
    if (!meeting || meeting.origin !== new URL(this.graphqlBase).origin)
      return null;
    const response = await fetch(meeting.look, {
      method: "POST",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      body: JSON.stringify({ link: meeting.key }),
      signal: AbortSignal.timeout(10_000),
    });
    return response.ok ? ((await response.json()) as Meeting) : null;
  }

  /** The picture of such a preview. */
  async fetchPicture(path: string): Promise<Blob> {
    const response = await fetch(this.urlOf(path), {
      headers: await authorization(),
    });
    if (!response.ok) throw new ChatApiError("This picture isn't available.");
    return response.blob();
  }

  /**
   * A message's file, fetched with the signed-in user's token. A file whose
   * upload is still finishing is tried again a few times.
   */
  async fetchFile(
    filesPath: string,
    messageId: string,
    fileId: string,
    signal?: AbortSignal,
    part?: { start: number; end: number; size: number },
    progress?: (percent: number) => void,
  ): Promise<Blob> {
    const url = this.fileUrl(filesPath, messageId, fileId);
    for (let attempt = 0; ; attempt++) {
      const response = await fetch(url, {
        headers: {
          ...(await authorization()),
          ...(part && { range: `bytes=${part.start}-${part.end - 1}` }),
        },
        cache: part ? "no-store" : "default",
        signal,
      });
      if (part && response.ok) {
        const { start, end, size } = part;
        if (
          response.status !== 206 ||
          response.headers.get("content-range") !==
            `bytes ${start}-${end - 1}/${size}`
        ) {
          // Older servers answer with the whole movie. Never read that body.
          await response.body?.cancel();
          throw new ChatApiError("File ranges aren't available.");
        }
      }
      if (response.ok)
        return progress && !part
          ? videoBlob(response, progress)
          : response.blob();
      if (response.status === 409 && attempt < 6) {
        await new Promise<void>((resolve, reject) => {
          const cancel = () => {
            clearTimeout(timer);
            reject(signal?.reason);
          };
          const timer = setTimeout(
            () => {
              signal?.removeEventListener("abort", cancel);
              resolve();
            },
            1500 * (attempt + 1),
          );
          if (signal?.aborted) cancel();
          else signal?.addEventListener("abort", cancel, { once: true });
        });
        continue;
      }
      throw new ChatApiError(
        response.status === 404
          ? "This file isn't available."
          : response.status === 451
            ? "This file was blocked: it looks infected."
            : `No file in the answer (${response.status})`,
        undefined,
        response.status,
      );
    }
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

  /**
   * Tells the server this window is closing, so that notifications start at
   * once. A closing page can only send a beacon: no token, but the window's
   * random id is enough to end its own activity, and good for nothing else.
   */
  leave(leavePath: string, windowId: string): void {
    const { origin } = new URL(this.graphqlBase);
    navigator.sendBeacon(
      `${origin}${leavePath}/${encodeURIComponent(windowId)}`,
    );
  }

  async heartbeat(args: {
    serverId: string;
    userId: string;
    userName: string;
    avatarColor?: string | null;
    voiceChannelId?: string | null;
    muted?: boolean;
    hand?: boolean;
    leaving?: boolean;
    windowId?: string;
    /** Whether this window is in use now. */
    active?: boolean;
    /** This browser's push endpoint, while the window plays its own sound. */
    chimes?: string | null;
  }): Promise<PresenceUser[]> {
    const data = await this.call<{ powerChatHeartbeat: PresenceUser[] }>(
      HEARTBEAT,
      args,
    );
    return data.powerChatHeartbeat;
  }

  // ── direct conversations and groups ─────────────────────────────────────

  /** None on a Switchboard from before there were any. */
  async talks(): Promise<Talk[]> {
    return this.withNewer("banned", async (banned) => {
      const data = await this.call<{ powerChatConversations: Talk[] }>(
        `query($viewerId:String!){ powerChatConversations(viewerId:$viewerId){ id kind name createdBy createdAt lastMessageAt unread muted participants { userId userName avatarColor online blocked ${banned} } } }`,
        { viewerId: this.viewerId },
      );
      return data.powerChatConversations;
    }).catch((error: unknown) => {
      if (isUnknownThere(error)) return [];
      throw error;
    });
  }

  /** Whether the list above lacks something the server has stored. */
  async talksCatchingUp(): Promise<boolean> {
    const data = await this.call<{ powerChatConversationsCatchingUp: boolean }>(
      `query($viewerId:String!){ powerChatConversationsCatchingUp(viewerId:$viewerId) }`,
      { viewerId: this.viewerId },
    );
    return data.powerChatConversationsCatchingUp;
  }

  /** Whether new messages may stay out of the list for good; see `catchingUp`. */
  async indexStopped(): Promise<boolean> {
    const data = await this.call<{ powerChatIndexStopped: boolean }>(
      `{ powerChatIndexStopped }`,
    );
    return data.powerChatIndexStopped;
  }

  /** When a server said that it doesn't know whom a call reached. */
  private noReachAt = -Infinity;

  /** The calls in one's conversations; null where the server has none yet. */
  async calls(
    /** Tells one's windows apart: each may come to a call late. */
    windowId?: string,
  ): Promise<TalkCall[] | null> {
    // Asked for again later: the server may have been updated since.
    const reach = Date.now() - this.noReachAt > REACH_AGAIN_MS;
    try {
      const data = await this.call<{ powerChatCalls: TalkCall[] }>(
        `query($viewerId:String!${reach ? ",$windowId:String" : ""}){ powerChatCalls(viewerId:$viewerId${reach ? ",windowId:$windowId" : ""}){ id conversationId kind title callerId callerName callerColor video startedAt answeredAt ringing people${reach ? " reach { userId state unheard }" : ""} } }`,
        { viewerId: this.viewerId, ...(reach && { windowId }) },
      );
      return data.powerChatCalls;
    } catch (error) {
      const { message } = error as Error;
      if (!/cannot query field|unknown argument/i.test(message)) throw error;
      // A server with calls, from before it knew whom they reach.
      if (!reach || !/"(reach|windowId)"/.test(message)) return null;
      this.noReachAt = Date.now();
      return this.calls(windowId);
    }
  }

  /** Rings the others in a conversation whose voice channel one is in. */
  async ring(
    conversationId: string,
    userId: string,
    video: boolean,
  ): Promise<void> {
    await this.call(
      `mutation($serverId:String!,$userId:String!,$video:Boolean){ powerChatRing(serverId:$serverId,userId:$userId,video:$video) }`,
      { serverId: conversationId, userId, video },
    );
  }

  /** Takes a call or declines it, on all devices; false once it is over. */
  async answerCall(
    conversationId: string,
    userId: string,
    accept: boolean,
    windowId: string,
    /** This browser's push endpoint, which needs no word of it. */
    endpoint: string | null,
  ): Promise<boolean> {
    const data = await this.call<{ powerChatAnswer: boolean }>(
      `mutation($serverId:String!,$userId:String!,$accept:Boolean!,$windowId:String!,$endpoint:String){ powerChatAnswer(serverId:$serverId,userId:$userId,accept:$accept,windowId:$windowId,endpoint:$endpoint) }`,
      { serverId: conversationId, userId, accept, windowId, endpoint },
    );
    return data.powerChatAnswer;
  }

  /** Who is on a server, and in which voice room, without showing up there. */
  async presence(serverId: string): Promise<PresenceUser[]> {
    const data = await this.call<{ powerChatPresence: PresenceUser[] }>(
      `query($serverId:String!,$viewerId:String){ powerChatPresence(serverId:$serverId,viewerId:$viewerId){ userId userName avatarColor voiceChannelId muted handSince lastSeen } }`,
      { serverId, viewerId: this.viewerId },
    );
    return data.powerChatPresence;
  }

  /** Starts a conversation with members of a server; its id. */
  async startTalk(
    serverId: string,
    userIds: string[],
    name: string | null,
  ): Promise<string> {
    const data = await this.call<{ powerChatStartConversation: string }>(
      `mutation($serverId:String!,$actorId:String!,$userIds:[String!]!,$name:String){ powerChatStartConversation(serverId:$serverId,actorId:$actorId,userIds:$userIds,name:$name) }`,
      { serverId, actorId: this.viewerId, userIds, name },
    );
    return data.powerChatStartConversation;
  }

  async addToTalk(
    conversationId: string,
    serverId: string,
    userIds: string[],
  ): Promise<void> {
    await this.call(
      `mutation($conversationId:String!,$actorId:String!,$serverId:String!,$userIds:[String!]!){ powerChatAddToConversation(conversationId:$conversationId,actorId:$actorId,serverId:$serverId,userIds:$userIds) }`,
      { conversationId, actorId: this.viewerId, serverId, userIds },
    );
  }

  /** Removes someone from a group, or leaves it. */
  async removeFromTalk(conversationId: string, userId: string): Promise<void> {
    await this.call(
      `mutation($conversationId:String!,$actorId:String!,$userId:String!){ powerChatRemoveFromConversation(conversationId:$conversationId,actorId:$actorId,userId:$userId) }`,
      { conversationId, actorId: this.viewerId, userId },
    );
  }

  async renameTalk(conversationId: string, name: string): Promise<void> {
    await this.call(
      `mutation($conversationId:String!,$actorId:String!,$name:String){ powerChatRenameConversation(conversationId:$conversationId,actorId:$actorId,name:$name) }`,
      { conversationId, actorId: this.viewerId, name },
    );
  }

  async closeTalk(conversationId: string): Promise<void> {
    await this.call(
      `mutation($conversationId:String!,$actorId:String!){ powerChatCloseConversation(conversationId:$conversationId,actorId:$actorId) }`,
      { conversationId, actorId: this.viewerId },
    );
  }

  async block(userId: string, blocked: boolean): Promise<void> {
    await this.call(
      `mutation($actorId:String!,$userId:String!,$blocked:Boolean!){ powerChatBlock(actorId:$actorId,userId:$userId,blocked:$blocked) }`,
      { actorId: this.viewerId, userId, blocked },
    );
  }

  // ── keeping people out ──────────────────────────────────────────────────

  async moderation(serverId: string, actorId: string): Promise<Moderation> {
    const newer = "driveAccess driveStays otherWay givesBack";
    return this.withNewer(newer, async (more) => {
      const data = await this.call<{ powerChatModeration: Moderation }>(
        `query($serverId:String!,$actorId:String!){ powerChatModeration(serverId:$serverId,actorId:$actorId){ guests checksIdentity bans { userId userName reason bannedBy bannedAt ${more} } } }`,
        { serverId, actorId },
      );
      return data.powerChatModeration;
    });
  }

  /** What banning someone would do; null from a server from before 1.17.0. */
  async banEffect(
    serverId: string,
    actorId: string,
    userId: string,
  ): Promise<BanEffect | null> {
    try {
      const data = await this.call<{ powerChatBanEffect: BanEffect }>(
        `query($serverId:String!,$actorId:String!,$userId:String!){ powerChatBanEffect(serverId:$serverId,actorId:$actorId,userId:$userId){ drive level refused driveOpen guest guestsAllowed checksIdentity otherChats } }`,
        { serverId, actorId, userId },
      );
      return data.powerChatBanEffect;
    } catch (error) {
      if (/cannot query field/i.test((error as Error).message)) return null;
      throw error;
    }
  }

  async ban(
    serverId: string,
    actorId: string,
    userId: string,
    reason: string,
    /** Only offered where {@link banEffect} answers. */
    keepGuestsOut = false,
  ): Promise<void> {
    await this.call(
      `mutation($serverId:String!,$actorId:String!,$userId:String!,$reason:String){ powerChatBan(serverId:$serverId,actorId:$actorId,userId:$userId,reason:$reason${keepGuestsOut ? ",keepGuestsOut:true" : ""}) }`,
      { serverId, actorId, userId, reason },
    );
  }

  /** Fails with BANNED for whom a ban keeps out of a drive's chat, and passes for everyone else. */
  async checkDoor(drive: string): Promise<void> {
    await this.call(
      `query($driveId:String!){ powerChatBanned(driveId:$driveId) }`,
      { driveId: drive },
    );
  }

  /** Takes the access to the drive away that a banned person still has. */
  async closeDrive(
    serverId: string,
    actorId: string,
    userId: string,
  ): Promise<void> {
    await this.call(
      `mutation($serverId:String!,$actorId:String!,$userId:String!){ powerChatCloseDrive(serverId:$serverId,actorId:$actorId,userId:$userId) }`,
      { serverId, actorId, userId },
    );
  }

  async unban(
    serverId: string,
    actorId: string,
    userId: string,
  ): Promise<void> {
    await this.call(
      `mutation($serverId:String!,$actorId:String!,$userId:String!){ powerChatUnban(serverId:$serverId,actorId:$actorId,userId:$userId) }`,
      { serverId, actorId, userId },
    );
  }

  async allowGuests(
    serverId: string,
    actorId: string,
    allowed: boolean,
  ): Promise<void> {
    await this.call(
      `mutation($serverId:String!,$actorId:String!,$allowed:Boolean!){ powerChatAllowGuests(serverId:$serverId,actorId:$actorId,allowed:$allowed) }`,
      { serverId, actorId, allowed },
    );
  }

  // ── webhooks ────────────────────────────────────────────────────────────

  /** All webhooks of a chat, for its administrators. */
  async webhooks(serverId: string, userId: string): Promise<Webhook[]> {
    const data = await this.call<{ powerChatWebhooks: Webhook[] }>(
      `query($serverId:String!,$userId:String!){ powerChatWebhooks(serverId:$serverId,userId:$userId){ ${WEBHOOK} } }`,
      { serverId, userId },
    );
    return data.powerChatWebhooks;
  }

  /** What came to one lately, the newest first. */
  async webhookDeliveries(
    serverId: string,
    userId: string,
    webhookId: string,
  ): Promise<WebhookDelivery[]> {
    const data = await this.call<{
      powerChatWebhookDeliveries: WebhookDelivery[];
    }>(
      `query($serverId:String!,$userId:String!,$webhookId:String!){ powerChatWebhookDeliveries(serverId:$serverId,userId:$userId,webhookId:$webhookId){ ${DELIVERY} } }`,
      { serverId, userId, webhookId },
    );
    return data.powerChatWebhookDeliveries;
  }

  /** How the webhooks of a chat look, for everyone in it. */
  async webhookFaces(serverId: string): Promise<WebhookFace[]> {
    const data = await this.call<{ powerChatWebhookFaces: WebhookFace[] }>(
      `query($serverId:String!,$viewerId:String!){ powerChatWebhookFaces(serverId:$serverId,viewerId:$viewerId){ id name color picture } }`,
      { serverId, viewerId: this.viewerId },
    );
    return data.powerChatWebhookFaces;
  }

  /** Makes a webhook, or changes the one with that id. */
  async saveWebhook(
    serverId: string,
    userId: string,
    webhookId: string | null,
    input: WebhookInput,
  ): Promise<Webhook> {
    const data = await this.call<{ powerChatSaveWebhook: Webhook }>(
      `mutation($serverId:String!,$userId:String!,$webhookId:String,$name:String!,$color:String,$picture:String,$channelId:String!,$signature:PowerChatWebhookSignature!,$signatureHeader:String,$secret:String,$mentions:Boolean!){ powerChatSaveWebhook(serverId:$serverId,userId:$userId,webhookId:$webhookId,name:$name,color:$color,picture:$picture,channelId:$channelId,signature:$signature,signatureHeader:$signatureHeader,secret:$secret,mentions:$mentions){ ${WEBHOOK} } }`,
      { serverId, userId, webhookId, ...input },
    );
    return data.powerChatSaveWebhook;
  }

  /** Not paused any more, it is the caller who answers for it. */
  async pauseWebhook(
    serverId: string,
    userId: string,
    webhookId: string,
    paused: boolean,
  ): Promise<Webhook> {
    const data = await this.call<{ powerChatPauseWebhook: Webhook }>(
      `mutation($serverId:String!,$userId:String!,$webhookId:String!,$paused:Boolean!){ powerChatPauseWebhook(serverId:$serverId,userId:$userId,webhookId:$webhookId,paused:$paused){ ${WEBHOOK} } }`,
      { serverId, userId, webhookId, paused },
    );
    return data.powerChatPauseWebhook;
  }

  /** Gives it a new address; the old one is dead at once. */
  async renewWebhook(
    serverId: string,
    userId: string,
    webhookId: string,
  ): Promise<Webhook> {
    const data = await this.call<{ powerChatRenewWebhook: Webhook }>(
      `mutation($serverId:String!,$userId:String!,$webhookId:String!){ powerChatRenewWebhook(serverId:$serverId,userId:$userId,webhookId:$webhookId){ ${WEBHOOK} } }`,
      { serverId, userId, webhookId },
    );
    return data.powerChatRenewWebhook;
  }

  /** Has it write a test message, and says how that went. */
  async testWebhook(
    serverId: string,
    userId: string,
    webhookId: string,
  ): Promise<WebhookDelivery> {
    const data = await this.call<{ powerChatTestWebhook: WebhookDelivery }>(
      `mutation($serverId:String!,$userId:String!,$webhookId:String!){ powerChatTestWebhook(serverId:$serverId,userId:$userId,webhookId:$webhookId){ ${DELIVERY} } }`,
      { serverId, userId, webhookId },
    );
    return data.powerChatTestWebhook;
  }

  async deleteWebhook(
    serverId: string,
    userId: string,
    webhookId: string,
  ): Promise<void> {
    await this.call(
      `mutation($serverId:String!,$userId:String!,$webhookId:String!){ powerChatDeleteWebhook(serverId:$serverId,userId:$userId,webhookId:$webhookId) }`,
      { serverId, userId, webhookId },
    );
  }

  /** A webhook's whole address, to give to its service. */
  webhookUrl({ url }: Pick<Webhook, "url">): string {
    return new URL(url, new URL(this.graphqlBase).origin).toString();
  }

  // ── bots ────────────────────────────────────────────────────────────────

  /** Only where they are known: these are asked for once it told so. */
  private get readsApps(): boolean {
    return withBotApps.has(this.graphqlBase);
  }
  private get hasTasks(): boolean {
    return withBotTasks.has(this.graphqlBase);
  }
  /** Asks for apps, also with what only newer servers tell of them. */
  private withAppFields<T>(ask: (fields: string) => Promise<T>): Promise<T> {
    const changes = withBotChanges.has(this.graphqlBase);
    const fields = `${BOT_APP}${changes ? BOT_APP_CHANGES : ""}`;
    const withGone = (fields: string) =>
      this.withNewer(" gone", (gone) => ask(`${fields}${gone}`));
    return changes
      ? this.withNewer(" changesHidden", (hidden) =>
          withGone(`${fields}${hidden}`),
        )
      : withGone(fields);
  }
  private get botFields(): string {
    return this.botFieldsWith(this.linksComputers ? BOT_COMPUTER : "");
  }
  private botFieldsWith(computer: string): string {
    return `${BOT}${computer}${this.readsApps ? " apps" : ""}${this.hasTasks ? " taskLimitUsd taskMinutes" : ""}`;
  }
  /** Whether computers can be linked there: known once its bots were asked for. */
  get linksComputers(): boolean {
    return withComputers.has(this.graphqlBase);
  }
  /** What the program on somebody's computer talks to. */
  get computersBase(): string {
    return new URL("/api/@froid1911/power-chat", this.graphqlBase).toString();
  }

  /** All bots of a chat, for its administrators. */
  async bots(serverId: string, userId: string): Promise<Bot[]> {
    return this.withNewer(
      BOT_COMPUTER,
      async (computer) => {
        const data = await this.call<{ powerChatBots: Bot[] }>(
          `query($serverId:String!,$userId:String!){ powerChatBots(serverId:$serverId,userId:$userId){ ${this.botFieldsWith(computer)} } }`,
          { serverId, userId },
        );
        if (computer) withComputers.add(this.graphqlBase);
        else withComputers.delete(this.graphqlBase);
        return data.powerChatBots;
      },
      ["PowerChatBotAi", "computer"],
    );
  }

  /** What was asked of one lately, the newest first, 50 at a time. */
  async botRuns(
    serverId: string,
    userId: string,
    botId: string,
    before: string | null = null,
  ): Promise<BotRun[]> {
    const data = await this.call<{ powerChatBotRuns: BotRun[] }>(
      `query($serverId:String!,$userId:String!,$botId:String!,$before:String){ powerChatBotRuns(serverId:$serverId,userId:$userId,botId:$botId,before:$before){ id at askerId askerName channelId result reason steps read files costUsd seconds model messageId${this.readsApps ? " documents apps" : ""}${this.hasTasks ? " task" : ""}${withBotTriggers.has(this.graphqlBase) ? " byWebhook" : ""} } }`,
      { serverId, userId, botId, before },
    );
    return data.powerChatBotRuns;
  }

  /** The models a provider offers; some only list them for a key. */
  async botModels(
    serverId: string,
    userId: string,
    provider: BotProvider,
    botId: string,
  ): Promise<BotModel[]> {
    const { powerChatBotModels } = await this.withNewer(" usesTools", (newer) =>
      this.call<{ powerChatBotModels: BotModel[] }>(
        `query($serverId:String!,$userId:String!,$provider:PowerChatBotProvider!,$botId:String){ powerChatBotModels(serverId:$serverId,userId:$userId,provider:$provider,botId:$botId){ id name company keepsNothing readsPictures readsPdfs contextTokens inUsd outUsd perAnswerUsd suggested free${newer} } }`,
        { serverId, userId, provider, botId },
      ),
    );
    return powerChatBotModels;
  }

  /** The bots of a chat, as everyone in it may see them. */
  async botFaces(serverId: string): Promise<BotFace[]> {
    const { powerChatBotFaces } = await this.withNewer(" apps", (apps) =>
      this.withNewer(" modelName", (newer) =>
        this.withNewer(" onComputer", (on) =>
          this.call<{ powerChatBotFaces: BotFace[] }>(
            `query($serverId:String!,$viewerId:String!){ powerChatBotFaces(serverId:$serverId,viewerId:$viewerId){ ${BOT_FACE}${newer}${apps}${on} } }`,
            { serverId, viewerId: this.viewerId },
          ),
        ),
      ),
    );
    return powerChatBotFaces;
  }

  /** What bots are doing now, for an app that didn't hear them begin. */
  async botWork(serverId: string): Promise<BotWork[]> {
    const data = await this.call<{ powerChatBotWork: BotWork[] }>(
      `query($serverId:String!,$viewerId:String!){ powerChatBotWork(serverId:$serverId,viewerId:$viewerId){ ${BOT_WORK} } }`,
      { serverId, viewerId: this.viewerId },
    );
    return data.powerChatBotWork;
  }

  /** What they do by themselves; proposals show their times for `zone`. */
  async botJobs(
    serverId: string,
    zone: string,
    botId: string | null = null,
  ): Promise<BotJob[]> {
    const data = await this.call<{ powerChatBotJobs: BotJob[] }>(
      `query($serverId:String!,$viewerId:String!,$botId:String,$zone:String){ powerChatBotJobs(serverId:$serverId,viewerId:$viewerId,botId:$botId,zone:$zone){ ${BOT_JOB} } }`,
      { serverId, viewerId: this.viewerId, botId, zone },
    );
    return data.powerChatBotJobs;
  }

  /** One of them, also when it is done; null when it is gone. */
  async botJob(id: string, zone: string): Promise<BotJob | null> {
    const data = await this.call<{ powerChatBotJob: BotJob | null }>(
      `query($id:String!,$viewerId:String!,$zone:String){ powerChatBotJob(id:$id,viewerId:$viewerId,zone:$zone){ ${BOT_JOB} } }`,
      { id, viewerId: this.viewerId, zone },
    );
    return data.powerChatBotJob;
  }

  /** Adds one, or changes the one with that id. */
  async saveBotJob(
    serverId: string,
    id: string | null,
    input: BotJobInput,
  ): Promise<BotJob> {
    const data = await this.call<{ powerChatSaveBotJob: BotJob }>(
      `mutation($serverId:String!,$userId:String!,$id:String,$botId:String!,$channelId:String!,$title:String!,$task:String!,$when:PowerChatBotJobWhenInput!){ powerChatSaveBotJob(serverId:$serverId,userId:$userId,id:$id,botId:$botId,channelId:$channelId,title:$title,task:$task,when:$when){ ${BOT_JOB} } }`,
      { serverId, userId: this.viewerId, id, ...input },
    );
    return data.powerChatSaveBotJob;
  }

  /** Yes or no to one that a bot proposed. */
  async decideBotJob(id: string, yes: boolean, zone: string): Promise<BotJob> {
    const data = await this.call<{ powerChatDecideBotJob: BotJob }>(
      `mutation($id:String!,$userId:String!,$yes:Boolean!,$zone:String!){ powerChatDecideBotJob(id:$id,userId:$userId,yes:$yes,zone:$zone){ ${BOT_JOB} } }`,
      { id, userId: this.viewerId, yes, zone },
    );
    return data.powerChatDecideBotJob;
  }

  async pauseBotJob(id: string, paused: boolean): Promise<BotJob> {
    const data = await this.call<{ powerChatPauseBotJob: BotJob }>(
      `mutation($id:String!,$userId:String!,$paused:Boolean!){ powerChatPauseBotJob(id:$id,userId:$userId,paused:$paused){ ${BOT_JOB} } }`,
      { id, userId: this.viewerId, paused },
    );
    return data.powerChatPauseBotJob;
  }

  async runBotJob(id: string): Promise<BotJob> {
    const data = await this.call<{ powerChatRunBotJob: BotJob }>(
      `mutation($id:String!,$userId:String!){ powerChatRunBotJob(id:$id,userId:$userId){ ${BOT_JOB} } }`,
      { id, userId: this.viewerId },
    );
    return data.powerChatRunBotJob;
  }

  async deleteBotJob(id: string): Promise<void> {
    await this.call(
      `mutation($id:String!,$userId:String!){ powerChatDeleteBotJob(id:$id,userId:$userId) }`,
      { id, userId: this.viewerId },
    );
  }

  /** What a bot does when a webhook writes. For administrators. */
  async botTriggers(serverId: string, botId: string): Promise<BotTrigger[]> {
    const data = await this.call<{ powerChatBotTriggers: BotTrigger[] }>(
      `query($serverId:String!,$userId:String!,$botId:String){ powerChatBotTriggers(serverId:$serverId,userId:$userId,botId:$botId){ ${BOT_TRIGGER} } }`,
      { serverId, userId: this.viewerId, botId },
    );
    return data.powerChatBotTriggers;
  }

  /** Adds one, or changes the one with that id. */
  async saveBotTrigger(
    serverId: string,
    id: string | null,
    input: BotTriggerInput,
  ): Promise<BotTrigger> {
    const data = await this.call<{ powerChatSaveBotTrigger: BotTrigger }>(
      `mutation($serverId:String!,$userId:String!,$id:String,$botId:String!,$webhookId:String!,$title:String!,$task:String!,$dailyLimitUsd:Float!){ powerChatSaveBotTrigger(serverId:$serverId,userId:$userId,id:$id,botId:$botId,webhookId:$webhookId,title:$title,task:$task,dailyLimitUsd:$dailyLimitUsd){ ${BOT_TRIGGER} } }`,
      { serverId, userId: this.viewerId, id, ...input },
    );
    return data.powerChatSaveBotTrigger;
  }

  async pauseBotTrigger(
    serverId: string,
    id: string,
    paused: boolean,
  ): Promise<BotTrigger> {
    const data = await this.call<{ powerChatPauseBotTrigger: BotTrigger }>(
      `mutation($serverId:String!,$userId:String!,$id:String!,$paused:Boolean!){ powerChatPauseBotTrigger(serverId:$serverId,userId:$userId,id:$id,paused:$paused){ ${BOT_TRIGGER} } }`,
      { serverId, userId: this.viewerId, id, paused },
    );
    return data.powerChatPauseBotTrigger;
  }

  async deleteBotTrigger(serverId: string, id: string): Promise<void> {
    await this.call(
      `mutation($serverId:String!,$userId:String!,$id:String!){ powerChatDeleteBotTrigger(serverId:$serverId,userId:$userId,id:$id) }`,
      { serverId, userId: this.viewerId, id },
    );
  }

  /** What cards of changes show; those that are gone are left out. */
  async botChanges(ids: string[]): Promise<BotChange[]> {
    const data = await this.withNewer(NEEDS_SIGNATURE, (more) =>
      this.call<Record<string, BotChange | null>>(
        `query($viewerId:String!,${ids.map((_, i) => `$id${i}:String!`).join()}){ ${ids
          .map(
            (_, i) =>
              `c${i}:powerChatBotChange(id:$id${i},viewerId:$viewerId){ ${BOT_CHANGE}${more} }`,
          )
          .join(" ")} }`,
        {
          viewerId: this.viewerId,
          ...Object.fromEntries(ids.map((id, i) => [`id${i}`, id])),
        },
      ),
    );
    return Object.values(data).filter((change) => change !== null);
  }

  async botChangeToSign(id: string): Promise<unknown> {
    const data = await this.call<{ powerChatBotChangeToSign: unknown }>(
      `query($id:String!,$userId:String!){ powerChatBotChangeToSign(id:$id,userId:$userId) }`,
      { id, userId: this.viewerId },
    );
    return data.powerChatBotChangeToSign;
  }

  /** Lets one happen, or declines it; whoever came second gets what came of it. */
  async decideBotChange(
    id: string,
    yes: boolean,
    signed?: ToSign[],
  ): Promise<BotChange> {
    const decide = (more: string) =>
      this.call<{ powerChatDecideBotChange: BotChange }>(
        `mutation($id:String!,$userId:String!,$yes:Boolean!${signed ? ",$signed:Unknown!" : ""}){ powerChatDecideBotChange(id:$id,userId:$userId,yes:$yes${signed ? ",signed:$signed" : ""}){ ${BOT_CHANGE}${more} } }`,
        { id, userId: this.viewerId, yes, signed },
      );
    const data = signed
      ? await decide(NEEDS_SIGNATURE)
      : await this.withNewer(NEEDS_SIGNATURE, decide);
    return data.powerChatDecideBotChange;
  }

  /** Makes a bot, or changes the one with that id. */
  async saveBot(
    serverId: string,
    userId: string,
    botId: string | null,
    { taskLimitUsd, taskMinutes, ...input }: BotInput,
  ): Promise<Bot> {
    const [asks, gives, tasks] = this.hasTasks
      ? [
          ",$taskLimitUsd:Float,$taskMinutes:Int",
          ",taskLimitUsd:$taskLimitUsd,taskMinutes:$taskMinutes",
          { taskLimitUsd, taskMinutes },
        ]
      : ["", "", {}];
    const data = await this.call<{ powerChatSaveBot: Bot }>(
      `mutation($serverId:String!,$userId:String!,$botId:String,$name:String!,$color:String,$picture:String,$purpose:String!,$instructions:String!,$examples:[String!]!,$model:String,$strictPrivacy:Boolean!,$makesPictures:Boolean!,$askers:PowerChatBotAskers!,$askerIds:[String!]!,$directAskers:PowerChatBotDirectAskers!,$directAskerIds:[String!]!,$monthlyLimitUsd:Float!,$dailyLimitUsd:Float!,$questionsPerPerson:Int!${asks}){ powerChatSaveBot(serverId:$serverId,userId:$userId,botId:$botId,name:$name,color:$color,picture:$picture,purpose:$purpose,instructions:$instructions,examples:$examples,model:$model,strictPrivacy:$strictPrivacy,makesPictures:$makesPictures,askers:$askers,askerIds:$askerIds,directAskers:$directAskers,directAskerIds:$directAskerIds,monthlyLimitUsd:$monthlyLimitUsd,dailyLimitUsd:$dailyLimitUsd,questionsPerPerson:$questionsPerPerson${gives}){ ${this.botFields} } }`,
      { serverId, userId, botId, ...input, ...tasks },
    );
    return data.powerChatSaveBot;
  }

  /** Lets it into a channel, or changes what it does there. */
  async setBotChannel(
    serverId: string,
    userId: string,
    botId: string,
    channelId: string,
    listening: BotListening,
    olderMessages: boolean,
  ): Promise<Bot> {
    const data = await this.call<{ powerChatSetBotChannel: Bot }>(
      `mutation($serverId:String!,$userId:String!,$botId:String!,$channelId:String!,$listening:PowerChatBotListening!,$olderMessages:Boolean!){ powerChatSetBotChannel(serverId:$serverId,userId:$userId,botId:$botId,channelId:$channelId,listening:$listening,olderMessages:$olderMessages){ ${this.botFields} } }`,
      { serverId, userId, botId, channelId, listening, olderMessages },
    );
    return data.powerChatSetBotChannel;
  }

  async removeBotChannel(
    serverId: string,
    userId: string,
    botId: string,
    channelId: string,
  ): Promise<Bot> {
    const data = await this.call<{ powerChatRemoveBotChannel: Bot }>(
      `mutation($serverId:String!,$userId:String!,$botId:String!,$channelId:String!){ powerChatRemoveBotChannel(serverId:$serverId,userId:$userId,botId:$botId,channelId:$channelId){ ${this.botFields} } }`,
      { serverId, userId, botId, channelId },
    );
    return data.powerChatRemoveBotChannel;
  }

  /** Hands over a key. The provider is asked first; a refused one isn't kept. */
  async setBotKey(
    serverId: string,
    userId: string,
    botId: string,
    provider: BotKeyProvider,
    key: string,
  ): Promise<Bot> {
    const data = await this.call<{ powerChatSetBotKey: Bot }>(
      `mutation($serverId:String!,$userId:String!,$botId:String!,$provider:PowerChatBotProvider!,$key:String!){ powerChatSetBotKey(serverId:$serverId,userId:$userId,botId:$botId,provider:$provider,key:$key){ ${this.botFields} } }`,
      { serverId, userId, botId, provider, key },
    );
    return data.powerChatSetBotKey;
  }

  async removeBotKey(
    serverId: string,
    userId: string,
    botId: string,
  ): Promise<Bot> {
    const data = await this.call<{ powerChatRemoveBotKey: Bot }>(
      `mutation($serverId:String!,$userId:String!,$botId:String!){ powerChatRemoveBotKey(serverId:$serverId,userId:$userId,botId:$botId){ ${this.botFields} } }`,
      { serverId, userId, botId },
    );
    return data.powerChatRemoveBotKey;
  }

  /** The caller's own computers, also those that wait to be allowed. */
  async computers(serverId: string, userId: string): Promise<Computer[]> {
    const data = await this.call<{ powerChatComputers: Computer[] }>(
      `query($serverId:String!,$userId:String!){ powerChatComputers(serverId:$serverId,userId:$userId){ ${COMPUTER} } }`,
      { serverId, userId },
    );
    return data.powerChatComputers;
  }

  /** A code for linking one. It ends the one before. */
  async linkComputer(
    serverId: string,
    userId: string,
    botId: string,
  ): Promise<{ code: string; until: string }> {
    const data = await this.call<{
      powerChatLinkComputer: { code: string; until: string };
    }>(
      `mutation($serverId:String!,$userId:String!,$botId:String!){ powerChatLinkComputer(serverId:$serverId,userId:$userId,botId:$botId){ code until } }`,
      { serverId, userId, botId },
    );
    return data.powerChatLinkComputer;
  }

  /** Lets one join that waits for it, or sends it away: then null. */
  async allowComputer(
    serverId: string,
    userId: string,
    computerId: string,
    allowed: boolean,
  ): Promise<Computer | null> {
    const data = await this.call<{ powerChatAllowComputer: Computer | null }>(
      `mutation($serverId:String!,$userId:String!,$computerId:String!,$allowed:Boolean!){ powerChatAllowComputer(serverId:$serverId,userId:$userId,computerId:$computerId,allowed:$allowed){ ${COMPUTER} } }`,
      { serverId, userId, computerId, allowed },
    );
    return data.powerChatAllowComputer;
  }

  async removeComputer(
    serverId: string,
    userId: string,
    computerId: string,
  ): Promise<void> {
    await this.call(
      `mutation($serverId:String!,$userId:String!,$computerId:String!){ powerChatRemoveComputer(serverId:$serverId,userId:$userId,computerId:$computerId) }`,
      { serverId, userId, computerId },
    );
  }

  /** Has a bot think through one. A key that it had is removed. */
  async setBotComputer(
    serverId: string,
    userId: string,
    botId: string,
    computerId: string,
    offerId: string,
  ): Promise<Bot> {
    const data = await this.call<{ powerChatSetBotComputer: Bot }>(
      `mutation($serverId:String!,$userId:String!,$botId:String!,$computerId:String!,$offerId:String!){ powerChatSetBotComputer(serverId:$serverId,userId:$userId,botId:$botId,computerId:$computerId,offerId:$offerId){ ${this.botFields} } }`,
      { serverId, userId, botId, computerId, offerId },
    );
    return data.powerChatSetBotComputer;
  }

  /** Where to sign in with OpenRouter, which then leads back to `returnTo`. */
  async beginBotLogin(
    serverId: string,
    userId: string,
    botId: string,
    returnTo: string,
  ): Promise<string> {
    const data = await this.call<{ powerChatBeginBotLogin: string }>(
      `mutation($serverId:String!,$userId:String!,$botId:String!,$returnTo:String!){ powerChatBeginBotLogin(serverId:$serverId,userId:$userId,botId:$botId,returnTo:$returnTo) }`,
      { serverId, userId, botId, returnTo },
    );
    return data.powerChatBeginBotLogin;
  }

  /** Turns what OpenRouter sent along into the bot's key, on the server. */
  async finishBotLogin(
    serverId: string,
    userId: string,
    state: string,
    code: string,
  ): Promise<Bot> {
    const data = await this.call<{ powerChatFinishBotLogin: Bot }>(
      `mutation($serverId:String!,$userId:String!,$state:String!,$code:String!){ powerChatFinishBotLogin(serverId:$serverId,userId:$userId,state:$state,code:$code){ ${this.botFields} } }`,
      { serverId, userId, state, code },
    );
    return data.powerChatFinishBotLogin;
  }

  /** Asks it something that nobody else sees. */
  async tryBot(
    serverId: string,
    userId: string,
    botId: string,
    text: string,
    before: ReadonlyArray<{ mine: boolean; text: string }>,
  ): Promise<BotTrial> {
    const data = await this.call<{ powerChatTryBot: BotTrial }>(
      `mutation($serverId:String!,$userId:String!,$botId:String!,$text:String!,$before:String){ powerChatTryBot(serverId:$serverId,userId:$userId,botId:$botId,text:$text,before:$before){ text reaction files { fileName mimeType dataUrl } silent failed read${this.readsApps ? " documents" : ""} costUsd seconds } }`,
      { serverId, userId, botId, text, before: JSON.stringify(before) },
      BOT_MS,
    );
    return data.powerChatTryBot;
  }

  /** The apps a bot reads. */
  async botApps(
    serverId: string,
    userId: string,
    botId: string,
  ): Promise<BotApp[]> {
    const data = await this.withAppFields((fields) =>
      this.call<{ powerChatBotApps: BotApp[] }>(
        `query($serverId:String!,$userId:String!,$botId:String!){ powerChatBotApps(serverId:$serverId,userId:$userId,botId:$botId){ ${fields} } }`,
        { serverId, userId, botId },
      ),
    );
    return data.powerChatBotApps;
  }

  /** What its owner may open here, also what it reads already. */
  async botAppChoices(
    serverId: string,
    userId: string,
    botId: string,
  ): Promise<BotAppChoice[]> {
    const data = await this.call<{ powerChatBotAppChoices: BotAppChoice[] }>(
      `query($serverId:String!,$userId:String!,$botId:String!){ powerChatBotAppChoices(serverId:$serverId,userId:$userId,botId:$botId){ ${BOT_APP_CHOICE} } }`,
      { serverId, userId, botId },
    );
    return data.powerChatBotAppChoices;
  }

  /** One of them. An older server only tells them all, which takes longer. */
  async botAppChoice(
    serverId: string,
    userId: string,
    botId: string,
    driveId: string,
  ): Promise<BotAppChoice | null> {
    const isIt = (choice: BotAppChoice) => choice.driveId === driveId;
    return this.withNewer(ONE_CHOICE, async (one) => {
      if (!one) {
        const all = await this.botAppChoices(serverId, userId, botId);
        return all.find(isIt) ?? null;
      }
      const data = await this.call<{
        powerChatBotAppChoice: BotAppChoice | null;
      }>(
        `query($serverId:String!,$userId:String!,$botId:String!,$driveId:String!){ ${one}(serverId:$serverId,userId:$userId,botId:$botId,driveId:$driveId){ ${BOT_APP_CHOICE} } }`,
        { serverId, userId, botId, driveId },
      );
      return data.powerChatBotAppChoice;
    });
  }

  /** Lets it read an app, or other things in one it reads. */
  async setBotApp(
    serverId: string,
    userId: string,
    botId: string,
    driveId: string,
    reads: { topics: string[] | null; types: string[] | null },
  ): Promise<BotApp[]> {
    const data = await this.withAppFields((fields) =>
      this.call<{ powerChatSetBotApp: BotApp[] }>(
        `mutation($serverId:String!,$userId:String!,$botId:String!,$driveId:String!,$topics:[String!],$types:[String!]){ powerChatSetBotApp(serverId:$serverId,userId:$userId,botId:$botId,driveId:$driveId,topics:$topics,types:$types){ ${fields} } }`,
        { serverId, userId, botId, driveId, ...reads },
      ),
    );
    return data.powerChatSetBotApp;
  }

  async removeBotApp(
    serverId: string,
    userId: string,
    botId: string,
    driveId: string,
  ): Promise<BotApp[]> {
    const data = await this.withAppFields((fields) =>
      this.call<{ powerChatRemoveBotApp: BotApp[] }>(
        `mutation($serverId:String!,$userId:String!,$botId:String!,$driveId:String!){ powerChatRemoveBotApp(serverId:$serverId,userId:$userId,botId:$botId,driveId:$driveId){ ${fields} } }`,
        { serverId, userId, botId, driveId },
      ),
    );
    return data.powerChatRemoveBotApp;
  }

  /** What a bot may change in an app that it reads. */
  async setBotAppChanges(
    serverId: string,
    userId: string,
    botId: string,
    driveId: string,
    changes: Array<Pick<BotAppChange, "name" | "mode">>,
  ): Promise<BotApp[]> {
    const data = await this.withAppFields((fields) =>
      this.call<{ powerChatSetBotAppChanges: BotApp[] }>(
        `mutation($serverId:String!,$userId:String!,$botId:String!,$driveId:String!,$changes:[PowerChatBotAppChangeInput!]!){ powerChatSetBotAppChanges(serverId:$serverId,userId:$userId,botId:$botId,driveId:$driveId,changes:$changes){ ${fields} } }`,
        { serverId, userId, botId, driveId, changes },
      ),
    );
    return data.powerChatSetBotAppChanges;
  }

  /** Not paused any more, it is the caller who answers for it. */
  async pauseBot(
    serverId: string,
    userId: string,
    botId: string,
    paused: boolean,
  ): Promise<Bot> {
    const data = await this.call<{ powerChatPauseBot: Bot }>(
      `mutation($serverId:String!,$userId:String!,$botId:String!,$paused:Boolean!){ powerChatPauseBot(serverId:$serverId,userId:$userId,botId:$botId,paused:$paused){ ${this.botFields} } }`,
      { serverId, userId, botId, paused },
    );
    return data.powerChatPauseBot;
  }

  /** Ending it brings back only those that were paused this way. */
  async pauseAllBots(
    serverId: string,
    userId: string,
    paused: boolean,
  ): Promise<Bot[]> {
    const data = await this.call<{ powerChatPauseAllBots: Bot[] }>(
      `mutation($serverId:String!,$userId:String!,$paused:Boolean!){ powerChatPauseAllBots(serverId:$serverId,userId:$userId,paused:$paused){ ${this.botFields} } }`,
      { serverId, userId, paused },
    );
    return data.powerChatPauseAllBots;
  }

  async deleteBot(
    serverId: string,
    userId: string,
    botId: string,
  ): Promise<void> {
    await this.call(
      `mutation($serverId:String!,$userId:String!,$botId:String!){ powerChatDeleteBot(serverId:$serverId,userId:$userId,botId:$botId) }`,
      { serverId, userId, botId },
    );
  }

  /** Ends what a bot is working on, for good. */
  async stopBot(serverId: string, runId: string): Promise<void> {
    await this.call(
      `mutation($serverId:String!,$userId:String!,$runId:String!){ powerChatStopBot(serverId:$serverId,userId:$userId,runId:$runId) }`,
      { serverId, userId: this.viewerId, runId },
    );
  }

  /**
   * Longer work: that with these ids, at most 100, or what is under way in a
   * channel. What is gone, or not for this person, is left out.
   */
  async botTasks(
    serverId: string,
    of: { ids: string[] } | { channelId: string },
  ): Promise<BotTask[]> {
    const data = await this.call<{ powerChatBotTasks: BotTask[] }>(
      `query($serverId:String!,$viewerId:String!,$ids:[String!],$channelId:String){ powerChatBotTasks(serverId:$serverId,viewerId:$viewerId,ids:$ids,channelId:$channelId){ ${BOT_TASK} } }`,
      { serverId, viewerId: this.viewerId, ...of },
    );
    return data.powerChatBotTasks;
  }

  /** What went on in one; null once it is gone, or if it isn't for them. */
  async botRoom(taskId: string): Promise<BotRoom | null> {
    const data = await this.call<{ powerChatBotRoom: BotRoom | null }>(
      `query($taskId:String!,$viewerId:String!){ powerChatBotRoom(taskId:$taskId,viewerId:$viewerId){ task { ${BOT_TASK} } entries { ${BOT_ENTRY} } } }`,
      { taskId, viewerId: this.viewerId },
    );
    return data.powerChatBotRoom;
  }

  /** Says which of its options, or something else. False: someone has. */
  async answerBotAsk(
    taskId: string,
    askId: string,
    answer: { option: number } | { text: string },
  ): Promise<boolean> {
    const data = await this.call<{ powerChatAnswerBotAsk: boolean }>(
      `mutation($taskId:String!,$userId:String!,$askId:String!,$option:Int,$text:String){ powerChatAnswerBotAsk(taskId:$taskId,userId:$userId,askId:$askId,option:$option,text:$text) }`,
      { taskId, userId: this.viewerId, askId, ...answer },
    );
    return data.powerChatAnswerBotAsk;
  }

  /** Tells it something for its work. False: that is over. */
  async addToBotTask(taskId: string, text: string): Promise<boolean> {
    const data = await this.call<{ powerChatAddToBotTask: boolean }>(
      `mutation($taskId:String!,$userId:String!,$text:String!){ powerChatAddToBotTask(taskId:$taskId,userId:$userId,text:$text) }`,
      { taskId, userId: this.viewerId, text },
    );
    return data.powerChatAddToBotTask;
  }

  /** Silences it in one channel, or lets it answer there again. */
  async quietBot(
    serverId: string,
    botId: string,
    channelId: string,
    quiet: boolean,
  ): Promise<void> {
    await this.call(
      `mutation($serverId:String!,$userId:String!,$botId:String!,$channelId:String!,$quiet:Boolean!){ powerChatQuietBot(serverId:$serverId,userId:$userId,botId:$botId,channelId:$channelId,quiet:$quiet) }`,
      { serverId, userId: this.viewerId, botId, channelId, quiet },
    );
  }

  // ── access to the drive ─────────────────────────────────────────────────
  // Asked of Switchboard itself, which checks the signed-in caller by its own
  // rules. Power Chat has no say in it.

  private get accessApi(): ChatApi {
    return new ChatApi(this.graphqlBase, this.viewerId, "auth");
  }

  async driveAccess(driveId: string): Promise<DriveAccess> {
    const data = await this.accessApi.call<{
      documentProtection: { protected: boolean; ownerAddress: string | null };
      documentAccess: { permissions: DriveAccess["entries"] };
    }>(
      `query($id:String!){ documentProtection(documentIdOrSlug:$id){ protected ownerAddress } documentAccess(documentIdOrSlug:$id){ permissions { userAddress permission grantedBy createdAt } } }`,
      { id: driveId },
    );
    return {
      protected: data.documentProtection.protected,
      owner: data.documentProtection.ownerAddress,
      entries: data.documentAccess.permissions,
    };
  }

  async grantDrive(
    driveId: string,
    address: string,
    level: AccessLevel,
  ): Promise<void> {
    await this.accessApi.call(
      `mutation($id:String!,$address:String!,$level:DocumentPermissionLevel!){ grantDocumentPermission(documentIdOrSlug:$id,userAddress:$address,permission:$level){ userAddress } }`,
      { id: driveId, address, level },
    );
  }

  async revokeDrive(driveId: string, address: string): Promise<void> {
    await this.accessApi.call(
      `mutation($id:String!,$address:String!){ revokeDocumentPermission(documentIdOrSlug:$id,userAddress:$address) }`,
      { id: driveId, address },
    );
  }

  /** Shows an emoji to everyone in the voice room one is in. */
  async callReact(
    serverId: string,
    channelId: string,
    userId: string,
    emoji: string,
  ): Promise<boolean> {
    const data = await this.call<{ powerChatCallReact: boolean }>(
      `mutation($serverId:String!,$channelId:String!,$userId:String!,$emoji:String!){ powerChatCallReact(serverId:$serverId,channelId:$channelId,userId:$userId,emoji:$emoji) }`,
      { serverId, channelId, userId, emoji },
    );
    return data.powerChatCallReact;
  }

  async recordings(serverId: string, channelId: string, userId: string) {
    const data = await this.call<{ powerChatRecordings: Recordings }>(
      `query($serverId:String!,$channelId:String!,$userId:String!){ powerChatRecordings(serverId:$serverId,channelId:$channelId,userId:$userId){ canRecord items { ${RECORDING} } } }`,
      { serverId, channelId, userId },
    );
    return data.powerChatRecordings;
  }

  async meeting(serverId: string, recordingId: string, userId: string) {
    const data = await this.call<{ powerChatMeeting: MeetingLine[] }>(
      `query($serverId:String!,$recordingId:String!,$userId:String!){ powerChatMeeting(serverId:$serverId,recordingId:$recordingId,userId:$userId){ id speakerId speakerName startMs endMs text } }`,
      { serverId, recordingId, userId },
    );
    return data.powerChatMeeting;
  }

  async startRecording(
    serverId: string,
    channelId: string,
    userId: string,
    windowId: string,
  ) {
    const data = await this.call<{ powerChatStartRecording: Recording }>(
      `mutation($serverId:String!,$channelId:String!,$userId:String!,$windowId:String!){ powerChatStartRecording(serverId:$serverId,channelId:$channelId,userId:$userId,windowId:$windowId){ ${RECORDING} } }`,
      { serverId, channelId, userId, windowId },
    );
    return data.powerChatStartRecording;
  }

  /**
   * Whether one lets oneself be recorded. A no counts after the meeting too;
   * false when one agrees to a recording that has ended.
   */
  async agreeToRecording(
    serverId: string,
    recordingId: string,
    userId: string,
    windowId: string,
    agreed: boolean,
  ): Promise<boolean> {
    const data = await this.call<{ powerChatAgreeToRecording: boolean }>(
      `mutation($serverId:String!,$recordingId:String!,$userId:String!,$windowId:String!,$agreed:Boolean!){ powerChatAgreeToRecording(serverId:$serverId,recordingId:$recordingId,userId:$userId,windowId:$windowId,agreed:$agreed) }`,
      { serverId, recordingId, userId, windowId, agreed },
    );
    return data.powerChatAgreeToRecording;
  }

  /**
   * Ends a recording, deletes it, or tries to get its missing text again: false
   * when there is nothing to try.
   */
  async changeRecording(
    what: "Stop" | "Delete" | "Retry",
    serverId: string,
    recordingId: string,
    userId: string,
  ): Promise<boolean> {
    const data = await this.call<Record<string, boolean>>(
      `mutation($serverId:String!,$recordingId:String!,$userId:String!){ powerChat${what}Recording(serverId:$serverId,recordingId:$recordingId,userId:$userId) }`,
      { serverId, recordingId, userId },
    );
    return data[`powerChat${what}Recording`];
  }

  /** Has a meeting brought to the knowledge vault its people were told of. */
  async sendMeeting(
    serverId: string,
    recordingId: string,
    userId: string,
  ): Promise<void> {
    await this.call(
      `mutation($serverId:String!,$recordingId:String!,$userId:String!){ powerChatSendMeeting(serverId:$serverId,recordingId:$recordingId,userId:$userId) }`,
      { serverId, recordingId, userId },
    );
  }

  async meetingVault(serverId: string, userId: string): Promise<MeetingVault> {
    const data = await this.call<{ powerChatMeetingVault: MeetingVault }>(
      `query($serverId:String!,$userId:String!){ powerChatMeetingVault(serverId:$serverId,userId:$userId){ ${MEETING_VAULT} } }`,
      { serverId, userId },
    );
    return data.powerChatMeetingVault;
  }

  /** Chooses the vault, with the workflow that fills it, or none. */
  async setMeetingVault(
    serverId: string,
    userId: string,
    to: { driveId: string; workflowId: string } | null,
  ): Promise<MeetingVault> {
    const data = await this.call<{ powerChatSetMeetingVault: MeetingVault }>(
      `mutation($serverId:String!,$userId:String!,$driveId:String,$workflowId:String){ powerChatSetMeetingVault(serverId:$serverId,userId:$userId,driveId:$driveId,workflowId:$workflowId){ ${MEETING_VAULT} } }`,
      { serverId, userId, ...to },
    );
    return data.powerChatSetMeetingVault;
  }

  /** The sound of one line of a meeting. */
  async fetchLine(
    recordingsPath: string,
    recordingId: string,
    lineId: string,
  ): Promise<Blob> {
    const auth = await authorization();
    const response = await fetch(
      // Built the same way: a path, two ids, and who is looking.
      this.fileUrl(recordingsPath, recordingId, lineId),
      { headers: auth },
    );
    if (response.ok) return response.blob();
    throw new ChatApiError(
      "This part of the recording isn't available.",
      "RECORDING_NOT_FOUND",
    );
  }

  /** Asks to be let into a voice channel. */
  async joinVoice(
    serverId: string,
    channelId: string,
    user: { id: string; name: string },
    windowId: string,
    /** Coming back by itself, not because someone pressed Join. */
    rejoin: boolean,
  ): Promise<VoicePass> {
    const data = await this.call<{ powerChatJoinVoice: VoicePass }>(
      `mutation($serverId:String!,$channelId:String!,$userId:String!,$userName:String!,$windowId:String!,$rejoin:Boolean){ powerChatJoinVoice(serverId:$serverId,channelId:$channelId,userId:$userId,userName:$userName,windowId:$windowId,rejoin:$rejoin){ url token canTalk } }`,
      {
        serverId,
        channelId,
        userId: user.id,
        userName: user.name,
        windowId,
        rejoin,
      },
    );
    return data.powerChatJoinVoice;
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
    /** Whether to change the profile of someone who is a member already. */
    update = false,
  ) {
    await this.call(
      `mutation($serverId:String!,$userId:String!,$userName:String!,$avatarColor:String,$update:Boolean){ powerChatJoin(serverId:$serverId,userId:$userId,userName:$userName,avatarColor:$avatarColor,update:$update) }`,
      {
        serverId,
        userId: user.id,
        userName: user.name,
        avatarColor: user.color,
        update,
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
      SEED_MS,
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
    return this.stream(
      "powerChatEvents",
      (more) =>
        `subscription($serverId:String!,$viewerId:String){ powerChatEvents(serverId:$serverId,viewerId:$viewerId){ ${EVENT}${more} } }`,
      { serverId, viewerId: this.viewerId },
      onEvent,
      onStatus,
    );
  }

  /** Streams what happens in all of the viewer's conversations. */
  myEvents(
    onEvent: (event: ChatEvent) => void,
    onStatus?: (connected: boolean) => void,
  ): () => void {
    return this.stream(
      "powerChatMyEvents",
      (more) =>
        `subscription($viewerId:String!){ powerChatMyEvents(viewerId:$viewerId){ ${EVENT}${more} } }`,
      { viewerId: this.viewerId },
      onEvent,
      onStatus,
    );
  }

  private stream(
    field: "powerChatEvents" | "powerChatMyEvents",
    query: (more: string) => string,
    variables: Record<string, unknown>,
    onEvent: (event: ChatEvent) => void,
    onStatus?: (connected: boolean) => void,
  ): () => void {
    const open = () =>
      this.streamOnce(field, query, variables, onEvent, onStatus);
    const known = () =>
      MORE_EVENTS.map(({ at }) => at.has(this.graphqlBase)).join();
    let asked = known();
    let stop = open();
    // It turned out to tell more, or less: it is asked anew, once for all
    // that was found out together.
    let over = false;
    const changed = () =>
      queueMicrotask(() => {
        if (over || known() === asked) return;
        asked = known();
        stop();
        onStatus?.(false);
        stop = open();
      });
    const unwatch = MORE_EVENTS.map(({ at }) => at.watch(changed));
    return () => {
      over = true;
      for (const end of unwatch) end();
      stop();
    };
  }

  private streamOnce(
    field: "powerChatEvents" | "powerChatMyEvents",
    query: (more: string) => string,
    variables: Record<string, unknown>,
    onEvent: (event: ChatEvent) => void,
    onStatus?: (connected: boolean) => void,
  ): () => void {
    const more = MORE_EVENTS.filter(({ at }) => at.has(this.graphqlBase));
    /** An older one refused to tell of these: it is asked without. */
    const without = (refused: typeof more) => {
      for (const { at } of refused) at.set(this.graphqlBase, false);
    };
    // Asked for by GET: Switchboard doesn't notice when someone leaves a
    // stream it was asked for by POST, and would keep serving it.
    const url = `${this.endpoint}/stream?${new URLSearchParams({
      query: query(more.map(({ fields }) => ` ${fields}`).join("")),
      variables: JSON.stringify(variables),
    }).toString()}`;
    return keepStream(
      async (signal) => {
        const response = await fetch(url, {
          headers: { accept: "text/event-stream", ...(await authorization()) },
          cache: "no-store",
          signal,
        });
        // Which of them it doesn't know isn't said: the newest goes first.
        if (response.status === 400) without(more.slice(-1));
        return response;
      },
      (data) => {
        const { data: said, errors } = JSON.parse(data) as {
          data?: Partial<Record<typeof field, ChatEvent>> | null;
          errors?: Answer<never>["errors"];
        };
        refusals.tell(errors?.[0]?.extensions?.code, variables);
        if (errors?.some(isUnknownThere)) {
          const named = errors.map(unknownIn);
          const refused = more.filter(({ field }) => named.includes(field));
          without(refused.length > 0 ? refused : more);
        }
        const event = said?.[field];
        if (event) onEvent(event);
      },
      (connected) => onStatus?.(connected),
    );
  }
}
