/**
 * The Power Chat API: history, search, posting, reactions, presence and live
 * events for Power Chat.
 *
 * Writes go to Message Bucket documents through the reactor, so every message
 * is a signed operation. Reads come from the Message Index processor's tables,
 * so a page of history costs the same with a hundred messages as with
 * millions. Typing and presence go through an in-process bus, never into
 * documents.
 */
import {
  ForbiddenError,
  rejectionGraphQLError,
  Subgraph,
  type Context,
  type SchemaBuilder,
  type ScopedRouteHandle,
  type SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { setDriveIcon } from "@powerhousedao/shared/document-drive";
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { generateId, ph, type PHDocument } from "document-model";
import { GraphQLError } from "graphql";
import { sql } from "kysely";
import { createHash } from "node:crypto";
import {
  ChatServer,
  chatServerUpgradeManifest,
} from "../../document-models/chat-server/index.js";
import {
  nameKey,
  RESERVED_NAME_KEYS,
} from "../../document-models/chat-server/v2/names.js";
import { Conversation } from "../../document-models/conversation/index.js";
import { chatLinkIn, linksIn } from "../../editors/power-chat/lib/links-in.js";
import { plainText } from "../../editors/power-chat/lib/message-text.js";
import {
  type Looked,
  looksUpLinks,
  makePreview,
  NO_PREVIEW,
  pictureHeaders,
  pictureKey,
  Pictures,
  type Preview,
  Previews,
  PREVIEWS_NAMESPACE,
  type PreviewsDB,
  setUpPreviews,
} from "./previews.js";
import { ProfileBook } from "./profile-book.js";
import { fetchPublic } from "./public-fetch.js";
import {
  formerNames,
  PROFILES_NAMESPACE,
  type ProfilesDB,
  rememberName,
  setUpProfiles,
} from "./profile-store.js";
import {
  addressName,
  freeName,
  RenownSource,
  renownUrl,
  shownName,
  TakenNames,
} from "./renown.js";
import { Meeting } from "../../document-models/meeting/index.js";
import { MessageBucket } from "../../document-models/message-bucket/index.js";
import {
  ARCHIVE_DRIVE_NAME,
  ARCHIVE_DRIVE_SLUG,
  BUCKET_CAPACITY,
} from "../../processors/message-index/config.js";
import { MessageIndex } from "../../processors/message-index/index.js";
import { serverAttachments } from "../../processors/message-index/server-attachments.js";
import { serverWriter } from "../../processors/message-index/server-writer.js";
import {
  archiveIconToSet,
  driveIconToSet,
} from "../../editors/power-chat/kit/app-icon.js";
import { APP_VERSION } from "../../editors/power-chat/lib/app-version.js";
import {
  CALL_STARTED,
  callEnded,
  callNoteId,
  isCallNote,
} from "../../editors/power-chat/lib/call-note.js";
import { TEST_TAG } from "../../editors/power-chat/lib/push.js";
import {
  AttachmentInputError,
  attachmentsOf,
  plainName,
  blockedFileTypes,
  CallBudget,
  fileHeaders,
  gifCallsPerHour,
  gifsOf,
  normalizeGifQuery,
  MAX_ATTACHMENTS,
  maxFileBytes,
  parseAttachments,
  type AttachmentDto,
  type GifDto,
} from "./attachments.js";
import { ActiveWindows, BACKGROUND_SILENCE_MS } from "./active.js";
import {
  addBan,
  administrators,
  allowGuests,
  bansOf,
  Door,
  everyBan,
  guestsAllowed,
  guestsManage,
  type KeptMember,
  keptOf,
  liftBan,
  MODERATION_NAMESPACE,
  type ModerationDB,
  noteDriveLevel,
  outranks,
  type Refusal,
  refusalFor,
  setUpModeration,
} from "./moderation.js";
import {
  type DriveStanding,
  driveRefusal,
  effectOn,
  type Grants,
  standingOn,
} from "./drive-access.js";
import {
  banned,
  behindTheDoor,
  claimedIn,
  Lockouts,
  routesBehindTheDoor,
} from "./lockout.js";
import { type Presence, PresenceBook } from "./presence.js";
import { type PinPlace, Pins, PINS_NAMESPACE, type PinsDB } from "./pins.js";
import { publish, subscribe, type ChatEvent } from "./bus.js";
import * as botAi from "./bot-ai/index.js";
import { computerRoutes } from "./computers/routes.js";
import { KeyBox } from "./bot-ai/index.js";
import type { AppsDeps } from "./bots/apps.js";
import { appsOn } from "./bots/app-source.js";
import { asUser, mutateHere } from "./mutate-here.js";
import { citesAsText } from "./bots/cites.js";
import {
  type BotDeps,
  Bots,
  type By,
  isBotMember,
  isBotMessageId,
  type MemberChange,
} from "./bots/index.js";
import { botIdOf } from "./bots/author.js";
import { type ChangesBy, noChange } from "./bots/changes.js";
import { isNoJob, type JobsBy, noJob } from "./bots/jobs.js";
import { isBefore, isOnPage, pageOf, searchOf } from "./bots/reading.js";
import type { Task } from "./bots/kinds.js";
import { BOTS_NAMESPACE, type BotsDB, setUpBots } from "./bots/store.js";
import { OPEN } from "./bots/task-store.js";
import { type Call, CallBook, CallPush } from "./calls.js";
import {
  ArchiveDeletedError,
  type ArchiveDeps,
  type ArchiveReads,
  isArchiveDeleted,
  isDeletedError,
  openArchive,
} from "./archive.js";
import {
  asServer,
  blocksOf,
  callChannelOf,
  closeConversation,
  closedBy,
  directPair,
  keepDirectPair,
  keepValue,
  keptValue,
  openConversation,
  openedBy,
  CONVERSATION_TYPE,
  CONVERSATIONS_NAMESPACE,
  conversationsOf,
  type ConversationState,
  directBetween,
  isListed,
  MAX_IN_CONVERSATION,
  type PersonalDB,
  setBlocked,
  setUpPersonal,
  titleOf,
} from "./conversations.js";
import {
  CatchingUp,
  CATCHING_UP_NAMESPACE,
  type CatchingUpDB,
  setUpCatchingUp,
} from "./catching-up.js";
import { muteUntil, parseSubscription } from "./push-input.js";
import { addDue, endDue, leftDue } from "./push-due.js";
import { Outgoing } from "./outgoing.js";
import { outgoingCalls } from "./outgoing-calls.js";
import { hostsNamed, isKnownAddress, withoutAt } from "./outgoing-place.js";
import {
  OUTGOING_NAMESPACE,
  type OutgoingDB,
  setUpOutgoing,
} from "./outgoing-store.js";
import { isGone, type Posted, PushSender } from "./push-send.js";
import { ToldBook } from "./told.js";
import { PushService, serviceOf } from "./push-service.js";
import {
  devicesOf,
  endSubscription,
  type Level,
  levelFor,
  LEVELS,
  mutedAmong,
  mutesOf,
  PUSH_NAMESPACE,
  type PushDB,
  removeSubscription,
  saveSubscription,
  setPreference,
  setUpPush,
  subscriptionsFor,
  vapidKeys,
  type Subscription,
} from "./push-store.js";
import {
  clamavConfig,
  scanBytes,
  type ClamavConfig,
  type ScanResult,
} from "./scan.js";
import {
  atLeast,
  can,
  canPostIn,
  channelLevel,
  visibleChannelIds,
  isMember,
  planBucketAccess,
  type Permission,
  type ServerState,
} from "./permissions.js";
import {
  PowerChatBot,
  PowerChatBotAskers,
  PowerChatComputer,
  PowerChatComputerCode,
  PowerChatBotDirectAskers,
  PowerChatBotFace,
  PowerChatBotListening,
  PowerChatBotApp,
  PowerChatBotAppChangeInput,
  PowerChatBotChange,
  PowerChatBotAppChoice,
  PowerChatBotModel,
  PowerChatBotProvider,
  PowerChatBotRun,
  PowerChatBotTrial,
  PowerChatBotJob,
  PowerChatBotJobWhenInput,
  PowerChatBotWork,
  PowerChatBotRoom,
  PowerChatBotTask,
  PowerChatConversation,
  PowerChatConversationCall,
  PowerChatEvent,
  PowerChatFeatures,
  PowerChatGifResult,
  PowerChatMessage,
  PowerChatLinkPicture,
  PowerChatLinkPreview,
  PowerChatMessageLinks,
  PowerChatMessagePage,
  PowerChatBanEffect,
  PowerChatModeration,
  PowerChatMeetingLine,
  PowerChatNameKind,
  PowerChatOwnProfile,
  PowerChatPin,
  PowerChatPresenceUser,
  PowerChatProfiles,
  PowerChatRecording,
  PowerChatRecordings,
  PowerChatMeetingForVault,
  PowerChatMeetingText,
  PowerChatMeetingVault,
  PowerChatSearchResult,
  PowerChatSeedResult,
  PowerChatStats,
  PowerChatPushSettings,
  PowerChatPushTest,
  PowerChatUnread,
  PowerChatVoicePass,
  PowerChatWebhook,
  PowerChatWebhookDelivery,
  PowerChatWebhookFace,
  PowerChatWebhookSignature,
} from "./schema.js";
import {
  firstSeen,
  markRead,
  READS_NAMESPACE,
  type ReadsDB,
  setUpReads,
  unreadFor,
  noteWriters,
  placesOf,
  unreadInEach,
  visitsWith,
} from "./reads.js";
import {
  answer,
  answersOf,
  answersOfAll,
  deleteRecording,
  dropOrphans,
  keepDays,
  linesOf,
  record as takeRecordings,
  recordingById,
  type RecordingDeps,
  runningIn,
  soundOf,
  startRecording,
  stopRecording,
  tidy,
  transcribe as transcribeRecordings,
  tryAgain,
} from "./recording.js";
import {
  RECORDING_NAMESPACE,
  type RecordingDB,
  type RecordingRow,
  type RecordingStore,
  type SendRow,
  setUpRecording,
  type VaultRow,
} from "./recording-store.js";
import { runPage } from "./run-page.js";
import { summarizedBy, summarizer, summaryConfig } from "./summary.js";
import {
  meetingsFor,
  sendOf,
  sendToVault,
  setVault,
  noteWorkflow,
  runs,
  shownVault,
  tellVault,
  tendVault,
  textForVault,
  type VaultDeps,
  vaultOf,
  workflowOf,
} from "./vault.js";
import { liveKitRecorder } from "./recorder.js";
import { objectStorage, storageConfig } from "./storage.js";
import {
  transcribedBy,
  transcriber,
  transcriptionConfig,
} from "./transcribe.js";
import { CAST, generateMessages } from "./seed-content.js";
import { serverTemplate } from "./template.js";
import {
  allRooms,
  callOf,
  CHECK_EVERY_MS,
  checkRooms,
  entryPass,
  isEmoji,
  liveKit,
  MAX_IN_ROOM,
  Pace,
  replaceRoom,
  retiredRooms,
  roomOf,
  setCall,
  setUpVoice,
  VOICE_NAMESPACE,
  voiceConfig,
  type VoiceDB,
  type VoiceRight,
  voiceRight,
  type VoiceServer,
} from "./voice.js";
import { isWebhookAuthor } from "./webhook-author.js";
import {
  setUpWebhooks,
  WEBHOOKS_NAMESPACE,
  type WebhooksDB,
} from "./webhook-store.js";
import { MAX_TAKEN_IN, Webhooks } from "./webhooks.js";

type Clients = Context["clients"];
type ReadClient = Clients["read"];
/** What it takes to read a server. */
type Reads = Pick<ReadClient, "get">;
type LoadedServer = {
  id: string;
  state: ServerState;
  version: number;
  /** Only a chat server's: a conversation is changed by its own calls. */
  document: ChatServerDocument | null;
  conversation: ConversationState | null;
};
/** What it takes to change a document, in a request or without one. */
type Changing = {
  read: ReadClient;
  write: {
    execute(
      id: string,
      branch: string,
      actions: Parameters<Clients["write"]["execute"]>[2],
    ): Promise<{ readable: Promise<{ job: unknown }> }>;
  };
};
/** What it takes to store a message, for which a bucket may have to be made. */
type Storing = {
  read: ReadClient;
  write: {
    execute(...args: Parameters<Changing["write"]["execute"]>): Promise<{
      jobId: string;
      written: Promise<unknown>;
      readable: Promise<{ job: unknown }>;
    }>;
    create(
      document: PHDocument,
      driveId?: string,
    ): Promise<{
      documentId: string;
      written: Promise<unknown>;
      readable: Promise<unknown>;
    }>;
    isDocumentIdTaken(id: string): Promise<boolean>;
  };
};
type ChatServerDocument = ReturnType<typeof ChatServer.utils.createDocument>;
type BucketAction = Parameters<Clients["write"]["execute"]>[2][number];

type MessageDto = {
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
  reply: ReplyDto | null;
  reactions: Array<{ emoji: string; count: number; userIds: string[] }>;
  attachments: AttachmentDto[];
};
type ReplyDto = {
  id: string;
  authorId: string;
  authorName: string;
  authorColor: string | null;
  content: string;
  deleted: boolean;
  attachmentCount: number;
};
type MessageRow = {
  message_id: string;
  document_id: string;
  server_id: string;
  channel_id: string;
  author_id: string;
  author_name: string;
  author_color: string | null;
  content: string;
  created_at: string;
  edited_at: string | null;
  deleted: boolean;
  reply_to_id: string | null;
  attachments: string | null;
};
type OpenBucket = {
  bucketId: string;
  sequence: number;
  count: number;
  capacity: number;
};
/** A preview as the app gets it: its picture by a path on this Switchboard. */
type ShownPreview = Omit<Preview, "picture"> & {
  link: string;
  picture:
    | (Omit<NonNullable<Preview["picture"]>, "url"> & { path: string })
    | null;
  message: MessageDto | null;
};

type ChatCache = {
  /** The archive this process protected and gave its icon. */
  archiveTended?: string;
  serverDrives?: Map<string, string>;
  gifs?: Map<string, { at: number; gifs: GifDto[] }>;
  gifBudget?: CallBudget;
  scans?: Map<string, Promise<ScanResult>>;
  open: Map<string, OpenBucket>;
  recent: Map<string, MessageDto>;
  locks: Map<string, Promise<unknown>>;
  online?: PresenceBook;
  floors: Map<string, { minMs: number; minSequence: number }>;
  active?: ActiveWindows;
  chiming?: ActiveWindows;
  opened?: ActiveWindows;
  told?: ToldBook;
  callReactions?: Pace;
  /** Calls in conversations, by conversation. */
  calls?: Map<string, Call>;
  /** Whose app has asked for calls: it isn't from before there were any. */
  callAskers?: Set<string>;
  callStarts?: Pace;
  pushTests?: Pace;
  /** Which ids are conversations; the rest are chat servers. */
  conversationIds?: Map<string, boolean>;
  conversationStarts?: Pace;
  /** Previews closed or put back, by who did it. */
  previewChanges?: Pace;
  /** Messages pinned or unpinned, by who did it. */
  pinChanges?: Pace;
  /** Documents found in the archive drive. */
  archived?: Set<string>;
  /** Servers and conversations as the live events of everyone see them. */
  glances?: Map<string, { at: number; server: Promise<LoadedServer> }>;
  /** Buckets made just now, which the index may not list yet. */
  newBuckets?: Map<string, Set<string>>;
  /** Channels whose grants couldn't all be brought in line. */
  mirrorAgain?: Map<string, { serverId: string; channelId: string }>;
};

const CACHE_KEY = Symbol.for("power-chat.cache");
const RECENT_LIMIT = 5000;
/** Messages whose links one request may ask about. */
const MAX_PREVIEWED = 100;
/** How long such a request waits for sites that answer slowly. */
const PREVIEW_WAIT_MS = 2500;
/**
 * How many previews one person closes or puts back in a minute. By hand
 * nobody gets there: it is one a second for a minute, each on another ×.
 * A script does, and each change makes everyone who sees the message ask.
 */
const PREVIEW_CHANGES_A_MINUTE = 60;
/** The same for messages that one person pins or unpins. */
const PIN_CHANGES_A_MINUTE = 60;
/** How old a server may be that live events go by. */
const GLANCE_MS = 3000;
/** Nobody waits longer for a test notification. */
const TEST_TTL_SECONDS = 5 * 60;
/**
 * When notifications go on after a restart: open windows report every 15
 * seconds, so by then it is known again who uses the chat.
 */
const RESUME_PUSHES_AFTER_MS = 20_000;
const MAX_SEED_PER_CALL = 25_000;

function cache(): ChatCache {
  const holder = globalThis as { [CACHE_KEY]?: ChatCache };
  holder[CACHE_KEY] ??= {
    open: new Map(),
    recent: new Map(),
    locks: new Map(),
    floors: new Map(),
  };
  return holder[CACHE_KEY];
}

/** Who is using which chat, by {@link placeKey}; kept across a code reload. */
function activeWindows(): ActiveWindows {
  return (cache().active ??= new ActiveWindows());
}

/** Devices on which an open window plays its own sound, by {@link deviceKey}. */
function chimingDevices(): ActiveWindows {
  return (cache().chiming ??= new ActiveWindows(BACKGROUND_SILENCE_MS));
}

/** Windows that have a chat open, in use or not, by {@link placeKey}. */
function openWindows(): ActiveWindows {
  return (cache().opened ??= new ActiveWindows(BACKGROUND_SILENCE_MS));
}

/** What told whom of a message, on which device. */
function told(): ToldBook {
  return (cache().told ??= new ToldBook());
}

/** Someone in a server's chat, or with "" in any: they see their conversations. */
const placeKey = (userId: string, serverId: string) => `${userId}\n${serverId}`;
/** Someone can only speak for a device they are signed in on. */
const deviceKey = (userId: string, serverId: string, endpoint: string) =>
  [userId, serverId, endpoint].join("\n");

function remember(message: MessageDto): void {
  const recent = cache().recent;
  recent.delete(message.id);
  recent.set(message.id, message);
  if (recent.size > RECENT_LIMIT) {
    const oldest = recent.keys().next().value;
    if (oldest !== undefined) recent.delete(oldest);
  }
}

/** Runs `task` after every earlier task with the same key. */
async function withLock<T>(key: string, task: () => Promise<T>): Promise<T> {
  const locks = cache().locks;
  const previous = locks.get(key) ?? Promise.resolve();
  const run = previous.then(task, task);
  const settled = run.then(
    () => undefined,
    () => undefined,
  );
  locks.set(key, settled);
  try {
    return await run;
  } finally {
    if (locks.get(key) === settled) locks.delete(key);
  }
}

const now = () => new Date().toISOString();
const driveName = ({ header }: PHDocument) =>
  (header.name || header.slug || header.id).slice(0, 255);

/** A member's id as people can check it: a short wallet address, or "a guest". */
function shortMemberId(id: string): string {
  return /^0x[0-9a-f]{40}$/i.test(id)
    ? `${id.slice(0, 6)}…${id.slice(-4)}`
    : "a guest";
}

/**
 * Why a member can't take a name in a server, read as the Chat Server model
 * reads names; undefined when the name is free for them. A blank name is
 * left to the model, which refuses it.
 */
function nameRefusal(
  state: ServerState,
  memberId: string,
  name: string,
): string | undefined {
  if (!name) return undefined;
  const key = nameKey(name);
  if (RESERVED_NAME_KEYS.has(key)) {
    return `“${name}” is reserved for @mentions. Pick another name.`;
  }
  const holder = state.members.find(
    (member) => member.id !== memberId && nameKey(member.name) === key,
  );
  return holder
    ? `“${name}” is already taken in this server by ${shortMemberId(holder.id)}. Pick another name.`
    : undefined;
}
const ms = (start: number) =>
  Math.round((performance.now() - start) * 100) / 100;

function encodeCursor(row: { created_at: string; message_id: string }): string {
  return `${row.created_at}|${row.message_id}`;
}
function decodeCursor(cursor: string): [string, string] {
  const at = cursor.indexOf("|");
  if (at < 1) throw new GraphQLError("The cursor is not valid.");
  return [cursor.slice(0, at), cursor.slice(at + 1)];
}

/** Who acts: the signed-in caller when Switchboard knows one, else the client's id. */
const RENOWN_ADDRESS = /^0x[0-9a-f]{40}$/i;

function rejection(outcome: unknown): Error {
  return rejectionGraphQLError(
    outcome as Parameters<typeof rejectionGraphQLError>[0],
  );
}

const nameFromRenown = () =>
  new GraphQLError(
    "This name comes from Renown. It can only be changed there.",
    {
      extensions: { code: "NAME_FROM_RENOWN" },
    },
  );

const notInCall = () =>
  new GraphQLError("Join the room first.", {
    extensions: { code: "NOT_IN_CALL" },
  });

type Outcome = { kind: string; message?: string };
function outcomesOf(job: unknown): Outcome[] {
  const result = (job as { result?: { actions?: Outcome[] } }).result;
  return result?.actions ?? [];
}

export class PowerChatApiSubgraph extends Subgraph {
  static override readonly subgraphName = "power-chat-api";

  // ── reads from the index ────────────────────────────────────────────────

  index() {
    return MessageIndex.query(ARCHIVE_DRIVE_SLUG, this.relationalDb);
  }

  private readsDb: Promise<IRelationalDb<ReadsDB>> | null = null;

  /** Where read positions are kept: the API's own namespace, set up once. */
  reads(): Promise<IRelationalDb<ReadsDB>> {
    this.readsDb ??= (async () => {
      const db =
        await this.relationalDb.createNamespace<ReadsDB>(READS_NAMESPACE);
      await setUpReads(db);
      return db;
    })().catch((error: unknown) => {
      this.readsDb = null;
      throw error;
    });
    return this.readsDb;
  }

  // ── who is let in ───────────────────────────────────────────────────────

  private moderationDb: Promise<IRelationalDb<ModerationDB>> | null = null;

  /** Bans, and which servers take no guests, set up once. */
  moderation(): Promise<IRelationalDb<ModerationDB>> {
    this.moderationDb ??= (async () => {
      const db =
        await this.relationalDb.createNamespace<ModerationDB>(
          MODERATION_NAMESPACE,
        );
      await setUpModeration(db);
      return db;
    })().catch((error: unknown) => {
      this.moderationDb = null;
      throw error;
    });
    return this.moderationDb;
  }

  readonly door = new Door(async (serverId) => {
    const db = await this.moderation();
    const [bans, guests] = await Promise.all([
      bansOf(db, serverId),
      guestsAllowed(db, serverId),
    ]);
    return { banned: new Set(bans.map((ban) => ban.userId)), guests };
  });

  /** Whether this Switchboard knows who is calling. */
  // ── Renown profiles ─────────────────────────────────────────────────────

  private profilesDb: Promise<IRelationalDb<ProfilesDB>> | null = null;

  /** What Renown said last, and members' earlier names, set up once. */
  profiles(): Promise<IRelationalDb<ProfilesDB>> {
    this.profilesDb ??= (async () => {
      const db =
        await this.relationalDb.createNamespace<ProfilesDB>(PROFILES_NAMESPACE);
      await setUpProfiles(db);
      return db;
    })().catch((error: unknown) => {
      this.profilesDb = null;
      throw error;
    });
    return this.profilesDb;
  }

  readonly book = new ProfileBook(
    () => this.profiles(),
    new RenownSource(renownUrl()),
  );

  /**
   * Whether the caller is signed in with Renown and this Switchboard knows
   * it. Only then does their name come from there; an open one, which
   * believes any id, leaves it to the app.
   */
  vouched(request: Context): boolean {
    return this.checksIdentity() && !!request.user?.address;
  }

  /** The members of a server or conversation whom Renown can know. */
  private atRenown(state: ServerState): string[] {
    if (!this.checksIdentity()) return [];
    return state.members
      .map((member) => member.id)
      .filter((id) => RENOWN_ADDRESS.test(id));
  }

  /**
   * How to show the caller: a signed-in one as the server knows them,
   * whatever the app says; a guest as they say.
   */
  async shownAs(
    request: Context,
    serverId: string,
    actor: string,
    claimed: { name: string; color?: string | null },
    read: Reads = request.clients.read,
  ): Promise<{ name: string; color: string | null }> {
    const color = claimed.color ?? null;
    if (!this.vouched(request)) return { name: claimed.name, color };
    const { state } = await this.loadServer(read, serverId);
    const member = state.members.find((m) => m.id === actor);
    return member
      ? { name: member.name, color: member.avatarColor ?? null }
      : { name: addressName(state, actor), color };
  }

  /**
   * What someone who isn't a member yet will be called, once the members are
   * known: their name at Renown; else, when Renown says they have none, the
   * one they chose; else their short address. Waits only briefly for Renown.
   */
  async nameToJoin(
    request: Context,
    actor: string,
    chosen: string,
    /** Not for a server that is only being made. */
    serverId?: string,
  ): Promise<(state: Pick<ServerState, "members">) => string> {
    if (!this.vouched(request)) return () => chosen;
    const profile = await this.book.latest(actor);
    const earlier = serverId ? await this.earlierNames(serverId) : () => [];
    return (state) => {
      if (profile?.name) {
        return shownName(state, actor, profile.name, earlier(state.members));
      }
      return profile && chosen.trim() ? chosen : addressName(state, actor);
    };
  }

  /** The names members had before, which nobody has now. */
  private async earlierNames(serverId: string) {
    const db = await this.profiles();
    const all = await formerNames(db, serverId, []);
    return (members: ServerState["members"]) =>
      members.flatMap(({ id }) =>
        (all.get(id) ?? []).map((name) => ({ id, name })),
      );
  }

  /**
   * What to call people in things from before: their present name where it
   * comes from Renown, as the app shows them, else the name they had then.
   */
  async namesNow(
    serverId: string,
  ): Promise<(userId: string, name: string) => string> {
    const present = new Map<string, string>();
    try {
      const read = this.clientsOf(undefined).read;
      const { state } = await this.loadServer(read, serverId);
      const known = await this.book.known(this.atRenown(state));
      for (const { id, name } of state.members) {
        if (known.get(id)?.name) present.set(id, name);
      }
    } catch {
      // The names from back then do.
    }
    return (userId, name) => present.get(userId) ?? name;
  }

  /** The members and their earlier names, as @mentions read them. */
  async withFormerNames(serverId: string, state: ServerState) {
    const former = await this.profiles()
      .then((db) => formerNames(db, serverId, state.members))
      .catch(() => new Map<string, string[]>());
    return state.members.map(({ id, name }) => ({
      id,
      name,
      former: former.get(id),
    }));
  }

  private readonly syncing = new Map<string, Promise<void>>();

  /**
   * Brings a server's members in line with Renown, in the background: asks
   * about those not asked about lately, and renames whoever has a new name.
   */
  syncProfiles(serverId: string): Promise<void> {
    let running = this.syncing.get(serverId);
    if (!running) {
      running = (async () => {
        const read = this.clientsOf(undefined).read;
        const { state, document } = await this.loadServer(read, serverId);
        const addresses = this.atRenown(state);
        if (addresses.length === 0) return;
        // Down or slow: what is known already still counts.
        await this.book.refresh(addresses).catch(() => undefined);
        if (document) await this.takeRenownNames(serverId);
      })()
        .catch((error: Error) => {
          console.warn(
            `[power-chat] couldn't bring profiles up to date: ${error.message}`,
          );
        })
        .finally(() => this.syncing.delete(serverId));
      this.syncing.set(serverId, running);
    }
    return running;
  }

  private readonly profilesTended = new Map<string, number>();

  /** {@link syncProfiles}, once a minute for all the windows that ask. */
  tendProfiles(serverId: string): void {
    const last = this.profilesTended.get(serverId) ?? 0;
    if (Date.now() - last < 60_000) return;
    this.profilesTended.set(serverId, Date.now());
    void this.syncProfiles(serverId);
  }

  /**
   * Changes documents when no mutation is running, through the Message
   * Index's host; null until that runs, which it does from the first visit.
   */
  private unasked(): Storing | null {
    const writer = serverWriter();
    if (!writer) return null;
    const read = this.clientsOf(undefined).read;
    /** The writer answers before a change is in, so that is waited for here. */
    const stagesOf = (jobId: string) => {
      const readable = read
        .waitForJob(jobId, AbortSignal.timeout(20_000))
        .then((job) => {
          if (String(job.status) !== "FAILED") return { job };
          // With its record, as the write of a request fails.
          const why = job.error?.message ?? "a document couldn't be changed";
          throw Object.assign(new Error(why), { job });
        });
      // Switchboard stops, for every app, at an error nobody caught. Not
      // all wait for a change, so one that takes too long is caught here.
      readable.catch(() => undefined);
      return { written: readable, readable };
    };
    return {
      read,
      write: {
        execute: async (id, branch, actions) => {
          const { id: jobId } = await writer.execute(id, branch, actions);
          return { jobId, ...stagesOf(jobId) };
        },
        create: async (document, driveId) => {
          // Only a drive is in no other, and making one takes a caller.
          if (!driveId) throw new Error("There is no drive to put it in.");
          const made = await writer.createInDrive(driveId, document);
          return { documentId: made.documentId, ...stagesOf(made.id) };
        },
        // Asked only of an archive that isn't there. The writer comes from
        // one that was, so it was deleted.
        isDocumentIdTaken: () => Promise.resolve(true),
      },
    };
  }

  /** Gives members the names Renown last said. Whether any changed. */
  async takeRenownNames(
    serverId: string,
    clients: Changing | null = this.unasked(),
  ): Promise<boolean> {
    if (!clients) return false;
    const { state } = await this.loadServer(clients.read, serverId);
    const known = await this.book.known(this.atRenown(state));
    /** Who gets another name, each seeing the names given before. */
    const earlierNames = await this.earlierNames(serverId);
    const renames = (now: ServerState) => {
      const taken = new TakenNames([
        ...now.members,
        ...earlierNames(now.members),
      ]);
      return now.members.flatMap(({ id, name: from }) => {
        const real = known.get(id)?.name;
        const name = real && freeName(taken, id, real);
        if (!name || name === from) return [];
        taken.add({ id, name });
        return [{ id, from, name }];
      });
    };
    if (renames(state).length === 0) return false;
    const changed = await withLock(`server:${serverId}`, async () => {
      const { state: now } = await this.loadServer(clients.read, serverId);
      const list = renames(now);
      if (list.length === 0) return [];
      const handle = await clients.write.execute(
        serverId,
        "main",
        list.map(({ id, name }) =>
          ChatServer.actions.updateMember({ id, name }),
        ),
      );
      const { job } = await handle.readable;
      const outcomes = outcomesOf(job);
      return list.filter(
        (_, i) => (outcomes[i]?.kind ?? "applied") === "applied",
      );
    });
    if (changed.length === 0) return false;
    for (const { id, from } of changed) {
      await rememberName(await this.profiles(), serverId, id, from, Date.now());
    }
    serverUpdated(serverId);
    for (const { id } of changed) {
      await this.renameInConversations(clients, serverId, id);
    }
    return true;
  }

  /** {@link refreshNameOf}, which must not undo what it follows. */
  async renameInConversations(
    clients: Changing,
    serverId: string,
    userId: string,
  ): Promise<void> {
    await this.refreshNameOf(clients, serverId, userId).catch(
      (error: Error) => {
        if (isMissingTable(error)) return;
        console.warn(
          `[power-chat] couldn't rename someone in conversations: ${error.message}`,
        );
      },
    );
  }

  /** The signed-in members of a server or conversation, for the viewer. */
  async profilesIn(read: Reads, serverId: string, viewer: string) {
    const { state } = await this.loadServer(read, serverId);
    const addresses = this.atRenown(state);
    const known = await this.book.known(addresses);
    const former = await formerNames(
      await this.profiles(),
      serverId,
      state.members,
      viewer,
    );
    return {
      people: state.members
        .filter((member) => addresses.includes(member.id))
        .map(({ id, name }) => ({
          userId: id,
          name,
          fromRenown: !!known.get(id)?.name,
          picture: null,
        })),
      former: former.get(viewer) ?? [],
    };
  }

  checksIdentity(): boolean {
    return this.authorizationService.config.policy !== "OPEN";
  }

  /** Why someone isn't let into a server they could otherwise read. */
  async refusal(
    serverId: string,
    address: string | undefined,
    claimed?: string,
  ): Promise<Refusal | null> {
    return refusalFor(
      await this.door.rules(serverId),
      { address, claimed },
      this.checksIdentity(),
    );
  }

  // ── what a ban closes ───────────────────────────────────────────────────

  private lockoutBook: Lockouts | undefined;

  /** Who is banned where, and what that closes to them: see lockout.ts. */
  get lockouts(): Lockouts {
    this.lockoutBook ??= new Lockouts({
      bans: async () => everyBan(await this.moderation()),
      chats: () => this.chats(),
      // Its bans go with it.
      isThere: (id) => this.isThere(id),
      people: async (id) =>
        (await this.glance(id)).state.members.map((member) => member.id),
      visits: async (chats, people) =>
        visitsWith(await this.reads(), chats, people),
      isConversation: (id) =>
        this.isConversation(this.clientsOf(undefined).read, id),
    });
    return this.lockoutBook;
  }

  /** Whether a document is there. Only what the reactor says is gone isn't, and no failure to look. */
  private async isThere(id: string): Promise<boolean> {
    try {
      await this.clientsOf(undefined).read.get(id);
      return true;
    } catch (error) {
      return !/document (not found|\S{20,} (not found|was deleted|has been deleted))/i.test(
        String(error),
      );
    }
  }

  /** Every chat server on this Switchboard, as the index lists them. */
  private async chats(driveId?: string): Promise<string[]> {
    try {
      let rows = this.index().selectFrom("servers").select("document_id");
      if (driveId) rows = rows.where("drive_id", "=", driveId);
      return (await rows.execute()).map((row) => row.document_id);
    } catch (error) {
      // Before the first chat there is no index, and no chat.
      if (isMissingTable(error)) return [];
      throw error;
    }
  }

  /**
   * The door in front of every call: refuses a caller whom a ban keeps from
   * the chat or conversation the call names, or, where it names none, from
   * Power Chat as a whole. Nearly everyone is banned nowhere, and passes on
   * a look into a list that is kept in memory.
   */
  async letIn(request: Context, args: unknown, call = ""): Promise<void> {
    const person = this.actor(request, claimedIn(args));
    if (!(await this.lockouts.bannedIn(person))) return;
    const given = (args ?? {}) as Record<string, unknown>;
    const places: Array<string | undefined> = [
      given.serverId,
      given.conversationId,
    ].filter((place): place is string => typeof place === "string" && !!place);
    if (typeof given.driveId === "string" && given.driveId) {
      // A drive stands for the chat in it.
      const read = this.clientsOf(undefined).read;
      const driveId = await read
        .resolveIdOrSlug(given.driveId)
        .catch(() => given.driveId as string);
      const there = await this.chats(driveId);
      // Another app's drive, or a name mistyped: no chat there bans anyone.
      if (there.length === 0 && call === "powerChatBanned") return;
      places.push(...there);
    }
    if (places.length === 0) places.push(undefined);
    for (const place of places) {
      if (await this.lockouts.shutOut(person, place)) throw banned();
    }
  }

  /** Whom a call rings: the others in the conversation, but for whom a ban shuts out of it. */
  async toRing(people: string[], caller: string): Promise<string[]> {
    const out = await this.lockouts.shutOutAmong(people);
    return people.filter(
      (id) => id !== caller && !out.has(id) && !isBotMember(id),
    );
  }

  /** What a live line says before it ends for someone banned meanwhile. */
  lastWord(args: unknown): ChatEvent {
    const { serverId } = (args ?? {}) as { serverId?: string };
    return {
      // Their app asks again at this, and is told that they are banned.
      kind: serverId ? "SERVER_UPDATED" : "CONVERSATION_UPDATED",
      serverId: serverId ?? "",
      at: now(),
    };
  }

  /**
   * After a ban was set or lifted: what is open to them changes at once, in
   * every window and on every device. Their own live lines hear of it and end,
   * and so does what they were doing where the ban keeps them out, and only
   * there: in another chat, and with its people, nothing happens.
   */
  private async standingChanged(
    serverId: string,
    userId: string,
    isBanned: boolean,
  ): Promise<void> {
    this.door.forget(serverId);
    this.lockouts.forget();
    // Wherever they have Power Chat open, it asks again. Theirs before all
    // else: many conversations take a moment.
    publish({
      kind: "CONVERSATION_UPDATED",
      serverId: "",
      only: userId,
      at: now(),
    });
    serverUpdated(serverId);
    if (isBanned) {
      online().gone(userId, serverId);
      try {
        for (const { id } of await this.theirs(userId)) {
          if (!(await this.lockouts.shutOut(userId, id))) continue;
          // A call they are in is over for them, and nobody is ringing them.
          online().gone(userId, id);
          this.calls.gone(userId, id);
        }
      } catch (error) {
        // The ban counts all the same: every call asks at the door.
        console.warn(
          `[power-chat] couldn't end a banned person's calls at once: ${(error as Error).message}`,
        );
      }
    }
    void this.checkVoice();
  }

  /** The conversations someone is in; none before the first chat. */
  private theirs(userId: string) {
    return conversationsOf(this.index(), userId).catch((error: unknown) => {
      if (isMissingTable(error)) return [];
      throw error;
    });
  }

  /**
   * Brings the documents of someone's conversations in line with their bans,
   * and tells the others in them. With many it takes a while: never while
   * others wait for a lock.
   */
  private async mirrorTheirs(userId: string): Promise<void> {
    const read = this.clientsOf(undefined).read;
    try {
      const rest = await this.theirs(userId);
      const some = async () => {
        for (let next = rest.pop(); next; next = rest.pop()) {
          await this.mirrorConversation(read, next.id, "power-chat");
          changed({
            kind: "CONVERSATION_UPDATED",
            serverId: next.id,
            also: [userId],
            at: now(),
          });
        }
      };
      await Promise.all(Array.from({ length: 6 }, some));
    } catch (error) {
      // The ban counts all the same: every call asks at the door.
      console.warn(
        `[power-chat] couldn't tell everyone of a ban at once: ${(error as Error).message}`,
      );
    }
  }

  /** Someone joined a chat. Banned from another, they have Power Chat again through this one. */
  async welcomed(userId: string): Promise<void> {
    if (!(await this.lockouts.bannedIn(userId))) return;
    this.lockouts.forget();
    void this.mirrorTheirs(userId);
  }

  /** Whoever wrote in a chat before {@link cameIn} noted everyone counts as well. */
  private async noteWritersOf(serverId: string): Promise<void> {
    try {
      await noteWriters(this.index(), await this.reads(), serverId);
    } catch (error) {
      console.warn(
        `[power-chat] couldn't look up who wrote in a chat: ${(error as Error).message}`,
      );
    }
  }

  /** Who was noted in which chat, so that it is written once. */
  private noted: Set<string> | undefined;

  /**
   * Notes that someone uses a chat, the first time they call the API there. A
   * ban goes by it (see lockout.ts), so every call to a chat comes by here:
   * an app that never joins, or never asks for unread counts, counts too.
   */
  private async cameIn(userId: string, serverId: string): Promise<void> {
    const noted = (this.noted ??= new Set());
    const key = `${serverId} ${userId}`;
    if (!userId || noted.has(key)) return;
    try {
      const at = now();
      const since = await firstSeen(await this.reads(), userId, serverId, at);
      if (noted.size > 50_000) noted.clear();
      noted.add(key);
      if (since !== at || !(await this.lockouts.bansAnyone(serverId))) return;
      // Whoever is banned here is now out of their conversations with them.
      this.lockouts.forget();
      void this.mirrorTheirs(userId);
    } catch (error) {
      console.warn(
        `[power-chat] couldn't note who uses a chat: ${(error as Error).message}`,
      );
    }
  }

  /**
   * After a start: whoever was banned before 1.17.0 could still read their
   * conversations' documents past the API. Those lists are the API's own and
   * follow within a minute; access to the drive is the administrator's, who
   * finds it in the list of bans.
   */
  async catchUpWithBans(): Promise<void> {
    try {
      const again = (cache().mirrorAgain ??= new Map<
        string,
        { serverId: string; channelId: string }
      >());
      const bans = await everyBan(await this.moderation());
      if (bans.length === 0) return;
      for (const id of await this.chats()) await this.noteWritersOf(id);
      this.lockouts.forget();
      for (const userId of new Set(bans.map((ban) => ban.userId))) {
        for (const { id } of await this.theirs(userId)) {
          again.set(id, { serverId: id, channelId: id });
        }
      }
    } catch (error) {
      console.warn(
        `[power-chat] couldn't look after earlier bans: ${(error as Error).message}`,
      );
    }
  }

  /** Where the actor and someone else stand on a chat's drive; null where no lists are kept. */
  private async onDrive(
    read: ReadClient,
    serverId: string,
    actor: string,
    userId: string,
  ): Promise<{
    id: string;
    grants: Grants;
    actor: DriveStanding;
    target: DriveStanding;
  } | null> {
    const grants = this.documentPermissionService as Grants | undefined;
    if (!grants) return null;
    const id = await this.serverDriveId(read, serverId);
    if (!id) return null;
    const { admins } = this.authorizationService.config;
    const [mine, theirs] = await Promise.all([
      standingOn(grants, admins, id, actor),
      standingOn(grants, admins, id, userId),
    ]);
    return { id, grants, actor: mine, target: theirs };
  }

  /**
   * What banning someone would do, for the one who is about to: what becomes
   * of their access to the drive, what stays open, and whether the caller may.
   */
  async banEffect(
    read: ReadClient,
    serverId: string,
    actor: string,
    userId: string,
    state: ServerState,
  ) {
    const drive = await this.onDrive(read, serverId, actor, userId);
    const name =
      state.members.find((m) => m.id === userId)?.name ?? "This person";
    const guests = await guestsAllowed(await this.moderation(), serverId);
    // Of a chat where the one who asks has never been, nothing is told.
    const mine = await placesOf(await this.reads(), actor);
    const elsewhere = await Promise.all(
      (await this.chats())
        .filter((id) => id !== serverId && mine.has(id))
        .map(async (id) => {
          const chat = await this.glance(id).catch(() => null);
          return !!chat && isMember(chat.state, userId);
        }),
    );
    return {
      drive: drive
        ? effectOn(drive.target)
        : this.checksIdentity() &&
            this.authorizationService.config.admins.includes(
              userId.toLowerCase(),
            )
          ? "STAYS_SWITCHBOARD"
          : "NO_LISTS",
      level: drive?.target.level ?? null,
      refused: drive ? driveRefusal(drive.actor, drive.target, name) : null,
      driveOpen: drive?.target.open ?? false,
      guest: !RENOWN_ADDRESS.test(userId) && !isBotMember(userId),
      guestsAllowed: guests,
      checksIdentity: this.checksIdentity(),
      otherChats: elsewhere.filter(Boolean).length,
    };
  }

  /** Takes someone's grant on the drive away; false when it couldn't be, also not at the third try. */
  private async takeGrant(
    drive: { id: string; grants: Grants },
    userId: string,
  ): Promise<boolean> {
    for (let attempt = 1; ; attempt++) {
      try {
        await drive.grants.revokePermission(drive.id, userId);
        return true;
      } catch (error) {
        if (attempt < 3) {
          await new Promise((resolve) => setTimeout(resolve, 200 * attempt));
          continue;
        }
        console.warn(
          `[power-chat] couldn't take a banned person's access to drive ${drive.id}: ${(error as Error).message}`,
        );
        return false;
      }
    }
  }

  /**
   * Whether a banned person can open the chat's document though its drive is
   * closed to them: whoever may edit the drive can link the document to one
   * of their own, and Switchboard goes by that as well. Null if it can't say.
   */
  async anotherWayIn(
    serverId: string,
    userId: string,
  ): Promise<boolean | null> {
    if (!RENOWN_ADDRESS.test(userId)) return false;
    return this.authorizationService
      .canRead(
        serverId as Parameters<typeof this.authorizationService.canRead>[0],
        userId.toLowerCase(),
      )
      .catch(() => null);
  }

  /** Takes away the access to the drive that a banned person still has. */
  async closeDrive(
    clients: Clients,
    serverId: string,
    actor: string,
    userId: string,
  ): Promise<void> {
    await withLock(`server:${serverId}`, async () => {
      const db = await this.moderation();
      const ban = (await bansOf(db, serverId)).find((b) => b.userId === userId);
      if (!ban) throw new GraphQLError("They aren't banned from this chat.");
      const drive = await this.onDrive(clients.read, serverId, actor, userId);
      const level = drive?.target.level;
      if (!drive || !level || effectOn(drive.target) !== "TAKEN") return;
      const refusal = driveRefusal(
        drive.actor,
        drive.target,
        ban.userName || "This person",
      );
      if (refusal) {
        throw new GraphQLError(refusal, {
          extensions: { code: "DRIVE_ABOVE" },
        });
      }
      await noteDriveLevel(db, serverId, userId, level);
      if (await this.takeGrant(drive, userId)) return;
      throw new GraphQLError(
        "Their access to the drive couldn't be taken away. Try again in a moment.",
        { extensions: { code: "DRIVE_STAYS" } },
      );
    });
    await this.mirrorTheirs(userId);
  }

  /** Lets a banned person in again, with what the ban took from them. */
  async unban(
    clients: Clients,
    serverId: string,
    actor: string,
    userId: string,
  ): Promise<void> {
    await withLock(`server:${serverId}`, async () => {
      const db = await this.moderation();
      const ban = (await bansOf(db, serverId)).find((b) => b.userId === userId);
      if (!ban) return;
      const drive = ban.driveLevel
        ? await this.onDrive(clients.read, serverId, actor, userId)
        : null;
      if (drive && ban.driveLevel) {
        // Nobody hands back more access than they have themselves.
        const refusal = driveRefusal(
          drive.actor,
          {
            level: ban.driveLevel,
            owner: false,
            runsSwitchboard: false,
            open: drive.target.open,
          },
          ban.userName || "This person",
          "unban",
        );
        if (refusal) {
          throw new GraphQLError(refusal, {
            extensions: { code: "DRIVE_ABOVE" },
          });
        }
      }
      await liftBan(db, serverId, userId);
      this.door.forget(serverId);
      this.lockouts.forget();
      try {
        // Not over a grant someone gave them since.
        if (drive && ban.driveLevel && !drive.target.level) {
          await drive.grants.grantPermission(
            drive.id,
            userId,
            ban.driveLevel,
            actor,
          );
        }
        if (ban.member) {
          await this.takeBack(clients, serverId, actor, userId, ban.member);
        }
      } catch (error) {
        console.warn(
          `[power-chat] couldn't give back all a ban took: ${(error as Error).message}`,
        );
      }
      await this.standingChanged(serverId, userId, false);
    });
    await this.mirrorTheirs(userId);
  }

  /**
   * Makes someone a member again as they were before a ban: name, roles and
   * their place in private channels. Whoever lifts the ban gives back only
   * what they may give anyone; a role or a channel that is gone stays gone.
   */
  private async takeBack(
    clients: Clients,
    serverId: string,
    actor: string,
    userId: string,
    kept: KeptMember,
  ): Promise<void> {
    const { state } = await this.loadServer(clients.read, serverId);
    if (isMember(state, userId)) return;
    const handle = await clients.write.execute(serverId, "main", [
      ChatServer.actions.addMember({
        id: userId,
        // Someone may go by their name meanwhile.
        name: nameRefusal(state, userId, kept.name)
          ? addressName(state, userId)
          : kept.name,
        avatarColor: kept.avatarColor,
        joinedAt: kept.joinedAt,
      }),
    ]);
    await handle.readable;
    const again: ManageAction[] = [
      ...kept.roleIds.map((roleId) => ({
        type: "ASSIGN_ROLE",
        input: { memberId: userId, roleId },
      })),
      ...kept.access.map(({ channelId, level }) => ({
        type: "SET_CHANNEL_ACCESS",
        input: { channelId, memberId: userId, level },
      })),
    ];
    for (const action of again) {
      await this.applyManageLocked(clients, serverId, actor, [action]).catch(
        () => undefined,
      );
    }
  }

  /** Whether guests may be kept out by this caller: not by a guest, nor where one is the only administrator. */
  assertMayCloseToGuests(request: Context, state: ServerState): void {
    if (guestsManage(state)) {
      throw new GraphQLError(
        "Every administrator here is a guest and would be locked out. Make someone who is signed in an administrator first.",
        { extensions: { code: "ADMIN_IS_GUEST" } },
      );
    }
    // Or they would lock themselves out with everyone else.
    if (!request.user?.address) {
      throw new GraphQLError("Sign in with Renown to change this.", {
        extensions: { code: "SIGN_IN_REQUIRED" },
      });
    }
  }

  /** Lets guests into a chat, or keeps them out. */
  async setGuests(serverId: string, allowed: boolean): Promise<void> {
    await allowGuests(await this.moderation(), serverId, allowed);
    this.door.forget(serverId);
    serverUpdated(serverId);
    void this.checkVoice();
  }

  // ── conversations ───────────────────────────────────────────────────────

  private personalDb: Promise<IRelationalDb<PersonalDB>> | null = null;

  /** Whom people blocked, and what they closed, set up once. */
  personal(): Promise<IRelationalDb<PersonalDB>> {
    this.personalDb ??= (async () => {
      const db = await this.relationalDb.createNamespace<PersonalDB>(
        CONVERSATIONS_NAMESPACE,
      );
      await setUpPersonal(db);
      return db;
    })().catch((error: unknown) => {
      this.personalDb = null;
      throw error;
    });
    return this.personalDb;
  }

  private catchingUpDb: Promise<IRelationalDb<CatchingUpDB>> | null = null;

  /** Knows what is stored and not in the index yet. */
  readonly catchingUp = new CatchingUp(
    () => this.index(),
    () => {
      this.catchingUpDb ??= (async () => {
        const db = await this.relationalDb.createNamespace<CatchingUpDB>(
          CATCHING_UP_NAMESPACE,
        );
        await setUpCatchingUp(db);
        return db;
      })().catch((error: unknown) => {
        this.catchingUpDb = null;
        throw error;
      });
      return this.catchingUpDb;
    },
  );

  /**
   * Who asks for conversations. Where identity is checked, only a signed-in
   * wallet: a guest's id is anyone's, and so would their messages be.
   */
  correspondent(request: Context, claimed: string): string {
    const userId = this.actor(request, claimed);
    if (!userId || (this.checksIdentity() && !request.user?.address)) {
      throw new GraphQLError("Sign in to use direct messages.", {
        extensions: { code: "SIGN_IN_REQUIRED" },
      });
    }
    return userId;
  }

  /** In a direct conversation nobody writes to who blocked them, or whom they blocked. */
  async assertNotBlocked(
    conversation: ConversationState | null,
    userId: string,
    to: "write" | "call" = "write",
  ): Promise<void> {
    if (conversation?.kind !== "DIRECT") return;
    const other = conversation.participants.find((p) => p.id !== userId);
    if (other) {
      if (await this.lockouts.shutOutWith(other.id, [userId])) {
        throw new GraphQLError(
          to === "call"
            ? `${other.name} is banned and can't be called.`
            : `${other.name} is banned and doesn't get messages.`,
          { extensions: { code: "NOT_DELIVERED" } },
        );
      }
    }
    const { byThem, ofThem } = await blocksOf(await this.personal(), userId);
    if (other && (byThem.has(other.id) || ofThem.has(other.id))) {
      // Who is blocked isn't told so, by the code neither.
      throw new GraphQLError(
        byThem.has(other.id)
          ? `You blocked ${other.name}. Unblock them to ${to}.`
          : to === "call"
            ? "This call can't be put through."
            : "This message can't be delivered.",
        { extensions: { code: "NOT_DELIVERED" } },
      );
    }
  }

  /**
   * The people to write to: members of a chat server the caller is in too,
   * signed in where that is checked, and nobody who blocked them.
   */
  private async reachable(
    read: ReadClient,
    serverId: string,
    actor: string,
    userIds: readonly string[],
    /** Who is in the conversation already. */
    present: readonly string[] = [],
  ): Promise<ServerState["members"]> {
    const state = await this.requireMember(read, serverId, actor);
    const isGroup = userIds.length > 1 || present.length > 0;
    for (const id of new Set(userIds.map((userId) => userId.toLowerCase()))) {
      if (!isBotMember(id) || !isMember(state, id)) continue;
      const why = await this.bots.whyNotTalk(serverId, id, actor, isGroup);
      if (why) {
        throw new GraphQLError(why, {
          extensions: { code: "NOT_DELIVERED" },
        });
      }
    }
    const { byThem, ofThem } = await blocksOf(await this.personal(), actor);
    const ids = [...new Set(userIds.map((id) => id.toLowerCase()))];
    // Nobody starts a conversation that a ban closes to them, or adds
    // someone who would get nothing of it.
    const out = await this.lockouts.shutOutAmong([
      ...new Set([actor, ...ids, ...present]),
    ]);
    if (out.has(actor)) {
      // Not as banned: this chat may well have them, and the app would close it.
      throw new GraphQLError(
        "You were banned from a chat you shared with them, so you can't write to them.",
        { extensions: { code: "NOT_DELIVERED" } },
      );
    }
    if (ids.some((id) => out.has(id))) {
      throw new GraphQLError(
        "They are banned, so they can't be written to or added.",
        { extensions: { code: "NOT_DELIVERED" } },
      );
    }
    return ids
      .filter((id) => id !== actor)
      .map((id) => {
        const member = state.members.find((m) => m.id.toLowerCase() === id);
        if (!member) throw new GraphQLError("They aren't in this chat.");
        if (
          this.checksIdentity() &&
          !RENOWN_ADDRESS.test(member.id) &&
          !isBotMember(member.id)
        ) {
          throw new GraphQLError(
            `${member.name} is a guest. Only signed-in people can get direct messages.`,
          );
        }
        if (byThem.has(member.id)) {
          throw new GraphQLError(
            `You blocked ${member.name}. Unblock them first.`,
            { extensions: { code: "NOT_DELIVERED" } },
          );
        }
        if (ofThem.has(member.id)) {
          throw new GraphQLError(
            `Messages to ${member.name} can't be delivered.`,
            { extensions: { code: "NOT_DELIVERED" } },
          );
        }
        return member;
      });
  }

  /** Lets the people in a conversation, and nobody else, read its documents. */
  private async mirrorConversation(
    read: ReadClient,
    id: string,
    actor: string,
  ): Promise<void> {
    await this.mirrorChannel(read, id, id, actor, [id]);
    await this.mirrorChannel(read, id, id, actor);
  }

  /** A person's place in a conversation counts from when they came. */
  private async cameNow(id: string, userIds: string[], at: string) {
    const reads = await this.reads();
    for (const userId of userIds) {
      if (isBotMember(userId)) continue;
      await firstSeen(reads, userId, id, at);
      // Also for someone who comes back: what was written meanwhile isn't new.
      await markRead(reads, { serverId: id, channelId: id, userId, at });
    }
  }

  /** Nobody pulls others into conversations without end. */
  private assertPace(actor: string): void {
    const starts = (cache().conversationStarts ??= new Pace(30, 3_600_000));
    if (starts.allows(actor, Date.now())) return;
    throw new GraphQLError(
      "That's a lot of new conversations. Try again later.",
    );
  }

  /** Starts a conversation, or finds the one two people have already. */
  async startConversation(
    clients: Clients,
    serverId: string,
    actor: string,
    userIds: readonly string[],
    name: string | null,
  ): Promise<string> {
    const others = await this.reachable(clients.read, serverId, actor, userIds);
    if (others.length === 0) throw new GraphQLError("Pick someone else.");
    if (others.length >= MAX_IN_CONVERSATION) {
      throw new GraphQLError(
        `A group has at most ${MAX_IN_CONVERSATION} people.`,
      );
    }
    const direct = others.length === 1;
    const key = [actor, ...others.map((m) => m.id)].sort().join(" ");
    return withLock(direct ? `direct:${key}` : `group:${actor}`, async () => {
      const personal = await this.personal();
      /** The one these two had, if it was deleted. */
      let gone: string | null = null;
      if (direct) {
        const kept = await directPair(personal, key);
        if (kept !== null && (await this.documentOrNull(kept)) === null) {
          gone = kept;
        }
        const known =
          kept !== gone ? kept : await this.findDirect(actor, others[0].id);
        if (known) {
          if (gone !== null) await keepDirectPair(personal, key, known, gone);
          await openConversation(personal, actor, known);
          return known;
        }
      }
      this.assertPace(actor);
      const { state } = await this.loadServer(clients.read, serverId);
      const at = now();
      const participants = [
        ...state.members.filter((m) => m.id === actor),
        ...others,
      ].map((m) => ({
        id: m.id,
        name: m.name,
        avatarColor: m.avatarColor ?? null,
        joinedAt: at,
      }));
      const archive = await this.archiveDriveId(clients);
      const document = await clients.read.newDocument(CONVERSATION_TYPE, {
        name: direct ? "Direct conversation" : "Group",
      });
      const created = await clients.write.create(document, archive);
      await created.written;
      const id = created.documentId;
      const handle = await clients.write.execute(id, "main", [
        Conversation.actions.startConversation({
          kind: direct ? "DIRECT" : "GROUP",
          name,
          createdBy: actor,
          participants,
        }),
      ]);
      const { job } = await handle.readable;
      const failed = outcomesOf(job).find((o) => o.kind !== "applied");
      if (failed) throw rejection(failed);
      cache().conversationIds?.set(id, true);
      this.catchingUp.stored({
        id,
        channelId: id,
        // The other one hears of it with the first message.
        people: direct ? [actor] : participants.map((p) => p.id),
      });
      if (direct) await keepDirectPair(personal, key, id, gone);
      await openConversation(personal, actor, id);
      await this.mirrorConversation(clients.read, id, actor);
      await this.cameNow(
        id,
        participants.map((p) => p.id),
        at,
      );
      await this.untilListed(id, actor);
      changed({ kind: "CONVERSATION_UPDATED", serverId: id, at: now() });
      return id;
    });
  }

  private async findDirect(one: string, other: string): Promise<string | null> {
    try {
      return await directBetween(this.index(), one, other);
    } catch (error) {
      if (isMissingTable(error)) return null;
      throw error;
    }
  }

  /** Waits for the index, or the next request may not find the conversation. */
  private async untilListed(id: string, userId: string): Promise<void> {
    for (let i = 0; i < 40; i++) {
      const row = await this.index()
        .selectFrom("participants")
        .select("user_id")
        .where("document_id", "=", id)
        .where("user_id", "=", userId)
        .executeTakeFirst()
        .catch(() => undefined);
      if (row) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  /** Changes a conversation for someone in it; `change` checks the rest. */
  async changeConversation(
    clients: Changing,
    id: string,
    actor: string,
    change: (
      conversation: ConversationState,
    ) => Promise<Parameters<typeof Conversation.reducer>[1][]>,
  ): Promise<void> {
    await withLock(`server:${id}`, async () => {
      const { conversation } = await this.loadServer(clients.read, id);
      if (!conversation?.participants.some((p) => p.id === actor)) {
        throw new ForbiddenError("to change this conversation");
      }
      const actions = await change(conversation);
      if (actions.length === 0) return;
      const handle = await clients.write.execute(id, "main", actions);
      const { job } = await handle.readable;
      const failed = outcomesOf(job).find((o) => o.kind !== "applied");
      cache().glances?.delete(id);
      await this.mirrorConversation(clients.read, id, actor);
      changed({
        kind: "CONVERSATION_UPDATED",
        serverId: id,
        // Whoever left hears of it once more.
        also: conversation.participants.map((p) => p.id),
        at: now(),
      });
      // Someone in a call may have lost their place there.
      void this.checkVoice();
      if (failed) throw rejection(failed);
    });
  }

  /** Adds members of a chat server to a group; they may read all of it. */
  async addToConversation(
    clients: Clients,
    id: string,
    serverId: string,
    actor: string,
    userIds: readonly string[],
  ): Promise<void> {
    const { state } = await this.loadServer(clients.read, id);
    const people = await this.reachable(
      clients.read,
      serverId,
      actor,
      userIds,
      state.members.map((member) => member.id),
    );
    this.assertPace(actor);
    const at = now();
    await this.changeConversation(clients, id, actor, ({ participants }) =>
      Promise.resolve(
        people
          .filter((m) => !participants.some((p) => p.id === m.id))
          .map((m) =>
            Conversation.actions.addParticipant({
              id: m.id,
              name: m.name,
              avatarColor: m.avatarColor ?? null,
              joinedAt: at,
            }),
          ),
      ),
    );
    await this.cameNow(
      id,
      people.map((m) => m.id),
      at,
    );
  }

  /** The caller's conversations as the app lists them. */
  async listConversations(viewer: string) {
    const [listed, closed, opened, blocks] = await Promise.all([
      conversationsOf(this.index(), viewer).catch((error: unknown) => {
        // Before the first message there is no index, and no conversation.
        if (isMissingTable(error)) return [];
        throw error;
      }),
      this.personal().then((db) => closedBy(db, viewer)),
      this.personal().then((db) => openedBy(db, viewer)),
      this.personal().then((db) => blocksOf(db, viewer)),
    ]);
    // Whom a ban shuts out of each: the viewer doesn't see it, the others
    // see them marked.
    const out = new Map(
      await Promise.all(
        listed.map(
          async (c) =>
            [
              c.id,
              await this.lockouts.shutOutAmong(c.participants.map((p) => p.id)),
            ] as const,
        ),
      ),
    );
    const shown = listed.filter(
      (c) =>
        !out.get(c.id)?.has(viewer) &&
        isListed(c, opened.has(c.id), closed.get(c.id)),
    );
    const time = Date.now();
    const [unread, muted] = await Promise.all([
      unreadInEach(
        this.index(),
        await this.reads(),
        viewer,
        shown
          .filter((c) => c.lastMessageAt)
          .map((c) => ({
            id: c.id,
            joinedAt:
              c.participants.find((p) => p.id === viewer)?.joinedAt ?? now(),
          })),
      ),
      mutedAmong(
        await this.pushes(),
        viewer,
        shown.map((c) => c.id),
        now(),
      ),
    ]);
    const people = this.checksIdentity()
      ? [...new Set(shown.flatMap((c) => c.participants.map((p) => p.id)))]
      : [];
    const profiles = await this.book.known(people);
    void this.book.refresh(people).catch(() => undefined);
    return shown.map((c) => ({
      id: c.id,
      kind: c.kind,
      name: c.name,
      createdBy: c.createdBy,
      createdAt: c.createdAt,
      lastMessageAt: c.lastMessageAt,
      unread: unread.get(c.id) ?? 0,
      muted: muted.has(c.id),
      participants: c.participants.map((p) => ({
        userId: p.id,
        userName: p.name,
        avatarColor: p.avatarColor,
        online: online().anywhere(p.id, time),
        blocked: blocks.byThem.has(p.id),
        banned: out.get(c.id)?.has(p.id) ?? false,
        picture: null,
      })),
    }));
  }

  /** Shows someone in their conversations by the name they just took. */
  async refreshNameOf(
    clients: Changing,
    serverId: string,
    userId: string,
  ): Promise<void> {
    const { state } = await this.loadServer(clients.read, serverId);
    const member = state.members.find((m) => m.id === userId);
    if (!member) return;
    const outdated = (await conversationsOf(this.index(), userId)).filter((c) =>
      c.participants.some(
        (p) =>
          p.id === userId &&
          (p.name !== member.name ||
            p.avatarColor !== (member.avatarColor ?? null)),
      ),
    );
    for (const { id } of outdated) {
      await this.changeConversation(clients, id, userId, () =>
        Promise.resolve([
          Conversation.actions.updateParticipant({
            id: userId,
            name: member.name,
            avatarColor: member.avatarColor ?? null,
          }),
        ]),
      );
    }
  }

  /**
   * A server or conversation for deciding who gets a live event: read once
   * for all the windows that are open, at most every few seconds, and again
   * after it changed.
   */
  glance(serverId: string): Promise<LoadedServer> {
    const glances = (cache().glances ??= new Map<
      string,
      { at: number; server: Promise<LoadedServer> }
    >());
    const known = glances.get(serverId);
    if (known && Date.now() - known.at < GLANCE_MS) return known.server;
    const glance = {
      at: Date.now(),
      server: this.loadServer(this.clientsOf(undefined).read, serverId),
    };
    glances.delete(serverId);
    glances.set(serverId, glance);
    glance.server.catch(() => {
      if (glances.get(serverId) === glance) glances.delete(serverId);
    });
    for (const oldest of glances.keys()) {
      if (glances.size <= 2000) break;
      glances.delete(oldest);
    }
    return glance.server;
  }

  /** Lets through what happens in the viewer's conversations, and only that. */
  ownEvents(viewer: string): (event: ChatEvent) => Promise<ChatEvent | null> {
    const read = this.clientsOf(undefined).read;
    return async ({ also, only, ...event }) => {
      if (only !== undefined) return only === viewer ? event : null;
      try {
        if (!(await this.isConversation(read, event.serverId))) return null;
        const { conversation } = await this.glance(event.serverId);
        const isIn = conversation?.participants.some((p) => p.id === viewer);
        if (!isIn && !also?.includes(viewer)) return null;
        // Banned since the line opened: nothing more of this conversation.
        const out = await this.lockouts.shutOut(viewer, event.serverId);
        return out ? null : await this.withChange(event, viewer);
      } catch {
        return null;
      }
    };
  }

  // ── voice ───────────────────────────────────────────────────────────────

  private voiceDb: Promise<IRelationalDb<VoiceDB>> | null = null;
  private voiceTimer: ReturnType<typeof setInterval> | undefined;
  private voiceCheck: Promise<void> | null = null;
  private voiceCheckAgain = false;

  /** Which LiveKit room each voice channel uses, set up once. */
  voices(): Promise<IRelationalDb<VoiceDB>> {
    this.voiceDb ??= (async () => {
      const db =
        await this.relationalDb.createNamespace<VoiceDB>(VOICE_NAMESPACE);
      await setUpVoice(db);
      return db;
    })().catch((error: unknown) => {
      this.voiceDb = null;
      throw error;
    });
    return this.voiceDb;
  }

  /**
   * Who asks to talk. On a Switchboard that checks identity only a signed-in
   * wallet: other members can see a guest's id and could take their place.
   */
  voiceUser(request: Context, claimed: string): string {
    const checksIdentity = this.authorizationService.config.policy !== "OPEN";
    if (checksIdentity && !request.user?.address) {
      throw new GraphQLError("Sign in to join voice.", {
        extensions: { code: "SIGN_IN" },
      });
    }
    const userId = this.actor(request, claimed);
    if (!userId) throw new ForbiddenError("to join voice");
    return userId;
  }

  /** Lets someone into a voice channel, and out of the one they were in. */
  async joinVoice(
    read: ReadClient,
    serverId: string,
    channelId: string,
    person: {
      id: string;
      name: string;
      /** The window that asks. */
      windowId: string;
      /** It was in the call and lost it, and nobody pressed Join. */
      rejoin?: boolean;
    },
    server?: VoiceServer,
  ): Promise<{ url: string; token: string; canTalk: boolean }> {
    const config = voiceConfig();
    if (!config) {
      throw new GraphQLError("Voice isn't set up on this Switchboard.", {
        extensions: { code: "VOICE_OFF" },
      });
    }
    const { state, conversation } = await this.loadServer(read, serverId);
    assertNoBotIn(conversation);
    await this.assertNotBlocked(conversation, person.id, "call");
    const right = voiceRight(state, person.id, channelId);
    if (right === "NONE") throw new ForbiddenError("to join this voice room");
    const live = server ?? liveKit(config);
    const db = await this.voices();
    const before = await callOf(db, person.id);
    // A device that slept must not take the call back from the one in use.
    if (person.rejoin && before && before.windowId !== person.windowId) {
      throw new GraphQLError("You joined voice from another device or tab.", {
        extensions: { code: "VOICE_ELSEWHERE" },
      });
    }
    let room = await roomOf(db, serverId, channelId);
    let full: boolean;
    try {
      for (;;) {
        full =
          (await live.open(room)) >= MAX_IN_ROOM &&
          !(await live.people(room)).some((p) => p.identity === person.id);
        // The channel may have got a new room meanwhile.
        const now = await roomOf(db, serverId, channelId);
        if (now === room) break;
        room = now;
      }
    } catch (error) {
      console.warn(
        `[power-chat] the voice server failed: ${(error as Error).message}`,
      );
      throw new GraphQLError("The voice server can't be reached right now.", {
        extensions: { code: "VOICE_DOWN" },
      });
    }
    if (full) {
      throw new GraphQLError("This room is full.", {
        extensions: { code: "VOICE_FULL" },
      });
    }
    await setCall(db, person.id, { room, windowId: person.windowId });
    if (before && before.room !== room) {
      await live.remove(before.room, person.id).catch(() => undefined);
    }
    if (conversation) {
      this.calls.answer(serverId, person.id, true, person.windowId);
    }
    return {
      url: config.url,
      token: entryPass(config, person, room, right),
      canTalk: right === "TALK",
    };
  }

  /** Whether someone may be shown in a voice channel; not a guest who can't join. */
  async mayShowInVoice(
    request: Context,
    serverId: string,
    channelId: string,
    userId: string,
  ): Promise<boolean> {
    const checksIdentity = this.authorizationService.config.policy !== "OPEN";
    if (checksIdentity && !request.user?.address) return false;
    const { state } = await this.loadServer(request.clients.read, serverId);
    return voiceRight(state, userId, channelId) !== "NONE";
  }

  /** Who is online, without the private voice channels the viewer can't see. */
  async presenceFor(
    read: Reads,
    serverId: string,
    viewer: string,
  ): Promise<Presence[]> {
    const people = livePresence(serverId);
    if (!people.some((person) => person.voiceChannelId)) return people;
    const { visible } = await this.viewOf(read, serverId, viewer);
    return people.map((person) =>
      person.voiceChannelId && !visible.has(person.voiceChannelId)
        ? { ...person, voiceChannelId: null, handSince: null }
        : person,
    );
  }

  /** What someone in a call may do now: the drive first, then the channel. */
  async voiceRightNow(
    serverId: string,
    channelId: string,
    personId: string,
  ): Promise<VoiceRight> {
    const address = RENOWN_ADDRESS.test(personId) ? personId : undefined;
    if (await this.barred(serverId, address, personId)) return "NONE";
    const { state, conversation } = await this.loadServer(
      this.clientsOf(undefined).read,
      serverId,
    );
    if (conversation?.kind === "DIRECT") {
      const others = conversation.participants.map((p) => p.id);
      const { byThem, ofThem } = await blocksOf(
        await this.personal(),
        personId,
      );
      if (others.some((id) => byThem.has(id) || ofThem.has(id))) return "NONE";
    }
    return voiceRight(state, personId, channelId);
  }

  /**
   * Puts out of the voice rooms who may no longer be there. One check runs at
   * a time; asked for during one, another follows, since rights may have
   * changed after the first one read them.
   */
  checkVoice(): Promise<void> {
    const config = voiceConfig();
    if (!config) return Promise.resolve();
    if (this.voiceCheck) {
      this.voiceCheckAgain = true;
      return this.voiceCheck;
    }
    this.voiceCheck = (async () => {
      do {
        this.voiceCheckAgain = false;
        const db = await this.voices();
        await checkRooms({
          server: liveKit(config),
          rooms: () => allRooms(db),
          replace: (room) => replaceRoom(db, room),
          retired: () => retiredRooms(db),
          current: async (personId) => (await callOf(db, personId))?.room,
          right: (serverId, channelId, personId) =>
            this.voiceRightNow(serverId, channelId, personId),
        });
      } while (this.voiceCheckAgain);
    })()
      .catch((error: unknown) => {
        console.warn(
          `[power-chat] couldn't check the voice rooms: ${(error as Error).message}`,
        );
      })
      .finally(() => {
        this.voiceCheck = null;
      });
    return this.voiceCheck;
  }

  // ── calls in conversations ──────────────────────────────────────────────

  private callTimer: ReturnType<typeof setInterval> | undefined;
  /** What each call writes into its conversation, until it is over. */
  private readonly callNotes = new Map<string, Promise<MessageDto | null>>();

  private readonly callPush = new CallPush({
    now: () => Date.now(),
    wait: (ms) =>
      new Promise((resolve) => {
        setTimeout(resolve, ms).unref();
      }),
    sent: (call, userId, devices) => this.calls.notified(call, userId, devices),
    names: async (call, userId) => {
      const { conversation } = await this.glance(call.conversationId);
      const people = conversation?.participants ?? [];
      return {
        caller: people.find((p) => p.id === call.callerId)?.name ?? "Someone",
        group:
          conversation?.kind === "GROUP" ? titleOf(conversation, userId) : null,
      };
    },
    devices: async (call, userId) =>
      (await this.devicesFor(call.conversationId)).filter(
        (device) => device.userId === userId,
      ),
    isActive: (userId) =>
      activeWindows().isActive(placeKey(userId, ""), Date.now()),
    showsCalls: (userId) => this.calls.showsCalls(userId),
    isChiming: ({ userId, serverId, endpoint }) =>
      chimingDevices().isActive(
        deviceKey(userId, serverId, endpoint),
        Date.now(),
      ),
    // Its message in the conversation tells them, once they leave the chat.
    missed: async (call, userId) => {
      const note = await this.findMessage(call.id);
      if (!note) return;
      const read = this.clientsOf(undefined).read;
      const { state } = await this.loadServer(read, call.conversationId);
      this.notifyOf({ ...note, content: callEnded("MISSED", 0) }, state, [
        userId,
      ]);
    },
    send: async (device, payload, ttl) =>
      (await this.pushService.send(device, payload, ttl)).status,
    remove: async (endpoint) =>
      endSubscription(await this.pushes(), endpoint, now()),
  });

  readonly calls = new CallBook(
    {
      now: () => Date.now(),
      inside: (conversationId) =>
        online()
          .live(conversationId, Date.now())
          .filter((p) => p.voiceChannelId === callChannelOf(conversationId))
          .map((p) => p.userId),
      inUse: (userId) =>
        activeWindows().isActive(placeKey(userId, ""), Date.now()),
      changed: (conversationId) =>
        publish({ kind: "CALL", serverId: conversationId, at: now() }),
      ring: (call, userId) => void this.callPush.ring(call, userId),
      hush: (call, userId, why, here) =>
        void this.callPush.hush(call, userId, why, here),
      over: (call, outcome, lastedMs) =>
        void this.noteEnd(call, callEnded(outcome, lastedMs)),
    },
    (cache().calls ??= new Map<string, Call>()),
    (cache().callAskers ??= new Set<string>()),
  );

  /** Rings everyone else in a conversation whose call the caller is in. */
  async ringOthers(
    clients: Clients,
    conversationId: string,
    actor: string,
    video: boolean,
  ): Promise<void> {
    const { conversation } = await this.loadServer(
      clients.read,
      conversationId,
    );
    const caller = conversation?.participants.find((p) => p.id === actor);
    if (!conversation || !caller) {
      throw new GraphQLError(
        "Only people in a direct message or a group can be called.",
        { extensions: { code: "NOT_A_CONVERSATION" } },
      );
    }
    assertNoBotIn(conversation);
    await this.assertNotBlocked(conversation, actor, "call");
    const db = await this.voices();
    const room = await roomOf(
      db,
      conversationId,
      callChannelOf(conversationId),
    );
    if ((await callOf(db, actor))?.room !== room) {
      throw new GraphQLError("Join the call before you call someone.", {
        extensions: { code: "NOT_IN_CALL" },
      });
    }
    const pace = (cache().callStarts ??= new Pace(12, 10 * 60_000));
    if (!pace.allows(actor, Date.now())) {
      throw new GraphQLError(
        "You called many times in a few minutes. Try again a little later.",
        { extensions: { code: "TOO_MANY_CALLS" } },
      );
    }
    const others = await this.toRing(
      conversation.participants.map((p) => p.id),
      actor,
    );
    const [levels, { byThem, ofThem }] = await Promise.all([
      levelFor(
        await this.pushes(),
        conversationId,
        conversationId,
        others,
        now(),
        "ALL",
      ),
      blocksOf(await this.personal(), actor),
    ]);
    const id = callNoteId(generateId());
    const call = this.calls.start({
      id,
      conversationId,
      direct: conversation.kind === "DIRECT",
      callerId: actor,
      video,
      others: others.map((other) => ({
        id: other,
        quiet:
          levels.get(other) === "NOTHING" ||
          byThem.has(other) ||
          ofThem.has(other),
      })),
    });
    // It ran already: only rung again.
    if (call.id !== id) return;
    const noted = this.storeMessage(
      clients,
      {
        id,
        serverId: conversationId,
        channelId: conversationId,
        channelName: titleOf(conversation),
        authorId: actor,
        authorName: caller.name,
        authorColor: caller.avatarColor ?? null,
        content: CALL_STARTED,
        createdAt: now(),
      },
      conversation,
    ).then(
      ({ message }) => message,
      (error: Error) => {
        console.warn(`[power-chat] couldn't note a call: ${error.message}`);
        return null;
      },
    );
    this.callNotes.set(id, noted);
    await noted;
  }

  /** Has the call's message say how it went. */
  private async noteEnd(call: Call, content: string): Promise<void> {
    try {
      const note = await this.callNotes.get(call.id);
      const clients = this.unasked();
      if (!note || !clients) return;
      await this.applyToMessage(
        clients,
        note,
        MessageBucket.actions.editMessage({
          id: note.id,
          content,
          editedAt: now(),
        }),
        "MESSAGE_UPDATED",
      );
    } catch (error) {
      console.warn(
        `[power-chat] couldn't note how a call went: ${(error as Error).message}`,
      );
    } finally {
      this.callNotes.delete(call.id);
    }
  }

  /** The calls in the viewer's conversations, ringing or running. */
  async callsOf(viewer: string, windowId?: string | null) {
    // Only an app that shows calls asks, so one that rings for them shows now.
    this.calls.shown(viewer, windowId?.slice(0, 64));
    const calls = await Promise.all(
      this.calls.all().map(async (call) => {
        // One that can't be read hides none of the others.
        const seen = await this.glance(call.conversationId).catch(() => null);
        const conversation = seen?.conversation;
        const people = conversation?.participants ?? [];
        if (!conversation || !people.some((p) => p.id === viewer)) return [];
        if (await this.lockouts.shutOut(viewer, call.conversationId)) return [];
        const caller = people.find((p) => p.id === call.callerId);
        return [
          {
            id: call.id,
            conversationId: call.conversationId,
            kind: conversation.kind ?? "GROUP",
            title: titleOf(conversation, viewer),
            callerId: call.callerId,
            callerName: caller?.name ?? "Someone",
            callerColor: caller?.avatarColor ?? null,
            video: call.video,
            startedAt: new Date(call.startedAt).toISOString(),
            answeredAt:
              call.answeredAt === null
                ? null
                : new Date(call.answeredAt).toISOString(),
            // Whoever muted it doesn't hear it; the others aren't told so.
            ringing: [...call.ringing]
              .filter(([id, { quiet }]) => !quiet || id !== viewer)
              .map(([id]) => id),
            people: this.calls.people(call),
            // For those in it: where the others are is not everyone's to know.
            reach: this.calls.people(call).includes(viewer)
              ? this.calls.reach(call)
              : [],
          },
        ];
      }),
    );
    return calls.flat();
  }

  // ── recordings ──────────────────────────────────────────────────────────

  private recordingDb: Promise<RecordingStore> | null = null;
  private courses = new Map<
    string,
    { again: boolean; busy: boolean; timer?: ReturnType<typeof setTimeout> }
  >();
  private orphansAt = 0;
  private recordingsPath: string | null = null;

  recordings(): Promise<RecordingStore> {
    this.recordingDb ??= (async () => {
      const db =
        await this.relationalDb.createNamespace<RecordingDB>(
          RECORDING_NAMESPACE,
        );
      await setUpRecording(db);
      return db;
    })().catch((error: unknown) => {
      this.recordingDb = null;
      throw error;
    });
    return this.recordingDb;
  }

  /**
   * What recording needs: voice, a storage, and someone to write it down. And
   * to know who is who: where anyone may claim to be anyone, a yes is worth
   * nothing.
   */
  canRecord(): boolean {
    return (
      this.checksIdentity() &&
      voiceConfig() !== null &&
      storageConfig() !== null &&
      transcriptionConfig() !== null &&
      serverWriter() !== undefined
    );
  }

  /**
   * Also with only a part of it set up: what runs must still end, and what
   * is to be deleted must go.
   */
  private async recordingDeps(): Promise<RecordingDeps | null> {
    const voice = voiceConfig();
    const storage = storageConfig();
    const transcription = transcriptionConfig();
    const writer = serverWriter();
    if (!writer) return null;
    const silent = () => Promise.reject(new Error("Voice isn't set up."));
    const none = () =>
      Promise.reject(new Error("The recording storage isn't set up."));
    const rooms = await this.voices();
    const live = voice && liveKit(voice);
    const read = this.clientsOf(undefined).read;
    return {
      db: await this.recordings(),
      recorder: voice
        ? liveKitRecorder(voice, storage)
        : { start: silent, stop: silent, find: silent, inRoom: silent },
      storage: storage
        ? objectStorage(storage)
        : { stream: none, part: none, remove: none },
      transcribe: transcription && transcriber(transcription),
      prefix: storage?.prefix ?? "",
      keepDays: keepDays(),
      roomOf: (serverId, channelId) => roomOf(rooms, serverId, channelId),
      people: async (room) => {
        if (!live) return silent();
        return (await live.among([room])).length > 0 ? live.people(room) : [];
      },
      mayTalk: async (serverId, channelId, userId) =>
        (await this.voiceRightNow(serverId, channelId, userId)) === "TALK",
      exists: async (serverId, channelId) => {
        const document = await this.documentOrNull(serverId);
        if (!document) return false;
        const { state } = await this.loadServer(read, serverId);
        return state.channels.some((c) => c.id === channelId);
      },
      setStatus: async (documentId, status, endedAt) => {
        await writer.execute(documentId, "main", [
          Meeting.actions.setMeetingStatus({ status, endedAt }),
        ]);
      },
      statusOf: async (documentId) => {
        const document = await this.documentOrNull(documentId);
        return Meeting.utils.isDocumentOfType(document)
          ? (document.state.global.status ?? "NONE")
          : null;
      },
      removeDocument: async (documentId) => {
        await writer.deleteDocument(documentId, "none");
      },
      changed: (row) => this.recordingChanged(row),
      now: () => Date.now(),
    };
  }

  /** A document, or null once it is deleted; any other failure is one. */
  private async documentOrNull(id: string) {
    try {
      const document = await this.clientsOf(undefined).read.get(id);
      return isMarkedDeleted(document) ? null : document;
    } catch (error) {
      if (isNotThere(error)) return null;
      throw error;
    }
  }

  // ── meetings for a knowledge vault ─────────────────────────────────────

  private async vaultDeps(): Promise<VaultDeps> {
    const summary = summaryConfig();
    const read = this.clientsOf(undefined).read;
    return {
      db: await this.recordings(),
      summarize: summary && summarizer(summary),
      isPrivate: async (serverId, channelId) => {
        const { state } = await this.loadServer(read, serverId);
        return (
          state.channels.find((c) => c.id === channelId)?.private !== false
        );
      },
      newSource: async () => {
        const { header } = await read.newDocument("bai/source");
        const { id, sig, createdAtUtcIso, protocolVersions } = header;
        return {
          id,
          header: JSON.stringify({
            id,
            sig,
            createdAtUtcIso,
            protocolVersions,
          }),
        };
      },
      arrival: async (sourceId, driveId) => {
        const source = await this.documentOrNull(sourceId);
        const { content, status } = ((
          source?.state as { global?: unknown } | undefined
        )?.global ?? {}) as {
          content?: string | null;
          status?: string | null;
        };
        if (!content) return "NONE";
        // The workflow sets the status last, when its task is there too. A
        // vault without a pipeline gets no task, and its source stays new.
        if (status !== "INBOX") return "ALL";
        const queues = await read.find({
          type: "bai/pipeline-queue",
          parentId: driveId,
        });
        return queues.results.length > 0 ? "PART" : "ALL";
      },
      mayChoose: async (vault) => {
        const { state } = await this.loadServer(read, vault.server_id);
        return (
          can(state, vault.set_by, "MANAGE_SERVER") &&
          (await this.managesDrive(vault.drive_id, vault.set_by))
        );
      },
      names: (serverId) => this.namesNow(serverId),
      changed: (row) => this.recordingChanged(row),
      now: () => Date.now(),
    };
  }

  private managesDrive(driveId: string, address: string | undefined) {
    return this.authorizationService.canManage(
      driveId as Parameters<typeof this.authorizationService.canManage>[0],
      address?.toLowerCase(),
    );
  }

  /** Where this server's meetings go, for whoever runs the server. */
  async meetingVault(request: Context, serverId: string, userId: string) {
    const actor = await this.assertRunsServer(request, serverId, userId);
    const deps = await this.vaultDeps();
    const vault = await vaultOf(deps.db, serverId);
    const workflow = await workflowOf(deps.db, vault?.set_by ?? actor);
    return {
      driveId: vault?.drive_id ?? null,
      driveName: vault?.drive_name ?? null,
      setBy: vault?.set_by ?? null,
      allowed: vault ? await deps.mayChoose(vault) : true,
      runs: runs(workflow, Date.now()),
      workflowId: workflow?.workflow_id ?? null,
      ownWorkflowId: (await workflowOf(deps.db, actor))?.workflow_id ?? null,
      choices: await this.vaultsOf(request),
    };
  }

  /** The knowledge vaults the caller manages. */
  private async vaultsOf(request: Context) {
    const { read } = request.clients;
    const found: Array<{ id: string; name: string }> = [];
    let page = await read.find({ type: "powerhouse/document-drive" });
    for (;;) {
      for (const drive of page.results) {
        if (
          (await this.isVault(read, drive)) &&
          (await this.managesDrive(drive.header.id, request.user?.address))
        ) {
          found.push({ id: drive.header.id, name: driveName(drive) });
        }
      }
      if (!page.next) break;
      page = await page.next();
    }
    return found.sort((a, b) => a.name.localeCompare(b.name));
  }

  /** As the vault app tells its drives from others. */
  private async isVault(read: ReadClient, drive: PHDocument) {
    const app = drive.header.meta?.preferredEditor;
    if (app) return app === "knowledge-vault";
    const marks = await read.find({
      type: "bai/vault-config",
      parentId: drive.header.id,
    });
    return marks.results.length > 0;
  }

  private async assertRunsServer(
    request: Context,
    serverId: string,
    userId: string,
  ): Promise<string> {
    const actor = this.voiceUser(request, userId);
    await this.assertCanUseServer(serverId, request, actor);
    const { state } = await this.loadServer(request.clients.read, serverId);
    if (!can(state, actor, "MANAGE_SERVER")) {
      throw new ForbiddenError("to change where meetings go");
    }
    return actor;
  }

  /** Sends this server's meetings to a vault from now on, or to none. */
  async chooseVault(
    request: Context,
    serverId: string,
    userId: string,
    driveId: string | null,
    workflowId: string | null,
  ): Promise<void> {
    const actor = await this.assertRunsServer(request, serverId, userId);
    const db = await this.recordings();
    if (driveId === null) {
      await setVault(db, serverId, null, Date.now());
      return;
    }
    // Where anyone may claim to be anyone, so could who fetches the text.
    if (!this.checksIdentity()) {
      throw new GraphQLError(
        "This Switchboard doesn't check who is who, so meetings stay here.",
        { extensions: { code: "RECORDING_OFF" } },
      );
    }
    const { read } = request.clients;
    // Only who manages the vault may fill it.
    if (!(await this.managesDrive(driveId, request.user?.address))) {
      throw new ForbiddenError("to choose this vault");
    }
    const drive = await read.get(driveId);
    if (!(await this.isVault(read, drive))) {
      throw new GraphQLError("That drive isn't a knowledge vault.", {
        extensions: { code: "NOT_A_VAULT" },
      });
    }
    if (workflowId) await noteWorkflow(db, actor, { workflow_id: workflowId });
    await setVault(
      db,
      serverId,
      { driveId: drive.header.id, name: driveName(drive), by: actor },
      Date.now(),
    );
    this.tendRecordings();
  }

  /** Has a meeting brought to the vault that doesn't go there by itself. */
  async sendMeeting(
    request: Context,
    args: { serverId: string; recordingId: string; userId: string },
  ): Promise<void> {
    const row = await this.ownRecording(request, args);
    const refused = await sendToVault(
      await this.recordings(),
      row,
      this.voiceUser(request, args.userId),
    );
    if (refused) {
      const why = {
        NOT_TOLD:
          "The people in this meeting weren't told that it may go to a knowledge vault, so it stays here.",
        VAULT_OFF:
          "The knowledge vault these people were told about isn't set up any more.",
        NOT_READY: "The text of this meeting isn't ready yet.",
      }[refused];
      throw new GraphQLError(why, { extensions: { code: refused } });
    }
    this.recordingChanged(row);
    this.tendRecordings();
  }

  /** What the caller's workflow is to bring to a vault now. */
  async meetingsForVault(request: Context, userId: string) {
    const due = await meetingsFor(
      await this.vaultDeps(),
      this.voiceUser(request, userId),
    );
    // Also tries again what failed since.
    this.tendVaults();
    return due;
  }

  async meetingForVault(request: Context, recordingId: string, userId: string) {
    return textForVault(
      await this.vaultDeps(),
      recordingId,
      this.voiceUser(request, userId),
    );
  }

  recordingChanged(row: RecordingRow): void {
    publish({
      kind: "RECORDING",
      serverId: row.server_id,
      channelId: row.channel_id,
      at: now(),
    });
  }

  /**
   * Takes the recordings further, and goes on until all are at rest. Those
   * that run don't wait for the text of others.
   */
  tendRecordings(): void {
    void this.tend("live", takeRecordings);
    void this.tend("ended", async (deps) => {
      const more = await transcribeRecordings(deps);
      // On its own: a slow text model must not hold up the next meeting.
      this.tendVaults();
      return more;
    });
    void this.tend("unwanted", async (deps) => {
      if (Date.now() - this.orphansAt > 10 * 60_000) {
        this.orphansAt = Date.now();
        await dropOrphans(deps);
      }
      return tidy(deps);
    });
  }

  private tendVaults(): void {
    void this.tend("vault", async () => tendVault(await this.vaultDeps()));
  }

  /** One pass at a time and one timer for each, however often it is asked. */
  private async tend(
    which: string,
    pass: (deps: RecordingDeps) => Promise<boolean>,
  ): Promise<void> {
    const course = this.courses.get(which) ?? { again: false, busy: false };
    this.courses.set(which, course);
    if (course.busy) {
      course.again = true;
      return;
    }
    course.busy = true;
    clearTimeout(course.timer);
    let more = false;
    try {
      const deps = await this.recordingDeps();
      do {
        course.again = false;
        more = deps !== null && (await pass(deps));
      } while (course.again && !this.closed);
    } catch (error) {
      console.warn(
        `[power-chat] couldn't look after the recordings: ${(error as Error).message}`,
      );
    } finally {
      course.busy = false;
    }
    if (!more || this.closed) return;
    course.timer = setTimeout(() => {
      if (!this.closed) void this.tend(which, pass);
    }, 3000);
    course.timer.unref();
  }
  private closed = false;

  /** Someone's rights over the recordings of a channel they can see. */
  private async recordingRights(
    read: ReadClient,
    serverId: string,
    channelId: string,
    viewer: string,
  ) {
    const { state } = await this.loadServer(read, serverId);
    const channel = state.channels.find((c) => c.id === channelId);
    const level = channelLevel(state, viewer, channel);
    if (!channel || level === "NONE") {
      throw new ForbiddenError("to see this room's recordings");
    }
    return { state, channel, manages: atLeast(level, "ADMIN") };
  }

  private asRecording(
    row: RecordingRow,
    answers: Awaited<ReturnType<typeof answersOf>>,
    viewer: string,
    manages: boolean,
    send: SendRow | undefined,
    vault: VaultRow | undefined,
    nameNow: Awaited<ReturnType<PowerChatApiSubgraph["namesNow"]>>,
  ) {
    return {
      vault: shownVault(send, row, vault, Date.now()),
      id: row.id,
      title: row.title,
      state: row.state,
      startedBy: row.started_by,
      startedAt: row.started_at,
      endedAt: row.ended_at,
      problem: row.problem,
      audioUntil: row.cleared_at
        ? null
        : new Date(
            Date.parse(row.started_at) + keepDays() * 86_400_000,
          ).toISOString(),
      people: [...answers]
        .filter(([, one]) => one.agreed)
        .map(([id, { name }]) => ({ id, name: nameNow(id, name) })),
      agreed: answers.get(viewer)?.agreed ?? null,
      mine: manages || row.started_by === viewer,
    };
  }

  async listRecordings(
    read: ReadClient,
    serverId: string,
    channelId: string,
    viewer: string,
  ) {
    const { channel, manages } = await this.recordingRights(
      read,
      serverId,
      channelId,
      viewer,
    );
    const db = await this.recordings();
    const rows = await db
      .selectFrom("recordings")
      .selectAll()
      .where("server_id", "=", serverId)
      .where("channel_id", "=", channelId)
      .where("state", "!=", "DELETING")
      .orderBy("started_at", "desc")
      .limit(1000)
      .execute();
    const ids = rows.map((row) => row.id);
    const [answers, vault, sends] = await Promise.all([
      answersOfAll(db, ids),
      vaultOf(db, serverId),
      ids.length === 0
        ? []
        : db
            .selectFrom("meeting_sends")
            .selectAll()
            .where("recording_id", "in", ids)
            .execute(),
    ]);
    const nameNow = await this.namesNow(serverId);
    const sendsById = new Map(sends.map((send) => [send.recording_id, send]));
    return {
      canRecord: manages && channel.kind === "VOICE" && this.canRecord(),
      items: rows.map((row) =>
        this.asRecording(
          row,
          answers.get(row.id)!,
          viewer,
          manages,
          sendsById.get(row.id),
          vault,
          nameNow,
        ),
      ),
    };
  }

  /** A recording of this server that the viewer may see, or an error. */
  async recordingFor(
    read: ReadClient,
    serverId: string,
    recordingId: string,
    viewer: string,
  ) {
    const row = await recordingById(await this.recordings(), recordingId);
    if (!row || row.server_id !== serverId) {
      throw new GraphQLError("There is no such recording.", {
        extensions: { code: "RECORDING_NOT_FOUND" },
      });
    }
    const { state, manages } = await this.recordingRights(
      read,
      serverId,
      row.channel_id,
      viewer,
    );
    return { row, state, mine: manages || row.started_by === viewer };
  }

  /** Refuses whoever isn't in this room's call with this very window. */
  async assertInCall(
    serverId: string,
    channelId: string,
    userId: string,
    windowId: string,
  ): Promise<void> {
    const rooms = await this.voices();
    const [call, room] = await Promise.all([
      callOf(rooms, userId),
      roomOf(rooms, serverId, channelId),
    ]);
    // Only the window knows its id: on an open Switchboard, where anyone may
    // claim to be anyone, nobody else can say yes for them.
    if (call?.room !== room || call.windowId !== windowId) {
      throw notInCall();
    }
    // The table keeps the last call of someone who has left.
    const config = voiceConfig();
    const people = config ? await liveKit(config).people(room) : [];
    if (!people.some((p) => p.identity === userId)) throw notInCall();
  }

  /** Whether someone lets themselves be recorded; false when it has ended. */
  async answerRecording(
    request: Context,
    args: {
      serverId: string;
      recordingId: string;
      userId: string;
      windowId: string;
      agreed: boolean;
    },
  ): Promise<boolean> {
    const userId = this.voiceUser(request, args.userId);
    // In the order they were given: a yes takes longer to check than a no,
    // and must not come out of it as the last word.
    return withLock(`answer:${args.recordingId}:${userId}`, () =>
      this.answerInTurn(request, args, userId),
    );
  }

  private async answerInTurn(
    request: Context,
    args: Parameters<PowerChatApiSubgraph["answerRecording"]>[1],
    userId: string,
  ): Promise<boolean> {
    const db = await this.recordings();
    if (!args.agreed) {
      // A no needs nothing but to be theirs: not the room, which they may
      // have lost, nor a recording that still runs.
      const row = await recordingById(db, args.recordingId);
      if (!row || row.server_id !== args.serverId) return true;
      const before = (await answersOf(db, row.id)).get(userId);
      if (before || row.state === "RECORDING") {
        const name = before?.name ?? "";
        await answer(db, row.id, { id: userId, name }, false);
        this.recordingChanged(row);
        this.tendRecordings();
      }
      return true;
    }
    await this.assertCanUseServer(args.serverId, request, userId);
    const { row, state } = await this.recordingFor(
      request.clients.read,
      args.serverId,
      args.recordingId,
      userId,
    );
    await this.assertInCall(
      args.serverId,
      row.channel_id,
      userId,
      args.windowId,
    );
    if (row.state !== "RECORDING") return false;
    // The name everyone knows them by here, not one they send along.
    const name = state.members.find((m) => m.id === userId)?.name ?? userId;
    await answer(db, row.id, { id: userId, name }, true);
    this.recordingChanged(row);
    this.tendRecordings();
    return true;
  }

  /** A recording the caller may stop, delete or retry, or an error. */
  async ownRecording(
    request: Context,
    args: { serverId: string; recordingId: string; userId: string },
  ): Promise<RecordingRow> {
    const userId = this.voiceUser(request, args.userId);
    await this.assertCanUseServer(args.serverId, request, userId);
    const { row, mine } = await this.recordingFor(
      request.clients.read,
      args.serverId,
      args.recordingId,
      userId,
    );
    if (!mine) throw new ForbiddenError("to change this recording");
    return row;
  }

  /** Records the call someone is in, for everyone who then agrees. */
  async record(
    clients: Clients,
    serverId: string,
    channelId: string,
    userId: string,
    windowId: string,
  ) {
    if (!this.canRecord()) {
      throw new GraphQLError("Recording isn't set up on this Switchboard.", {
        extensions: { code: "RECORDING_OFF" },
      });
    }
    const { channel, manages } = await this.recordingRights(
      clients.read,
      serverId,
      channelId,
      userId,
    );
    if (!manages || channel.kind !== "VOICE") {
      throw new ForbiddenError("to record this room");
    }
    await this.assertInCall(serverId, channelId, userId, windowId);
    const db = await this.recordings();
    const row = await withLock(`record:${serverId}:${channelId}`, async () => {
      const running = await runningIn(db, serverId, channelId);
      if (running) return running;
      const startedAt = now();
      const archive = await this.archiveDriveId(clients);
      const document = await clients.read.newDocument("powerchat/meeting", {
        name: `Meeting in ${channel.name}`,
      });
      const created = await clients.write.create(document, archive);
      await created.written;
      const handle = await clients.write.execute(created.documentId, "main", [
        Meeting.actions.startMeeting({
          title: channel.name,
          serverId,
          channelId,
          channelName: channel.name,
          private: channel.private === true,
          startedBy: userId,
          startedAt,
        }),
      ]);
      const { job } = await handle.readable;
      const failed = outcomesOf(job).find((o) => o.kind !== "applied");
      if (failed) throw rejection(failed);
      const started = await startRecording(db, {
        serverId,
        channelId,
        channelName: channel.name,
        title: channel.name,
        documentId: created.documentId,
        startedBy: userId,
        startedAt,
      });
      // Before anyone is asked: the question says where the text goes.
      await tellVault(db, started, channel.private === true);
      return started;
    });
    this.recordingChanged(row);
    this.tendRecordings();
    const [answers, send, vault] = await Promise.all([
      answersOf(db, row.id),
      sendOf(db, row.id),
      vaultOf(db, serverId),
    ]);
    return this.asRecording(
      row,
      answers,
      userId,
      manages,
      send,
      vault,
      await this.namesNow(serverId),
    );
  }

  /** The sound of one line, for whoever may read it. */
  async serveLine(
    recordingId: string,
    line: string,
    address: string | undefined,
    claimed: string,
  ): Promise<Response> {
    const missing = () =>
      Response.json({ error: "No such recording." }, { status: 404 });
    const db = await this.recordings();
    const row = await recordingById(db, recordingId);
    const storage = storageConfig();
    if (!row || row.cleared_at || !storage) return missing();
    try {
      if (await this.barred(row.server_id, address, claimed)) return missing();
      await this.recordingRights(
        this.clientsOf(undefined).read,
        row.server_id,
        row.channel_id,
        this.actorFor(address, claimed),
      );
    } catch {
      return missing();
    }
    const sound = await soundOf(
      { db, storage: objectStorage(storage) },
      row.id,
      line,
    );
    if (!sound) return missing();
    return new Response(new Uint8Array(sound), {
      headers: {
        "content-type": "audio/ogg",
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
      },
    });
  }

  // ── push notifications ──────────────────────────────────────────────────

  private pushDb: Promise<IRelationalDb<PushDB>> | null = null;

  /** Where push subscriptions and choices are kept, set up once. */
  pushes(): Promise<IRelationalDb<PushDB>> {
    this.pushDb ??= (async () => {
      const db =
        await this.relationalDb.createNamespace<PushDB>(PUSH_NAMESPACE);
      await setUpPush(db);
      return db;
    })().catch((error: unknown) => {
      this.pushDb = null;
      throw error;
    });
    return this.pushDb;
  }

  /**
   * The wallet that asks for notifications, from its token only. The id the
   * app claims is never enough: it would send someone's mentions elsewhere.
   */
  pushUser(request: Context): string {
    const address = request.user?.address;
    if (!address) {
      throw new GraphQLError("Sign in to get notifications.", {
        extensions: { code: "SIGN_IN_REQUIRED" },
      });
    }
    return address.toLowerCase();
  }

  /** {@link pushUser}, who must also be a member of the server. */
  async pushMember(
    request: Context,
    serverId: string,
    takes: "SERVER" | "ANY" = "SERVER",
  ): Promise<string> {
    const user = this.pushUser(request);
    await this.assertCanUseServer(serverId, request, user, takes);
    const { state } = await this.loadServer(request.clients.read, serverId);
    if (!isMember(state, user)) {
      throw new ForbiddenError("to follow a server you haven't joined");
    }
    return user;
  }

  async pushSettings(user: string, serverId: string) {
    const db = await this.pushes();
    const { level, chosen, server, channels } = await mutesOf(
      db,
      user,
      serverId,
      now(),
    );
    return {
      publicKey: (await vapidKeys(db)).publicKey,
      level,
      chosen,
      mutedUntil: server,
      mutedChannels: Object.entries(channels).map(([channelId, until]) => ({
        channelId,
        until,
      })),
    };
  }

  private readonly pushService = new PushService({
    keys: async () => vapidKeys(await this.pushes()),
    now: () => Date.now(),
    log: (text) => console.warn(`[power-chat] ${text}`),
  });

  private readonly pushSender = new PushSender({
    now: () => Date.now(),
    wait: (ms) =>
      new Promise((resolve) => {
        // A pending notification is no reason to keep a process alive. After a
        // code reload the next instance tells what is left; see push-due.ts.
        setTimeout(() => {
          if (!this.closed) resolve();
        }, ms).unref();
      }),
    subscriptions: (serverId) => this.devicesFor(serverId),
    levels: async (serverId, channelId, userIds) =>
      levelFor(
        await this.pushes(),
        serverId,
        channelId,
        userIds,
        now(),
        // Nobody writes in a conversation for no one in particular.
        (await this.isConversation(this.clientsOf(undefined).read, serverId))
          ? "ALL"
          : undefined,
      ),
    isActive: (userId, { serverId, conversation }) =>
      activeWindows().isActive(
        placeKey(userId, conversation ? "" : serverId),
        Date.now(),
      ),
    isOpen: ({ userId, serverId }) =>
      openWindows().isActive(placeKey(userId, serverId), Date.now()),
    isTold: (userId, { id }, endpoint) => told().isTold(userId, id, endpoint),
    pushing: ({ userId, endpoint }, messages, isOn) => {
      for (const { id } of messages) {
        told().byPush(userId, id, endpoint, Date.now(), isOn);
      }
    },
    lastRead: (userId, channelId) => this.lastRead(userId, channelId),
    current: async (message) => {
      if (message.ask) {
        const task = await this.bots.taskRow(message.ask.taskId);
        return task?.ask_id === message.id ? message : null;
      }
      const found = await this.findMessage(message.id);
      if (found?.deleted) return null;
      // A call's note says how it went for everyone, not for someone alone.
      if (!found || isCallNote(message.id)) return message;
      const hasFiles = found.attachments.length > 0;
      return { ...message, content: found.content, hasFiles };
    },
    canSee: (userId, message) => this.canStillSee(userId, message),
    send: (device, payload, ttl) => this.pushService.send(device, payload, ttl),
    remove: async (endpoint) =>
      endSubscription(await this.pushes(), endpoint, now()),
    // Without it only a restart in between would lose the notification.
    due: async (message, userIds, mentioned) =>
      addDue(await this.pushes(), { ...message, mentioned }, userIds).catch(
        (error: Error) => console.warn(`[power-chat] ${error.message}`),
      ),
    done: async (message, userIds) =>
      endDue(await this.pushes(), message, userIds),
  });

  private resumeTimer: ReturnType<typeof setTimeout> | undefined;

  /** Tells what was still to be told when the Switchboard stopped. */
  private async resumePushes(startedAt: string): Promise<void> {
    const db = await this.pushes();
    const read = this.clientsOf(undefined).read;
    for (const { messageId, userIds } of await leftDue(db, startedAt)) {
      try {
        // The index may not have it yet: then the next start tells it.
        const message = await this.findMessage(messageId);
        if (!message) continue;
        const { state } = await this.loadServer(read, message.serverId);
        this.notifyOf(message, state, userIds);
      } catch (error) {
        // Such as a chat that is gone. The others are told all the same.
        console.warn(
          `[power-chat] couldn't go on notifying: ${(error as Error).message}`,
        );
      }
    }
  }

  /** Up to when someone has read a channel. */
  private async lastRead(
    userId: string,
    channelId: string,
  ): Promise<string | null> {
    const row = await (
      await this.reads()
    )
      .selectFrom("channel_reads")
      .select("last_read_at")
      .where("user_id", "=", userId)
      .where("channel_id", "=", channelId)
      .executeTakeFirst();
    return row?.last_read_at ?? null;
  }

  /**
   * Whether an open page may tell its person of a message now. Of all their
   * pages in one browser and the push that would come there, only one does.
   */
  async mayTell(
    userId: string,
    page: {
      messageId: string;
      device: string;
      windowId: string;
      inFront: boolean;
    },
  ): Promise<boolean> {
    const { messageId, device, windowId, inFront } = page;
    if (!device || device.length > 1024) return false;
    // What it reported a moment ago may no longer be so.
    if (!inFront) activeWindows().end(windowId);
    const message = await this.findMessage(messageId);
    if (!message || message.deleted) return false;
    if (told().isQuiet(messageId)) return false;
    const { serverId, channelId } = message;
    const read = this.clientsOf(undefined).read;
    const isTalk = await this.isConversation(read, serverId);
    const at = placeKey(userId, isTalk ? "" : serverId);
    const lastRead = (await this.lastRead(userId, channelId)) ?? "";
    if (message.createdAt <= lastRead) return false;
    // They use it in another window, which tells them. Whatever they leave
    // unread there is pushed once they stop.
    if (!inFront && activeWindows().isActive(at, Date.now())) return false;
    return told().byPage(userId, messageId, device, Date.now());
  }

  /** Sends one of the caller's devices a notification, to see that it works. */
  async testPush(userId: string, serverId: string, endpoint: string) {
    const pace = (cache().pushTests ??= new Pace(30, 10 * 60_000));
    if (!pace.allows(userId, Date.now())) {
      throw new GraphQLError(
        "You sent many tests in a few minutes. Try again a little later.",
        { extensions: { code: "TOO_MANY_TESTS" } },
      );
    }
    const db = await this.pushes();
    const device = (await subscriptionsFor(db, serverId)).find(
      (s) => s.userId === userId && s.endpoint === endpoint,
    );
    if (!device) return { result: "UNKNOWN", service: "" };
    const service = serviceOf(endpoint);
    const read = this.clientsOf(undefined).read;
    const driveId = await this.serverDriveId(read, serverId);
    const send = () =>
      this.pushService.send(
        device,
        {
          title: "Notifications work",
          body: "This is how Power Chat tells you of new messages.",
          tag: TEST_TAG,
          path: device.drivePath,
          icon: driveId ?? serverId,
          silent: false,
        },
        TEST_TTL_SECONDS,
      );
    let answer = await send();
    // Google may say so of a brand-new address too, for its first seconds.
    for (const ms of [3000, 5000]) {
      if (!isGone(answer)) break;
      await new Promise((resolve) => setTimeout(resolve, ms));
      answer = await send();
    }
    if (isGone(answer)) {
      await endSubscription(db, endpoint, now());
      return { result: "ENDED", service };
    }
    const { status } = answer;
    if (status >= 200 && status < 300) return { result: "SENT", service };
    const isBusy = status === 0 || status === 429 || status >= 500;
    return { result: isBusy ? "BUSY" : "REFUSED", service };
  }

  /**
   * The devices to notify of a message: a server's own, or for a conversation
   * all devices of its people, by whichever chat they asked for notifications.
   */
  private async devicesFor(serverId: string) {
    const db = await this.pushes();
    const read = this.clientsOf(undefined).read;
    if (!(await this.isConversation(read, serverId))) {
      // A banned person's devices stay on the list for when the ban is
      // lifted, and get nothing until then.
      const listed = await subscriptionsFor(db, serverId);
      const bannedHere = (await this.door.rules(serverId)).banned;
      return listed.filter((device) => !bannedHere.has(device.userId));
    }
    const { state } = await this.loadServer(read, serverId);
    const people = state.members.map((m) => m.id);
    const out = await this.lockouts.shutOutAmong(people);
    const devices = await devicesOf(
      db,
      people.filter((id) => !out.has(id)),
    );
    return Promise.all(
      devices.map(async (device) => ({
        ...device,
        iconDriveId: await this.serverDriveId(read, device.serverId).catch(
          () => undefined,
        ),
        // Its open window reports for the server it shows, not for this.
        serverId: "",
      })),
    );
  }

  /** Asked when a push goes out, with the server and grants as they are then. */
  private async canStillSee(userId: string, message: Posted): Promise<boolean> {
    if (await this.barred(message.serverId, userId)) return false;
    const { state, visible } = await this.viewOf(
      this.clientsOf(undefined).read,
      message.serverId,
      userId,
    );
    return isMember(state, userId) && visible.has(message.channelId);
  }

  /**
   * Notifies people of a new message, after the post was answered; or `only`
   * these, of one that they weren't told of yet.
   */
  notifyOf(message: MessageDto, state: ServerState, only?: string[]): void {
    const channel = state.channels.find((c) => c.id === message.channelId);
    void (async () => {
      const read = this.clientsOf(undefined).read;
      const driveId = await this.serverDriveId(read, message.serverId);
      const { conversation } = await this.loadServer(read, message.serverId);
      const posted: Posted = {
        id: message.id,
        serverId: message.serverId,
        driveId: driveId ?? message.serverId,
        channelId: message.channelId,
        channelName: channel?.name ?? "channel",
        authorId: message.authorId,
        authorName: message.authorName,
        content: message.content,
        createdAt: message.createdAt,
        replyToAuthorId: message.reply?.authorId ?? null,
        hasFiles: message.attachments.length > 0,
        members: await this.withFormerNames(message.serverId, state),
        conversation: conversation?.kind ?? undefined,
      };
      await this.pushSender.posted(posted, only);
    })().catch((error: unknown) => {
      console.warn(
        `[power-chat] couldn't notify of a message: ${(error as Error).message}`,
      );
    });
  }

  /** Tells whoever a bot's task asks something, as if it had named them. */
  private notifyOfAsk(task: Task, authorName: string): void {
    const { ask, serverId, channelId } = task;
    if (!ask) return;
    void (async () => {
      const read = this.clientsOf(undefined).read;
      const { state, conversation } = await this.loadServer(read, serverId);
      const channel = state.channels.find((c) => c.id === channelId);
      const posted: Posted = {
        id: ask.id,
        serverId,
        driveId: (await this.serverDriveId(read, serverId)) ?? serverId,
        channelId,
        channelName: channel?.name ?? "channel",
        authorId: task.botId,
        authorName,
        content: ask.question,
        createdAt: ask.at,
        replyToAuthorId: task.askerId,
        hasFiles: false,
        members: await this.withFormerNames(serverId, state),
        conversation: conversation?.kind ?? undefined,
        ask: { taskId: task.id, cardId: task.messageId, title: task.title },
      };
      await this.pushSender.posted(posted, [task.askerId]);
    })().catch((error: unknown) => {
      console.warn(
        `[power-chat] couldn't notify of a question: ${(error as Error).message}`,
      );
    });
  }

  /** What waits for the viewer in each channel they may read. */
  async unreadOf(read: Reads, serverId: string, viewer: string) {
    if (!viewer) {
      return {
        serverId,
        channels: [],
        unread: 0,
        mentions: 0,
        level: "MENTIONS",
      };
    }
    const { state, visible } = await this.viewOf(read, serverId, viewer);
    const channelIds = state.channels
      .filter((channel) => channel.kind !== "VOICE" && visible.has(channel.id))
      .map((channel) => channel.id);
    const people = await this.withFormerNames(serverId, state);
    const [counts, mutes] = await Promise.all([
      unreadFor(this.index(), await this.reads(), {
        serverId,
        userId: viewer,
        who: {
          name: people.find((m) => m.id === viewer)?.name ?? "",
          former: people.find((m) => m.id === viewer)?.former,
          others: people.filter((m) => m.id !== viewer).map((m) => m.name),
        },
        channelIds,
        now: now(),
      }),
      mutesOf(await this.pushes(), viewer, serverId, now()),
    ]);
    const channels = counts.map((c) => ({
      ...c,
      muted: mutes.server !== null || c.channelId in mutes.channels,
    }));
    return {
      serverId,
      channels,
      unread: channels.reduce((sum, c) => sum + (c.muted ? 0 : c.unread), 0),
      mentions: channels.reduce((sum, c) => sum + c.mentions, 0),
      level: mutes.level,
    };
  }

  async toDtos(rows: MessageRow[]): Promise<MessageDto[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.message_id);
    const replyIds = [
      ...new Set(
        rows.map((r) => r.reply_to_id).filter((id): id is string => !!id),
      ),
    ];
    const [reactionRows, replyRows] = await Promise.all([
      this.index()
        .selectFrom("reactions")
        .select(["message_id", "emoji", "user_id"])
        .where("message_id", "in", ids)
        .execute(),
      replyIds.length
        ? this.index()
            .selectFrom("messages")
            .select([
              "message_id",
              "channel_id",
              "author_id",
              "author_name",
              "author_color",
              "content",
              "deleted",
              "attachments",
            ])
            .where("message_id", "in", replyIds)
            .execute()
        : Promise.resolve([]),
    ]);
    const reactions = new Map<string, Map<string, string[]>>();
    for (const r of reactionRows) {
      const byEmoji =
        reactions.get(r.message_id) ?? new Map<string, string[]>();
      byEmoji.set(r.emoji, [...(byEmoji.get(r.emoji) ?? []), r.user_id]);
      reactions.set(r.message_id, byEmoji);
    }
    const replies = new Map<string, ReplyDto>();
    const replyChannels = new Map<string, string>();
    for (const r of replyRows) {
      replyChannels.set(r.message_id, r.channel_id);
      replies.set(r.message_id, {
        id: r.message_id,
        authorId: r.author_id,
        authorName: r.author_name,
        authorColor: r.author_color,
        content: quoted(r.content),
        deleted: r.deleted,
        attachmentCount: attachmentsOf(r.attachments).length,
      });
    }
    for (const id of replyIds) {
      const recent = cache().recent.get(id);
      if (!replies.has(id) && recent) {
        replyChannels.set(id, recent.channelId);
        replies.set(id, replyOf(recent));
      }
    }
    // Quote only from the same channel, so no reply carries a private
    // channel's text into another one.
    const quote = (row: MessageRow) =>
      row.reply_to_id && replyChannels.get(row.reply_to_id) === row.channel_id
        ? (replies.get(row.reply_to_id) ?? null)
        : null;
    return rows.map((row) => ({
      id: row.message_id,
      serverId: row.server_id,
      channelId: row.channel_id,
      bucketId: row.document_id,
      authorId: row.author_id,
      authorName: row.author_name,
      authorColor: row.author_color,
      content: row.content,
      createdAt: row.created_at,
      editedAt: row.edited_at,
      deleted: row.deleted,
      replyToId: row.reply_to_id,
      reply: quote(row),
      attachments: row.deleted ? [] : attachmentsOf(row.attachments),
      reactions: [
        ...(
          reactions.get(row.message_id) ?? new Map<string, string[]>()
        ).entries(),
      ].map(([emoji, userIds]) => ({ emoji, count: userIds.length, userIds })),
    }));
  }

  async channelTotal(channelId: string): Promise<number> {
    const row = await this.index()
      .selectFrom("buckets")
      .select((eb) => eb.fn.sum<number>("message_count").as("total"))
      .where("channel_id", "=", channelId)
      .executeTakeFirst();
    return Number(row?.total ?? 0);
  }

  async findMessage(messageId: string): Promise<MessageDto | undefined> {
    return (await this.findMessages([messageId]))[0];
  }

  /** The messages with these ids, in their order; missing ones are left out. */
  async findMessages(messageIds: string[]): Promise<MessageDto[]> {
    const { recent } = cache();
    const found = new Map<string, MessageDto>();
    for (const id of messageIds) {
      const message = recent.get(id);
      if (!message) continue;
      // It quotes what it answers as that was then. Changed or deleted since,
      // that is here too, for longer than the answer to it.
      const answered = message.reply && recent.get(message.reply.id);
      const reply = answered ? replyOf(answered) : message.reply;
      found.set(id, { ...message, reply });
    }
    const others = messageIds.filter((id) => !found.has(id));
    if (others.length > 0) {
      const rows = await this.index()
        .selectFrom("messages")
        .selectAll()
        .where("message_id", "in", others)
        .execute();
      for (const dto of await this.toDtos(rows)) found.set(dto.id, dto);
    }
    return messageIds.flatMap((id) => found.get(id) ?? []);
  }

  /** The chat drive a server lives in, or undefined when it has none. */
  async serverDriveId(
    read: ReadClient,
    serverId: string,
  ): Promise<string | undefined> {
    const drives = (cache().serverDrives ??= new Map<string, string>());
    const known = drives.get(serverId);
    if (known) return known;
    const parents = await read.getIncomingRelationships(serverId, "child");
    const drive = parents.results.find((doc) =>
      doc.header.documentType.endsWith("-drive"),
    );
    if (drive) drives.set(serverId, drive.header.id);
    return drive?.header.id;
  }

  /**
   * Whether the API itself made a document: it is in the archive drive, where
   * nobody else can write. Anyone may create one of any type elsewhere, and
   * have it claim to be a channel's or someone's conversation.
   */
  async isArchived(read: ReadClient, documentId: string): Promise<boolean> {
    const known = (cache().archived ??= new Set<string>());
    if (known.has(documentId)) return true;
    const archive = await read
      .resolveIdOrSlug(ARCHIVE_DRIVE_SLUG)
      .catch(() => undefined);
    if (!archive) return false;
    const parents = await read.getIncomingRelationships(documentId, "child");
    const is = parents.results.some((doc) => doc.header.id === archive);
    if (is) known.add(documentId);
    return is;
  }

  /** Whether an id is a conversation's; asked of the document once. */
  async isConversation(read: ReadClient, id: string): Promise<boolean> {
    const known = (cache().conversationIds ??= new Map<string, boolean>());
    const before = known.get(id);
    if (before !== undefined) return before;
    let type: string;
    try {
      type = (await read.get(id)).header.documentType;
    } catch (error) {
      // Not there: the checks that follow say so. Any other failure must not
      // make a conversation pass for a server.
      if (isNotThere(error)) return false;
      throw error;
    }
    if (type !== CONVERSATION_TYPE) {
      known.set(id, false);
      return false;
    }
    if (!(await this.isArchived(read, id))) {
      throw new ForbiddenError("to use this conversation");
    }
    known.set(id, true);
    return true;
  }

  /**
   * Why someone may not use a chat server or a conversation, or null. A
   * server is for whoever can read its drive and isn't kept out; Power Chat's
   * roles decide the rest. A conversation is for the people in it alone, by
   * their sign-in: a drive, a role or a guest's word opens none. Nor is one
   * open to whom a ban shuts out of it (see lockout.ts).
   */
  async barred(
    serverId: string,
    address: string | undefined,
    claimed?: string,
    /** Where it was read already. */
    loaded?: LoadedServer,
  ): Promise<Refusal | "FORBIDDEN" | null> {
    const read = this.clientsOf(undefined).read;
    if (await this.isConversation(read, serverId)) {
      const { state } = loaded ?? (await this.loadServer(read, serverId));
      const person = this.checksIdentity() ? address : (address ?? claimed);
      if (!person || !isMember(state, person.toLowerCase())) return "FORBIDDEN";
      const out = await this.lockouts.shutOut(person.toLowerCase(), serverId);
      return out ? "BANNED" : null;
    }
    const driveId = (await this.serverDriveId(read, serverId)) ?? serverId;
    const canRead = await this.authorizationService.canRead(
      driveId as Parameters<typeof this.authorizationService.canRead>[0],
      address?.toLowerCase(),
    );
    if (!canRead) return "FORBIDDEN";
    return this.refusal(serverId, address, claimed);
  }

  /**
   * Lets a request through to a chat server its caller may use. A call that
   * also works on a conversation says "ANY"; the others refuse one, so that
   * a new call can't open conversations by an oversight.
   */
  async assertCanUseServer(
    serverId: string,
    request: Context,
    /** The id a guest says they have. */
    claimed?: string,
    takes: "SERVER" | "ANY" = "SERVER",
  ): Promise<void> {
    if (await this.isConversation(request.clients.read, serverId)) {
      const why = await this.barred(serverId, request.user?.address, claimed);
      if (why === "BANNED") throw banned();
      if (why) throw new ForbiddenError("to use this conversation");
      if (takes !== "ANY") throw notAChatServer();
      return;
    }
    const driveId = await this.serverDriveId(
      request.clients.read,
      serverId,
    ).catch(() => undefined);
    await this.assertCanRead(driveId ?? serverId, request);
    const refusal = await this.refusal(
      serverId,
      request.user?.address,
      claimed,
    );
    if (refusal) {
      throw new GraphQLError(
        refusal === "BANNED"
          ? "You're banned from this chat."
          : "This chat is for signed-in people only.",
        { extensions: { code: refusal } },
      );
    }
    if (driveId)
      await this.cameIn(this.actor(request, claimed ?? ""), serverId);
  }

  /**
   * Who is calling: the signed-in Renown address when the request carries a
   * token, in lower case as the app spells it. Otherwise the id the app
   * sends, a guest id kept in the browser. On a Switchboard that checks
   * identity, a request without a token can't claim an address, so nobody
   * reads a signed-in member's private channels or speaks for them.
   */
  actor(request: Context, claimed: string): string {
    return this.actorFor(request.user?.address, claimed);
  }

  /** {@link actor}, from a signed-in address (or none) and the claimed id. */
  actorFor(address: string | undefined, claimed: string): string {
    if (address) return address.toLowerCase();
    // Only webhooks and bots have such ids, and neither ever calls.
    if (isWebhookAuthor(claimed) || isBotMember(claimed)) return "";
    const checksIdentity = this.authorizationService.config.policy !== "OPEN";
    if (!RENOWN_ADDRESS.test(claimed)) return claimed;
    return checksIdentity ? "" : claimed.toLowerCase();
  }

  // ── files ───────────────────────────────────────────────────────────────

  private routes: ScopedRouteHandle[] = [];
  private filesPath: string | null = null;
  private picturesPath: string | null = null;
  private leavePath: string | null = null;
  private runPath: string | null = null;
  private answersPath: string | null = null;

  override async onSetup(): Promise<void> {
    await super.onSetup();
    clearInterval(this.voiceTimer);
    this.voiceTimer = setInterval(() => {
      void this.checkVoice();
      void this.retryMirrors();
      this.tendRecordings();
    }, CHECK_EVERY_MS);
    this.voiceTimer.unref();
    clearInterval(this.callTimer);
    this.callTimer = setInterval(() => this.calls.tick(), 1000);
    this.callTimer.unref();
    this.closed = false;
    clearTimeout(this.resumeTimer);
    const startedAt = now();
    this.resumeTimer = setTimeout(() => {
      void this.resumePushes(startedAt).catch((error: Error) =>
        console.warn(`[power-chat] couldn't go on notifying: ${error.message}`),
      );
    }, RESUME_PUSHES_AFTER_MS);
    this.resumeTimer.unref();
    void this.catchUpWithBans();
    // Every route below asks first whether a ban keeps its caller out.
    const http = routesBehindTheDoor(this.http, (address, claimed) =>
      this.lockouts.shutOut(this.actorFor(address, claimed)),
    );
    try {
      const route = http.get(
        "recordings/:recordingId/:line",
        { auth: "renown-optional", body: "none" },
        (request, ctx) =>
          this.serveLine(
            ctx.params.recordingId,
            ctx.params.line,
            ctx.user?.address,
            new URL(request.url).searchParams.get("viewer") ?? "",
          ),
      );
      this.routes.push(route);
      this.recordingsPath = `${new URL(this.http.baseUrl).pathname.replace(/\/$/, "")}/recordings`;
    } catch (error) {
      console.warn(
        `[power-chat] recordings can't be played: ${(error as Error).message}`,
      );
    }
    try {
      const route = http.get(
        "files/:messageId/:fileId",
        { auth: "renown-optional", body: "none" },
        (request, ctx) =>
          this.serveFile(
            ctx.params.messageId,
            ctx.params.fileId,
            ctx.user?.address,
            new URL(request.url).searchParams.get("viewer") ?? "",
          ),
      );
      this.routes.push(route);
      this.filesPath = `${new URL(this.http.baseUrl).pathname.replace(/\/$/, "")}/files`;
    } catch (error) {
      console.warn(
        `[power-chat] message files are unavailable: ${(error as Error).message}`,
      );
    }
    try {
      const route = http.get(
        "previews/:messageId/:picture",
        { auth: "renown-optional", body: "none" },
        (request, ctx) =>
          this.serveLinkPicture(
            ctx.params.messageId,
            ctx.params.picture,
            ctx.user?.address,
            new URL(request.url).searchParams.get("viewer") ?? "",
          ),
      );
      this.routes.push(route);
      this.picturesPath = `${new URL(this.http.baseUrl).pathname.replace(/\/$/, "")}/previews`;
    } catch (error) {
      console.warn(
        `[power-chat] links are shown without pictures: ${(error as Error).message}`,
      );
    }
    try {
      // Public: a beacon carries no token. All it can do is end the activity
      // of the window whose random id it knows, never start one.
      const route = http.post(
        "leave/:windowId",
        { auth: "public", body: "none" },
        (_request, ctx) => {
          activeWindows().end(ctx.params.windowId);
          openWindows().end(ctx.params.windowId);
          chimingDevices().end(ctx.params.windowId);
          online().end(ctx.params.windowId);
          this.calls.closed(ctx.params.windowId);
          return new Response(null, { status: 204 });
        },
      );
      this.routes.push(route);
      this.leavePath = `${new URL(this.http.baseUrl).pathname.replace(/\/$/, "")}/leave`;
    } catch (error) {
      console.warn(
        `[power-chat] windows can't say they close: ${(error as Error).message}`,
      );
    }
    try {
      // Public: a frame carries no token. It is the same page for everyone,
      // and nothing of the chat is in it.
      const route = http.get("run", { auth: "public", body: "none" }, runPage);
      this.routes.push(route);
      this.runPath = `${new URL(this.http.baseUrl).pathname.replace(/\/$/, "")}/run`;
    } catch (error) {
      console.warn(
        `[power-chat] web pages can't run: ${(error as Error).message}`,
      );
    }
    try {
      await this.webhooks.start(this.http.webhooks);
    } catch (error) {
      console.warn(
        `[power-chat] services can't write through webhooks: ${(error as Error).message}`,
      );
    }
    let box: KeyBox | null = null;
    try {
      box = KeyBox.from(process.env);
    } catch (error) {
      console.warn(
        `[power-chat] bots' keys can't be kept: ${(error as Error).message}`,
      );
    }
    try {
      // Public: a service has no token here. The address is all it needs.
      const route = http.post(
        "answers/:token",
        { auth: "public", body: "raw", maxBodyBytes: MAX_TAKEN_IN },
        (request, ctx) => this.takeAnswer(request, ctx),
      );
      this.routes.push(route);
      this.answersPath = "/answers";
    } catch (error) {
      console.warn(
        `[power-chat] services can't answer messages: ${(error as Error).message}`,
      );
    }
    this.outgoing.start(box);
    try {
      for (const { method, path, options, handler } of computerRoutes(
        () => this.bots.computers,
      )) {
        this.routes.push(http[method](path, options, handler));
      }
    } catch (error) {
      console.warn(
        `[power-chat] nobody can link a computer: ${(error as Error).message}`,
      );
    }
    try {
      await this.bots.start(box);
    } catch (error) {
      console.warn(
        `[power-chat] there are no bots: ${(error as Error).message}`,
      );
    }
  }

  override async onDisconnect(): Promise<void> {
    clearInterval(this.voiceTimer);
    clearInterval(this.callTimer);
    clearTimeout(this.resumeTimer);
    this.closed = true;
    this.catchingUp.stop();
    for (const { timer } of this.courses.values()) clearTimeout(timer);
    for (const route of this.routes.splice(0)) route.dispose();
    await this.webhooks.stop();
    await this.outgoing.stop();
    await this.bots.stop();
    await super.onDisconnect();
  }

  /**
   * Tells which messages someone may read: those in a server or conversation
   * that they may use, in a channel that they see. Asks once per server.
   */
  readerOf(
    address: string | undefined,
    claimed: string,
  ): (message: MessageDto) => Promise<boolean> {
    const servers = new Map<string, Promise<ReadonlySet<string>>>();
    const channelsOf = async (serverId: string) => {
      const barred = await this.barred(serverId, address, claimed).catch(
        () => "FORBIDDEN" as const,
      );
      if (barred) return new Set<string>();
      const { read } = this.clientsOf(undefined);
      const { state } = await this.loadServer(read, serverId);
      return visibleChannelIds(state, this.actorFor(address, claimed));
    };
    return async ({ serverId, channelId, deleted }) => {
      if (deleted) return false;
      let channels = servers.get(serverId);
      if (!channels) servers.set(serverId, (channels = channelsOf(serverId)));
      return (await channels).has(channelId);
    };
  }

  // ── what links lead to ──────────────────────────────────────────────────

  private previewsDb: Promise<IRelationalDb<PreviewsDB>> | null = null;

  private readonly linkPictures = new Pictures();
  private readonly previews = new Previews(
    () => {
      this.previewsDb ??= (async () => {
        const db =
          await this.relationalDb.createNamespace<PreviewsDB>(
            PREVIEWS_NAMESPACE,
          );
        await setUpPreviews(db);
        return db;
      })().catch((error: unknown) => {
        this.previewsDb = null;
        throw error;
      });
      return this.previewsDb;
    },
    (link) =>
      makePreview(link, {
        get: fetchPublic,
        picture: (url) => this.linkPictures.of(url),
      }),
  );

  /** What the links in these messages lead to, for someone who may read them. */
  async previewsOf(
    messageIds: readonly string[],
    address: string | undefined,
    claimed: string,
  ) {
    const mayRead = this.readerOf(address, claimed);
    const readable = async (ids: readonly string[]) => {
      const messages = await this.findMessages([...new Set(ids)]);
      const may = await Promise.all(
        messages.map((message) => mayRead(message).catch(() => false)),
      );
      return messages.filter((_, i) => may[i]);
    };
    const asked = await readable(messageIds.slice(0, MAX_PREVIEWED));
    const closed = await this.previews
      .closedFor(
        asked.map(({ id }) => id),
        this.actorFor(address, claimed),
      )
      .catch(() => null);
    if (!closed) {
      // Rather none for now than one that its author took away: the app
      // asks again for what is pending.
      return asked.map(({ id, content }) => ({
        messageId: id,
        pending: linksIn(content).length > 0,
        previews: [],
      }));
    }
    const messages = asked.map(({ id, authorId, content }) => ({
      id,
      authorId,
      links: linksIn(content).filter(
        (link) =>
          !closed(id, link) &&
          // A bot may have made it up, or been talked into it: looking there
          // would tell whoever runs that site what is in the address.
          (!isBotMember(authorId) || chatLinkIn(link) !== null),
      ),
    }));
    // A link into a chat leads to a message here, or to nothing one can see.
    const web = new Map<string, string>();
    const intoChat = new Map<string, string | null>();
    for (const { authorId, links } of messages) {
      for (const link of links) {
        const chat = chatLinkIn(link);
        if (chat) intoChat.set(link, chat.messageId);
        else if (!web.has(link)) web.set(link, authorId);
      }
    }
    const [pages, linked] = await Promise.all([
      looksUpLinks()
        ? this.previews.of(web, PREVIEW_WAIT_MS)
        : new Map<string, Looked>(),
      readable([...intoChat.values()].filter((id) => id !== null)),
    ]);
    const byId = new Map(linked.map((message) => [message.id, message]));
    return messages.map(({ id, links }) => ({
      messageId: id,
      pending: links.some((link) => pages.get(link)?.pending),
      previews: links.flatMap((link): ShownPreview[] => {
        const page = pages.get(link)?.found;
        if (page) return [this.shownPreview(id, link, page)];
        const message = byId.get(intoChat.get(link) ?? "");
        return message ? [{ ...NO_PREVIEW, link, picture: null, message }] : [];
      }),
    }));
  }

  /**
   * Closes the preview of a link, or puts it back: for everyone on the
   * caller's own message, and only for the caller on someone else's. Says
   * whether that changed anything; only then are the others told.
   */
  async closePreview(
    messageId: string,
    link: string,
    closed: boolean,
    address: string | undefined,
    claimed: string,
  ): Promise<boolean> {
    const caller = this.actorFor(address, claimed);
    const pace = (cache().previewChanges ??= new Pace(
      PREVIEW_CHANGES_A_MINUTE,
      60_000,
    ));
    if (caller && !pace.allows(caller, Date.now())) {
      throw new GraphQLError(
        "That's a lot of previews in a minute. Try again a little later.",
        { extensions: { code: "TOO_MANY_PREVIEWS" } },
      );
    }
    const message = await this.findMessage(messageId);
    // A chat that can't be loaded is one that can't be read.
    const mayRead = (of: MessageDto) =>
      this.readerOf(address, claimed)(of).catch(() => false);
    if (
      !caller ||
      !message ||
      !(await mayRead(message)) ||
      !linksIn(message.content).includes(link)
    ) {
      throw new GraphQLError("This preview isn't there any more.", {
        extensions: { code: "PREVIEW_NOT_FOUND" },
      });
    }
    const own = message.authorId === caller;
    const changed = await this.previews.close(
      messageId,
      link,
      own ? "" : caller,
      closed,
    );
    if (!changed) return false;
    const { serverId, channelId } = message;
    publish({
      kind: "PREVIEWS",
      serverId,
      channelId,
      messageId,
      at: now(),
      ...(own ? {} : { only: caller }),
    });
    return true;
  }

  /** What was closed on a message goes with it. */
  async forgetPreviewsOf(messageId: string): Promise<void> {
    // It is only tidying: the message is deleted whether this works or not.
    await this.previews.forget(messageId).catch(() => undefined);
  }

  private shownPreview(
    messageId: string,
    link: string,
    { picture, ...page }: Preview,
  ): ShownPreview {
    const shown = { ...page, link, picture: null, message: null };
    if (!picture || !this.picturesPath) return shown;
    const { url, ...shape } = picture;
    const path = [this.picturesPath, encodeURIComponent(messageId)];
    path.push(pictureKey(url));
    return { ...shown, picture: { ...shape, path: path.join("/") } };
  }

  /**
   * The picture of a page that a message links to, for its readers: whoever
   * runs the site doesn't learn who they are.
   */
  async serveLinkPicture(
    messageId: string,
    key: string,
    address: string | undefined,
    claimed: string,
  ): Promise<Response> {
    const missing = () =>
      Response.json({ error: "No such picture." }, { status: 404 });
    const message = await this.findMessage(messageId);
    if (!message || !looksUpLinks()) return missing();
    if (!(await this.readerOf(address, claimed)(message))) return missing();
    const web = new Map(
      linksIn(message.content)
        .filter((link) => !chatLinkIn(link))
        .map((link) => [link, message.authorId]),
    );
    const url = [...(await this.previews.of(web, PREVIEW_WAIT_MS)).values()]
      .map(({ found }) => found?.picture?.url)
      .find((address) => address && pictureKey(address) === key);
    const picture = url
      ? await this.linkPictures.of(url).catch(() => null)
      : null;
    if (!picture) return missing();
    // The same bytes for everyone who asks: a copy each would stay for as
    // long as someone is slow to read theirs.
    const bytes = new ReadableStream<Uint8Array>({
      start(stream) {
        stream.enqueue(picture.bytes);
        stream.close();
      },
    });
    return new Response(bytes, { headers: pictureHeaders(picture) });
  }

  // ── pinned messages ─────────────────────────────────────────────────────

  readonly pins = new Pins<MessageDto>(
    () => this.relationalDb.createNamespace<PinsDB>(PINS_NAMESPACE),
    (ids) => this.messagesNow(ids),
  );

  /**
   * The messages with these ids as they are now. The index may lag behind
   * what was changed here a moment ago, and what is remembered here knows
   * nothing of a change made in the document itself: so both are asked, and
   * a message that is deleted in one of them is deleted.
   */
  async messagesNow(messageIds: string[]): Promise<MessageDto[]> {
    if (messageIds.length === 0) return [];
    const rows = await this.index()
      .selectFrom("messages")
      .selectAll()
      .where("message_id", "in", messageIds)
      .execute();
    const listed = new Map((await this.toDtos(rows)).map((m) => [m.id, m]));
    return messageIds.flatMap((id) => {
      const known = cache().recent.get(id);
      const row = listed.get(id);
      if (!known || !row) return known ?? row ?? [];
      if (known.deleted || row.deleted) return { ...row, deleted: true };
      return (row.editedAt ?? "") > (known.editedAt ?? "") ? row : known;
    });
  }

  /** What is pinned in a channel, for someone who may read it. */
  async pinsIn(
    read: Reads,
    place: PinPlace,
    withMessages: boolean,
  ): Promise<
    Array<{
      messageId: string;
      pinnedById: string;
      pinnedByName: string;
      pinnedAt: string;
      message: MessageDto | null;
    }>
  > {
    const pins = await this.pins.of(place);
    if (pins.length === 0) return [];
    const { state } = await this.loadServer(read, place.serverId);
    const names = new Map(state.members.map((m) => [m.id, m.name]));
    return pins.map(({ pin, message }) => ({
      messageId: message.id,
      pinnedById: pin.pinned_by,
      pinnedByName: names.get(pin.pinned_by) ?? pin.pinned_by_name,
      pinnedAt: pin.pinned_at,
      message: withMessages ? message : null,
    }));
  }

  /**
   * Pins a message, or takes its pin away: for whoever may manage messages in
   * a chat server, and for everyone in a conversation. Says whether that
   * changed anything; only then are the others told.
   */
  async setPin(
    read: Reads,
    serverId: string,
    messageId: string,
    pinned: boolean,
    actor: string,
  ): Promise<boolean> {
    const state = await this.requireMember(read, serverId, actor);
    const { conversation } = await this.loadServer(read, serverId);
    if (conversation) await this.assertNotBlocked(conversation, actor);
    else if (!can(state, actor, "MANAGE_MESSAGES")) {
      throw new ForbiddenError("to pin messages here");
    }
    const pace = (cache().pinChanges ??= new Pace(
      PIN_CHANGES_A_MINUTE,
      60_000,
    ));
    if (!pace.allows(actor, Date.now())) {
      throw new GraphQLError(
        "That's a lot of pins in a minute. Try again a little later.",
        { extensions: { code: "TOO_MANY_PINS" } },
      );
    }
    const [message] = await this.messagesNow([messageId]);
    if (
      message?.serverId !== serverId ||
      message.deleted ||
      !visibleChannelIds(state, actor).has(message.channelId)
    ) {
      throw new GraphQLError("This message isn't there any more.", {
        extensions: { code: "MESSAGE_NOT_FOUND" },
      });
    }
    if (pinned && isCallNote(messageId)) {
      throw new GraphQLError("What a call left here can't be pinned.", {
        extensions: { code: "NOT_PINNABLE" },
      });
    }
    const { channelId } = message;
    const changed = await withLock(`pins:${serverId}:${channelId}`, () =>
      pinned
        ? this.pins.add({
            message_id: messageId,
            server_id: serverId,
            channel_id: channelId,
            pinned_by: actor,
            pinned_by_name:
              state.members.find((m) => m.id === actor)?.name ?? "",
            pinned_at: now(),
          })
        : this.pins.remove(messageId),
    );
    if (changed) {
      publish({ kind: "PINS", serverId, channelId, messageId, at: now() });
    }
    return changed;
  }

  /** What the app may offer here: files, and GIF search. */
  features() {
    const transcription = transcriptionConfig();
    const summary = summaryConfig();
    return {
      files: this.filesPath !== null && serverAttachments() !== undefined,
      filesPath: this.filesPath,
      leavePath: this.leavePath,
      runPath: this.runPath,
      maxFileBytes: maxFileBytes(),
      maxFiles: MAX_ATTACHMENTS,
      blockedFileTypes: blockedFileTypes(),
      virusScan: clamavConfig() !== null,
      gifs: Boolean(process.env.GIPHY_API_KEY),
      voice: voiceConfig() !== null,
      recording: this.canRecord(),
      recordingsPath: this.recordingsPath,
      recordingDays: keepDays(),
      transcribedBy: transcription && transcribedBy(transcription),
      // An app from before 1.15.0 that is still open asks for names only
      // when this is set. It finds no pictures there.
      picturesPath: this.checksIdentity() ? "/pictures" : null,
      summarizedBy: summary && summarizedBy(summary),
      checksIdentity: this.checksIdentity(),
      webhooks: this.webhooks.isOn,
      outgoingWebhooks: this.outgoing.isOn,
      bots: this.bots.isOn,
      botKeys: this.bots.keepsKeys,
      botApps: this.bots.isOn,
      botJobs: this.bots.isOn,
      botChanges: this.bots.isOn,
      botTasks: this.bots.isOn,
    };
  }

  // ── bots ────────────────────────────────────────────────────────────────

  private botBook: Bots | undefined;

  /** The chat's bots, their settings and their work: see bots/. */
  get bots(): Bots {
    if (this.botBook) return this.botBook;
    let store: Promise<IRelationalDb<BotsDB>> | null = null;
    const read = () => this.clientsOf(undefined).read;
    this.botBook = new Bots({
      apps: this.otherApps,
      db: () => {
        store ??= (async () => {
          const db =
            await this.relationalDb.createNamespace<BotsDB>(BOTS_NAMESPACE);
          await setUpBots(db);
          return db;
        })().catch((error: unknown) => {
          store = null;
          throw error;
        });
        return store;
      },
      now: () => Date.now(),
      ai: this.botAi,
      chat: (serverId) => this.chatNow(serverId),
      conversation: async (id) => {
        try {
          return (await this.loadServer(read(), id)).conversation;
        } catch (error) {
          if (await this.isThere(id)) throw error;
          return null;
        }
      },
      isGone: (serverId) => this.isChatGone(serverId),
      isShutOut: (placeId, userId) => this.isOutOf(placeId, userId),
      isBanned: async (serverId, userId) =>
        (await this.door.rules(serverId)).banned.has(userId),
      isBlocked: async (conversation, userId) => {
        try {
          await this.assertNotBlocked(conversation, userId);
          return false;
        } catch (error) {
          const { extensions } = error as { extensions?: { code?: unknown } };
          if (extensions?.code === "NOT_DELIVERED") return true;
          throw error;
        }
      },
      people: (serverId, state) => this.withFormerNames(serverId, state),
      formerNames: async (serverId, { members }) =>
        formerNames(await this.profiles(), serverId, members),
      change: (serverId, changes) => this.changeForBots(serverId, changes),
      changeGroup: (groupId, actor, change) =>
        this.changeConversation(this.ready(), groupId, actor, (group) => {
          const { id } = change;
          const isIn = group.participants.some((one) => one.id === id);
          const { actions } = Conversation;
          if (change.is === "leave") {
            return Promise.resolve(
              isIn ? [actions.removeParticipant({ id })] : [],
            );
          }
          const { name, color: avatarColor } = change;
          return Promise.resolve(
            isIn
              ? []
              : [
                  actions.addParticipant({
                    id,
                    name,
                    avatarColor,
                    joinedAt: now(),
                  }),
                ],
          );
        }),
      canPost: () => serverWriter() !== undefined,
      find: (ids) => this.messagesNow(ids),
      page: async (of) => {
        const listed = await pageOf(this.index(), of).catch(
          (error: unknown) => {
            // Before the first message there is no index.
            if (isMissingTable(error)) return [];
            throw error;
          },
        );
        // The last ones may not be in the index yet.
        const recent = [...cache().recent.values()].filter(
          (m) => m.channelId === of.channelId && isOnPage(of, m),
        );
        const ids = new Set([...listed, ...recent.map((m) => m.id)]);
        const messages = (await this.messagesNow([...ids]))
          .filter((m) => !m.deleted)
          .sort((a, b) => (isBefore(a, b) ? -1 : 1));
        return of.after
          ? messages.slice(0, of.limit)
          : messages.slice(-of.limit);
      },
      search: async (what) =>
        this.messagesNow(await searchOf(this.index(), what)),
      bytesOf: async (message, file) => {
        const client = serverAttachments();
        const whole = (await this.findMessage(message.id))?.attachments.find(
          ({ id }) => id === file.id,
        );
        if (!client || !whole) throw new Error("The file isn't there");
        const scanner = clamavConfig();
        if (scanner) {
          const { bucketId } = message;
          const verdict = await this.verdictFor(
            client,
            bucketId,
            whole,
            scanner,
          );
          if (!verdict.clean) throw new Error("The file looks infected");
        }
        const { blob } = await client.downloadBlob({
          documentId: message.bucketId,
          ref: whole.ref as `attachment://v${number}:${string}`,
        });
        return new Uint8Array(await blob.arrayBuffer());
      },
      store: async (serverId, { fileName, mimeType, bytes, width, height }) => {
        const client = serverAttachments();
        if (!client) throw new Error("This Switchboard doesn't take files");
        const file = new Blob([new Uint8Array(bytes)], { type: mimeType });
        const preprocessed = await client.preprocess(file, {
          fileName,
          mimeType,
          documentId: serverId,
        });
        await client.upload({ preprocessed });
        const { ref, sizeBytes } = preprocessed;
        const id = generateId();
        return { id, ref, fileName, mimeType, sizeBytes, width, height };
      },
      post: async ({ replyTo, files, isQuiet = false, ...message }) => {
        const clients = this.unasked();
        if (!clients) throw new Error("the archive drive isn't ready");
        // Before a restart it had arrived already.
        if (await this.findMessage(message.id)) return;
        const { state, conversation } = await this.loadServer(
          clients.read,
          message.serverId,
        );
        // Before anyone's page hears of it.
        if (isQuiet) told().hush(message.id);
        const { message: stored, posted } = await this.storeMessage(
          clients,
          {
            ...message,
            createdAt: now(),
            reply: replyTo ? await this.findMessage(replyTo.id) : undefined,
            files: files.map(({ ref, ...file }) => ({
              ...file,
              file: ref as `attachment://v${number}:${string}`,
            })),
            mayBeThere: true,
          },
          conversation,
        );
        if (posted && !isQuiet) this.notifyOf(stored, state);
      },
      edit: async (id, content) => {
        const clients = this.unasked();
        const message = await this.findMessage(id);
        if (!clients) throw new Error("the archive drive isn't ready");
        if (!message || message.deleted || message.content === content) return;
        const editedAt = now();
        await this.applyToMessage(
          clients,
          message,
          MessageBucket.actions.editMessage({ id, content, editedAt }),
          "MESSAGE_UPDATED",
        );
      },
      bytesOfStored: async (documentId, { ref }) => {
        const client = serverAttachments();
        if (!client) throw new Error("This Switchboard doesn't take files");
        const { blob } = await client.downloadBlob({
          documentId,
          ref: ref as `attachment://v${number}:${string}`,
        });
        return new Uint8Array(await blob.arrayBuffer());
      },
      tellTask: (botTask) => {
        const { serverId, channelId } = botTask;
        publish({ kind: "BOT_TASK", serverId, channelId, botTask, at: now() });
      },
      needs: (task, botName) => this.notifyOfAsk(task, botName),
      react: ({ id }, emoji, userId) => this.reactAs(id, emoji, userId),
      jobEnded: (end) => this.bots.jobEnded(end),
      jobsChanged: (serverId, channelId) =>
        publish({ kind: "BOT_JOB", serverId, channelId, at: now() }),
      changeTold: (serverId, channelId, messageId, changeId) =>
        publish({
          kind: "BOT_CHANGE",
          serverId,
          channelId,
          messageId,
          changeId,
          at: now(),
        }),
      tell: (botWork) => {
        const { serverId, channelId } = botWork;
        publish({ kind: "BOT_WORK", serverId, channelId, botWork, at: now() });
      },
      changed: serverUpdated,
      lock: withLock,
      warn: (text) => console.warn(`[power-chat] ${text}`),
    });
    return this.botBook;
  }

  /** The other apps on this Switchboard, for bots that are let into them. */
  private get otherApps(): AppsDeps {
    const { authorizationService: authorization } = this;
    const read = this.clientsOf(undefined).read;
    return appsOn({
      read,
      archiveId: () =>
        read.resolveIdOrSlug(ARCHIVE_DRIVE_SLUG).catch(() => undefined),
      canRead: (id, address) =>
        authorization.canRead(
          id as Parameters<typeof authorization.canRead>[0],
          address,
        ),
      hasLists: authorization.config.policy === "DOCUMENT_PERMISSIONS",
      isAdmin: (address) => authorization.isSupremeAdmin(address),
      hasGrant: async (driveId, address) =>
        !!(await this.documentPermissionService?.getUserPermission(
          driveId,
          address,
        )),
      ask: (subgraph, query, variables, address) =>
        this.graphqlManager.executeSubgraph(subgraph, {
          query,
          variables,
          ...(address && { user: asUser(address) }),
        }),
      canWrite: (id, address) =>
        authorization.canWrite(
          id as Parameters<typeof authorization.canWrite>[0],
          address,
        ),
      change: (name, mutation, variables, address) =>
        mutateHere(
          this.graphqlManager.getSubgraphByName(name),
          { mutation, variables },
          {
            user: asUser(address),
            headers: {},
            db: this.relationalDb,
            // No request is running that could lend its own.
            clients: { read, write: this.reactorClient.write },
          },
        ),
    });
  }

  /** What bots think with; tests put another in its place. */
  botAi: BotDeps["ai"] = botAi;

  /** Has a bot join, leave or be renamed, as nobody but the server may. */
  private async changeForBots(
    serverId: string,
    changes: readonly MemberChange[],
  ): Promise<void> {
    const clients = this.ready();
    const former: Array<{ id: string; name: string }> = [];
    await withLock(`server:${serverId}`, async () => {
      const { state } = await this.loadServer(clients.read, serverId);
      type Built = Parameters<typeof clients.write.execute>[2];
      const built = changes.flatMap((change): Built => {
        const { actions } = ChatServer;
        const { id } = change;
        const known = state.members.find((m) => m.id === id);
        switch (change.is) {
          case "join":
          case "rename": {
            const { name, color } = change;
            const refusal = nameRefusal(state, id, name);
            if (refusal) {
              throw new GraphQLError(refusal, {
                extensions: { code: "NAME_TAKEN" },
              });
            }
            if (known && known.name !== name) former.push(known);
            if (known) {
              const avatarColor = color ?? undefined;
              return [actions.updateMember({ id, name, avatarColor })];
            }
            return change.is === "join"
              ? [
                  actions.addMember({
                    id,
                    name,
                    avatarColor: color,
                    joinedAt: now(),
                  }),
                ]
              : [];
          }
          case "leave":
            return known ? [actions.removeMember({ id })] : [];
          case "access": {
            const { channelId, level } = change;
            return [
              level === null
                ? actions.removeChannelAccess({ channelId, memberId: id })
                : actions.setChannelAccess({ channelId, memberId: id, level }),
            ];
          }
        }
      });
      if (built.length === 0) return;
      const handle = await clients.write.execute(serverId, "main", built);
      const { job } = await handle.readable;
      const failed = outcomesOf(job).find((o) => o.kind !== "applied");
      serverUpdated(serverId);
      if (failed) throw rejection(failed);
      for (const { id, name } of former) {
        await rememberName(
          await this.profiles(),
          serverId,
          id,
          name,
          Date.now(),
        );
      }
    });
    for (const { id } of former) {
      await this.renameInConversations(clients, serverId, id);
    }
  }

  /** What this server changes by itself. */
  private ready(): Storing {
    const clients = this.unasked();
    if (clients) return clients;
    throw new GraphQLError("The chat isn't ready yet. Try again in a moment.", {
      extensions: { code: "NOT_READY" },
    });
  }

  /** The caller of a call that only a chat's administrators may make. */
  async botKeeper(
    request: Context,
    { serverId, userId }: { serverId: string; userId: string },
  ): Promise<By> {
    const { state, actor } = await this.moderator(
      request,
      serverId,
      userId,
      "ADMINISTRATOR",
    );
    return { serverId, state, actor };
  }

  /** Who does something with a standing job, in the place that it belongs to. */
  async jobsCaller(
    request: Context,
    { id, userId }: { id: string; userId: string },
  ): Promise<JobsBy> {
    const serverId = await this.bots.jobs.placeOf(id);
    if (serverId === null) throw noJob();
    const by = await this.placeCaller(request, serverId, userId);
    // One in a conversation of others is told like one that doesn't exist.
    if (!by) throw noJob();
    const vouch = (chat: ServerState) => this.assertVouchedFor(request, chat);
    return { ...by, vouch };
  }

  /** The caller in a chat or a conversation; null if they aren't in it. */
  private async placeCaller(
    request: Context,
    serverId: string,
    userId: string,
  ): Promise<ChangesBy | null> {
    const actor = this.actor(request, userId);
    await this.assertCanUseServer(serverId, request, actor, "ANY");
    const { state } = await this.viewOf(request.clients.read, serverId, actor);
    return isMember(state, actor) ? { serverId, state, actor } : null;
  }

  /** The same for a change that a bot proposed; null for whoever can't see it. */
  async changesCaller(
    request: Context,
    { id, userId }: { id: string; userId: string },
  ): Promise<ChangesBy | null> {
    const serverId = await this.bots.changes.placeOf(id);
    if (serverId === null) return null;
    try {
      return await this.placeCaller(request, serverId, userId);
    } catch (error) {
      // A card can be linked anywhere: elsewhere it says nothing.
      if (error instanceof GraphQLError) return null;
      throw error;
    }
  }

  /** A BOT_CHANGE as one viewer may see it. */
  private async withChange(
    event: ChatEvent,
    viewer: string,
  ): Promise<ChatEvent> {
    const { changeId, serverId } = event;
    if (!changeId) return event;
    const read = this.clientsOf(undefined).read;
    const botChange = await this.viewOf(read, serverId, viewer)
      .then(({ state }) =>
        this.bots.changes.one({ serverId, state, actor: viewer }, changeId),
      )
      // They can still ask for it.
      .catch(() => null);
    return { ...event, botChange };
  }

  // ── webhooks ────────────────────────────────────────────────────────────

  private webhookBook: Webhooks | undefined;

  /** Through which services write into channels: see webhooks.ts. */
  get webhooks(): Webhooks {
    if (this.webhookBook) return this.webhookBook;
    let store: Promise<IRelationalDb<WebhooksDB>> | null = null;
    this.webhookBook = new Webhooks({
      db: () => {
        store ??= (async () => {
          const db =
            await this.relationalDb.createNamespace<WebhooksDB>(
              WEBHOOKS_NAMESPACE,
            );
          await setUpWebhooks(db);
          return db;
        })().catch((error: unknown) => {
          store = null;
          throw error;
        });
        return store;
      },
      now: () => Date.now(),
      chat: async (serverId) => {
        try {
          const { state, document } = await this.glance(serverId);
          return isMarkedDeleted(document) ? null : state;
        } catch (error) {
          if (await this.isThere(serverId)) throw error;
          return null;
        }
      },
      isGone: (serverId) => this.isChatGone(serverId),
      isKeptOut: async (serverId, userId) =>
        (await this.refusal(
          serverId,
          RENOWN_ADDRESS.test(userId) ? userId : undefined,
          userId,
        )) !== null,
      people: (serverId, state) => this.withFormerNames(serverId, state),
      formerNames: (serverId, state) => this.namesBefore(serverId, state),
      canPost: () => serverWriter() !== undefined,
      post: async (message, state) => {
        const clients = this.unasked();
        if (!clients) throw new Error("the archive drive isn't ready");
        // Sent again, though it had arrived.
        if (message.mayBeThere && (await this.findMessage(message.id))) return;
        const { message: stored, posted } = await this.storeMessage(
          clients,
          { ...message, createdAt: now() },
          null,
        );
        if (posted) this.notifyOf(stored, state);
      },
      changed: serverUpdated,
      lock: withLock,
      warn: (text) => console.warn(`[power-chat] ${text}`),
    });
    return this.webhookBook;
  }

  private outgoingBook: Outgoing | undefined;

  /** Through which messages go to services, and answers come: see outgoing.ts. */
  get outgoing(): Outgoing {
    if (this.outgoingBook) return this.outgoingBook;
    let store: Promise<IRelationalDb<OutgoingDB>> | null = null;
    const warn = (text: string) => console.warn(`[power-chat] ${text}`);
    this.outgoingBook = new Outgoing({
      db: () => {
        store ??= (async () => {
          const db =
            await this.relationalDb.createNamespace<OutgoingDB>(
              OUTGOING_NAMESPACE,
            );
          await setUpOutgoing(db);
          return db;
        })().catch((error: unknown) => {
          store = null;
          throw error;
        });
        return store;
      },
      now: () => Date.now(),
      chat: (serverId) => this.chatNow(serverId),
      isGone: (serverId) => this.isChatGone(serverId),
      isShutOut: (serverId, userId) => this.isOutOf(serverId, userId),
      people: (serverId, state) => this.withFormerNames(serverId, state),
      formerNames: (serverId, state) => this.namesBefore(serverId, state),
      find: (messageId) => this.findMessage(messageId),
      canPost: () => serverWriter() !== undefined,
      post: async ({ replyToId, ...message }) => {
        const clients = this.unasked();
        if (!clients) throw new Error("the archive drive isn't ready");
        if (message.mayBeThere && (await this.findMessage(message.id))) return;
        const { state } = await this.loadServer(clients.read, message.serverId);
        const reply = await this.findMessage(replyToId);
        const { message: stored, posted } = await this.storeMessage(
          clients,
          { ...message, createdAt: now(), reply },
          null,
        );
        if (posted) this.notifyOf(stored, state);
      },
      react: (messageId, emoji, userId) =>
        this.reactAs(messageId, emoji, userId),
      provesPeople: () => this.checksIdentity(),
      answersAt: () =>
        this.answersPath && this.knowsAddress()
          ? withoutAt(`${this.http.baseUrl}${this.answersPath}`)
          : null,
      linkTo: async ({ id, serverId, channelId }) => {
        if (!this.knowsAddress()) return null;
        const { read } = this.clientsOf(undefined);
        const driveId = await this.serverDriveId(read, serverId);
        if (!driveId) return null;
        const { slug } = (await read.get(driveId)).header;
        const query = new URLSearchParams({ channel: channelId, message: id });
        const { origin } = new URL(this.http.baseUrl);
        return `${origin}/d/${encodeURIComponent(slug || driveId)}?${query}`;
      },
      named: hostsNamed(process.env, warn),
      changed: serverUpdated,
      lock: withLock,
      warn,
    });
    return this.outgoingBook;
  }

  /** Whether others can reach the address this server has for itself. */
  private knowsAddress(): boolean {
    return isKnownAddress(this.http.baseUrl, process.env);
  }

  /** An answer of a service to a message, at the address made for that. */
  private async takeAnswer(
    request: Request,
    { params, rawBody }: { params: Record<string, string>; rawBody?: Buffer },
  ): Promise<Response> {
    const wait = new URL(request.url).searchParams.get("wait") ?? "";
    const reply = await this.outgoing.answer(params.token, {
      raw: rawBody ?? Buffer.alloc(0),
      headers: Object.fromEntries(request.headers),
      wait: /^(?:true|1)$/i.test(wait),
    });
    return new Response(reply.body, {
      status: reply.status,
      headers: {
        ...(reply.contentType && { "content-type": reply.contentType }),
        ...reply.headers,
      },
    });
  }

  /** A chat as it is right now; null once it is deleted. */
  private async chatNow(serverId: string): Promise<ServerState | null> {
    try {
      const { read } = this.clientsOf(undefined);
      const { state, document } = await this.loadServer(read, serverId);
      return isMarkedDeleted(document) ? null : state;
    } catch (error) {
      if (await this.isThere(serverId)) throw error;
      return null;
    }
  }

  /** Whether a chat is certainly gone, and not only out of reach. */
  private async isChatGone(serverId: string): Promise<boolean> {
    if (!(await this.isThere(serverId))) return true;
    return isMarkedDeleted(await this.clientsOf(undefined).read.get(serverId));
  }

  /** Whether someone can't use a chat or a conversation, whatever its members say. */
  private async isOutOf(placeId: string, userId: string): Promise<boolean> {
    const address = RENOWN_ADDRESS.test(userId) ? userId : undefined;
    return (await this.barred(placeId, address, userId)) !== null;
  }

  /** Names that members had before and nobody has now. */
  private async namesBefore(serverId: string, { members }: ServerState) {
    const all = await formerNames(await this.profiles(), serverId, members);
    return [...all.values()].flat();
  }

  /** Has a bot or a webhook react to a message. */
  private async reactAs(messageId: string, emoji: string, userId: string) {
    const clients = this.unasked();
    const message = await this.findMessage(messageId);
    if (!clients || !message) throw new Error("The message is gone");
    await this.applyToMessage(
      clients,
      message,
      MessageBucket.actions.addReaction({ messageId, emoji, userId }),
      "MESSAGE_UPDATED",
    );
  }

  /**
   * ClamAV's verdict on a file, asked once per content: the same bytes in
   * any message share it. A scan that fails is forgotten, to be tried again.
   */
  async verdictFor(
    client: NonNullable<ReturnType<typeof serverAttachments>>,
    documentId: string,
    file: AttachmentDto,
    config: ClamavConfig,
  ): Promise<ScanResult> {
    const scans = (cache().scans ??= new Map<string, Promise<ScanResult>>());
    let verdict = scans.get(file.ref);
    if (!verdict) {
      verdict = (async () => {
        const { blob } = await client.downloadBlob({
          documentId,
          ref: file.ref as `attachment://v${number}:${string}`,
        });
        const bytes = new Uint8Array(await blob.arrayBuffer());
        try {
          return await scanBytes(config, bytes);
        } catch (error) {
          throw Object.assign(new Error((error as Error).message), {
            name: "ScanUnavailable",
          });
        }
      })();
      scans.set(file.ref, verdict);
      verdict.catch(() => scans.delete(file.ref));
      if (scans.size > 5000) {
        const oldest = scans.keys().next().value;
        if (oldest !== undefined) scans.delete(oldest);
      }
    }
    return verdict;
  }

  /**
   * A file of a message, or of a bot's task that is still in its room alone:
   * that one goes by the task's card.
   */
  private async fileAt(messageId: string, fileId: string) {
    const message = await this.findMessage(messageId);
    if (!message || message.deleted) return null;
    const file = message.attachments.find((a) => a.id === fileId);
    if (file) return { at: message, file, documentId: message.bucketId };
    const made = await this.bots.fileOfCard(messageId, fileId);
    return (
      made && { at: message, file: made.file, documentId: made.task.place_id }
    );
  }

  /**
   * Streams one file of a message to whoever may read it: a reader of the
   * chat's drive who can see the message's channel. Every refusal looks like
   * a missing file, so none reveals that a file exists.
   */
  async serveFile(
    messageId: string,
    fileId: string,
    address: string | undefined,
    claimed: string,
  ): Promise<Response> {
    const missing = () =>
      Response.json({ error: "No such file." }, { status: 404 });
    const found = await this.fileAt(messageId, fileId);
    if (!found) return missing();
    const { at, file, documentId } = found;
    if (!(await this.readerOf(address, claimed)(at))) return missing();
    const client = serverAttachments();
    if (!client) {
      return Response.json(
        { error: "This Switchboard doesn't serve files." },
        { status: 503 },
      );
    }
    try {
      const scanner = clamavConfig();
      if (scanner) {
        const verdict = await this.verdictFor(
          client,
          documentId,
          file,
          scanner,
        );
        if (!verdict.clean) {
          console.warn(
            `[power-chat] blocked ${file.ref} in message ${messageId}: ${verdict.signature}`,
          );
          return Response.json(
            {
              error: "This file was blocked: it looks infected.",
              blocked: true,
            },
            { status: 451 },
          );
        }
      }
      const { body } = await client.download({
        documentId,
        ref: file.ref as `attachment://v${number}:${string}`,
      });
      return new Response(body, { headers: fileHeaders(file) });
    } catch (error) {
      if ((error as Error).name === "ScanUnavailable") {
        // Set up to scan but can't: hold the file back rather than serve it unchecked.
        console.warn(
          `[power-chat] couldn't scan ${file.ref}: ${(error as Error).message}`,
        );
        return Response.json(
          {
            error:
              "The file couldn't be checked for viruses right now. Try again later.",
          },
          { status: 503 },
        );
      }
      if ((error as Error).name === "AttachmentPending") {
        // Still uploading: the app tries again shortly.
        return Response.json(
          { error: "The file is still uploading.", pending: true },
          { status: 409, headers: { "retry-after": "2" } },
        );
      }
      if ((error as Error).name === "AttachmentNotFound") return missing();
      throw error;
    }
  }

  // ── GIFs ────────────────────────────────────────────────────────────────

  /**
   * Giphy search, or trending GIFs for an empty query. A key allows few calls
   * an hour, shared by everyone on this Switchboard, so answers are kept for
   * an hour and calls are budgeted; past the budget, an older answer is
   * served when there is one.
   */
  async searchGifs(
    key: string,
    query: string,
    limit: number,
  ): Promise<GifDto[]> {
    const q = normalizeGifQuery(query);
    const cacheKey = `${q}|${limit}`;
    const gifCache = (cache().gifs ??= new Map<
      string,
      { at: number; gifs: GifDto[] }
    >());
    const budget = (cache().gifBudget ??= new CallBudget(gifCallsPerHour()));
    const hit = gifCache.get(cacheKey);
    if (hit && Date.now() - hit.at < 60 * 60_000) return hit.gifs;
    const resting = () => {
      const minutes = Math.max(1, Math.ceil(budget.waitMs() / 60_000));
      return new GraphQLError(
        `GIF search is taking a break. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`,
        {
          extensions: { code: "GIFS_RATE_LIMITED", retryAfterMinutes: minutes },
        },
      );
    };
    if (!budget.take()) {
      if (hit) return hit.gifs;
      throw resting();
    }
    const url = new URL(
      `https://api.giphy.com/v1/gifs/${q ? "search" : "trending"}`,
    );
    url.searchParams.set("api_key", key);
    url.searchParams.set("limit", String(limit));
    url.searchParams.set("rating", process.env.GIPHY_RATING ?? "r");
    url.searchParams.set("bundle", "messaging_non_clips");
    if (q) url.searchParams.set("q", q);
    const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (response.status === 429) {
      budget.block();
      if (hit) return hit.gifs;
      throw resting();
    }
    if (!response.ok) {
      if (hit) return hit.gifs;
      throw new GraphQLError("GIF search is unavailable right now.", {
        extensions: { code: "GIFS_UNAVAILABLE" },
      });
    }
    const gifs = gifsOf(await response.json());
    // Keep the 500 most recent searches.
    gifCache.delete(cacheKey);
    gifCache.set(cacheKey, { at: Date.now(), gifs });
    if (gifCache.size > 500) {
      const oldest = gifCache.keys().next().value;
      if (oldest !== undefined) gifCache.delete(oldest);
    }
    return gifs;
  }

  /** What a viewer may see of a server: its state, and the channels they see. */
  async viewOf(
    read: Reads,
    serverId: string,
    viewer: string,
  ): Promise<{ state: ServerState; visible: Set<string> }> {
    const { state } = await this.loadServer(read, serverId);
    return { state, visible: visibleChannelIds(state, viewer) };
  }

  /** Refuses a private channel the viewer isn't on, and a deleted one. */
  async assertCanReadChannel(
    read: Reads,
    serverId: string,
    channelId: string,
    viewer: string,
  ): Promise<void> {
    const { visible } = await this.viewOf(read, serverId, viewer);
    if (!visible.has(channelId)) {
      throw new ForbiddenError("to read this channel");
    }
  }

  /** A message of this server, or an error: a server's rights never reach another's messages. */
  async findMessageIn(
    serverId: string,
    messageId: string,
  ): Promise<MessageDto> {
    const message = await this.findMessage(messageId);
    if (!message || message.serverId !== serverId) {
      throw new GraphQLError("No message of this server has this id.", {
        extensions: { code: "MESSAGE_NOT_FOUND" },
      });
    }
    return message;
  }

  // ── documents ───────────────────────────────────────────────────────────

  async loadServer(read: Reads, serverId: string): Promise<LoadedServer> {
    const document = await read.get(serverId).catch((error: unknown) => {
      if (!isNotThere(error)) throw error;
      throw new GraphQLError("This chat was deleted.", {
        extensions: { code: "CHAT_DELETED" },
      });
    });
    if (Conversation.utils.isDocumentOfType(document)) {
      const conversation = document.state.global;
      return {
        id: document.header.id,
        state: asServer(document.header.id, conversation),
        version: chatServerUpgradeManifest.latestVersion,
        document: null,
        conversation,
      };
    }
    if (!ChatServer.utils.isDocumentOfType(document)) {
      throw new GraphQLError("The document is not a chat server.", {
        extensions: { code: "NOT_A_CHAT_SERVER" },
      });
    }
    const version =
      (document.state as { document?: { version?: number } }).document
        ?.version ?? 1;
    return {
      id: document.header.id,
      state: document.state.global,
      version,
      document,
      conversation: null,
    };
  }

  /**
   * Moves a server to the latest Chat Server version before it changes, so
   * the latest rules apply to the change: from version 2, member names are
   * unique. The upgrade keeps the state as it is.
   */
  async upgradeServer(
    write: {
      upgradeDocument(id: string, toVersion?: number): Promise<unknown>;
    },
    serverId: string,
    version: number,
  ): Promise<void> {
    const latest = chatServerUpgradeManifest.latestVersion;
    if (version >= latest) return;
    await write.upgradeDocument(serverId, latest);
  }

  /**
   * The archive drive that holds every Message Bucket. A project that
   * installs this package doesn't declare it, so the first write creates it;
   * the Message Index processor attaches to it by its slug.
   */
  async archiveDriveId(clients: Storing): Promise<string> {
    const id = await this.resolveArchive(clients);
    // Once per process, so an archive someone else made gets both too.
    if (cache().archiveTended !== id) {
      cache().archiveTended = id;
      // Raw reads of the archive would bypass private channels: only
      // Switchboard reads it, so it is protected where permissions exist.
      try {
        await this.documentPermissionService?.setDocumentProtection(id, true);
      } catch (error) {
        console.warn(
          `[power-chat] couldn't protect the archive drive: ${(error as Error).message}`,
        );
      }
      try {
        await this.giveIcon(
          clients,
          await clients.read.get(id),
          archiveIconToSet,
        );
      } catch {
        // The tile keeps Connect's default.
      }
    }
    return id;
  }

  archiveReads(read: ReadClient): ArchiveReads {
    return {
      find: async () => {
        let id: string;
        try {
          id = await read.resolveIdOrSlug(ARCHIVE_DRIVE_SLUG);
        } catch (error) {
          if (isNotThere(error)) return null;
          throw error;
        }
        return (await this.documentOrNull(id)) === null ? null : id;
      },
      kept: async () => keptValue(await this.personal(), "archive"),
    };
  }

  /** Finds the archive drive, creating it when there never was one. */
  private resolveArchive(clients: Storing): Promise<string> {
    const { read, write } = clients;
    const deps: ArchiveDeps = {
      ...this.archiveReads(read),
      create: async () => {
        // The slug goes in the header before the drive is created: the
        // processor host reads a drive's header once, when the drive appears.
        const drive = await read.newDocument("powerhouse/document-drive", {
          name: ARCHIVE_DRIVE_NAME,
        });
        drive.header.slug = ARCHIVE_DRIVE_SLUG;
        const created = await write.create(drive);
        await created.readable;
        return created.documentId;
      },
      keep: async (id) => keepValue(await this.personal(), "archive", id),
      wasThere: (id) => write.isDocumentIdTaken(id),
    };
    return withLock("archive-drive", () =>
      openArchive(deps, ARCHIVE_DRIVE_SLUG),
    );
  }

  /**
   * Gives a drive an icon when `pick` returns one. Only document drives carry
   * an icon; a refusal leaves the default tile, which isn't worth failing for.
   */
  async giveIcon(
    clients: Storing,
    drive: PHDocument,
    pick: (current: string | null | undefined) => string | null,
  ): Promise<void> {
    if (drive.header.documentType !== "powerhouse/document-drive") return;
    const state = drive.state as { global?: { icon?: string | null } };
    const icon = pick(state.global?.icon);
    if (!icon) return;
    try {
      const handle = await clients.write.execute(drive.header.id, "main", [
        setDriveIcon({ icon }),
      ]);
      await handle.written;
    } catch (error) {
      // The tile keeps Connect's default; say why, so it can be fixed.
      console.warn(
        `[power-chat] couldn't set the icon of drive ${drive.header.id}: ${(error as Error).message}`,
      );
    }
  }

  async createBucket(
    clients: Storing,
    serverId: string,
    channelId: string,
    channelName: string,
    sequence: number,
  ): Promise<string> {
    const archive = await this.archiveDriveId(clients).catch((error: Error) => {
      if (error instanceof ArchiveDeletedError) throw error;
      console.warn(
        `[power-chat] couldn't set up the archive drive: ${error.message}`,
      );
      throw new GraphQLError(
        `Messages can't be stored: Power Chat's archive drive (${ARCHIVE_DRIVE_SLUG}) couldn't be set up. ${error.message}`,
        { extensions: { code: "ARCHIVE_UNAVAILABLE" } },
      );
    });
    const document = await clients.read.newDocument(
      "powerchat/message-bucket",
      { name: `#${channelName} · bucket ${sequence}` },
    );
    const created = await clients.write.create(document, archive);
    await created.written;
    return created.documentId;
  }

  /** The bucket the next message of a channel goes to, opening one when needed. */
  async reserveSlot(
    clients: Storing,
    serverId: string,
    channelId: string,
    channelName: string,
  ): Promise<OpenBucket> {
    return withLock(`channel:${channelId}`, async () => {
      const open = cache().open.get(channelId);
      if (open && open.count < open.capacity) {
        open.count += 1;
        return open;
      }
      let sequence = 0;
      if (open) {
        sequence = open.sequence + 1;
      } else {
        const latest = await this.index()
          .selectFrom("buckets")
          .selectAll()
          .where("channel_id", "=", channelId)
          .orderBy("sequence", "desc")
          .limit(1)
          .executeTakeFirst();
        if (
          latest &&
          !latest.sealed &&
          (await this.isArchived(clients.read, latest.document_id))
        ) {
          const doc = await clients.read.get(latest.document_id);
          if (MessageBucket.utils.isDocumentOfType(doc)) {
            const state = doc.state.global;
            if (!state.sealed && state.messages.length < state.capacity) {
              const resumed = {
                bucketId: latest.document_id,
                sequence: latest.sequence,
                count: state.messages.length + 1,
                capacity: state.capacity,
              };
              cache().open.set(channelId, resumed);
              return resumed;
            }
          }
        }
        sequence = latest ? Math.max(latest.sequence + 1, 0) : 0;
      }
      if (open) {
        // Seal the full bucket; nothing waits on it.
        void clients.write
          .execute(open.bucketId, "main", [
            MessageBucket.actions.sealBucket({ sealedAt: now() }),
          ])
          .catch(() => undefined);
      }
      const bucketId = await this.createBucket(
        clients,
        serverId,
        channelId,
        channelName,
        sequence,
      );
      const opening = await clients.write.execute(bucketId, "main", [
        MessageBucket.actions.initBucket({
          serverId,
          channelId,
          sequence,
          capacity: BUCKET_CAPACITY,
          openedAt: now(),
        }),
      ]);
      await opening.written;
      // Known here until the index lists it: someone may leave meanwhile.
      const newBuckets = (cache().newBuckets ??= new Map<
        string,
        Set<string>
      >());
      newBuckets.set(
        channelId,
        (newBuckets.get(channelId) ?? new Set<string>()).add(bucketId),
      );
      // A private channel's new bucket is protected before any message lands.
      await this.mirrorChannel(
        clients.read,
        serverId,
        channelId,
        "power-chat",
        [bucketId],
      );
      const fresh = {
        bucketId,
        sequence,
        count: 1,
        capacity: BUCKET_CAPACITY,
      };
      cache().open.set(channelId, fresh);
      return fresh;
    });
  }

  /**
   * Writes a message into its channel's open bucket and tells everyone who is
   * looking. `posted` is false for one that was there already.
   */
  async storeMessage(
    clients: Storing,
    given: {
      id: string;
      serverId: string;
      channelId: string;
      channelName: string;
      authorId: string;
      authorName: string;
      authorColor: string | null;
      content: string;
      createdAt: string;
      reply?: MessageDto;
      files?: ReturnType<typeof parseAttachments>;
      mayBeThere?: boolean;
    },
    conversation: ConversationState | null,
  ): Promise<{ message: MessageDto; posted: boolean }> {
    const { id, serverId, channelId, authorId, createdAt, reply } = given;
    const { authorName, authorColor, content, files = [] } = given;
    for (let attempt = 0; attempt < 3; attempt++) {
      const slot = await this.reserveSlot(
        clients,
        serverId,
        channelId,
        given.channelName,
      );
      let outcome: Outcome | undefined;
      try {
        const handle = await clients.write.execute(slot.bucketId, "main", [
          MessageBucket.actions.postMessage({
            id,
            authorId,
            authorName,
            authorColor,
            content,
            createdAt,
            replyToId: reply?.id,
            ...(files.length > 0 ? { attachments: files } : {}),
          }),
        ]);
        // Return once the operation is stored: the read models may lag
        // under load, and the outcome is known as soon as the job has run.
        const receipt = await handle.written;
        let job: unknown = (receipt as { job?: unknown }).job;
        if (outcomesOf(job).length === 0) {
          job = await clients.read.getJobStatus(handle.jobId);
        }
        outcome = outcomesOf(job)[0];
      } catch (error) {
        slot.count = Math.max(0, slot.count - 1);
        if (!isDeletedError(error)) throw error;
        // Deleted meanwhile: see where messages go now, if anywhere.
        cache().open.delete(channelId);
        cache().archived?.delete(slot.bucketId);
        continue;
      }
      if (!outcome || outcome.kind === "applied") {
        const message: MessageDto = {
          id,
          serverId,
          channelId,
          bucketId: slot.bucketId,
          authorId,
          authorName,
          authorColor,
          content: content.trim(),
          createdAt,
          editedAt: null,
          deleted: false,
          replyToId: reply?.id ?? null,
          reply: reply ? replyOf(reply) : null,
          reactions: [],
          attachments: files.map((f) => ({
            id: f.id,
            ref: f.file,
            fileName: f.fileName,
            mimeType: f.mimeType,
            sizeBytes: f.sizeBytes,
            width: f.width ?? null,
            height: f.height ?? null,
          })),
        };
        remember(message);
        this.catchingUp.stored({
          id,
          channelId,
          people: conversation?.participants.map((p) => p.id) ?? null,
        });
        publish({
          kind: "MESSAGE_CREATED",
          serverId,
          channelId,
          messageId: id,
          message,
          at: createdAt,
        });
        return { message, posted: true };
      }
      if (/holds \d+ messages|is sealed/.test(outcome.message ?? "")) {
        // Another writer filled the bucket first: roll over and retry.
        slot.count = slot.capacity;
        continue;
      }
      // The slot was reserved for a post that didn't land: give it back.
      slot.count = Math.max(0, slot.count - 1);
      // Sent twice at once, say by two tabs: the other one landed.
      const twin = given.mayBeThere
        ? await this.messageFromBucket(clients.read, slot.bucketId, id)
        : undefined;
      if (twin?.authorId === authorId) return { message: twin, posted: false };
      throw rejection(outcome);
    }
    throw new GraphQLError("The channel is too busy, try again.");
  }

  /** Reads a message back from its bucket, the source of truth. */
  async messageFromBucket(
    read: ReadClient,
    bucketId: string,
    messageId: string,
  ): Promise<MessageDto | undefined> {
    const doc = await read.get(bucketId);
    if (!MessageBucket.utils.isDocumentOfType(doc)) return undefined;
    const state = doc.state.global;
    const m = state.messages.find((candidate) => candidate.id === messageId);
    if (!m || !state.serverId || !state.channelId) return undefined;
    const previous = cache().recent.get(messageId);
    let reply: ReplyDto | null = previous?.reply ?? null;
    if (m.replyToId) {
      const recent = cache().recent.get(m.replyToId);
      const sibling = state.messages.find((c) => c.id === m.replyToId);
      if (recent?.channelId === state.channelId) {
        reply = replyOf(recent);
      } else if (sibling) {
        reply = {
          id: sibling.id,
          authorId: sibling.authorId,
          authorName: sibling.authorName,
          authorColor: sibling.authorColor ?? null,
          content: quoted(sibling.content),
          deleted: sibling.deleted,
          attachmentCount: sibling.attachments?.length ?? 0,
        };
      }
    }
    return {
      id: m.id,
      serverId: state.serverId,
      channelId: state.channelId,
      bucketId,
      authorId: m.authorId,
      authorName: m.authorName,
      authorColor: m.authorColor ?? null,
      content: m.content,
      createdAt: m.createdAt,
      editedAt: m.editedAt ?? null,
      deleted: m.deleted,
      replyToId: m.replyToId ?? null,
      reply,
      reactions: m.reactions.map((r) => ({
        emoji: r.emoji,
        count: r.userIds.length,
        userIds: [...r.userIds],
      })),
      attachments: m.deleted
        ? []
        : (m.attachments ?? []).map((a) => ({
            id: a.id,
            ref: a.file,
            fileName: plainName(a.fileName),
            mimeType: a.mimeType,
            sizeBytes: a.sizeBytes,
            width: a.width ?? null,
            height: a.height ?? null,
          })),
    };
  }

  /**
   * Applies Chat Server actions for a member: all of them, or none. Each is
   * checked against the server as the ones before it leave it, by running
   * them through the model first. The reactor would go on after a refused
   * one, and what follows was only allowed together with it. One change at a
   * time for each server, or two could each rely on what the other undoes.
   */
  applyManage(
    clients: Clients,
    serverId: string,
    actor: string,
    parsed: ManageAction[],
  ): Promise<void> {
    return withLock(`server:${serverId}`, () =>
      this.applyManageLocked(clients, serverId, actor, parsed),
    );
  }

  private async applyManageLocked(
    { read, write }: Clients,
    serverId: string,
    actor: string,
    parsed: ManageAction[],
  ): Promise<void> {
    let { version, document } = await this.loadServer(read, serverId);
    if (version < chatServerUpgradeManifest.latestVersion) {
      await this.upgradeServer(write, serverId, version);
      ({ document } = await this.loadServer(read, serverId));
    }
    if (!document) throw notAChatServer();
    const hadAdmin = administrators(document.state.global).length > 0;
    const built: Parameters<typeof write.execute>[2] = [];
    for (const { type, input } of parsed) {
      const action = checkedAction(document.state.global, actor, type, input);
      document = ChatServer.reducer(document, action);
      const error = document.operations.global.at(-1)?.error;
      if (error) throw new GraphQLError(error);
      built.push(action);
    }
    if (hadAdmin && administrators(document.state.global).length === 0) {
      throw new GraphQLError(
        "Someone has to stay an administrator. Make another member one first.",
        { extensions: { code: "LAST_ADMIN" } },
      );
    }
    const handle = await write.execute(serverId, "main", built);
    const { job } = await handle.readable;
    const failed = outcomesOf(job).find((o) => o.kind !== "applied");
    // Who may see which private channel may have changed: mirror it
    // onto those channels' bucket documents. Also when an action failed after
    // all: the others count.
    const touched = new Set<string>();
    let everyone = false;
    for (const { type, input } of parsed) {
      if (CHANNEL_ACCESS_TYPES.has(type)) touched.add(String(input.channelId));
      if (MEMBERSHIP_TYPES.has(type)) everyone = true;
    }
    if (everyone) {
      const { state: after } = await this.loadServer(read, serverId);
      for (const channel of after.channels) {
        if (channel.private) touched.add(channel.id);
      }
    }
    for (const channelId of touched) {
      await this.mirrorChannel(read, serverId, channelId, actor);
    }
    serverUpdated(serverId);
    for (const { type, input } of parsed) {
      if (type !== "REMOVE_MEMBER") continue;
      await this.bots
        .memberGone(serverId, String(input.id))
        .catch((error: Error) =>
          console.warn(
            `[power-chat] couldn't end what a bot does: ${error.message}`,
          ),
        );
    }
    // Someone in a call may have lost their place there.
    void this.checkVoice();
    if (failed) throw rejection(failed);
  }

  /**
   * Keeps a person out: takes them off the members and takes their access to
   * the chat's drive away, and remembers both for when the ban is lifted.
   */
  async ban(
    clients: Clients,
    serverId: string,
    actor: string,
    userId: string,
    reason: string,
  ): Promise<void> {
    if (userId === actor) throw new GraphQLError("You can't ban yourself.");
    await this.noteWritersOf(serverId);
    let stillListed = false;
    await withLock(`server:${serverId}`, async () => {
      // Two may ban each other at once: only one of them still can.
      const state = await this.requireMember(
        clients.read,
        serverId,
        actor,
        "MANAGE_SERVER",
      );
      const member = state.members.find((m) => m.id === userId);
      assertMayActOn(state, actor, "REMOVE_MEMBER", { id: userId });
      const db = await this.moderation();
      // Banned once more, what the first ban took still counts.
      const before = (await bansOf(db, serverId)).find(
        (b) => b.userId === userId,
      );
      const name = member?.name ?? before?.userName ?? "";
      // Nobody takes away more access to the drive than they have themselves.
      const drive = await this.onDrive(clients.read, serverId, actor, userId);
      const refusal =
        drive && driveRefusal(drive.actor, drive.target, name || "This person");
      if (refusal) {
        throw new GraphQLError(refusal, {
          extensions: { code: "DRIVE_ABOVE" },
        });
      }
      const taken =
        drive && effectOn(drive.target) === "TAKEN" ? drive.target.level : null;
      // Banned first: their open app would join again right away.
      await addBan(db, serverId, {
        userId,
        userName: name,
        reason: reason.trim().slice(0, 500) || null,
        bannedBy: actor,
        // Where else they were by then counts, so the first ban's time stays.
        bannedAt: before?.bannedAt ?? now(),
        driveLevel: taken ?? before?.driveLevel ?? null,
        member: keptOf(state, userId) ?? before?.member ?? null,
        old: before?.old,
      });
      this.door.forget(serverId);
      this.lockouts.forget();
      // The ban counts from here on, so each of the rest is done whatever
      // becomes of the others. Should the access to the drive stay, the list
      // of bans says so, which the app asks for right after this.
      if (drive && taken) await this.takeGrant(drive, userId);
      if (member) {
        await this.applyManageLocked(clients, serverId, actor, [
          { type: "REMOVE_MEMBER", input: { id: userId } },
        ]).catch((error: Error) => {
          console.warn(
            `[power-chat] couldn't take a banned person off the members: ${error.message}`,
          );
          stillListed = true;
        });
      }
      await this.standingChanged(serverId, userId, true);
    });
    await this.mirrorTheirs(userId);
    if (stillListed) {
      throw new GraphQLError(
        `They are banned and can't use the chat any more, but couldn't be taken off its members. Ban them once more to try again.`,
        { extensions: { code: "STILL_LISTED" } },
      );
    }
  }

  /** Refuses to manage on the word of someone who only claims to be a guest. */
  assertVouchedFor(request: Context, state: ServerState): void {
    if (request.user?.address || !this.checksIdentity()) return;
    if (guestsManage(state)) return;
    throw new GraphQLError("Sign in with Renown to manage this chat.", {
      extensions: { code: "SIGN_IN_REQUIRED" },
    });
  }

  /** The caller, who must be allowed to manage the server, or whatever else is asked. */
  async moderator(
    request: Context,
    serverId: string,
    claimed: string,
    permission: Permission = "MANAGE_SERVER",
  ): Promise<{ state: ServerState; actor: string }> {
    const actor = this.actor(request, claimed);
    await this.assertCanUseServer(serverId, request, actor);
    const state = await this.requireMember(
      request.clients.read,
      serverId,
      actor,
      permission,
    );
    this.assertVouchedFor(request, state);
    return { state, actor };
  }

  async requireMember(
    read: Reads,
    serverId: string,
    actor: string,
    permission?: Permission,
  ): Promise<ServerState> {
    const { state } = await this.loadServer(read, serverId);
    if (!isMember(state, actor)) {
      throw new ForbiddenError("to act on a server you haven't joined");
    }
    if (permission && !can(state, actor, permission)) {
      throw new ForbiddenError(`without the ${permission} permission`);
    }
    return state;
  }

  /** A bot's task, for whoever can read where it is. Null for all others. */
  async taskFor(request: Context, taskId: string, claimed: string) {
    const task = await this.bots.taskRow(taskId);
    if (!task) return null;
    const { place_id: placeId, channel_id: channelId } = task;
    const { read } = request.clients;
    const viewer = this.actor(request, claimed);
    try {
      await this.assertCanUseServer(placeId, request, viewer, "ANY");
      const { state, conversation } = await this.loadServer(read, placeId);
      const isTheirs =
        isMember(state, viewer) &&
        visibleChannelIds(state, viewer).has(channelId);
      return isTheirs ? { task, state, conversation, viewer } : null;
    } catch (error) {
      // Not even that it is there.
      const isRefusal =
        error instanceof GraphQLError || error instanceof ForbiddenError;
      if (isRefusal) return null;
      throw error;
    }
  }

  /** The same for whoever can write there, too. */
  async writerFor(request: Context, taskId: string, claimed: string) {
    const at = await this.taskFor(request, taskId, claimed);
    if (!at) {
      throw new GraphQLError("This task isn't there any more.", {
        extensions: { code: "TASK_NOT_FOUND" },
      });
    }
    const { state, viewer, conversation, task } = at;
    if (!canPostIn(state, viewer, task.channel_id)) {
      throw new ForbiddenError("to write in this channel");
    }
    await this.assertNotBlocked(conversation, viewer);
    const name = state.members.find(({ id }) => id === viewer)?.name ?? "";
    return { ...at, person: { id: viewer, name } };
  }

  async applyToMessage(
    clients: Changing,
    message: MessageDto,
    action: Parameters<Clients["write"]["execute"]>[2][number],
    kind: ChatEvent["kind"],
  ): Promise<MessageDto> {
    const write = await clients.write.execute(message.bucketId, "main", [
      action,
    ]);
    const { job } = await write.readable;
    const outcome = outcomesOf(job)[0];
    if (outcome && outcome.kind !== "applied") throw rejection(outcome);
    const updated =
      (await this.messageFromBucket(
        clients.read,
        message.bucketId,
        message.id,
      )) ?? message;
    remember(updated);
    publish({
      kind,
      serverId: updated.serverId,
      channelId: updated.channelId,
      messageId: updated.id,
      message: updated,
      at: now(),
    });
    return updated;
  }

  // ── schema ──────────────────────────────────────────────────────────────

  static override getSchema(
    open: SchemaBuilder<PowerChatApiSubgraph>,
  ): readonly SubgraphSchemaEntry<PowerChatApiSubgraph>[] {
    // Every call below asks first whether a ban keeps its caller out.
    const schema = behindTheDoor(open);
    return [
      schema.query("powerChatMessages", {
        description:
          "A page of a channel's history, newest last. Pass `before` for older messages or `after` for newer ones.",
        args: {
          serverId: ph.String({ required: true }),
          channelId: ph.String({ required: true }),
          before: ph.String(),
          after: ph.String(),
          limit: ph.Int(),
          viewerId: ph.String({
            description:
              "Who is looking. Ignored when the request carries a signed-in caller.",
          }),
        },
        type: ph.ref(PowerChatMessagePage, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          await subgraph.assertCanUseServer(
            args.serverId,
            request,
            subgraph.actor(request, args.viewerId ?? ""),
            "ANY",
          );
          await subgraph.assertCanReadChannel(
            request.clients.read,
            args.serverId,
            args.channelId,
            subgraph.actor(request, args.viewerId ?? ""),
          );
          const start = performance.now();
          const limit = Math.min(Math.max(args.limit ?? 50, 1), 200);
          let query = subgraph
            .index()
            .selectFrom("messages")
            .selectAll()
            .where("channel_id", "=", args.channelId);
          let rows: MessageRow[];
          let hasMore = false;
          let hasNewer = false;
          if (args.after) {
            const [at, id] = decodeCursor(args.after);
            query = query.where((eb) =>
              eb(
                eb.refTuple("created_at", "message_id"),
                ">",
                eb.tuple(at, id),
              ),
            );
            rows = await query
              .orderBy("created_at", "asc")
              .orderBy("message_id", "asc")
              .limit(limit + 1)
              .execute();
            hasNewer = rows.length > limit;
            rows = rows.slice(0, limit);
            hasMore = true;
          } else {
            if (args.before) {
              const [at, id] = decodeCursor(args.before);
              query = query.where((eb) =>
                eb(
                  eb.refTuple("created_at", "message_id"),
                  "<",
                  eb.tuple(at, id),
                ),
              );
            }
            rows = await query
              .orderBy("created_at", "desc")
              .orderBy("message_id", "desc")
              .limit(limit + 1)
              .execute();
            // Nothing written yet, or everything lost: not the same.
            if (
              rows.length === 0 &&
              !args.before &&
              (await isArchiveDeleted(
                subgraph.archiveReads(request.clients.read),
              ))
            ) {
              throw new ArchiveDeletedError(ARCHIVE_DRIVE_SLUG);
            }
            hasMore = rows.length > limit;
            rows = rows.slice(0, limit).reverse();
          }
          // A channel's rows all belong to one server; checking them here keeps
          // the query on the (channel, time, id) index.
          if (rows.some((row) => row.server_id !== args.serverId)) {
            throw new GraphQLError("No channel of this server has this id.");
          }
          const [messages, totalInChannel, catchingUp] = await Promise.all([
            subgraph.toDtos(rows),
            subgraph.channelTotal(args.channelId),
            // Older pages lack nothing.
            !args.before && !hasNewer
              ? subgraph.catchingUp.inChannel(args.channelId)
              : false,
          ]);
          return {
            messages,
            hasMore,
            hasNewer,
            cursor: rows[0] ? encodeCursor(rows[0]) : null,
            totalInChannel,
            tookMs: ms(start),
            catchingUp,
          };
        },
      }),

      schema.query("powerChatAround", {
        description: "The messages around one message, to jump to it.",
        args: {
          serverId: ph.String({ required: true }),
          messageId: ph.String({ required: true }),
          limit: ph.Int(),
          viewerId: ph.String({
            description:
              "Who is looking. Ignored when the request carries a signed-in caller.",
          }),
        },
        type: ph.ref(PowerChatMessagePage, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          await subgraph.assertCanUseServer(
            args.serverId,
            request,
            subgraph.actor(request, args.viewerId ?? ""),
            "ANY",
          );
          const start = performance.now();
          const half = Math.min(Math.max(args.limit ?? 25, 1), 100);
          const target = await subgraph
            .index()
            .selectFrom("messages")
            .selectAll()
            .where("message_id", "=", args.messageId)
            .executeTakeFirst();
          if (!target || target.server_id !== args.serverId) {
            throw new GraphQLError("No message of this server has this id.", {
              extensions: { code: "MESSAGE_NOT_FOUND" },
            });
          }
          await subgraph.assertCanReadChannel(
            request.clients.read,
            args.serverId,
            target.channel_id,
            subgraph.actor(request, args.viewerId ?? ""),
          );
          const tuple = [target.created_at, target.message_id] as const;
          const [older, newer] = await Promise.all([
            subgraph
              .index()
              .selectFrom("messages")
              .selectAll()
              .where("channel_id", "=", target.channel_id)
              .where((eb) =>
                eb(
                  eb.refTuple("created_at", "message_id"),
                  "<",
                  eb.tuple(...tuple),
                ),
              )
              .orderBy("created_at", "desc")
              .orderBy("message_id", "desc")
              .limit(half + 1)
              .execute(),
            subgraph
              .index()
              .selectFrom("messages")
              .selectAll()
              .where("channel_id", "=", target.channel_id)
              .where((eb) =>
                eb(
                  eb.refTuple("created_at", "message_id"),
                  ">",
                  eb.tuple(...tuple),
                ),
              )
              .orderBy("created_at", "asc")
              .orderBy("message_id", "asc")
              .limit(half + 1)
              .execute(),
          ]);
          const rows = [
            ...older.slice(0, half).reverse(),
            target,
            ...newer.slice(0, half),
          ];
          const [messages, totalInChannel] = await Promise.all([
            subgraph.toDtos(rows),
            subgraph.channelTotal(target.channel_id),
          ]);
          return {
            messages,
            hasMore: older.length > half,
            hasNewer: newer.length > half,
            cursor: rows[0] ? encodeCursor(rows[0]) : null,
            totalInChannel,
            tookMs: ms(start),
            catchingUp: null,
          };
        },
      }),

      schema.query("powerChatSearch", {
        description:
          "Full-text search over every message of a server. Supports `from:name`.",
        args: {
          serverId: ph.String({ required: true }),
          query: ph.String({ required: true }),
          channelId: ph.String(),
          limit: ph.Int(),
          viewerId: ph.String({
            description:
              "Who is looking. Ignored when the request carries a signed-in caller.",
          }),
        },
        type: ph.ref(PowerChatSearchResult, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          await subgraph.assertCanUseServer(
            args.serverId,
            request,
            subgraph.actor(request, args.viewerId ?? ""),
            "ANY",
          );
          const start = performance.now();
          const limit = Math.min(Math.max(args.limit ?? 25, 1), 100);
          let from: string | undefined;
          const words: string[] = [];
          for (const token of args.query.trim().split(/\s+/)) {
            if (token.toLowerCase().startsWith("from:")) {
              from = token.slice(5);
              continue;
            }
            const word = token.replace(/[^\p{L}\p{N}_]/gu, "");
            if (word) words.push(word.toLowerCase());
          }
          // Only what they may see is searched.
          const { visible } = await subgraph.viewOf(
            request.clients.read,
            args.serverId,
            subgraph.actor(request, args.viewerId ?? ""),
          );
          const channelIds = args.channelId
            ? [args.channelId].filter((id) => visible.has(id))
            : [...visible];
          if ((words.length === 0 && !from) || channelIds.length === 0) {
            return {
              messages: [],
              total: 0,
              totalCapped: false,
              tookMs: ms(start),
            };
          }
          let base = subgraph
            .index()
            .selectFrom("messages")
            .where("server_id", "=", args.serverId)
            .where("channel_id", "in", channelIds)
            .where("deleted", "=", false);
          if (from) base = base.where("author_name", "ilike", `${from}%`);
          if (words.length) {
            const tsquery = words.map((w) => `${w}:*`).join(" & ");
            base = base.where(
              sql<boolean>`to_tsvector('simple', content) @@ to_tsquery('simple', ${tsquery})`,
            );
          }
          const CAP = 10_000;
          const [rows, counted] = await Promise.all([
            base
              .selectAll()
              .orderBy("created_at", "desc")
              .limit(limit)
              .execute(),
            base
              .select("message_id")
              .limit(CAP + 1)
              .execute(),
          ]);
          return {
            messages: await subgraph.toDtos(rows),
            total: Math.min(counted.length, CAP),
            totalCapped: counted.length > CAP,
            tookMs: ms(start),
          };
        },
      }),

      schema.query("powerChatStats", {
        description: "How much a server holds, and how its buckets fill.",
        args: {
          serverId: ph.String({ required: true }),
          channelId: ph.String(),
          viewerId: ph.String({
            description:
              "Who is looking. Ignored when the request carries a signed-in caller.",
          }),
        },
        type: ph.ref(PowerChatStats, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          await subgraph.assertCanUseServer(
            args.serverId,
            request,
            subgraph.actor(request, args.viewerId ?? ""),
            "ANY",
          );
          const { visible } = await subgraph.viewOf(
            request.clients.read,
            args.serverId,
            subgraph.actor(request, args.viewerId ?? ""),
          );
          const start = performance.now();
          const [perChannel, sealed, reactions, recent] = await Promise.all([
            subgraph
              .index()
              .selectFrom("buckets")
              .select((eb) => [
                "channel_id",
                eb.fn.countAll<number>().as("buckets"),
                eb.fn.sum<number>("message_count").as("messages"),
              ])
              .where("server_id", "=", args.serverId)
              .groupBy("channel_id")
              .execute(),
            subgraph
              .index()
              .selectFrom("buckets")
              .select((eb) => eb.fn.countAll<number>().as("count"))
              .where("server_id", "=", args.serverId)
              .where("sealed", "=", true)
              .executeTakeFirst(),
            subgraph
              .index()
              .selectFrom("reactions")
              .select((eb) => eb.fn.countAll<number>().as("count"))
              .executeTakeFirst(),
            (args.channelId
              ? subgraph
                  .index()
                  .selectFrom("buckets")
                  .selectAll()
                  .where("server_id", "=", args.serverId)
                  .where("channel_id", "=", args.channelId)
                  .orderBy("sequence", "desc")
                  .limit(72)
              : subgraph
                  .index()
                  .selectFrom("buckets")
                  .selectAll()
                  .where("server_id", "=", args.serverId)
                  .orderBy("opened_at", "desc")
                  .orderBy("sequence", "desc")
                  .limit(160)
            ).execute(),
          ]);
          const channels = perChannel
            .filter((row) => visible.has(row.channel_id))
            .map((row) => ({
              channelId: row.channel_id,
              buckets: Number(row.buckets),
              messages: Number(row.messages ?? 0),
            }));
          return {
            serverId: args.serverId,
            messages: channels.reduce((sum, c) => sum + c.messages, 0),
            buckets: channels.reduce((sum, c) => sum + c.buckets, 0),
            sealedBuckets: Number(sealed?.count ?? 0),
            reactions: Number(reactions?.count ?? 0),
            bucketCapacity: BUCKET_CAPACITY,
            channels,
            recentBuckets: recent
              .filter((b) => visible.has(b.channel_id))
              .map((b) => ({
                id: b.document_id,
                channelId: b.channel_id,
                sequence: b.sequence,
                messageCount: b.message_count,
                capacity: b.capacity,
                sealed: b.sealed,
              })),
            tookMs: ms(start),
          };
        },
      }),

      schema.query("powerChatPreviews", {
        description:
          "What the links in messages lead to, a few of each message. Messages the caller can't read are left out.",
        args: {
          messageIds: ph.list(ph.String({ required: true }), {
            required: true,
          }),
          viewerId: ph.String(),
        },
        type: ph.list(ph.ref(PowerChatMessageLinks, { required: true }), {
          required: true,
        }),
        resolve: ({ args, request, subgraph }) =>
          subgraph.previewsOf(
            args.messageIds,
            request.user?.address,
            args.viewerId ?? "",
          ),
      }),

      schema.mutation("powerChatClosePreview", {
        description:
          "Closes the preview of a link in a message, or puts it back: for everyone on the caller's own message, and only for the caller on someone else's. Says whether that changed anything.",
        args: {
          messageId: ph.String({ required: true }),
          link: ph.String({ required: true }),
          closed: ph.Boolean({ required: true }),
          viewerId: ph.String(),
        },
        type: ph.Boolean({ required: true }),
        resolve: ({ args, request, subgraph }) =>
          subgraph.closePreview(
            args.messageId,
            args.link,
            args.closed,
            request.user?.address,
            args.viewerId ?? "",
          ),
      }),

      schema.query("powerChatPins", {
        description:
          "What is pinned in a channel or a conversation, the newest pin first, for whoever may read it.",
        args: {
          serverId: ph.String({ required: true }),
          channelId: ph.String({ required: true }),
          messages: ph.Boolean({
            description:
              "Whether to bring the messages too, and not only which ones they are.",
          }),
          viewerId: ph.String({
            description:
              "Who is looking. Ignored when the request carries a signed-in caller.",
          }),
        },
        type: ph.list(ph.ref(PowerChatPin, { required: true }), {
          required: true,
        }),
        resolve: async ({ args, request, subgraph }) => {
          const read = once(request.clients.read);
          const viewer = subgraph.actor(request, args.viewerId ?? "");
          await subgraph.assertCanUseServer(
            args.serverId,
            request,
            viewer,
            "ANY",
          );
          await subgraph.assertCanReadChannel(
            read,
            args.serverId,
            args.channelId,
            viewer,
          );
          return subgraph.pinsIn(read, args, args.messages ?? false);
        },
      }),

      schema.mutation("powerChatPin", {
        description:
          "Pins a message in its channel, or takes its pin away: for whoever may manage messages, and for everyone in a conversation. Says whether that changed anything.",
        args: {
          serverId: ph.String({ required: true }),
          messageId: ph.String({ required: true }),
          pinned: ph.Boolean({ required: true }),
          actorId: ph.String({ required: true }),
        },
        type: ph.Boolean({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const actor = subgraph.actor(request, args.actorId);
          await subgraph.assertCanUseServer(
            args.serverId,
            request,
            actor,
            "ANY",
          );
          return subgraph.setPin(
            once(request.clients.read),
            args.serverId,
            args.messageId,
            args.pinned,
            actor,
          );
        },
      }),

      schema.query("powerChatFeatures", {
        description:
          "What this Switchboard offers Power Chat: message files and GIF search.",
        type: ph.ref(PowerChatFeatures, { required: true }),
        resolve: ({ subgraph }) => subgraph.features(),
      }),

      schema.query("powerChatWebhooks", {
        description:
          "A chat's webhooks, with their addresses. For its administrators.",
        args: {
          serverId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
        },
        type: ph.list(ph.ref(PowerChatWebhook, { required: true }), {
          required: true,
        }),
        resolve: async ({ args, request, subgraph }) => {
          const { serverId, userId } = args;
          const { state } = await subgraph.moderator(
            request,
            serverId,
            userId,
            "ADMINISTRATOR",
          );
          return subgraph.webhooks.list(serverId, state);
        },
      }),

      schema.query("powerChatWebhookDeliveries", {
        description:
          "What became of the last deliveries to a webhook, the newest first. For the chat's administrators.",
        args: {
          serverId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          webhookId: ph.String({ required: true }),
        },
        type: ph.list(ph.ref(PowerChatWebhookDelivery, { required: true }), {
          required: true,
        }),
        resolve: async ({ args, request, subgraph }) => {
          const { serverId, userId, webhookId } = args;
          await subgraph.moderator(request, serverId, userId, "ADMINISTRATOR");
          return subgraph.webhooks.deliveries(serverId, webhookId);
        },
      }),

      schema.query("powerChatWebhookFaces", {
        description:
          "The names and pictures of a chat's webhooks, for every member.",
        args: {
          serverId: ph.String({ required: true }),
          viewerId: ph.String({ required: true }),
        },
        type: ph.list(ph.ref(PowerChatWebhookFace, { required: true }), {
          required: true,
        }),
        resolve: async ({ args, request, subgraph }) => {
          const viewer = subgraph.actor(request, args.viewerId);
          await subgraph.assertCanUseServer(args.serverId, request, viewer);
          await subgraph.requireMember(
            request.clients.read,
            args.serverId,
            viewer,
          );
          const outgoing = await subgraph.outgoing
            .faces(args.serverId)
            .catch(() => []);
          return [
            ...(await subgraph.webhooks.faces(args.serverId)),
            ...outgoing,
          ];
        },
      }),

      schema.mutation("powerChatSaveWebhook", {
        description:
          "Makes a webhook, or changes the one that `webhookId` names. Without `secret` it keeps the one it has. For the chat's administrators.",
        args: {
          serverId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          webhookId: ph.String(),
          name: ph.String({ required: true }),
          color: ph.String(),
          picture: ph.String({
            description: "A PNG, JPEG or WebP of at most 48 KB, as a data URL.",
          }),
          channelId: ph.String({ required: true }),
          signature: ph.ref(PowerChatWebhookSignature, { required: true }),
          signatureHeader: ph.String(),
          secret: ph.String(),
          mentions: ph.Boolean({ required: true }),
        },
        type: ph.ref(PowerChatWebhook, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const { serverId, userId, webhookId, ...input } = args;
          const { state, actor } = await subgraph.moderator(
            request,
            serverId,
            userId,
            "ADMINISTRATOR",
          );
          return subgraph.webhooks.save(
            serverId,
            state,
            actor,
            webhookId ?? null,
            input,
          );
        },
      }),

      schema.mutation("powerChatPauseWebhook", {
        description:
          "Has a webhook write no more, or again. Whoever has it write again is responsible for it from then on. For the chat's administrators.",
        args: {
          serverId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          webhookId: ph.String({ required: true }),
          paused: ph.Boolean({ required: true }),
        },
        type: ph.ref(PowerChatWebhook, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const { serverId, userId, webhookId, paused } = args;
          const { state, actor } = await subgraph.moderator(
            request,
            serverId,
            userId,
            "ADMINISTRATOR",
          );
          return subgraph.webhooks.pause(
            serverId,
            state,
            actor,
            webhookId,
            paused,
          );
        },
      }),

      schema.mutation("powerChatRenewWebhook", {
        description:
          "Gives a webhook a new address. The old one leads nowhere from then on. For the chat's administrators.",
        args: {
          serverId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          webhookId: ph.String({ required: true }),
        },
        type: ph.ref(PowerChatWebhook, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const { serverId, userId, webhookId } = args;
          const { state } = await subgraph.moderator(
            request,
            serverId,
            userId,
            "ADMINISTRATOR",
          );
          return subgraph.webhooks.renew(serverId, state, webhookId);
        },
      }),

      schema.mutation("powerChatTestWebhook", {
        description:
          "Has a webhook write a message to try it out, and says what became of it. For the chat's administrators.",
        args: {
          serverId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          webhookId: ph.String({ required: true }),
        },
        type: ph.ref(PowerChatWebhookDelivery, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const { serverId, userId, webhookId } = args;
          await subgraph.moderator(request, serverId, userId, "ADMINISTRATOR");
          return subgraph.webhooks.test(serverId, webhookId);
        },
      }),

      schema.mutation("powerChatDeleteWebhook", {
        description:
          "Deletes a webhook, its address and what is known of its deliveries. Its messages stay. For the chat's administrators.",
        args: {
          serverId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          webhookId: ph.String({ required: true }),
        },
        type: ph.Boolean({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const { serverId, userId, webhookId } = args;
          await subgraph.moderator(request, serverId, userId, "ADMINISTRATOR");
          await subgraph.webhooks.remove(serverId, webhookId);
          return true;
        },
      }),

      ...outgoingCalls(schema),

      schema.query("powerChatBots", {
        description:
          "A chat's bots with their settings. For the chat's administrators.",
        args: {
          serverId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
        },
        type: ph.list(ph.ref(PowerChatBot, { required: true }), {
          required: true,
        }),
        resolve: async ({ args, request, subgraph }) => {
          const by = await subgraph.botKeeper(request, args);
          return subgraph.bots.list(by);
        },
      }),

      schema.query("powerChatBotRuns", {
        description:
          "The questions to a bot and what became of them, the newest first, 50 at a time: `before` is the `at` of the last one. For the chat's administrators.",
        args: {
          serverId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          botId: ph.String({ required: true }),
          before: ph.String(),
        },
        type: ph.list(ph.ref(PowerChatBotRun, { required: true }), {
          required: true,
        }),
        resolve: async ({ args, request, subgraph }) => {
          const by = await subgraph.botKeeper(request, args);
          return subgraph.bots.runs(by, args.botId, args.before ?? null);
        },
      }),

      schema.query("powerChatBotModels", {
        description:
          "The models a bot can think with. `botId` names the bot whose key is used where a company only lists them for one. For the chat's administrators.",
        args: {
          serverId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          provider: ph.ref(PowerChatBotProvider, { required: true }),
          botId: ph.String(),
        },
        type: ph.list(ph.ref(PowerChatBotModel, { required: true }), {
          required: true,
        }),
        resolve: async ({ args, request, subgraph }) => {
          const by = await subgraph.botKeeper(request, args);
          return subgraph.bots.models(by, args.provider, args.botId ?? null);
        },
      }),

      schema.query("powerChatBotApps", {
        description:
          "The other apps on this Switchboard that a bot reads. For the chat's administrators.",
        args: {
          serverId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          botId: ph.String({ required: true }),
        },
        type: ph.list(ph.ref(PowerChatBotApp, { required: true }), {
          required: true,
        }),
        resolve: async ({ args, request, subgraph }) => {
          const by = await subgraph.botKeeper(request, args);
          return subgraph.bots.appsOf(by, args.botId);
        },
      }),

      schema.query("powerChatBotAppChoices", {
        description:
          "The apps that a bot can be let into: drives here that both its owner and the caller can open, connected ones too. For the chat's administrators.",
        args: {
          serverId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          botId: ph.String({ required: true }),
        },
        type: ph.list(ph.ref(PowerChatBotAppChoice, { required: true }), {
          required: true,
        }),
        resolve: async ({ args, request, subgraph }) => {
          const by = await subgraph.botKeeper(request, args);
          return subgraph.bots.appChoices(by, args.botId);
        },
      }),

      schema.query("powerChatBotFaces", {
        description:
          "What every member may know of a chat's bots: names, pictures, what they are for, and where they read, as far as the viewer sees those channels.",
        args: {
          serverId: ph.String({ required: true }),
          viewerId: ph.String({ required: true }),
        },
        type: ph.list(ph.ref(PowerChatBotFace, { required: true }), {
          required: true,
        }),
        resolve: async ({ args, request, subgraph }) => {
          const { serverId } = args;
          const actor = subgraph.actor(request, args.viewerId);
          await subgraph.assertCanUseServer(serverId, request, actor);
          const state = await subgraph.requireMember(
            request.clients.read,
            serverId,
            actor,
          );
          return subgraph.bots.faces({ serverId, state, actor });
        },
      }),

      schema.query("powerChatBotWork", {
        description:
          "What bots are busy with in the channels the viewer sees, or in a conversation, for an app that just opened. BOT_WORK events tell the rest.",
        args: {
          serverId: ph.String({ required: true }),
          viewerId: ph.String({ required: true }),
        },
        type: ph.list(ph.ref(PowerChatBotWork, { required: true }), {
          required: true,
        }),
        resolve: async ({ args, request, subgraph }) => {
          const { serverId } = args;
          const viewer = subgraph.actor(request, args.viewerId);
          await subgraph.assertCanUseServer(serverId, request, viewer, "ANY");
          const { state, visible } = await subgraph.viewOf(
            request.clients.read,
            serverId,
            viewer,
          );
          return isMember(state, viewer)
            ? subgraph.bots.works(serverId, visible)
            : [];
        },
      }),

      schema.query("powerChatBotJobs", {
        description:
          "What bots do by themselves in the channels the viewer sees, or in a conversation: what stands, and what is only proposed.",
        args: {
          serverId: ph.String({ required: true }),
          viewerId: ph.String({ required: true }),
          channelId: ph.String(),
          botId: ph.String({
            description: "As in the settings or among the members.",
          }),
          zone: ph.String({
            description:
              "Where the viewer is, as Europe/Berlin: a job that is only proposed shows its times for there.",
          }),
        },
        type: ph.list(ph.ref(PowerChatBotJob, { required: true }), {
          required: true,
        }),
        resolve: async ({ args, request, subgraph }) => {
          const { serverId, channelId, botId, zone } = args;
          const actor = subgraph.actor(request, args.viewerId);
          await subgraph.assertCanUseServer(serverId, request, actor, "ANY");
          const { state } = await subgraph.viewOf(
            request.clients.read,
            serverId,
            actor,
          );
          return subgraph.bots.jobs.list(
            { serverId, state, actor },
            { channelId, botId: botId && (botIdOf(botId) ?? botId) },
            zone ?? null,
          );
        },
      }),

      schema.query("powerChatBotJob", {
        description:
          "One standing job, for the card that proposes it. Null once it is gone, and where the viewer can't see its channel.",
        args: {
          id: ph.String({ required: true }),
          viewerId: ph.String({ required: true }),
          zone: ph.String({
            description:
              "Where the viewer is, as Europe/Berlin: a job that is only proposed shows its times for there.",
          }),
        },
        type: ph.ref(PowerChatBotJob),
        resolve: async ({ args, request, subgraph }) => {
          const { id, viewerId: userId, zone } = args;
          const by = await subgraph
            .jobsCaller(request, { id, userId })
            .catch((error: unknown) => {
              if (isNoJob(error)) return null;
              throw error;
            });
          return by && subgraph.bots.jobs.one(by, id, zone ?? null);
        },
      }),

      schema.mutation("powerChatSaveBotJob", {
        description:
          "Has a bot do something by itself in a channel, at a time; or changes the job that `id` names. It acts for the caller from then on. For the chat's administrators.",
        args: {
          serverId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          id: ph.String(),
          botId: ph.String({ required: true }),
          channelId: ph.String({ required: true }),
          title: ph.String({ required: true }),
          task: ph.String({ required: true }),
          when: ph.ref(PowerChatBotJobWhenInput, { required: true }),
        },
        type: ph.ref(PowerChatBotJob, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const by = await subgraph.botKeeper(request, args);
          const botId = botIdOf(args.botId) ?? args.botId;
          return subgraph.bots.jobs.save(by, { ...args, botId });
        },
      }),

      schema.mutation("powerChatDecideBotJob", {
        description:
          "Sets a proposed job up, or turns it down. One that repeats is for the chat's administrators, and one that comes once for whoever asked, too.",
        args: {
          id: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          yes: ph.Boolean({ required: true }),
          zone: ph.String({
            required: true,
            description:
              "Where the caller is, as Europe/Berlin: its time is on the clocks there.",
          }),
        },
        type: ph.ref(PowerChatBotJob, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const by = await subgraph.jobsCaller(request, args);
          return subgraph.bots.jobs.decide(by, args.id, args.yes, args.zone);
        },
      }),

      schema.mutation("powerChatPauseBotJob", {
        description:
          "Has a job stand still, or go on: for whoever set it up, the bot's owner and the chat's administrators, as the two below.",
        args: {
          id: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          paused: ph.Boolean({ required: true }),
        },
        type: ph.ref(PowerChatBotJob, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const by = await subgraph.jobsCaller(request, args);
          return subgraph.bots.jobs.pause(by, args.id, args.paused);
        },
      }),

      schema.mutation("powerChatRunBotJob", {
        description: "Has a bot do a job now, beside the times that it has.",
        args: {
          id: ph.String({ required: true }),
          userId: ph.String({ required: true }),
        },
        type: ph.ref(PowerChatBotJob, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const by = await subgraph.jobsCaller(request, args);
          return subgraph.bots.jobs.runNow(by, args.id);
        },
      }),

      schema.mutation("powerChatDeleteBotJob", {
        description:
          "Forgets a job and stops what it is doing. What it wrote stays. False when it was gone already.",
        args: {
          id: ph.String({ required: true }),
          userId: ph.String({ required: true }),
        },
        type: ph.Boolean({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const by = await subgraph
            .jobsCaller(request, args)
            .catch((error: unknown) => {
              if (isNoJob(error)) return null;
              throw error;
            });
          return !!by && subgraph.bots.jobs.remove(by, args.id);
        },
      }),

      schema.query("powerChatBotTasks", {
        description:
          "Longer work of bots, as its cards show it: by `ids`, or what is under way in a channel, or without either in all that the viewer sees. What isn't there any more, or not for them, is left out. BOT_TASK events tell the rest.",
        args: {
          serverId: ph.String({
            required: true,
            description: "The chat, or the conversation.",
          }),
          viewerId: ph.String({ required: true }),
          ids: ph.list(ph.String({ required: true }), {
            description: "At most 100.",
          }),
          channelId: ph.String(),
        },
        type: ph.list(ph.ref(PowerChatBotTask, { required: true }), {
          required: true,
        }),
        resolve: async ({ args, request, subgraph }) => {
          const { serverId, ids, channelId } = args;
          const viewer = subgraph.actor(request, args.viewerId);
          await subgraph.assertCanUseServer(serverId, request, viewer, "ANY");
          const { state, visible } = await subgraph.viewOf(
            request.clients.read,
            serverId,
            viewer,
          );
          if (!isMember(state, viewer)) return [];
          return subgraph.bots.tasksFor(
            {
              placeId: serverId,
              ...(channelId ? { channelId } : {}),
              ...(ids ? { ids: ids.slice(0, 100) } : { states: OPEN }),
            },
            (task) => visible.has(task.channel_id),
          );
        },
      }),

      schema.query("powerChatBotRoom", {
        description:
          "A task with its notes, questions, additions and files. Null when it isn't there any more, or not for the viewer.",
        args: {
          taskId: ph.String({ required: true }),
          viewerId: ph.String({ required: true }),
        },
        type: ph.ref(PowerChatBotRoom),
        resolve: async ({ args, request, subgraph }) => {
          const { taskId, viewerId } = args;
          const at = await subgraph.taskFor(request, taskId, viewerId);
          return at && subgraph.bots.room(at.task);
        },
      }),

      schema.mutation("powerChatAnswerBotAsk", {
        description:
          "Answers what a task asks, with one of its options, counted from 0, or in own words. For whoever asked the bot and the chat's administrators, or everybody there if the question says so. False when somebody else was faster, or it is over.",
        args: {
          taskId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          askId: ph.String({ required: true }),
          option: ph.Int(),
          text: ph.String({ description: "At most 1,000 characters." }),
        },
        type: ph.Boolean({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const { taskId, userId, askId, option, text } = args;
          const at = await subgraph.writerFor(request, taskId, userId);
          return subgraph.bots.answerAsk(
            at.task,
            at.person,
            at.conversation ? null : at.state,
            askId,
            { option: option ?? null, text: text ?? null },
          );
        },
      }),

      schema.mutation("powerChatAddToBotTask", {
        description:
          "Adds something to a task under way, which the bot reads before its next step. For whoever may ask the bot and write there. False when it is over.",
        args: {
          taskId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          text: ph.String({
            required: true,
            description: "At most 1,000 characters.",
          }),
        },
        type: ph.Boolean({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const { taskId, userId, text } = args;
          const at = await subgraph.writerFor(request, taskId, userId);
          return subgraph.bots.addTo(at.task, at.person, text);
        },
      }),

      schema.mutation("powerChatSaveBot", {
        description:
          "Makes a bot, or changes the one that `botId` names. A new one has no AI yet and reads nothing. For the chat's administrators.",
        args: {
          serverId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          botId: ph.String(),
          name: ph.String({ required: true }),
          color: ph.String(),
          picture: ph.String({
            description: "A PNG, JPEG or WebP of at most 48 KB, as a data URL.",
          }),
          purpose: ph.String({ required: true }),
          instructions: ph.String({ required: true }),
          examples: ph.list(ph.String({ required: true }), { required: true }),
          model: ph.String(),
          strictPrivacy: ph.Boolean({ required: true }),
          makesPictures: ph.Boolean({ required: true }),
          askers: ph.ref(PowerChatBotAskers, { required: true }),
          askerIds: ph.list(ph.String({ required: true }), { required: true }),
          directAskers: ph.ref(PowerChatBotDirectAskers, { required: true }),
          directAskerIds: ph.list(ph.String({ required: true }), {
            required: true,
          }),
          monthlyLimitUsd: ph.Float({ required: true }),
          dailyLimitUsd: ph.Float({ required: true }),
          questionsPerPerson: ph.Int({ required: true }),
          taskLimitUsd: ph.Float({
            description:
              "What one longer task may cost: $0.10 to $50. Left out, it stays, and is $1 for a new bot.",
          }),
          taskMinutes: ph.Int({
            description:
              "How long one may work: 5 to 120 minutes. Left out, it stays, and is 30 for a new bot.",
          }),
        },
        type: ph.ref(PowerChatBot, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const by = await subgraph.botKeeper(request, args);
          const { serverId: _, userId: __, botId, ...input } = args;
          return subgraph.bots.save(by, botId ?? null, input);
        },
      }),

      schema.mutation("powerChatSetBotChannel", {
        description:
          "Lets a bot read a channel that the caller sees, from now on or with `olderMessages` everything in it, and says whether it answers there. In a private channel it goes on the access list, where people see it. `channelId` can also be a group that the caller and the bot's owner are in: it joins and says so there. For the chat's administrators.",
        args: {
          serverId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          botId: ph.String({ required: true }),
          channelId: ph.String({ required: true }),
          listening: ph.ref(PowerChatBotListening, { required: true }),
          olderMessages: ph.Boolean({ required: true }),
        },
        type: ph.ref(PowerChatBot, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const by = await subgraph.botKeeper(request, args);
          return subgraph.bots.setChannel(
            by,
            args.botId,
            args.channelId,
            args.listening,
            args.olderMessages,
          );
        },
      }),

      schema.mutation("powerChatRemoveBotChannel", {
        description:
          "Has a bot read a channel or a group no more, at once. For the chat's administrators.",
        args: {
          serverId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          botId: ph.String({ required: true }),
          channelId: ph.String({ required: true }),
        },
        type: ph.ref(PowerChatBot, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const by = await subgraph.botKeeper(request, args);
          return subgraph.bots.removeChannel(by, args.botId, args.channelId);
        },
      }),

      schema.mutation("powerChatSetBotApp", {
        description:
          "Lets a bot read another app that both its owner and the caller can open, or changes what it reads there: a vault's `topics` (without them everything), or the document `types` of any other app (without them those whose private fields are known). In a channel it uses an app only while everybody there can open it. For the chat's administrators.",
        args: {
          serverId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          botId: ph.String({ required: true }),
          driveId: ph.String({ required: true }),
          topics: ph.list(ph.String({ required: true })),
          types: ph.list(ph.String({ required: true })),
        },
        type: ph.list(ph.ref(PowerChatBotApp, { required: true }), {
          required: true,
        }),
        resolve: async ({ args, request, subgraph }) => {
          const by = await subgraph.botKeeper(request, args);
          const { driveId, topics, types } = args;
          return subgraph.bots.setApp(by, args.botId, {
            driveId,
            topics: topics ?? null,
            types: types ?? null,
          });
        },
      }),

      schema.mutation("powerChatSetBotAppChanges", {
        description:
          "Says what a bot may change in an app that it reads: a mode for each kind of change named here, the others stay. Whatever is set, nothing happens that the bot's owner and whoever says yes couldn't do themselves. For the chat's administrators.",
        args: {
          serverId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          botId: ph.String({ required: true }),
          driveId: ph.String({ required: true }),
          changes: ph.list(
            ph.ref(PowerChatBotAppChangeInput, { required: true }),
            { required: true },
          ),
        },
        type: ph.list(ph.ref(PowerChatBotApp, { required: true }), {
          required: true,
        }),
        resolve: async ({ args, request, subgraph }) => {
          const by = await subgraph.botKeeper(request, args);
          const { botId, driveId, changes } = args;
          return subgraph.bots.setAppChanges(by, botId, driveId, changes);
        },
      }),

      schema.query("powerChatBotChange", {
        description:
          "What a bot proposed to change in another app, as its card shows it. Null when it is gone, or was proposed where the viewer can't look. BOT_CHANGE events tell the rest.",
        args: {
          id: ph.String({ required: true }),
          viewerId: ph.String({ required: true }),
        },
        type: ph.ref(PowerChatBotChange),
        resolve: async ({ args, request, subgraph }) => {
          const { id, viewerId: userId } = args;
          const by = await subgraph.changesCaller(request, { id, userId });
          return by && subgraph.bots.changes.one(by, id);
        },
      }),

      schema.mutation("powerChatDecideBotChange", {
        description:
          "Has a proposed change happen, or turns it down: for whoever may change all of it in the app themselves. Whoever comes second gets what came of the first.",
        args: {
          id: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          yes: ph.Boolean({ required: true }),
        },
        type: ph.ref(PowerChatBotChange, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const by = await subgraph.changesCaller(request, args);
          if (!by) throw noChange();
          return subgraph.bots.changes.decide(by, args.id, args.yes);
        },
      }),

      schema.mutation("powerChatRemoveBotApp", {
        description:
          "Has a bot read another app no more, at once. For the chat's administrators.",
        args: {
          serverId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          botId: ph.String({ required: true }),
          driveId: ph.String({ required: true }),
        },
        type: ph.list(ph.ref(PowerChatBotApp, { required: true }), {
          required: true,
        }),
        resolve: async ({ args, request, subgraph }) => {
          const by = await subgraph.botKeeper(request, args);
          return subgraph.bots.removeApp(by, args.botId, args.driveId);
        },
      }),

      schema.mutation("powerChatSetBotKey", {
        description:
          "Gives a bot the key it thinks with. Its company is asked first, and a key that it refuses isn't kept. The key is never given out again. For the chat's administrators.",
        args: {
          serverId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          botId: ph.String({ required: true }),
          provider: ph.ref(PowerChatBotProvider, { required: true }),
          key: ph.String({ required: true }),
        },
        type: ph.ref(PowerChatBot, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const by = await subgraph.botKeeper(request, args);
          return subgraph.bots.setKey(by, args.botId, args.provider, args.key);
        },
      }),

      schema.mutation("powerChatRemoveBotKey", {
        description:
          "Forgets a bot's key, or takes it off the computer that it thinks on. Without an AI it doesn't answer. For the chat's administrators.",
        args: {
          serverId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          botId: ph.String({ required: true }),
        },
        type: ph.ref(PowerChatBot, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const by = await subgraph.botKeeper(request, args);
          return subgraph.bots.removeKey(by, args.botId);
        },
      }),

      schema.query("powerChatComputers", {
        description:
          "The caller's own computers that are linked with a chat, also those that wait for their yes. For the chat's administrators.",
        args: {
          serverId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
        },
        type: ph.list(ph.ref(PowerChatComputer, { required: true }), {
          required: true,
        }),
        resolve: async ({ args, request, subgraph }) => {
          const by = await subgraph.botKeeper(request, args);
          return subgraph.bots.computers.list(by);
        },
      }),

      schema.mutation("powerChatLinkComputer", {
        description:
          "A code that links the caller's computer, for a bot that they run. It is good once and for ten minutes, and ends the one before. For the chat's administrators.",
        args: {
          serverId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          botId: ph.String({ required: true }),
        },
        type: ph.ref(PowerChatComputerCode, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const by = await subgraph.botKeeper(request, args);
          return subgraph.bots.linkComputer(by, args.botId);
        },
      }),

      schema.mutation("powerChatAllowComputer", {
        description:
          "The caller's yes or no to a computer of theirs that waits for it. Null after a no.",
        args: {
          serverId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          computerId: ph.String({ required: true }),
          allowed: ph.Boolean({ required: true }),
        },
        type: ph.ref(PowerChatComputer),
        resolve: async ({ args, request, subgraph }) => {
          const by = await subgraph.botKeeper(request, args);
          const { computerId, allowed } = args;
          return subgraph.bots.computers.allow(by, computerId, allowed);
        },
      }),

      schema.mutation("powerChatRemoveComputer", {
        description:
          "Unlinks a computer of the caller's. The bots that thought on it need another AI.",
        args: {
          serverId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          computerId: ph.String({ required: true }),
        },
        type: ph.Boolean({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const by = await subgraph.botKeeper(request, args);
          await subgraph.bots.computers.remove(by, args.computerId);
          return true;
        },
      }),

      schema.mutation("powerChatSetBotComputer", {
        description:
          "Has a bot that the caller runs think on a computer of theirs. A key that it had is removed, and at first it answers its owner alone. The model is chosen as with a key.",
        args: {
          serverId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          botId: ph.String({ required: true }),
          computerId: ph.String({ required: true }),
          offerId: ph.String({ required: true }),
        },
        type: ph.ref(PowerChatBot, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const by = await subgraph.botKeeper(request, args);
          const { botId, computerId, offerId } = args;
          return subgraph.bots.setComputer(by, botId, computerId, offerId);
        },
      }),

      schema.mutation("powerChatBeginBotLogin", {
        description:
          "The address at OpenRouter where the caller makes a key for a bot. It sends them back to `returnTo` with a code for powerChatFinishBotLogin. For the chat's administrators.",
        args: {
          serverId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          botId: ph.String({ required: true }),
          returnTo: ph.String({ required: true }),
        },
        type: ph.String({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const by = await subgraph.botKeeper(request, args);
          return subgraph.bots.beginLogin(by, args.botId, args.returnTo);
        },
      }),

      schema.mutation("powerChatFinishBotLogin", {
        description:
          "Fetches the key that the caller made at OpenRouter, for the bot they began with. Once, and within ten minutes.",
        args: {
          serverId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          state: ph.String({ required: true }),
          code: ph.String({ required: true }),
        },
        type: ph.ref(PowerChatBot, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const by = await subgraph.botKeeper(request, args);
          return subgraph.bots.finishLogin(by, args.state, args.code);
        },
      }),

      schema.mutation("powerChatTryBot", {
        description:
          "Asks a bot something to try it out. Nothing of it is posted or kept but what it cost. `before` is the trial so far, as JSON: [{ mine, text }]. For the chat's administrators.",
        args: {
          serverId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          botId: ph.String({ required: true }),
          text: ph.String({ required: true }),
          before: ph.String(),
        },
        type: ph.ref(PowerChatBotTrial, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const by = await subgraph.botKeeper(request, args);
          return subgraph.bots.tryOut(
            by,
            args.botId,
            args.text,
            args.before ?? null,
          );
        },
      }),

      schema.mutation("powerChatPauseBot", {
        description:
          "Has a bot answer no more, or again. Whoever has it answer again is its owner from then on. For the chat's administrators.",
        args: {
          serverId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          botId: ph.String({ required: true }),
          paused: ph.Boolean({ required: true }),
        },
        type: ph.ref(PowerChatBot, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const by = await subgraph.botKeeper(request, args);
          return subgraph.bots.pause(by, args.botId, args.paused);
        },
      }),

      schema.mutation("powerChatPauseAllBots", {
        description:
          "Pauses all bots of a chat, or brings back those that were paused this way. For the chat's administrators.",
        args: {
          serverId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          paused: ph.Boolean({ required: true }),
        },
        type: ph.list(ph.ref(PowerChatBot, { required: true }), {
          required: true,
        }),
        resolve: async ({ args, request, subgraph }) => {
          const by = await subgraph.botKeeper(request, args);
          return subgraph.bots.pauseAll(by, args.paused);
        },
      }),

      schema.mutation("powerChatDeleteBot", {
        description:
          "Deletes a bot, its key and what is known of its work. Its messages stay. For the chat's administrators.",
        args: {
          serverId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          botId: ph.String({ required: true }),
        },
        type: ph.Boolean({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const by = await subgraph.botKeeper(request, args);
          await subgraph.bots.remove(by, args.botId);
          return true;
        },
      }),

      schema.mutation("powerChatStopBot", {
        description:
          "Ends what a bot is doing, a task by its id in any state: for whoever asked, the bot's owner, and whoever may delete other people's messages there. False when it was over already.",
        args: {
          serverId: ph.String({
            required: true,
            description: "The chat, or the conversation it was asked in.",
          }),
          userId: ph.String({ required: true }),
          runId: ph.String({ required: true }),
        },
        type: ph.Boolean({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const { serverId, runId } = args;
          const actor = subgraph.actor(request, args.userId);
          await subgraph.assertCanUseServer(serverId, request, actor, "ANY");
          const state = await subgraph.requireMember(
            request.clients.read,
            serverId,
            actor,
          );
          return subgraph.bots.stopRun({ serverId, state, actor }, runId);
        },
      }),

      schema.mutation("powerChatQuietBot", {
        description:
          "Has a bot answer nobody in a channel, for whoever may write there, or answer again, for the chat's administrators.",
        args: {
          serverId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          botId: ph.String({ required: true }),
          channelId: ph.String({ required: true }),
          quiet: ph.Boolean({ required: true }),
        },
        type: ph.Boolean({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const { serverId, botId, channelId, quiet } = args;
          const actor = subgraph.actor(request, args.userId);
          await subgraph.assertCanUseServer(serverId, request, actor);
          const state = await subgraph.requireMember(
            request.clients.read,
            serverId,
            actor,
          );
          if (!quiet) subgraph.assertVouchedFor(request, state);
          return subgraph.bots.quiet(
            { serverId, state, actor },
            botId,
            channelId,
            quiet,
          );
        },
      }),

      schema.query("powerChatBanned", {
        description:
          "Whether a ban keeps the caller out of the chat in a drive: a refusal with the code BANNED if so, false for everyone else. For the app where Connect can't open the drive.",
        args: { driveId: ph.String({ required: true }) },
        type: ph.Boolean({ required: true }),
        // The door in front of every call has refused whom it concerns.
        resolve: () => false,
      }),

      schema.query("powerChatProfiles", {
        description:
          "The signed-in members of a server or conversation, with their names from Renown as last known. Asks Renown again in the background when that is old.",
        args: {
          serverId: ph.String({ required: true }),
          viewerId: ph.String(),
          fresh: ph.Boolean({
            description:
              "Whether to wait a moment for the caller's own newest profile.",
          }),
        },
        type: ph.ref(PowerChatProfiles, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const viewer = subgraph.actor(request, args.viewerId ?? "");
          await subgraph.assertCanUseServer(
            args.serverId,
            request,
            viewer,
            "ANY",
          );
          const { read } = request.clients;
          if (args.fresh && subgraph.vouched(request)) {
            await subgraph.book.latest(viewer);
            if (!(await subgraph.isConversation(read, args.serverId))) {
              // The names known so far do, should this fail.
              await subgraph
                .takeRenownNames(args.serverId)
                .catch(() => undefined);
            }
          }
          subgraph.tendProfiles(args.serverId);
          return subgraph.profilesIn(read, args.serverId, viewer);
        },
      }),

      schema.query("powerChatOwnProfile", {
        description:
          "The signed-in caller's name at Renown. Null for guests, and on a Switchboard that doesn't check identity.",
        args: {},
        type: ph.ref(PowerChatOwnProfile),
        resolve: async ({ request, subgraph }) => {
          const address = request.user?.address;
          if (!address || !subgraph.vouched(request)) return null;
          const profile = await subgraph.book.latest(address.toLowerCase());
          return {
            known: profile !== undefined,
            name: profile?.name ?? null,
            names: [...(profile?.names ?? [])],
            hasPicture: false,
          };
        },
      }),

      schema.query("powerChatGifs", {
        description:
          "GIFs from Giphy for a search, or trending ones for an empty query. Needs GIPHY_API_KEY on Switchboard.",
        args: {
          serverId: ph.String({ required: true }),
          query: ph.String(),
          viewerId: ph.String(),
          limit: ph.Int(),
        },
        type: ph.ref(PowerChatGifResult, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          await subgraph.assertCanUseServer(
            args.serverId,
            request,
            subgraph.actor(request, args.viewerId ?? ""),
            "ANY",
          );
          const key = process.env.GIPHY_API_KEY;
          if (!key) return { enabled: false, gifs: [] };
          const limit = Math.min(Math.max(args.limit ?? 24, 1), 50);
          return {
            enabled: true,
            gifs: await subgraph.searchGifs(key, args.query ?? "", limit),
          };
        },
      }),

      schema.query("powerChatUnread", {
        description:
          "What waits for the caller in a server: unread messages and mentions since they last read each channel they may read.",
        args: {
          serverId: ph.String({ required: true }),
          viewerId: ph.String({
            description:
              "Who is looking. Ignored when the request carries a signed-in caller.",
          }),
        },
        type: ph.ref(PowerChatUnread, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          await subgraph.assertCanUseServer(
            args.serverId,
            request,
            subgraph.actor(request, args.viewerId ?? ""),
            "ANY",
          );
          return subgraph.unreadOf(
            request.clients.read,
            args.serverId,
            subgraph.actor(request, args.viewerId ?? ""),
          );
        },
      }),

      schema.query("powerChatPushSettings", {
        description:
          "What the signed-in caller wants to be notified of in a server.",
        args: { serverId: ph.String({ required: true }) },
        type: ph.ref(PowerChatPushSettings, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const user = await subgraph.pushMember(request, args.serverId, "ANY");
          return subgraph.pushSettings(user, args.serverId);
        },
      }),

      schema.mutation("powerChatPushSubscribe", {
        description:
          "Sends the signed-in caller's notifications of a server to this browser. Call it again to renew it. False when the push service has ended this address: the browser needs a new one.",
        args: {
          serverId: ph.String({ required: true }),
          endpoint: ph.String({ required: true }),
          p256dh: ph.String({ required: true }),
          auth: ph.String({ required: true }),
          drivePath: ph.String({
            required: true,
            description: "Where the drive is in this browser's Connect.",
          }),
          hideText: ph.Boolean({
            description: "Leave author and text out of notifications.",
          }),
        },
        type: ph.Boolean({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const user = await subgraph.pushMember(request, args.serverId);
          return saveSubscription(
            await subgraph.pushes(),
            {
              ...parseSubscription(args),
              userId: user,
              serverId: args.serverId,
              hideText: args.hideText ?? false,
            },
            now(),
          );
        },
      }),

      schema.mutation("powerChatMayTell", {
        description:
          "An open page asks before it tells the signed-in caller of a new message, with a notification, a note in the app or a sound. True for the first page of a browser, whose push is left out then; false when the message was read, was told of there already, or shows in a window that the caller uses.",
        args: {
          messageId: ph.String({ required: true }),
          device: ph.String({
            required: true,
            description:
              "This browser's push endpoint, or any text that stands for it without one.",
          }),
          windowId: ph.String({ required: true }),
          inFront: ph.Boolean({
            description:
              "Whether the window is in front of the caller. Otherwise it is no longer taken for in use.",
          }),
        },
        type: ph.Boolean({ required: true }),
        resolve: ({ args, request, subgraph }) =>
          subgraph.mayTell(subgraph.pushUser(request), {
            messageId: args.messageId,
            device: args.device,
            windowId: args.windowId,
            inFront: !!args.inFront,
          }),
      }),

      schema.mutation("powerChatPushTest", {
        description:
          "Sends one of the signed-in caller's own devices a notification, to see whether it arrives there.",
        args: {
          serverId: ph.String({ required: true }),
          endpoint: ph.String({ required: true }),
        },
        type: ph.ref(PowerChatPushTest, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const user = await subgraph.pushMember(request, args.serverId);
          return subgraph.testPush(user, args.serverId, args.endpoint);
        },
      }),

      schema.mutation("powerChatPushUnsubscribe", {
        description:
          "Stops the signed-in caller's notifications in a browser: of one server, or of all.",
        args: {
          endpoint: ph.String({ required: true }),
          serverId: ph.String(),
        },
        type: ph.Boolean({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          await removeSubscription(
            await subgraph.pushes(),
            args.endpoint,
            subgraph.pushUser(request),
            args.serverId ?? undefined,
          );
          return true;
        },
      }),

      schema.mutation("powerChatPushLevel", {
        description:
          "Sets what the signed-in caller is notified of in a server: ALL, MENTIONS or NOTHING.",
        args: {
          serverId: ph.String({ required: true }),
          level: ph.String({ required: true }),
        },
        type: ph.ref(PowerChatPushSettings, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const user = await subgraph.pushMember(request, args.serverId, "ANY");
          if (!LEVELS.includes(args.level as Level)) {
            throw new GraphQLError("The level is ALL, MENTIONS or NOTHING.");
          }
          await setPreference(
            await subgraph.pushes(),
            user,
            args.serverId,
            "",
            { level: args.level as Level },
          );
          return subgraph.pushSettings(user, args.serverId);
        },
      }),

      schema.mutation("powerChatMute", {
        description:
          "Mutes a server, or one of its channels, for the signed-in caller on all their devices.",
        args: {
          serverId: ph.String({ required: true }),
          channelId: ph.String(),
          minutes: ph.Int({
            required: true,
            description: "How long; -1 until it is unmuted, 0 to unmute.",
          }),
        },
        type: ph.ref(PowerChatPushSettings, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const user = await subgraph.pushMember(request, args.serverId, "ANY");
          if (args.channelId) {
            const { visible } = await subgraph.viewOf(
              request.clients.read,
              args.serverId,
              user,
            );
            if (!visible.has(args.channelId)) {
              throw new ForbiddenError("to mute this channel");
            }
          }
          await setPreference(
            await subgraph.pushes(),
            user,
            args.serverId,
            args.channelId ?? "",
            { mutedUntil: muteUntil(args.minutes, Date.now()) },
          );
          return subgraph.pushSettings(user, args.serverId);
        },
      }),

      schema.mutation("powerChatMarkRead", {
        description:
          "Moves the caller's read position in a channel up to `at`, the time of the newest message they have seen (now by default). It never moves back.",
        args: {
          serverId: ph.String({ required: true }),
          channelId: ph.String({ required: true }),
          at: ph.String(),
          viewerId: ph.String({
            description:
              "Who is reading. Ignored when the request carries a signed-in caller.",
          }),
        },
        type: ph.Boolean({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          await subgraph.assertCanUseServer(
            args.serverId,
            request,
            subgraph.actor(request, args.viewerId ?? ""),
            "ANY",
          );
          const viewer = subgraph.actor(request, args.viewerId ?? "");
          if (!viewer) return false;
          await subgraph.assertCanReadChannel(
            request.clients.read,
            args.serverId,
            args.channelId,
            viewer,
          );
          const at =
            args.at &&
            !Number.isNaN(Date.parse(args.at)) &&
            args.at.length <= 32
              ? args.at
              : now();
          await markRead(await subgraph.reads(), {
            serverId: args.serverId,
            channelId: args.channelId,
            userId: viewer,
            at,
          });
          const { serverId, channelId } = args;
          publish({ kind: "READ", serverId, channelId, at, only: viewer });
          return true;
        },
      }),

      schema.query("powerChatPresence", {
        description:
          "Who is online on a server, and who sits in which voice channel.",
        args: {
          serverId: ph.String({ required: true }),
          viewerId: ph.String({
            description:
              "Who is looking. Ignored when the request carries a signed-in caller.",
          }),
        },
        type: ph.list(ph.ref(PowerChatPresenceUser, { required: true }), {
          required: true,
        }),
        resolve: async ({ args, request, subgraph }) => {
          await subgraph.assertCanUseServer(
            args.serverId,
            request,
            subgraph.actor(request, args.viewerId ?? ""),
            "ANY",
          );
          return subgraph.presenceFor(
            request.clients.read,
            args.serverId,
            subgraph.actor(request, args.viewerId ?? ""),
          );
        },
      }),

      schema.mutation("powerChatEnsureServer", {
        description:
          "Every drive is one chat server. Returns the drive's server, creating it the first time, named after the drive, with the caller as its admin. Gives the drive the Power Chat icon unless it has one someone chose.",
        args: {
          driveId: ph.String({ required: true }),
          ownerId: ph.String({ required: true }),
          ownerName: ph.String({ required: true }),
          ownerColor: ph.String(),
        },
        type: ph.String({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const drive = await subgraph.assertCanWrite(args.driveId, request);
          const { read, write } = request.clients;
          const driveId = await read.resolveIdOrSlug(drive.fetchIdentifier);
          const owner = subgraph.actor(request, args.ownerId);
          if (!owner) throw new ForbiddenError("to come as someone else");
          // One lock per drive, so two people opening a new drive at once
          // still get one server.
          return withLock(`drive:${driveId}`, async () => {
            const driveDoc = await read.get(driveId);
            // Every open gives the drive the app's tile, unless someone chose
            // one, and makes sure the archive for its history exists.
            await subgraph.giveIcon(request.clients, driveDoc, driveIconToSet);
            await subgraph
              .archiveDriveId(request.clients)
              .catch((error: Error) => {
                // Without its archive, chat can store nothing: say so now
                // rather than on the first message.
                if (error instanceof ArchiveDeletedError) throw error;
                console.warn(
                  `[power-chat] couldn't set up the archive drive: ${error.message}`,
                );
                throw new GraphQLError(
                  `Power Chat couldn't set up its archive drive (${ARCHIVE_DRIVE_SLUG}): ${error.message}`,
                  { extensions: { code: "ARCHIVE_UNAVAILABLE" } },
                );
              });
            const existing = await read.find({
              parentId: driveId,
              type: "powerchat/chat-server",
            });
            const first = existing.results
              .slice()
              .sort((a, b) =>
                a.header.createdAtUtcIso.localeCompare(
                  b.header.createdAtUtcIso,
                ),
              )[0];
            if (first) return first.header.id;

            const driveState = driveDoc.state as { global?: { name?: string } };
            const name =
              driveDoc.header.name || driveState.global?.name || "Chat";
            const document = await read.newDocument("powerchat/chat-server", {
              name,
            });
            const added = await write.drives.addFile(
              drive.fetchIdentifier,
              document,
            );
            await added.readable;
            const setup = await write.execute(
              added.documentId,
              "main",
              serverTemplate(name, {
                id: owner,
                name: await subgraph
                  .nameToJoin(request, owner, args.ownerName)
                  .then((pick) => pick({ members: [] })),
                color: args.ownerColor,
              }),
            );
            await setup.readable;
            return added.documentId;
          });
        },
      }),

      schema.mutation("powerChatJoin", {
        description: "Adds the caller to a server's members.",
        args: {
          serverId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          userName: ph.String({ required: true }),
          avatarColor: ph.String(),
          update: ph.Boolean({
            description:
              "Whether to change the name and color of a caller who is a member already. A device that only opens the chat says false.",
          }),
        },
        type: ph.Boolean({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          await subgraph.assertCanUseServer(
            args.serverId,
            request,
            subgraph.actor(request, args.userId),
          );
          const { read, write } = request.clients;
          const actor = subgraph.actor(request, args.userId);
          if (!actor) throw new ForbiddenError("to join as someone else");
          // Open apps ask this often, only to learn that nothing changed.
          if (args.update === false) {
            const { state } = await subgraph.loadServer(read, args.serverId);
            if (isMember(state, actor)) return true;
          }
          const nameToJoin = await subgraph.nameToJoin(
            request,
            actor,
            args.userName,
            args.serverId,
          );
          await withLock(`server:${args.serverId}`, async () => {
            // They may have been banned while waiting.
            await subgraph.assertCanUseServer(args.serverId, request, actor);
            const { state, version } = await subgraph.loadServer(
              read,
              args.serverId,
            );
            const known = state.members.find((m) => m.id === actor);
            if (known && !args.update) {
              // Nothing to do; a member's profile is the same on all devices.
              if (
                args.update === false ||
                (known.name === args.userName &&
                  (known.avatarColor ?? null) === (args.avatarColor ?? null))
              ) {
                return;
              }
              // Before 1.4.2, each open device wrote its own over the others'.
              throw new GraphQLError(
                "Power Chat was updated. Reload this page to go on.",
                { extensions: { code: "RELOAD_REQUIRED" } },
              );
            }
            if (known && subgraph.vouched(request)) {
              const profile = (await subgraph.book.known([actor])).get(actor);
              if (profile?.name) throw nameFromRenown();
            }
            if (
              known?.name === args.userName &&
              (known.avatarColor ?? null) === (args.avatarColor ?? null)
            ) {
              return;
            }
            const name = known ? args.userName : nameToJoin(state);
            // Said before writing, with who holds the name; the model refuses
            // it too, should two people take it at once.
            const refusal = nameRefusal(state, actor, name.trim());
            if (refusal) {
              throw new GraphQLError(refusal, {
                extensions: { code: "NAME_TAKEN" },
              });
            }
            await subgraph.upgradeServer(write, args.serverId, version);
            const action = isMember(state, actor)
              ? ChatServer.actions.updateMember({
                  id: actor,
                  name,
                  avatarColor: args.avatarColor ?? undefined,
                })
              : ChatServer.actions.addMember({
                  id: actor,
                  name,
                  avatarColor: args.avatarColor ?? null,
                  joinedAt: now(),
                });
            const handle = await write.execute(args.serverId, "main", [action]);
            const { job } = await handle.readable;
            const outcome = outcomesOf(job)[0];
            if (outcome && outcome.kind !== "applied") throw rejection(outcome);
            if (!known) await subgraph.welcomed(actor);
            if (known && known.name !== name && subgraph.vouched(request)) {
              await rememberName(
                await subgraph.profiles(),
                args.serverId,
                actor,
                known.name,
                Date.now(),
              );
            }
            serverUpdated(args.serverId);
          });
          await subgraph.renameInConversations(
            request.clients,
            args.serverId,
            actor,
          );
          return true;
        },
      }),

      schema.mutation("powerChatChooseName", {
        description:
          "Has the signed-in caller go by another of the names Renown has for them, in every chat of this Switchboard.",
        args: {
          serverId: ph.String({ required: true }),
          kind: ph.ref(PowerChatNameKind, { required: true }),
        },
        type: ph.Boolean({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          await subgraph.assertCanUseServer(args.serverId, request);
          const address = request.user?.address;
          if (!address || !subgraph.vouched(request)) {
            throw new GraphQLError("Sign in with Renown to choose a name.", {
              extensions: { code: "SIGN_IN" },
            });
          }
          if (!(await subgraph.book.choose(address.toLowerCase(), args.kind))) {
            throw new GraphQLError("Renown has no such name for you now.", {
              extensions: { code: "NO_SUCH_NAME" },
            });
          }
          // The person's other chats follow the next time someone is there.
          await subgraph.takeRenownNames(args.serverId, request.clients);
          return true;
        },
      }),

      schema.mutation("powerChatManage", {
        description:
          "Applies Chat Server actions (channels, roles, profile) after checking the caller's permissions. `actions` is a JSON list of { type, input }.",
        args: {
          serverId: ph.String({ required: true }),
          actorId: ph.String({ required: true }),
          actions: ph.String({ required: true }),
        },
        type: ph.Boolean({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          await subgraph.assertCanUseServer(
            args.serverId,
            request,
            subgraph.actor(request, args.actorId),
          );
          const actor = subgraph.actor(request, args.actorId);
          const state = await subgraph.requireMember(
            request.clients.read,
            args.serverId,
            actor,
          );
          const parsed = parseManageActions(args.actions);
          subgraph.assertVouchedFor(request, state);
          const restyled = parsed
            .filter(({ type }) => type === "UPDATE_MEMBER")
            .map(({ input }) => String(input.id));
          if (restyled.length > 0 && subgraph.checksIdentity()) {
            const known = await subgraph.book.known(restyled);
            if ([...known.values()].some((p) => p.name)) throw nameFromRenown();
          }
          await subgraph.applyManage(
            request.clients,
            args.serverId,
            actor,
            parsed,
          );
          return true;
        },
      }),

      schema.query("powerChatModeration", {
        description:
          "Who is banned from a server, and whether it lets guests in. For who may manage the server.",
        args: {
          serverId: ph.String({ required: true }),
          actorId: ph.String({ required: true }),
        },
        type: ph.ref(PowerChatModeration, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const { actor } = await subgraph.moderator(
            request,
            args.serverId,
            args.actorId,
          );
          const db = await subgraph.moderation();
          const bans = await bansOf(db, args.serverId);
          const { read } = request.clients;
          const onDrive = await Promise.all(
            bans.map((ban) =>
              subgraph.onDrive(read, args.serverId, actor, ban.userId),
            ),
          );
          const otherWays = await Promise.all(
            bans.map(async (ban, i) => {
              const target = onDrive[i]?.target;
              // Where the drive itself lets them in, that is what is said.
              return target && !target.open && effectOn(target) === "NONE"
                ? subgraph.anotherWayIn(args.serverId, ban.userId)
                : false;
            }),
          );
          return {
            bans: bans.map((ban, i) => {
              const still = onDrive[i] && effectOn(onDrive[i].target);
              return {
                ...ban,
                // What a ban from before 1.17.0 left them, or someone gave
                // them since.
                driveAccess:
                  still === "TAKEN" ? onDrive[i]?.target.level : null,
                driveStays:
                  still === "STAYS_OWNER" || still === "STAYS_SWITCHBOARD"
                    ? still
                    : null,
                otherWay: otherWays[i],
                givesBack: ban.driveLevel,
              };
            }),
            guests: await guestsAllowed(db, args.serverId),
            checksIdentity: subgraph.checksIdentity(),
          };
        },
      }),

      schema.query("powerChatBanEffect", {
        description:
          "What banning someone would do, before it is done: what becomes of their access to the chat's drive, what stays open to them, and why the caller can't ban them. For who may manage the server.",
        args: {
          serverId: ph.String({ required: true }),
          actorId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
        },
        type: ph.ref(PowerChatBanEffect, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const { actor, state } = await subgraph.moderator(
            request,
            args.serverId,
            args.actorId,
          );
          return subgraph.banEffect(
            request.clients.read,
            args.serverId,
            actor,
            RENOWN_ADDRESS.test(args.userId)
              ? args.userId.toLowerCase()
              : args.userId,
            state,
          );
        },
      }),

      schema.mutation("powerChatBan", {
        description:
          "Keeps a person out of a server for good: removes them from its members, takes their access to its drive away, and closes Power Chat to them as far as this chat was their way in. Refused for whoever administers the drive more than the caller.",
        args: {
          serverId: ph.String({ required: true }),
          actorId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          reason: ph.String(),
          keepGuestsOut: ph.Boolean({
            description:
              "Whether to keep guests out of the server from now on as well, so that nobody comes back as one.",
          }),
        },
        type: ph.Boolean({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const { actor, state } = await subgraph.moderator(
            request,
            args.serverId,
            args.actorId,
          );
          // Both or neither: asked before anyone is banned.
          if (args.keepGuestsOut) {
            subgraph.assertMayCloseToGuests(request, state);
          }
          const userId = RENOWN_ADDRESS.test(args.userId)
            ? args.userId.toLowerCase()
            : args.userId.slice(0, 255);
          await subgraph.ban(
            request.clients,
            args.serverId,
            actor,
            userId,
            args.reason ?? "",
          );
          if (args.keepGuestsOut) {
            await subgraph.setGuests(args.serverId, false);
          }
          return true;
        },
      }),

      schema.mutation("powerChatCloseDrive", {
        description:
          "Takes away the access to the chat's drive that a banned person still has, as after a ban from before 1.17.0. Lifting the ban gives it back.",
        args: {
          serverId: ph.String({ required: true }),
          actorId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
        },
        type: ph.Boolean({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const { actor } = await subgraph.moderator(
            request,
            args.serverId,
            args.actorId,
          );
          await subgraph.closeDrive(
            request.clients,
            args.serverId,
            actor,
            args.userId,
          );
          return true;
        },
      }),

      schema.mutation("powerChatUnban", {
        description:
          "Lets a banned person in again, and gives back what the ban took: their access to the drive, their roles and their place in private channels.",
        args: {
          serverId: ph.String({ required: true }),
          actorId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
        },
        type: ph.Boolean({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const { actor } = await subgraph.moderator(
            request,
            args.serverId,
            args.actorId,
          );
          // Their open window tries the door again.
          await subgraph.unban(
            request.clients,
            args.serverId,
            actor,
            args.userId,
          );
          return true;
        },
      }),

      schema.mutation("powerChatAllowGuests", {
        description:
          "Lets people in who aren't signed in with Renown, or keeps them out.",
        args: {
          serverId: ph.String({ required: true }),
          actorId: ph.String({ required: true }),
          allowed: ph.Boolean({ required: true }),
        },
        type: ph.Boolean({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const { state } = await subgraph.moderator(
            request,
            args.serverId,
            args.actorId,
          );
          if (!args.allowed) subgraph.assertMayCloseToGuests(request, state);
          await subgraph.setGuests(args.serverId, args.allowed);
          return true;
        },
      }),

      schema.mutation("powerChatPost", {
        description:
          "Posts a message. It becomes an operation in the channel's open bucket; a full bucket is sealed and the next one opened.",
        args: {
          serverId: ph.String({ required: true }),
          channelId: ph.String({ required: true }),
          content: ph.String({ required: true }),
          authorId: ph.String({ required: true }),
          authorName: ph.String({ required: true }),
          authorColor: ph.String(),
          replyToId: ph.String(),
          id: ph.String(),
          attachments: ph.String({
            description:
              "Files to send, as JSON: [{ id, ref, fileName, mimeType, sizeBytes, width?, height? }]. Upload each file's bytes first.",
          }),
        },
        type: ph.ref(PowerChatMessage, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          await subgraph.assertCanUseServer(
            args.serverId,
            request,
            subgraph.actor(request, args.authorId),
            "ANY",
          );
          const clients = request.clients;
          const actor = subgraph.actor(request, args.authorId);
          const { state, conversation } = await subgraph.loadServer(
            clients.read,
            args.serverId,
          );
          if (!isMember(state, actor)) {
            throw new ForbiddenError("to post on a server you haven't joined");
          }
          if (!canPostIn(state, actor, args.channelId)) {
            throw new ForbiddenError("to post in this channel");
          }
          await subgraph.assertNotBlocked(conversation, actor);
          const channel = state.channels.find((c) => c.id === args.channelId);
          const member = state.members.find((m) => m.id === actor);
          if (args.id !== null && args.id !== undefined) {
            if (!/^[\w-]{8,64}$/.test(args.id)) {
              throw new GraphQLError(
                "A message id has 8 to 64 letters, digits, - or _.",
              );
            }
            if (isCallNote(args.id)) {
              throw new GraphQLError("Only a call can have such an id.");
            }
            if (isBotMessageId(args.id)) {
              throw new GraphQLError("Only a bot can write with such an id.");
            }
            const known = await subgraph.findMessage(args.id);
            // Sent again because the answer got lost: it arrived before.
            if (
              known &&
              known.authorId === actor &&
              known.serverId === args.serverId &&
              known.channelId === args.channelId
            ) {
              return known;
            }
            if (known) throw new GraphQLError("A message with this id exists.");
          }
          const reply = args.replyToId
            ? await subgraph.findMessageIn(args.serverId, args.replyToId)
            : undefined;
          // A reply quotes its message, so it stays in that message's
          // channel: a private channel's text never shows up elsewhere.
          if (reply && reply.channelId !== args.channelId) {
            throw new GraphQLError(
              "You can only reply to a message in the same channel.",
              { extensions: { code: "REPLY_IN_OTHER_CHANNEL" } },
            );
          }
          let files: ReturnType<typeof parseAttachments>;
          try {
            files = parseAttachments(args.attachments);
          } catch (error) {
            if (error instanceof AttachmentInputError) {
              throw new GraphQLError(error.message, {
                extensions: { code: "INVALID_ATTACHMENT" },
              });
            }
            throw error;
          }
          const id = args.id ?? generateId();
          const createdAt = now();
          const shown = member
            ? null
            : await subgraph.shownAs(request, args.serverId, actor, {
                name: args.authorName,
              });
          const authorName = member?.name ?? shown?.name ?? args.authorName;
          const authorColor = member?.avatarColor ?? args.authorColor ?? null;
          const { message, posted } = await subgraph.storeMessage(
            clients,
            {
              id,
              serverId: args.serverId,
              channelId: args.channelId,
              channelName: channel?.name ?? "channel",
              authorId: actor,
              authorName,
              authorColor,
              content: args.content,
              createdAt,
              reply,
              files,
              // One with an id of the app's own may have been sent twice.
              mayBeThere: !!args.id,
            },
            conversation,
          );
          if (posted) {
            subgraph.notifyOf(message, state);
            subgraph.bots.heard(message, state, conversation);
            subgraph.outgoing.heard(
              message,
              conversation !== null,
              subgraph.vouched(request),
            );
          }
          return message;
        },
      }),

      schema.mutation("powerChatEdit", {
        args: {
          serverId: ph.String({ required: true }),
          messageId: ph.String({ required: true }),
          content: ph.String({ required: true }),
          actorId: ph.String({ required: true }),
        },
        type: ph.ref(PowerChatMessage, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const read = once(request.clients.read);
          await subgraph.assertCanUseServer(
            args.serverId,
            request,
            subgraph.actor(request, args.actorId),
            "ANY",
          );
          const actor = subgraph.actor(request, args.actorId);
          await subgraph.requireMember(read, args.serverId, actor);
          const { conversation } = await subgraph.loadServer(
            read,
            args.serverId,
          );
          await subgraph.assertNotBlocked(conversation, actor);
          const message = await subgraph.findMessageIn(
            args.serverId,
            args.messageId,
          );
          if (message.authorId !== actor) {
            throw new ForbiddenError("to edit someone else's message");
          }
          if (isCallNote(message.id)) {
            throw new ForbiddenError("to edit what became of a call");
          }
          await subgraph.assertCanReadChannel(
            read,
            args.serverId,
            message.channelId,
            actor,
          );
          return subgraph.applyToMessage(
            request.clients,
            message,
            MessageBucket.actions.editMessage({
              id: message.id,
              content: args.content,
              editedAt: now(),
            }),
            "MESSAGE_UPDATED",
          );
        },
      }),

      schema.mutation("powerChatDelete", {
        args: {
          serverId: ph.String({ required: true }),
          messageId: ph.String({ required: true }),
          actorId: ph.String({ required: true }),
        },
        type: ph.ref(PowerChatMessage, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          await subgraph.assertCanUseServer(
            args.serverId,
            request,
            subgraph.actor(request, args.actorId),
            "ANY",
          );
          const actor = subgraph.actor(request, args.actorId);
          const state = await subgraph.requireMember(
            request.clients.read,
            args.serverId,
            actor,
          );
          const message = await subgraph.findMessageIn(
            args.serverId,
            args.messageId,
          );
          const level = channelLevel(
            state,
            actor,
            state.channels.find((c) => c.id === message.channelId),
          );
          const moderates =
            can(state, actor, "MANAGE_MESSAGES") || level === "ADMIN";
          if (
            message.authorId === actor
              ? !atLeast(level, "READ") && !moderates
              : !moderates
          ) {
            throw new ForbiddenError("to delete this message");
          }
          const deleted = await subgraph.applyToMessage(
            request.clients,
            message,
            MessageBucket.actions.deleteMessage({
              id: message.id,
              deletedAt: now(),
            }),
            "MESSAGE_DELETED",
          );
          await subgraph.forgetPreviewsOf(message.id);
          // Its pin is left out from now on; the row is only tidied up.
          await subgraph.pins.remove(message.id).catch(() => undefined);
          await subgraph.bots
            .messageGone(message.id)
            .catch((error: Error) =>
              console.warn(
                `[power-chat] couldn't end a task: ${error.message}`,
              ),
            );
          return deleted;
        },
      }),

      schema.mutation("powerChatReact", {
        args: {
          serverId: ph.String({ required: true }),
          messageId: ph.String({ required: true }),
          emoji: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          add: ph.Boolean({ required: true }),
        },
        type: ph.ref(PowerChatMessage, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const read = once(request.clients.read);
          await subgraph.assertCanUseServer(
            args.serverId,
            request,
            subgraph.actor(request, args.userId),
            "ANY",
          );
          const actor = subgraph.actor(request, args.userId);
          await subgraph.requireMember(
            read,
            args.serverId,
            actor,
            "ADD_REACTIONS",
          );
          const { conversation } = await subgraph.loadServer(
            read,
            args.serverId,
          );
          await subgraph.assertNotBlocked(conversation, actor);
          const message = await subgraph.findMessageIn(
            args.serverId,
            args.messageId,
          );
          await subgraph.assertCanReadChannel(
            read,
            args.serverId,
            message.channelId,
            actor,
          );
          if (args.add && !isEmoji(args.emoji)) {
            throw new GraphQLError("A reaction is one emoji.", {
              extensions: { code: "NOT_AN_EMOJI" },
            });
          }
          const input = {
            messageId: message.id,
            emoji: args.emoji,
            userId: actor,
          };
          return subgraph.applyToMessage(
            request.clients,
            message,
            args.add
              ? MessageBucket.actions.addReaction(input)
              : MessageBucket.actions.removeReaction(input),
            "MESSAGE_UPDATED",
          );
        },
      }),

      schema.mutation("powerChatTyping", {
        description:
          "Tells the channel the caller is typing. Nothing is stored.",
        args: {
          serverId: ph.String({ required: true }),
          channelId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          userName: ph.String({ required: true }),
        },
        type: ph.Boolean({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const read = once(request.clients.read);
          await subgraph.assertCanUseServer(
            args.serverId,
            request,
            subgraph.actor(request, args.userId),
            "ANY",
          );
          const { state, conversation } = await subgraph.loadServer(
            read,
            args.serverId,
          );
          if (
            !canPostIn(
              state,
              subgraph.actor(request, args.userId),
              args.channelId,
            )
          ) {
            return false;
          }
          const blocked = await subgraph
            .assertNotBlocked(
              conversation,
              subgraph.actor(request, args.userId),
            )
            .then(
              () => false,
              () => true,
            );
          if (blocked) return false;
          const shown = await subgraph.shownAs(
            request,
            args.serverId,
            subgraph.actor(request, args.userId),
            { name: args.userName },
            read,
          );
          publish({
            kind: "TYPING",
            serverId: args.serverId,
            channelId: args.channelId,
            user: {
              userId: subgraph.actor(request, args.userId),
              userName: shown.name,
              avatarColor: null,
              voiceChannelId: null,
              muted: false,
              lastSeen: now(),
            },
            at: now(),
          });
          return true;
        },
      }),

      schema.mutation("powerChatHeartbeat", {
        description:
          "Keeps the caller online and in a voice channel. Nothing is stored; presence expires after 75 seconds.",
        args: {
          serverId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          userName: ph.String({ required: true }),
          avatarColor: ph.String(),
          voiceChannelId: ph.String(),
          muted: ph.Boolean(),
          hand: ph.Boolean({
            description: "Whether the caller's hand is up in the voice room.",
          }),
          leaving: ph.Boolean(),
          windowId: ph.String({
            description: "Tells the caller's open windows apart.",
          }),
          active: ph.Boolean({
            description:
              "Whether the caller is using this window now. While one is, their devices get no push notifications.",
          }),
          chimes: ph.String({
            description:
              "Sent while this window makes its own sounds: this browser's push endpoint, which gets no notification of a call that rings here, or any other text without one.",
          }),
        },
        type: ph.list(ph.ref(PowerChatPresenceUser, { required: true }), {
          required: true,
        }),
        resolve: async ({ args, request, subgraph }) => {
          const read = once(request.clients.read);
          // Checks take their time: a report overtaken by a later one of the
          // same window, such as that it left, no longer counts.
          const windowId = args.windowId?.slice(0, 64) ?? "";
          const latest = online().arrived(windowId);
          await subgraph.assertCanUseServer(
            args.serverId,
            request,
            subgraph.actor(request, args.userId),
            "ANY",
          );
          const people = online();
          const userId = subgraph.actor(request, args.userId);
          if (
            latest() &&
            args.windowId &&
            args.windowId.length <= 64 &&
            userId
          ) {
            const active = !!args.active && !args.leaving;
            // In this server's chat, and so with their conversations in view.
            for (const place of [args.serverId, ""]) {
              activeWindows().note(
                placeKey(userId, place),
                args.windowId,
                active,
                Date.now(),
              );
              openWindows().note(
                placeKey(userId, place),
                args.windowId,
                !args.leaving,
                Date.now(),
              );
            }
            if (active) {
              const { serverId } = args;
              publish({ kind: "IN_USE", serverId, at: now(), only: userId });
            }
            // Sound turned off, or the window is going: forget it first.
            chimingDevices().end(args.windowId);
            if (args.chimes && args.chimes.length <= 1024 && !args.leaving) {
              // For this server's channels, and for conversations.
              for (const place of [args.serverId, ""]) {
                chimingDevices().note(
                  deviceKey(userId, place, args.chimes),
                  args.windowId,
                  true,
                  Date.now(),
                );
              }
            }
          }
          // Nobody shows up in a voice room they may not enter.
          const inVoice =
            args.voiceChannelId && !args.leaving
              ? await subgraph.mayShowInVoice(
                  request,
                  args.serverId,
                  args.voiceChannelId,
                  userId,
                )
              : false;
          const shown = args.leaving
            ? null
            : await subgraph.shownAs(
                request,
                args.serverId,
                userId,
                {
                  name: args.userName,
                  color: args.avatarColor,
                },
                read,
              );
          const before = people.of(args.serverId, userId, Date.now());
          if (!latest()) {
            return subgraph.presenceFor(read, args.serverId, userId);
          }
          if (args.leaving) {
            people.leave(args.serverId, userId, windowId);
          } else {
            const beat = {
              userId,
              userName: shown?.name ?? args.userName,
              avatarColor: shown?.color ?? null,
              voiceChannelId: inVoice ? (args.voiceChannelId ?? null) : null,
              muted: args.muted ?? false,
              hand: args.hand ?? false,
              windowId,
            };
            people.beat(args.serverId, beat, Date.now());
          }
          const inCall =
            inVoice && args.voiceChannelId === callChannelOf(args.serverId);
          if (inCall || args.leaving) {
            subgraph.calls.reported(
              args.serverId,
              userId,
              windowId,
              inCall
                ? (await subgraph.glance(args.serverId)).conversation?.kind ===
                    "DIRECT"
                : undefined,
            );
          }
          const after = people.of(args.serverId, userId, Date.now());
          const list = () => subgraph.presenceFor(read, args.serverId, userId);
          if (!before && !after) return list();
          if (
            !before ||
            !after ||
            before.voiceChannelId !== after.voiceChannelId ||
            before.muted !== after.muted ||
            before.handSince !== after.handSince ||
            before.userName !== after.userName
          ) {
            publish({
              kind: "PRESENCE",
              serverId: args.serverId,
              user: after ?? { ...before, voiceChannelId: null, lastSeen: "" },
              at: now(),
            });
          }
          return list();
        },
      }),

      schema.mutation("powerChatCallReact", {
        description:
          "Shows an emoji to everyone in the voice room the caller is in. Nothing is stored. False when the caller isn't in that room, or reacts too fast.",
        args: {
          serverId: ph.String({ required: true }),
          channelId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          emoji: ph.String({ required: true }),
        },
        type: ph.Boolean({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          await subgraph.assertCanUseServer(
            args.serverId,
            request,
            subgraph.actor(request, args.userId),
            "ANY",
          );
          if (!isEmoji(args.emoji)) return false;
          const userId = subgraph.voiceUser(request, args.userId);
          // Only who may be there shows up there; see the heartbeat.
          const person = online().of(args.serverId, userId, Date.now());
          if (person?.voiceChannelId !== args.channelId) return false;
          const pace = (cache().callReactions ??= new Pace(10, 3000));
          if (!pace.allows(userId, Date.now())) return false;
          publish({
            kind: "CALL_REACTION",
            serverId: args.serverId,
            channelId: args.channelId,
            user: person,
            emoji: args.emoji,
            at: now(),
          });
          return true;
        },
      }),

      schema.query("powerChatRecordings", {
        description:
          "The recorded calls of a voice channel, the one that runs among them, for whoever can see the channel.",
        args: {
          serverId: ph.String({ required: true }),
          channelId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
        },
        type: ph.ref(PowerChatRecordings, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          await subgraph.assertCanUseServer(
            args.serverId,
            request,
            subgraph.actor(request, args.userId),
          );
          return subgraph.listRecordings(
            request.clients.read,
            args.serverId,
            args.channelId,
            subgraph.actor(request, args.userId),
          );
        },
      }),

      schema.query("powerChatMeeting", {
        description: "What was said in a recorded call, in order.",
        args: {
          serverId: ph.String({ required: true }),
          recordingId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
        },
        type: ph.list(ph.ref(PowerChatMeetingLine, { required: true }), {
          required: true,
        }),
        resolve: async ({ args, request, subgraph }) => {
          await subgraph.assertCanUseServer(
            args.serverId,
            request,
            subgraph.actor(request, args.userId),
          );
          const read = request.clients.read;
          const { row } = await subgraph.recordingFor(
            read,
            args.serverId,
            args.recordingId,
            subgraph.actor(request, args.userId),
          );
          if (row.state !== "READY" && row.state !== "INCOMPLETE") return [];
          const db = await subgraph.recordings();
          const [lines, people, nameNow] = await Promise.all([
            linesOf(db, row.id),
            answersOf(db, row.id),
            subgraph.namesNow(row.server_id),
          ]);
          return lines.map((line) => ({
            ...line,
            speakerName: nameNow(
              line.speakerId,
              people.get(line.speakerId)?.name ?? line.speakerId,
            ),
          }));
        },
      }),

      schema.mutation("powerChatStartRecording", {
        description:
          "Starts recording the call the caller is in, for whoever manages the channel. Nobody is recorded until they agree. Gives the recording that runs when there is one.",
        args: {
          serverId: ph.String({ required: true }),
          channelId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          windowId: ph.String({
            required: true,
            description: "The window the caller's call runs in.",
          }),
        },
        type: ph.ref(PowerChatRecording, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          await subgraph.assertCanUseServer(
            args.serverId,
            request,
            subgraph.actor(request, args.userId),
          );
          return subgraph.record(
            request.clients,
            args.serverId,
            args.channelId,
            subgraph.voiceUser(request, args.userId),
            args.windowId,
          );
        },
      }),

      schema.mutation("powerChatAgreeToRecording", {
        description:
          "Says whether the caller agrees to be recorded. A no counts at any time, also after the meeting and without access to the room: their sound and their words are deleted. False when they agree to a recording that has ended.",
        args: {
          serverId: ph.String({ required: true }),
          recordingId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          windowId: ph.String({
            required: true,
            description: "The window the caller's call runs in.",
          }),
          agreed: ph.Boolean({ required: true }),
        },
        type: ph.Boolean({ required: true }),
        resolve: ({ args, request, subgraph }) =>
          subgraph.answerRecording(request, args),
      }),

      schema.mutation("powerChatStopRecording", {
        description:
          "Ends a recording and has it transcribed. For who started it and who manages the channel.",
        args: {
          serverId: ph.String({ required: true }),
          recordingId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
        },
        type: ph.Boolean({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const row = await subgraph.ownRecording(request, args);
          const db = await subgraph.recordings();
          await stopRecording(db, row.id, Date.now());
          subgraph.recordingChanged(row);
          subgraph.tendRecordings();
          return true;
        },
      }),

      schema.mutation("powerChatDeleteRecording", {
        description:
          "Deletes a recording for good, its sound and its text. For who started it and who manages the channel.",
        args: {
          serverId: ph.String({ required: true }),
          recordingId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
        },
        type: ph.Boolean({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const row = await subgraph.ownRecording(request, args);
          const db = await subgraph.recordings();
          await deleteRecording(db, row.id);
          subgraph.recordingChanged(row);
          subgraph.tendRecordings();
          return true;
        },
      }),

      schema.mutation("powerChatRetryRecording", {
        description:
          "Tries to get the missing text of a recording again. False when there is nothing to try.",
        args: {
          serverId: ph.String({ required: true }),
          recordingId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
        },
        type: ph.Boolean({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const row = await subgraph.ownRecording(request, args);
          const db = await subgraph.recordings();
          if (!(await tryAgain(db, row.id, Date.now()))) return false;
          subgraph.recordingChanged(row);
          subgraph.tendRecordings();
          return true;
        },
      }),

      schema.query("powerChatMeetingVault", {
        description:
          "The knowledge vault this server's recorded meetings go to, and those the caller could choose. For who manages the server.",
        args: {
          serverId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
        },
        type: ph.ref(PowerChatMeetingVault, { required: true }),
        resolve: ({ args, request, subgraph }) =>
          subgraph.meetingVault(request, args.serverId, args.userId),
      }),

      schema.mutation("powerChatSetMeetingVault", {
        description:
          "Chooses the knowledge vault this server's meetings go to from now on, or none. For who manages both the server and that drive. Meetings recorded before stay where they are.",
        args: {
          serverId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          driveId: ph.String({ description: "None turns it off." }),
          workflowId: ph.String({
            description: "The caller's workflow that brings them there.",
          }),
        },
        type: ph.ref(PowerChatMeetingVault, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          await subgraph.chooseVault(
            request,
            args.serverId,
            args.userId,
            args.driveId ?? null,
            args.workflowId ?? null,
          );
          return subgraph.meetingVault(request, args.serverId, args.userId);
        },
      }),

      schema.mutation("powerChatSendMeeting", {
        description:
          "Has a meeting brought to the knowledge vault that doesn't go there by itself: from a private room, or with a part missing. For who started it and who manages the channel. Refused when its people weren't told of the vault.",
        args: {
          serverId: ph.String({ required: true }),
          recordingId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
        },
        type: ph.Boolean({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          await subgraph.sendMeeting(request, args);
          return true;
        },
      }),

      schema.query("powerChatMeetingsForVault", {
        description:
          "For the workflow that brings meetings to a knowledge vault: which ones to bring now, for the caller who chose the vault. One that doesn't arrive is given out again after a while.",
        args: { userId: ph.String({ required: true }) },
        type: ph.list(ph.ref(PowerChatMeetingForVault, { required: true }), {
          required: true,
        }),
        resolve: ({ args, request, subgraph }) =>
          subgraph.meetingsForVault(request, args.userId),
      }),

      schema.query("powerChatMeetingForVault", {
        description:
          "For the same workflow: a meeting as the vault gets it. Null when it no longer goes there.",
        args: {
          recordingId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
        },
        type: ph.ref(PowerChatMeetingText),
        resolve: ({ args, request, subgraph }) =>
          subgraph.meetingForVault(request, args.recordingId, args.userId),
      }),

      schema.mutation("powerChatJoinVoice", {
        description:
          "Lets the caller into a voice channel: where to connect, and a pass for its room that is good for five minutes. Ends a call they are in elsewhere. Needs LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET on Switchboard.",
        args: {
          serverId: ph.String({ required: true }),
          channelId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          userName: ph.String({ required: true }),
          windowId: ph.String({
            required: true,
            description: "The caller's window, which the call runs in.",
          }),
          rejoin: ph.Boolean({
            description:
              "Whether the window lost this call and comes back by itself. Refused when the caller has joined elsewhere since.",
          }),
        },
        type: ph.ref(PowerChatVoicePass, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          await subgraph.assertCanUseServer(
            args.serverId,
            request,
            subgraph.actor(request, args.userId),
            "ANY",
          );
          const id = subgraph.voiceUser(request, args.userId);
          const shown = await subgraph.shownAs(request, args.serverId, id, {
            name: args.userName,
          });
          return subgraph.joinVoice(
            request.clients.read,
            args.serverId,
            args.channelId,
            {
              id,
              name: shown.name.slice(0, 100),
              windowId: args.windowId.slice(0, 64),
              rejoin: args.rejoin ?? false,
            },
          );
        },
      }),

      schema.mutation("powerChatSeed", {
        description:
          "Writes `count` messages of synthetic history into sealed buckets, older than anything in each channel. For the scale demo.",
        args: {
          serverId: ph.String({ required: true }),
          count: ph.Int({ required: true }),
          actorId: ph.String({ required: true }),
        },
        type: ph.ref(PowerChatSeedResult, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          await subgraph.assertCanUseServer(
            args.serverId,
            request,
            subgraph.actor(request, args.actorId),
          );
          const start = performance.now();
          const clients = request.clients;
          const actor = subgraph.actor(request, args.actorId);
          const { state } = await subgraph.loadServer(
            clients.read,
            args.serverId,
          );
          if (!can(state, actor, "MANAGE_SERVER")) {
            throw new ForbiddenError("to seed history without MANAGE_SERVER");
          }
          await subgraph.ensureCast(clients, args.serverId, state);
          const channels = state.channels.filter((c) => c.kind !== "VOICE");
          if (channels.length === 0) {
            return { written: 0, buckets: 0, tookMs: ms(start) };
          }
          const total = Math.min(Math.max(args.count, 0), MAX_SEED_PER_CALL);
          // Seed the template's channels only, so channels people add stay
          // theirs; a server without them gets every text channel seeded.
          const known = channels.map((c) => SEED_WEIGHTS[c.name] ?? 0);
          const weights = known.some((w) => w > 0)
            ? known
            : channels.map(() => 1);
          const weightSum = weights.reduce((a, b) => a + b, 0);
          const plan = channels.map((channel, i) => ({
            channel,
            count: Math.floor((total * weights[i]) / weightSum),
          }));
          // Rounding leftovers go to the busiest channel, never to one
          // that gets no history.
          const leftover = total - plan.reduce((sum, p) => sum + p.count, 0);
          const busiest = weights.indexOf(Math.max(...weights));
          plan[busiest].count += leftover;
          let buckets = 0;
          const jobs: Array<() => Promise<void>> = [];
          for (const { channel, count } of plan) {
            if (count <= 0) continue;
            const floor = await subgraph.channelFloor(channel.id);
            const messages = generateMessages(
              channel.name,
              count,
              floor.minMs - 60_000,
              generateId,
            );
            const chunks: (typeof messages)[] = [];
            for (let end = messages.length; end > 0; end -= BUCKET_CAPACITY) {
              chunks.push(
                messages.slice(Math.max(0, end - BUCKET_CAPACITY), end),
              );
            }
            let sequence = floor.minSequence;
            for (const chunk of chunks) {
              sequence -= 1;
              const seq = sequence;
              buckets += 1;
              jobs.push(() =>
                subgraph.writeSealedBucket(
                  clients,
                  args.serverId,
                  channel,
                  seq,
                  chunk,
                ),
              );
            }
            cache().floors.set(channel.id, {
              minMs: Date.parse(messages[0].createdAt),
              minSequence: sequence,
            });
          }
          await runPool(jobs, 2);
          return { written: total, buckets, tookMs: ms(start) };
        },
      }),

      schema.query("powerChatConversationsCatchingUp", {
        description:
          "Whether conversations or messages in them are stored and not listed yet, as after an update of the Switchboard. Nothing is lost.",
        args: {
          viewerId: ph.String({ required: true }),
        },
        type: ph.Boolean({ required: true }),
        resolve: ({ args, request, subgraph }) =>
          subgraph.catchingUp.inConversationsOf(
            subgraph.correspondent(request, args.viewerId),
          ),
      }),

      schema.query("powerChatConversations", {
        description:
          "The caller's direct conversations and groups, the latest first. Their messages are read and posted like a server's, with the conversation's id as serverId and channelId.",
        args: {
          viewerId: ph.String({ required: true }),
        },
        type: ph.list(ph.ref(PowerChatConversation, { required: true }), {
          required: true,
        }),
        resolve: async ({ args, request, subgraph }) => {
          const viewer = subgraph.correspondent(request, args.viewerId);
          return subgraph.listConversations(viewer);
        },
      }),

      schema.query("powerChatCalls", {
        description:
          "The calls in the caller's direct conversations and groups that ring or run now. Nothing is stored but a message in the conversation. Asking counts as showing the ones that ring for the caller: those in the call are told so.",
        args: {
          viewerId: ph.String({ required: true }),
          windowId: ph.String({
            description:
              "Tells the caller's open windows apart: each that comes to a call late has time to take it.",
          }),
        },
        type: ph.list(ph.ref(PowerChatConversationCall, { required: true }), {
          required: true,
        }),
        resolve: ({ args, request, subgraph }) =>
          subgraph.callsOf(
            subgraph.correspondent(request, args.viewerId),
            args.windowId,
          ),
      }),

      schema.query("powerChatVersion", {
        description:
          "The version of Power Chat on this Switchboard. An app that is older than it was loaded before the last update, and lacks what came with it.",
        type: ph.String({ required: true }),
        resolve: () => APP_VERSION,
      }),

      schema.mutation("powerChatRing", {
        description:
          "Rings the others in a conversation whose voice channel the caller has joined, for 45 seconds, on their devices too.",
        args: {
          serverId: ph.String({
            required: true,
            description: "The conversation.",
          }),
          userId: ph.String({ required: true }),
          video: ph.Boolean({
            description: "Whether the caller has their camera on.",
          }),
        },
        type: ph.Boolean({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          await subgraph.assertCanUseServer(
            args.serverId,
            request,
            subgraph.actor(request, args.userId),
            "ANY",
          );
          await subgraph.ringOthers(
            request.clients,
            args.serverId,
            subgraph.voiceUser(request, args.userId),
            args.video ?? false,
          );
          return true;
        },
      }),

      schema.mutation("powerChatAnswer", {
        description:
          "Takes a call that rings for the caller, or declines it, on all their devices. Whoever takes it joins its voice channel next. False when the call is over.",
        args: {
          serverId: ph.String({
            required: true,
            description: "The conversation.",
          }),
          userId: ph.String({ required: true }),
          accept: ph.Boolean({ required: true }),
          windowId: ph.String({
            required: true,
            description: "The caller's window, which the call will run in.",
          }),
          endpoint: ph.String({
            description:
              "The push endpoint of this browser, which needs no word of it.",
          }),
        },
        type: ph.Boolean({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          await subgraph.assertCanUseServer(
            args.serverId,
            request,
            subgraph.actor(request, args.userId),
            "ANY",
          );
          return subgraph.calls.answer(
            args.serverId,
            subgraph.voiceUser(request, args.userId),
            args.accept,
            args.windowId.slice(0, 64),
            args.endpoint?.slice(0, 1024),
          );
        },
      }),

      schema.mutation("powerChatStartConversation", {
        description:
          "Starts a direct conversation with one person, or a group with several, and returns its id. Two people have one direct conversation: starting it again returns that one.",
        args: {
          serverId: ph.String({
            required: true,
            description: "A chat server that all of them are in.",
          }),
          actorId: ph.String({ required: true }),
          userIds: ph.list(ph.String({ required: true }), { required: true }),
          name: ph.String(),
        },
        type: ph.String({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const actor = subgraph.correspondent(request, args.actorId);
          await subgraph.assertCanUseServer(args.serverId, request, actor);
          return subgraph.startConversation(
            request.clients,
            args.serverId,
            actor,
            args.userIds,
            args.name ?? null,
          );
        },
      }),

      schema.mutation("powerChatAddToConversation", {
        description:
          "Adds people to a group. They can read everything written in it before.",
        args: {
          conversationId: ph.String({ required: true }),
          actorId: ph.String({ required: true }),
          serverId: ph.String({
            required: true,
            description: "A chat server that the caller and they are in.",
          }),
          userIds: ph.list(ph.String({ required: true }), { required: true }),
        },
        type: ph.Boolean({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const actor = subgraph.correspondent(request, args.actorId);
          await subgraph.assertCanUseServer(args.serverId, request, actor);
          await subgraph.addToConversation(
            request.clients,
            args.conversationId,
            args.serverId,
            actor,
            args.userIds,
          );
          return true;
        },
      }),

      schema.mutation("powerChatRemoveFromConversation", {
        description:
          "Leaves a group, or removes someone from a group the caller started. Everybody in a group may remove a bot.",
        args: {
          conversationId: ph.String({ required: true }),
          actorId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
        },
        type: ph.Boolean({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const actor = subgraph.correspondent(request, args.actorId);
          const isBot = isBotMember(args.userId);
          const userId = isBot
            ? args.userId
            : subgraph.actorFor(undefined, args.userId) ||
              args.userId.toLowerCase();
          await subgraph.changeConversation(
            request.clients,
            args.conversationId,
            actor,
            (conversation) => {
              const isTheirs = userId === actor || isBot;
              if (!isTheirs && conversation.createdBy !== actor) {
                throw new ForbiddenError(
                  "to remove someone from a group you didn't start",
                );
              }
              return Promise.resolve([
                Conversation.actions.removeParticipant({ id: userId }),
              ]);
            },
          );
          await subgraph.bots.leftGroup(args.conversationId, userId);
          return true;
        },
      }),

      schema.mutation("powerChatRenameConversation", {
        description: "Names a group; without a name it shows who is in it.",
        args: {
          conversationId: ph.String({ required: true }),
          actorId: ph.String({ required: true }),
          name: ph.String(),
        },
        type: ph.Boolean({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const actor = subgraph.correspondent(request, args.actorId);
          await subgraph.changeConversation(
            request.clients,
            args.conversationId,
            actor,
            () =>
              Promise.resolve([
                Conversation.actions.renameConversation({ name: args.name }),
              ]),
          );
          return true;
        },
      }),

      schema.mutation("powerChatCloseConversation", {
        description:
          "Takes a conversation off the caller's list until someone writes in it. Nothing is deleted.",
        args: {
          conversationId: ph.String({ required: true }),
          actorId: ph.String({ required: true }),
        },
        type: ph.Boolean({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const actor = subgraph.correspondent(request, args.actorId);
          await subgraph.assertCanUseServer(
            args.conversationId,
            request,
            actor,
            "ANY",
          );
          await closeConversation(
            await subgraph.personal(),
            actor,
            args.conversationId,
            now(),
          );
          return true;
        },
      }),

      schema.mutation("powerChatBlock", {
        description:
          "Blocks a person, who can then no longer write to or call the caller, or unblocks them.",
        args: {
          actorId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          blocked: ph.Boolean({ required: true }),
        },
        type: ph.Boolean({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const actor = subgraph.correspondent(request, args.actorId);
          const userId = args.userId.toLowerCase().slice(0, 255);
          if (userId === actor) {
            throw new GraphQLError("You can't block yourself.");
          }
          await setBlocked(
            await subgraph.personal(),
            actor,
            userId,
            args.blocked,
            now(),
          );
          // A call they are in ends too.
          void subgraph.checkVoice();
          return true;
        },
      }),

      schema.subscription("powerChatMyEvents", {
        description:
          "Live events of all the caller's direct conversations and groups.",
        args: { viewerId: ph.String({ required: true }) },
        type: ph.ref(PowerChatEvent, { required: true }),
        subscribe: ({ args, request, subgraph }) => {
          const viewer = subgraph.correspondent(request, args.viewerId);
          return Promise.resolve(
            wrapEvents(
              "powerChatMyEvents",
              subscribe(null, viewer),
              subgraph.ownEvents(viewer),
            ),
          );
        },
      }),

      schema.subscription("powerChatEvents", {
        description:
          "Live events of one server: messages created, edited and deleted, reactions, typing and presence.",
        args: {
          serverId: ph.String({ required: true }),
          viewerId: ph.String({
            description:
              "Who is looking. Ignored when the request carries a signed-in caller.",
          }),
        },
        type: ph.ref(PowerChatEvent, { required: true }),
        subscribe: async ({ args, request, subgraph }) => {
          await subgraph.assertCanUseServer(
            args.serverId,
            request,
            subgraph.actor(request, args.viewerId ?? ""),
            "ANY",
          );
          const viewer = subgraph.actor(request, args.viewerId ?? "");
          return wrapEvents(
            "powerChatEvents",
            subscribe(args.serverId, viewer),
            subgraph.eventFilter(args.serverId, viewer),
          );
        },
      }),
    ];
  }

  /**
   * Decides, per subscriber, which live events they may see: none from a
   * channel they can't see, and no voice seat in one. Goes by the server as
   * it was a few seconds ago at most, and after its last change. Fails
   * closed: when the server can't be read, they get nothing.
   */
  eventFilter(
    serverId: string,
    viewer: string,
  ): (event: ChatEvent) => Promise<ChatEvent | null> {
    const address = RENOWN_ADDRESS.test(viewer) ? viewer : undefined;
    let last: { server: LoadedServer; visible: Set<string> | null } | undefined;
    /** Null when they may see nothing at all. */
    const visibleNow = async (): Promise<Set<string> | null> => {
      const server = await this.glance(serverId);
      if (last?.server !== server) {
        // They may have lost the drive, or left, since they opened the stream.
        const barred = await this.barred(serverId, address, viewer, server);
        last = {
          server,
          visible: barred ? null : visibleChannelIds(server.state, viewer),
        };
      }
      return last.visible;
    };
    return async (event) => {
      // Theirs come with their own events, whichever server they look at.
      if (event.only !== undefined) return null;
      if (event.kind === "SERVER_UPDATED") return event;
      // Nothing when it can't be told what they may see.
      const visible = await visibleNow().catch(() => null);
      if (!visible) return null;
      if (event.channelId && !visible.has(event.channelId)) return null;
      const user = event.user as { voiceChannelId?: string | null } | undefined;
      if (user?.voiceChannelId && !visible.has(user.voiceChannelId)) {
        return {
          ...event,
          user: { ...user, voiceChannelId: null, handSince: null },
        };
      }
      return this.withChange(event, viewer);
    };
  }

  /**
   * Mirrors a private channel's access list onto its bucket documents, on a
   * Switchboard with document permissions: each bucket is protected, and the
   * members who may see the channel get READ, so the reactor itself (sync,
   * Connect, the document API) serves those messages to them alone. Nobody
   * gets WRITE: every message still goes through this API. A channel that
   * turns public loses its grants; the archive's protection covers it.
   */
  mirrorChannel(
    read: ReadClient,
    serverId: string,
    channelId: string,
    grantedBy: string,
    bucketIds?: string[],
  ): Promise<void> {
    // One at a time, each with the members as they are by then: a slow one
    // must not give back what a later one took away.
    return withLock(`grants:${channelId}`, () =>
      this.mirrorChannelLocked(read, serverId, channelId, grantedBy, bucketIds),
    );
  }

  private async mirrorChannelLocked(
    read: ReadClient,
    serverId: string,
    channelId: string,
    grantedBy: string,
    bucketIds?: string[],
  ): Promise<void> {
    const service = this.documentPermissionService;
    if (!service) return;
    const loaded = await this.loadServer(read, serverId);
    let { state } = loaded;
    if (loaded.conversation) {
      // Whom a ban shuts out of a conversation doesn't read its documents
      // past the API either, until the ban is lifted.
      const out = await this.lockouts.shutOutAmong(
        state.members.map((m) => m.id),
      );
      const members = state.members.filter((m) => !out.has(m.id));
      state = { ...state, members };
    }
    const channel = state.channels.find((c) => c.id === channelId);
    let buckets = bucketIds;
    if (!buckets) {
      const listed = (
        await this.index()
          .selectFrom("buckets")
          .select("document_id")
          .where("channel_id", "=", channelId)
          .execute()
          .catch((error: unknown) => {
            if (isMissingTable(error)) return [];
            throw error;
          })
      ).map((b) => b.document_id);
      const fresh = cache().newBuckets?.get(channelId);
      buckets = [...new Set([...listed, ...(fresh ?? [])])];
      for (const id of listed) fresh?.delete(id);
    }
    const again = (cache().mirrorAgain ??= new Map<
      string,
      { serverId: string; channelId: string }
    >());
    let failed = false;
    for (const bucketId of buckets) {
      try {
        const current = await service.getDocumentPermissions(bucketId);
        const plan = planBucketAccess(state, channel, current);
        if (plan.protect) await service.setDocumentProtection(bucketId, true);
        for (const address of plan.revoke) {
          await service.revokePermission(bucketId, address);
        }
        for (const address of plan.grant) {
          await service.grantPermission(bucketId, address, "READ", grantedBy);
        }
        if (!plan.protect) {
          await service.setDocumentProtection(bucketId, false);
        }
      } catch (error) {
        failed = true;
        console.warn(
          `[power-chat] couldn't set the permissions of bucket ${bucketId}, trying again soon: ${(error as Error).message}`,
        );
      }
    }
    if (failed) again.set(channelId, { serverId, channelId });
    else if (!bucketIds) again.delete(channelId);
  }

  /** Brings grants in line that couldn't be before. */
  async retryMirrors(): Promise<void> {
    const read = this.clientsOf(undefined).read;
    for (const { serverId, channelId } of cache().mirrorAgain?.values() ?? []) {
      try {
        if (await this.isConversation(read, serverId)) {
          await this.mirrorConversation(read, serverId, "power-chat");
        } else {
          await this.mirrorChannel(read, serverId, channelId, "power-chat");
        }
      } catch (error) {
        console.warn(
          `[power-chat] couldn't set permissions: ${(error as Error).message}`,
        );
      }
    }
  }

  // ── seeding ─────────────────────────────────────────────────────────────

  async ensureCast(clients: Clients, serverId: string, state: ServerState) {
    const roleIds = new Set(state.roles.map((r) => r.id));
    const missing = CAST.filter((c) => !isMember(state, c.id));
    if (missing.length === 0) return;
    const at = now();
    const handle = await clients.write.execute(
      serverId,
      "main",
      missing.map((c) =>
        ChatServer.actions.addMember({
          id: c.id,
          name: c.name,
          avatarColor: c.color,
          roleIds: c.roleIds.filter((id) => roleIds.has(id)),
          joinedAt: at,
        }),
      ),
    );
    await handle.readable;
    serverUpdated(serverId);
  }

  /** The oldest message time and lowest bucket sequence of a channel. */
  async channelFloor(
    channelId: string,
  ): Promise<{ minMs: number; minSequence: number }> {
    const known = cache().floors.get(channelId);
    if (known) return known;
    const [oldest, lowest] = await Promise.all([
      this.index()
        .selectFrom("messages")
        .select("created_at")
        .where("channel_id", "=", channelId)
        .orderBy("created_at", "asc")
        .limit(1)
        .executeTakeFirst(),
      this.index()
        .selectFrom("buckets")
        .select("sequence")
        .where("channel_id", "=", channelId)
        .orderBy("sequence", "asc")
        .limit(1)
        .executeTakeFirst(),
    ]);
    return {
      minMs: oldest ? Date.parse(oldest.created_at) : Date.now(),
      minSequence: Math.min(lowest?.sequence ?? 0, 0),
    };
  }

  async writeSealedBucket(
    clients: Clients,
    serverId: string,
    channel: { id: string; name: string },
    sequence: number,
    messages: ReturnType<typeof generateMessages>,
  ): Promise<void> {
    const bucketId = await this.createBucket(
      clients,
      serverId,
      channel.id,
      channel.name,
      sequence,
    );
    const { actions } = MessageBucket;
    // The reactor orders a job's actions by the time each action was created,
    // so the bucket's opening action must be created before its posts.
    const open = actions.initBucket({
      serverId,
      channelId: channel.id,
      sequence,
      capacity: BUCKET_CAPACITY,
      openedAt: messages[0]?.createdAt ?? now(),
    });
    const list: BucketAction[] = [open];
    for (const m of messages) {
      list.push(
        actions.postMessage({
          id: m.id,
          authorId: m.authorId,
          authorName: m.authorName,
          authorColor: m.authorColor,
          content: m.content,
          createdAt: m.createdAt,
          replyToId: m.replyToId ?? undefined,
        }),
      );
      for (const r of m.reactions) {
        list.push(
          actions.addReaction({
            messageId: m.id,
            emoji: r.emoji,
            userId: r.userId,
          }),
        );
      }
    }
    list.push(
      actions.sealBucket({ sealedAt: messages.at(-1)?.createdAt ?? now() }),
    );
    const handle = await clients.write.execute(bucketId, "main", list);
    // Wait until the read models hold the bucket: without this backpressure
    // a long seed outruns indexing and the backlog grows in memory.
    await handle.readable;
  }
}

const SEED_WEIGHTS: Record<string, number> = {
  general: 9,
  "reactor-dev": 6,
  random: 5,
  design: 3,
  announcements: 0.5,
};

/** Actions that change who is on a channel's access list. */
const CHANNEL_ACCESS_TYPES = new Set([
  "SET_CHANNEL_PRIVACY",
  "SET_CHANNEL_ACCESS",
  "REMOVE_CHANNEL_ACCESS",
]);

/** Actions that change who is an admin or a member, and so who sees private channels. */
const MEMBERSHIP_TYPES = new Set([
  "ASSIGN_ROLE",
  "UNASSIGN_ROLE",
  "UPDATE_ROLE",
  "REMOVE_ROLE",
  "REMOVE_MEMBER",
]);

const MANAGE_RULES: Record<string, Permission | "self" | "channel"> = {
  SET_SERVER_PROFILE: "MANAGE_SERVER",
  ADD_CATEGORY: "MANAGE_CHANNELS",
  RENAME_CATEGORY: "MANAGE_CHANNELS",
  REMOVE_CATEGORY: "MANAGE_CHANNELS",
  ADD_CHANNEL: "MANAGE_CHANNELS",
  UPDATE_CHANNEL: "channel",
  REMOVE_CHANNEL: "channel",
  SET_CHANNEL_PRIVACY: "channel",
  SET_CHANNEL_ACCESS: "channel",
  REMOVE_CHANNEL_ACCESS: "channel",
  ADD_ROLE: "MANAGE_ROLES",
  UPDATE_ROLE: "MANAGE_ROLES",
  REMOVE_ROLE: "MANAGE_ROLES",
  ASSIGN_ROLE: "MANAGE_ROLES",
  UNASSIGN_ROLE: "MANAGE_ROLES",
  UPDATE_MEMBER: "self",
  REMOVE_MEMBER: "self",
};

/**
 * Wraps each bus event as `{ <subscription>: event }`, as GraphQL expects.
 * `return` reaches the bus at once, even before the first event, so a client
 * that leaves early never leaves a listener behind.
 */
function wrapEvents<Field extends string>(
  field: Field,
  events: AsyncIterableIterator<ChatEvent>,
  filter: (event: ChatEvent) => Promise<ChatEvent | null>,
) {
  type Wrapped = Record<Field, never>;
  const iterator = {
    async next(): Promise<IteratorResult<Wrapped>> {
      for (;;) {
        const result = await events.next();
        if (result.done) return { value: undefined, done: true };
        const event = await filter(result.value);
        if (event) return { value: { [field]: event } as Wrapped, done: false };
      }
    },
    async return(): Promise<IteratorResult<Wrapped>> {
      await events.return?.();
      return { value: undefined, done: true };
    },
    [Symbol.asyncIterator]() {
      return iterator;
    },
  };
  return iterator;
}

const notAChatServer = () =>
  new GraphQLError("This is a conversation, not a chat server.", {
    extensions: { code: "NOT_A_CHAT_SERVER" },
  });

type ManageAction = { type: string; input: Record<string, unknown> };

/** Parses the `actions` argument of powerChatManage, or says what's wrong with it. */
function parseManageActions(raw: string): ManageAction[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new GraphQLError("`actions` must be JSON.");
  }
  if (
    !Array.isArray(parsed) ||
    !parsed.every(
      (a: unknown) =>
        typeof a === "object" &&
        a !== null &&
        typeof (a as { type?: unknown }).type === "string" &&
        typeof (a as { input?: unknown }).input === "object" &&
        (a as { input?: unknown }).input !== null,
    )
  ) {
    throw new GraphQLError("`actions` must be a list of { type, input }.");
  }
  return parsed as Array<{ type: string; input: Record<string, unknown> }>;
}

/**
 * Role changes can't hand out more than the actor holds: granting, assigning,
 * changing or removing a role needs every permission that role carries.
 */
function assertNoEscalation(
  state: ServerState,
  actor: string,
  type: string,
  input: Record<string, unknown>,
): void {
  const needs: Permission[] = [];
  if (
    (type === "ADD_ROLE" || type === "UPDATE_ROLE") &&
    Array.isArray(input.permissions)
  ) {
    needs.push(...(input.permissions as Permission[]));
  }
  const roleId =
    type === "ASSIGN_ROLE" || type === "UNASSIGN_ROLE"
      ? input.roleId
      : type === "UPDATE_ROLE" || type === "REMOVE_ROLE"
        ? input.id
        : undefined;
  if (typeof roleId === "string") {
    const role = state.roles.find((r) => r.id === roleId);
    if (role) needs.push(...role.permissions);
  }
  for (const permission of needs) {
    if (!can(state, actor, permission)) {
      throw new ForbiddenError(
        `to hand out ${permission}, which you don't hold`,
      );
    }
  }
}

/** One action, once the actor may take it in this state of the server. */
function checkedAction(
  state: ServerState,
  actor: string,
  type: string,
  input: Record<string, unknown>,
): Parameters<typeof ChatServer.reducer>[1] {
  const rule = MANAGE_RULES[type];
  if (!rule) throw new GraphQLError(`${type} can't be managed here.`);
  if (rule === "channel") {
    // Channel admins manage their channel; MANAGE_CHANNELS manages all. The
    // id is the one the model goes by, whatever else the input holds.
    const channelId = CHANNEL_ACCESS_TYPES.has(type)
      ? input.channelId
      : input.id;
    const channel = state.channels.find((c) => c.id === channelId);
    if (
      !can(state, actor, "MANAGE_CHANNELS") &&
      channelLevel(state, actor, channel) !== "ADMIN"
    ) {
      throw new ForbiddenError("to manage this channel");
    }
  }
  const self = rule === "self" && input.id === actor;
  if (rule !== "channel" && !self) {
    const permission = rule === "self" ? "MANAGE_SERVER" : rule;
    if (!can(state, actor, permission)) {
      throw new ForbiddenError(`without the ${permission} permission`);
    }
  }
  assertNoEscalation(state, actor, type, input);
  assertMayActOn(state, actor, type, input);
  assertNotOfABot(type, input);
  const creatorName = type
    .toLowerCase()
    .replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
  const creator = (
    ChatServer.actions as unknown as Record<
      string,
      (input: unknown) => Parameters<typeof ChatServer.reducer>[1]
    >
  )[creatorName];
  return creator(input);
}

/** What nobody does to a bot by hand: its settings do it, or nothing does. */
function assertNotOfABot(type: string, input: Record<string, unknown>): void {
  const target =
    type === "ASSIGN_ROLE" || type === "UNASSIGN_ROLE"
      ? input.memberId
      : input.id;
  if (typeof target !== "string" || !isBotMember(target)) return;
  if (type === "UPDATE_MEMBER") {
    throw new GraphQLError("A bot's name and color are in its settings.", {
      extensions: { code: "BOT" },
    });
  }
  if (type === "ASSIGN_ROLE") {
    throw new GraphQLError(
      "Bots have no roles. What one may do is in its settings.",
      { extensions: { code: "BOT" } },
    );
  }
}

/** Nobody calls a bot; in a group, the people call each other. */
function assertNoBotIn(conversation: ConversationState | null): void {
  if (conversation?.kind === "GROUP") return;
  const bot = conversation?.participants.find(({ id }) => isBotMember(id));
  if (!bot) return;
  throw new GraphQLError(`${bot.name} is a bot and can't be called.`, {
    extensions: { code: "BOT" },
  });
}

/** Some Switchboards still give out a document that was deleted. */
function isMarkedDeleted(document: PHDocument | null): boolean {
  const { document: about } = (document?.state ?? {}) as {
    document?: { isDeleted?: boolean };
  };
  return about?.isDeleted === true;
}

/** The index's tables come with the archive drive, on the first message. */
/** Whether a read failed because there is no such document. */
function isNotThere(error: unknown): boolean {
  return /not found|does not exist|no document/i.test(String(error));
}

function isMissingTable(error: unknown): boolean {
  return /does not exist|no such table/i.test((error as Error).message);
}

/** Nobody changes or removes a member who may do more than they may. */
function assertMayActOn(
  state: ServerState,
  actor: string,
  type: string,
  input: Record<string, unknown>,
): void {
  const target =
    type === "REMOVE_MEMBER" || type === "UPDATE_MEMBER"
      ? input.id
      : type === "ASSIGN_ROLE" || type === "UNASSIGN_ROLE"
        ? input.memberId
        : undefined;
  if (typeof target !== "string" || target === actor) return;
  if (!outranks(state, actor, target)) {
    throw new ForbiddenError("to act on someone with more permissions");
  }
}

/** Tells open clients to read the server document again. */
/** Tells of a change to a server or conversation, which is then read anew. */
function changed(event: ChatEvent): void {
  cache().glances?.delete(event.serverId);
  publish(event);
}

/** Reads each document once, for the checks of one request. */
function once(read: Reads): Reads {
  const seen = new Map<string, ReturnType<Reads["get"]>>();
  const get = (id: string) => {
    const document = seen.get(id) ?? read.get(id);
    seen.set(id, document);
    return document;
  };
  return { get: get as Reads["get"] };
}

function serverUpdated(serverId: string): void {
  changed({ kind: "SERVER_UPDATED", serverId, at: now() });
}

/** What a reply shows of the message it answers: words, cut short. */
const quoted = (content: string): string =>
  plainText(citesAsText(content)).slice(0, 200);

function replyOf(message: MessageDto): ReplyDto {
  return {
    id: message.id,
    authorId: message.authorId,
    authorName: message.authorName,
    authorColor: message.authorColor,
    content: quoted(message.content),
    deleted: message.deleted,
    attachmentCount: message.attachments.length,
  };
}

/** Who is online; on the cache, so a code reload keeps it. */
function online(): PresenceBook {
  return (cache().online ??= new PresenceBook());
}

function livePresence(serverId: string): Presence[] {
  return online().live(serverId, Date.now());
}

async function runPool(
  jobs: Array<() => Promise<void>>,
  size: number,
): Promise<void> {
  let next = 0;
  const workers = Array.from(
    { length: Math.min(size, jobs.length) },
    async () => {
      while (next < jobs.length) {
        const job = jobs[next++];
        await job();
      }
    },
  );
  await Promise.all(workers);
}
