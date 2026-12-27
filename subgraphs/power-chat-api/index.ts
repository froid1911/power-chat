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
  type Context,
  ForbiddenError,
  type SchemaBuilder,
  type ScopedRouteHandle,
  Subgraph,
  type SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { generateId, ph, type PHDocument } from "document-model";
import { GraphQLError } from "graphql";
import { sql } from "kysely";
import { ChatServer } from "../../document-models/chat-server/index.js";
import { Conversation } from "../../document-models/conversation/index.js";
import { Meeting } from "../../document-models/meeting/index.js";
import { MessageBucket } from "../../document-models/message-bucket/index.js";
import { APP_VERSION } from "../../editors/power-chat/lib/app-version.js";
import { isCallNote } from "../../editors/power-chat/lib/call-note.js";
import { chatLinkIn, linksIn } from "../../editors/power-chat/lib/links-in.js";
import {
  ARCHIVE_DRIVE_SLUG,
  BUCKET_CAPACITY,
} from "../../processors/message-index/config.js";
import { serverAttachments } from "../../processors/message-index/server-attachments.js";
import { serverWriter } from "../../processors/message-index/server-writer.js";
import { Access } from "./access/access.js";
import { RENOWN_ADDRESS } from "./access/addresses.js";
import { Bans } from "./access/bans.js";
import { Callers } from "./access/callers.js";
import { ChannelGrants } from "./access/channel-grants.js";
import { DriveRights } from "./access/drive-rights.js";
import { Entrance } from "./access/entrance.js";
import { Standing } from "./access/standing.js";
import { ArchiveDeletedError, isArchiveDeleted } from "./archive.js";
import {
  type AttachmentDto,
  AttachmentInputError,
  blockedFileTypes,
  CallBudget,
  fileHeaders,
  gifCallsPerHour,
  type GifDto,
  gifsOf,
  MAX_ATTACHMENTS,
  maxFileBytes,
  normalizeGifQuery,
  parseAttachments,
} from "./attachments.js";
import * as botAi from "./bot-ai/index.js";
import { KeyBox } from "./bot-ai/index.js";
import { appsOn } from "./bots/app-source.js";
import type { AppsDeps } from "./bots/apps.js";
import { botIdOf } from "./bots/author.js";
import { type ChangesBy, noChange } from "./bots/changes.js";
import {
  type BotDeps,
  Bots,
  type By,
  isBotMember,
  isBotMessageId,
  type MemberChange,
} from "./bots/index.js";
import { isNoJob, type JobsBy, noJob } from "./bots/jobs.js";
import { isBefore, isOnPage, pageOf, searchOf } from "./bots/reading.js";
import { BOTS_NAMESPACE, type BotsDB, setUpBots } from "./bots/store.js";
import { OPEN } from "./bots/task-store.js";
import { type ChatEvent, publish, subscribe } from "./bus.js";
import { computerRoutes } from "./computers/routes.js";
import { closeConversation, setBlocked } from "./conversations.js";
import {
  activeWindows,
  cache,
  chimingDevices,
  online,
  openWindows,
  told,
  withLock,
} from "./core/cache.js";
import {
  driveName,
  isMarkedDeleted,
  isMissingTable,
  once,
  outcomesOf,
  rejection,
} from "./core/documents.js";
import { changed, serverUpdated } from "./core/events.js";
import { OwnWriter } from "./core/own-writer.js";
import { Tables } from "./core/tables.js";
import { ms, now } from "./core/time.js";
import type {
  Clients,
  LoadedServer,
  MessageDto,
  MessageRow,
  ReadClient,
  Reads,
} from "./core/types.js";
import { behindTheDoor, Lockouts, routesBehindTheDoor } from "./lockout.js";
import { Joining } from "./members/joining.js";
import { Managing } from "./members/managing.js";
import { Names } from "./members/names.js";
import { nameRefusal } from "./members/naming.js";
import { Buckets } from "./messages/buckets.js";
import { decodeCursor, encodeCursor } from "./messages/cursors.js";
import { Finding } from "./messages/finding.js";
import { MessageStore } from "./messages/storing.js";
import { bansOf, Door, everyBan, guestsAllowed } from "./moderation.js";
import { asUser, mutateHere } from "./mutate-here.js";
import { Devices } from "./notices/devices.js";
import { Telling } from "./notices/telling.js";
import { Unread } from "./notices/unread.js";
import { outgoingCalls } from "./outgoing-calls.js";
import { hostsNamed, isKnownAddress, withoutAt } from "./outgoing-place.js";
import {
  OUTGOING_NAMESPACE,
  type OutgoingDB,
  setUpOutgoing,
} from "./outgoing-store.js";
import { Outgoing } from "./outgoing.js";
import {
  atLeast,
  can,
  canPostIn,
  channelLevel,
  isMember,
  type ServerState,
  visibleChannelIds,
} from "./permissions.js";
import { type PinPlace, Pins, PINS_NAMESPACE, type PinsDB } from "./pins.js";
import { ArchiveDrive } from "./places/archive-drive.js";
import { Servers } from "./places/servers.js";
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
import { formerNames, rememberName } from "./profile-store.js";
import { fetchPublic } from "./public-fetch.js";
import { muteUntil, parseSubscription } from "./push-input.js";
import {
  type Level,
  LEVELS,
  removeSubscription,
  saveSubscription,
  setPreference,
} from "./push-store.js";
import { visitsWith } from "./reads.js";
import { liveKitRecorder } from "./recorder.js";
import type { RecordingRow, SendRow, VaultRow } from "./recording-store.js";
import {
  answer,
  answersOf,
  answersOfAll,
  deleteRecording,
  dropOrphans,
  keepDays,
  linesOf,
  recordingById,
  type RecordingDeps,
  runningIn,
  soundOf,
  startRecording,
  stopRecording,
  record as takeRecordings,
  tidy,
  transcribe as transcribeRecordings,
  tryAgain,
} from "./recording.js";
import { BeingHere } from "./rooms/being-here.js";
import { Ringing } from "./rooms/ringing.js";
import { VoiceRooms } from "./rooms/voice-rooms.js";
import { runPage } from "./run-page.js";
import {
  clamavConfig,
  type ClamavConfig,
  scanBytes,
  type ScanResult,
} from "./scan.js";
import {
  PowerChatBanEffect,
  PowerChatBot,
  PowerChatBotApp,
  PowerChatBotAppChangeInput,
  PowerChatBotAppChoice,
  PowerChatBotAskers,
  PowerChatBotChange,
  PowerChatBotDirectAskers,
  PowerChatBotFace,
  PowerChatBotJob,
  PowerChatBotJobWhenInput,
  PowerChatBotListening,
  PowerChatBotModel,
  PowerChatBotProvider,
  PowerChatBotRoom,
  PowerChatBotRun,
  PowerChatBotTask,
  PowerChatBotTrial,
  PowerChatBotWork,
  PowerChatComputer,
  PowerChatComputerCode,
  PowerChatConversation,
  PowerChatConversationCall,
  PowerChatEvent,
  PowerChatFeatures,
  PowerChatGifResult,
  PowerChatMeetingForVault,
  PowerChatMeetingLine,
  PowerChatMeetingText,
  PowerChatMeetingVault,
  PowerChatMessage,
  PowerChatMessageLinks,
  PowerChatMessagePage,
  PowerChatModeration,
  PowerChatNameKind,
  PowerChatOwnProfile,
  PowerChatPin,
  PowerChatPresenceUser,
  PowerChatProfiles,
  PowerChatPushSettings,
  PowerChatPushTest,
  PowerChatRecording,
  PowerChatRecordings,
  PowerChatSearchResult,
  PowerChatSeedResult,
  PowerChatStats,
  PowerChatUnread,
  PowerChatVoicePass,
  PowerChatWebhook,
  PowerChatWebhookDelivery,
  PowerChatWebhookFace,
  PowerChatWebhookSignature,
} from "./schema.js";
import { CAST, generateMessages } from "./seed-content.js";
import { objectStorage, storageConfig } from "./storage.js";
import { summarizedBy, summarizer, summaryConfig } from "./summary.js";
import { TalkList } from "./talks/listing.js";
import { Talks } from "./talks/talks.js";
import {
  transcribedBy,
  transcriber,
  transcriptionConfig,
} from "./transcribe.js";
import {
  meetingsFor,
  noteWorkflow,
  runs,
  sendOf,
  sendToVault,
  setVault,
  shownVault,
  tellVault,
  tendVault,
  textForVault,
  type VaultDeps,
  vaultOf,
  workflowOf,
} from "./vault.js";
import {
  callOf,
  CHECK_EVERY_MS,
  isEmoji,
  liveKit,
  Pace,
  roomOf,
  voiceConfig,
} from "./voice.js";
import {
  setUpWebhooks,
  WEBHOOKS_NAMESPACE,
  type WebhooksDB,
} from "./webhook-store.js";
import { MAX_TAKEN_IN, Webhooks } from "./webhooks.js";
type BucketAction = Parameters<Clients["write"]["execute"]>[2][number];
/** A preview as the app gets it: its picture by a path on this Switchboard. */
type ShownPreview = Omit<Preview, "picture"> & {
  link: string;
  picture:
    | (Omit<NonNullable<Preview["picture"]>, "url"> & { path: string })
    | null;
  message: MessageDto | null;
};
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
/**
 * When notifications go on after a restart: open windows report every 15
 * seconds, so by then it is known again who uses the chat.
 */
const RESUME_PUSHES_AFTER_MS = 20_000;
const MAX_SEED_PER_CALL = 25_000;

const notInCall = () =>
  new GraphQLError("Join the room first.", {
    extensions: { code: "NOT_IN_CALL" },
  });

export class PowerChatApiSubgraph extends Subgraph {
  static override readonly subgraphName = "power-chat-api";

  private parts: Map<string, unknown> | undefined;

  /** A part of the chat, made when it is first asked for. */
  protected part<T>(name: string, make: () => T): T {
    const parts = (this.parts ??= new Map<string, unknown>());
    if (!parts.has(name)) parts.set(name, make());
    return parts.get(name) as T;
  }

  get tables(): Tables {
    return this.part(
      "tables",
      () =>
        new Tables({
          relationalDb: this.relationalDb,
        }),
    );
  }

  get callers(): Callers {
    return this.part(
      "callers",
      () =>
        new Callers({
          authorizationService: this.authorizationService,
        }),
    );
  }

  get servers(): Servers {
    return this.part(
      "servers",
      () =>
        new Servers({
          clientsOf: (request) => this.clientsOf(request),
        }),
    );
  }

  get archive(): ArchiveDrive {
    return this.part(
      "archive",
      () =>
        new ArchiveDrive({
          documentPermissionService: this.documentPermissionService,
          tables: this.tables,
          servers: this.servers,
        }),
    );
  }

  get ownWriter(): OwnWriter {
    return this.part(
      "ownWriter",
      () =>
        new OwnWriter({
          clientsOf: (request) => this.clientsOf(request),
        }),
    );
  }

  get finding(): Finding {
    return this.part(
      "finding",
      () =>
        new Finding({
          tables: this.tables,
        }),
    );
  }

  get grants(): ChannelGrants {
    return this.part(
      "grants",
      () =>
        new ChannelGrants({
          clientsOf: (request) => this.clientsOf(request),
          documentPermissionService: this.documentPermissionService,
          tables: this.tables,
          servers: this.servers,
          lockouts: this.lockouts,
        }),
    );
  }

  get access(): Access {
    return this.part(
      "access",
      () =>
        new Access({
          clientsOf: (request) => this.clientsOf(request),
          assertCanRead: (id, request) => this.assertCanRead(id, request),
          authorizationService: this.authorizationService,
          tables: this.tables,
          callers: this.callers,
          servers: this.servers,
          door: this.door,
          lockouts: this.lockouts,
          cameIn: (userId, serverId) => this.standing.cameIn(userId, serverId),
        }),
    );
  }

  get entrance(): Entrance {
    return this.part(
      "entrance",
      () =>
        new Entrance({
          clientsOf: (request) => this.clientsOf(request),
          tables: this.tables,
          callers: this.callers,
          lockouts: this.lockouts,
        }),
    );
  }

  get names(): Names {
    return this.part(
      "names",
      () =>
        new Names({
          clientsOf: (request) => this.clientsOf(request),
          tables: this.tables,
          callers: this.callers,
          servers: this.servers,
          ownWriter: this.ownWriter,
          renameInConversations: (clients, serverId, userId) =>
            this.talks.renameInConversations(clients, serverId, userId),
        }),
    );
  }

  get buckets(): Buckets {
    return this.part(
      "buckets",
      () =>
        new Buckets({
          tables: this.tables,
          servers: this.servers,
          archive: this.archive,
          grants: this.grants,
        }),
    );
  }

  get messages(): MessageStore {
    return this.part(
      "messages",
      () =>
        new MessageStore({
          tables: this.tables,
          buckets: this.buckets,
        }),
    );
  }

  get devices(): Devices {
    return this.part(
      "devices",
      () =>
        new Devices({
          clientsOf: (request) => this.clientsOf(request),
          tables: this.tables,
          servers: this.servers,
          access: this.access,
          door: this.door,
          lockouts: this.lockouts,
        }),
    );
  }

  get telling(): Telling {
    return this.part(
      "telling",
      () =>
        new Telling({
          clientsOf: (request) => this.clientsOf(request),
          tables: this.tables,
          servers: this.servers,
          finding: this.finding,
          access: this.access,
          names: this.names,
          devices: this.devices,
          bots: () => this.bots,
          isClosed: () => this.closed,
        }),
    );
  }

  get unread(): Unread {
    return this.part(
      "unread",
      () =>
        new Unread({
          tables: this.tables,
          callers: this.callers,
          access: this.access,
          names: this.names,
        }),
    );
  }

  get voice(): VoiceRooms {
    return this.part(
      "voice",
      () =>
        new VoiceRooms({
          clientsOf: (request) => this.clientsOf(request),
          authorizationService: this.authorizationService,
          tables: this.tables,
          callers: this.callers,
          servers: this.servers,
          access: this.access,
          calls: () => this.ringing.calls,
        }),
    );
  }

  get ringing(): Ringing {
    return this.part(
      "ringing",
      () =>
        new Ringing({
          clientsOf: (request) => this.clientsOf(request),
          tables: this.tables,
          servers: this.servers,
          ownWriter: this.ownWriter,
          finding: this.finding,
          access: this.access,
          entrance: this.entrance,
          messages: this.messages,
          devices: this.devices,
          telling: this.telling,
          lockouts: this.lockouts,
        }),
    );
  }

  get here(): BeingHere {
    return this.part(
      "here",
      () =>
        new BeingHere({
          authorizationService: this.authorizationService,
          callers: this.callers,
          servers: this.servers,
          access: this.access,
          names: this.names,
          ringing: this.ringing,
        }),
    );
  }

  get talks(): Talks {
    return this.part(
      "talks",
      () =>
        new Talks({
          tables: this.tables,
          callers: this.callers,
          servers: this.servers,
          archive: this.archive,
          grants: this.grants,
          access: this.access,
          voice: this.voice,
          lockouts: this.lockouts,
          bots: () => this.bots,
        }),
    );
  }

  get talkList(): TalkList {
    return this.part(
      "talkList",
      () =>
        new TalkList({
          tables: this.tables,
          callers: this.callers,
          names: this.names,
          lockouts: this.lockouts,
        }),
    );
  }

  get driveRights(): DriveRights {
    return this.part(
      "driveRights",
      () =>
        new DriveRights({
          authorizationService: this.authorizationService,
          documentPermissionService: this.documentPermissionService,
          servers: this.servers,
        }),
    );
  }

  get standing(): Standing {
    return this.part(
      "standing",
      () =>
        new Standing({
          clientsOf: (request) => this.clientsOf(request),
          tables: this.tables,
          grants: this.grants,
          entrance: this.entrance,
          voice: this.voice,
          ringing: this.ringing,
          door: this.door,
          lockouts: this.lockouts,
        }),
    );
  }

  get managing(): Managing {
    return this.part(
      "managing",
      () =>
        new Managing({
          callers: this.callers,
          servers: this.servers,
          grants: this.grants,
          access: this.access,
          names: this.names,
          voice: this.voice,
          bots: () => this.bots,
        }),
    );
  }

  get bans(): Bans {
    return this.part(
      "bans",
      () =>
        new Bans({
          authorizationService: this.authorizationService,
          tables: this.tables,
          callers: this.callers,
          servers: this.servers,
          access: this.access,
          entrance: this.entrance,
          voice: this.voice,
          driveRights: this.driveRights,
          standing: this.standing,
          managing: this.managing,
          door: this.door,
          lockouts: this.lockouts,
        }),
    );
  }

  get joining(): Joining {
    return this.part(
      "joining",
      () =>
        new Joining({
          assertCanWrite: (id, request) => this.assertCanWrite(id, request),
          tables: this.tables,
          callers: this.callers,
          servers: this.servers,
          archive: this.archive,
          access: this.access,
          names: this.names,
          talks: this.talks,
          standing: this.standing,
        }),
    );
  }

  readonly door = new Door(async (serverId) => {
    const db = await this.tables.moderation();
    const [bans, guests] = await Promise.all([
      bansOf(db, serverId),
      guestsAllowed(db, serverId),
    ]);
    return { banned: new Set(bans.map((ban) => ban.userId)), guests };
  });

  // ── what a ban closes ───────────────────────────────────────────────────

  private lockoutBook: Lockouts | undefined;

  /** Who is banned where, and what that closes to them: see lockout.ts. */
  get lockouts(): Lockouts {
    this.lockoutBook ??= new Lockouts({
      bans: async () => everyBan(await this.tables.moderation()),
      chats: () => this.entrance.chats(),
      // Its bans go with it.
      isThere: (id) => this.servers.isThere(id),
      people: async (id) =>
        (await this.servers.glance(id)).state.members.map(
          (member) => member.id,
        ),
      visits: async (chats, people) =>
        visitsWith(await this.tables.reads(), chats, people),
      isConversation: (id) =>
        this.servers.isConversation(this.clientsOf(undefined).read, id),
    });
    return this.lockoutBook;
  }

  /** Lets through what happens in the viewer's conversations, and only that. */
  ownEvents(viewer: string): (event: ChatEvent) => Promise<ChatEvent | null> {
    const read = this.clientsOf(undefined).read;
    return async ({ also, only, ...event }) => {
      if (only !== undefined) return only === viewer ? event : null;
      try {
        if (!(await this.servers.isConversation(read, event.serverId)))
          return null;
        const { conversation } = await this.servers.glance(event.serverId);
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
  private voiceTimer: ReturnType<typeof setInterval> | undefined;

  // ── calls in conversations ──────────────────────────────────────────────

  private callTimer: ReturnType<typeof setInterval> | undefined;
  private courses = new Map<
    string,
    { again: boolean; busy: boolean; timer?: ReturnType<typeof setTimeout> }
  >();
  private orphansAt = 0;
  private recordingsPath: string | null = null;

  /**
   * What recording needs: voice, a storage, and someone to write it down. And
   * to know who is who: where anyone may claim to be anyone, a yes is worth
   * nothing.
   */
  canRecord(): boolean {
    return (
      this.callers.checksIdentity() &&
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
    const rooms = await this.tables.voices();
    const live = voice && liveKit(voice);
    const read = this.clientsOf(undefined).read;
    return {
      db: await this.tables.recordings(),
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
        (await this.voice.voiceRightNow(serverId, channelId, userId)) ===
        "TALK",
      exists: async (serverId, channelId) => {
        const document = await this.servers.documentOrNull(serverId);
        if (!document) return false;
        const { state } = await this.servers.loadServer(read, serverId);
        return state.channels.some((c) => c.id === channelId);
      },
      setStatus: async (documentId, status, endedAt) => {
        await writer.execute(documentId, "main", [
          Meeting.actions.setMeetingStatus({ status, endedAt }),
        ]);
      },
      statusOf: async (documentId) => {
        const document = await this.servers.documentOrNull(documentId);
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

  // ── meetings for a knowledge vault ─────────────────────────────────────

  private async vaultDeps(): Promise<VaultDeps> {
    const summary = summaryConfig();
    const read = this.clientsOf(undefined).read;
    return {
      db: await this.tables.recordings(),
      summarize: summary && summarizer(summary),
      isPrivate: async (serverId, channelId) => {
        const { state } = await this.servers.loadServer(read, serverId);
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
        const source = await this.servers.documentOrNull(sourceId);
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
        const { state } = await this.servers.loadServer(read, vault.server_id);
        return (
          can(state, vault.set_by, "MANAGE_SERVER") &&
          (await this.managesDrive(vault.drive_id, vault.set_by))
        );
      },
      names: (serverId) => this.names.namesNow(serverId),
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
    const actor = this.voice.voiceUser(request, userId);
    await this.access.assertCanUseServer(serverId, request, actor);
    const { state } = await this.servers.loadServer(
      request.clients.read,
      serverId,
    );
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
    const db = await this.tables.recordings();
    if (driveId === null) {
      await setVault(db, serverId, null, Date.now());
      return;
    }
    // Where anyone may claim to be anyone, so could who fetches the text.
    if (!this.callers.checksIdentity()) {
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
      await this.tables.recordings(),
      row,
      this.voice.voiceUser(request, args.userId),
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
      this.voice.voiceUser(request, userId),
    );
    // Also tries again what failed since.
    this.tendVaults();
    return due;
  }

  async meetingForVault(request: Context, recordingId: string, userId: string) {
    return textForVault(
      await this.vaultDeps(),
      recordingId,
      this.voice.voiceUser(request, userId),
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
  /** Leaves the courses where they are, for the next process to go on. */
  stopTending(): void {
    for (const { timer } of this.courses.values()) clearTimeout(timer);
  }

  private closed = false;

  /** Someone's rights over the recordings of a channel they can see. */
  private async recordingRights(
    read: ReadClient,
    serverId: string,
    channelId: string,
    viewer: string,
  ) {
    const { state } = await this.servers.loadServer(read, serverId);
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
    nameNow: Awaited<ReturnType<Names["namesNow"]>>,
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
    const db = await this.tables.recordings();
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
    const nameNow = await this.names.namesNow(serverId);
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
    const row = await recordingById(
      await this.tables.recordings(),
      recordingId,
    );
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
    const rooms = await this.tables.voices();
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
    const userId = this.voice.voiceUser(request, args.userId);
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
    const db = await this.tables.recordings();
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
    await this.access.assertCanUseServer(args.serverId, request, userId);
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
    const userId = this.voice.voiceUser(request, args.userId);
    await this.access.assertCanUseServer(args.serverId, request, userId);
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
    const db = await this.tables.recordings();
    const row = await withLock(`record:${serverId}:${channelId}`, async () => {
      const running = await runningIn(db, serverId, channelId);
      if (running) return running;
      const startedAt = now();
      const archive = await this.archive.archiveDriveId(clients);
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
      await this.names.namesNow(serverId),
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
    const db = await this.tables.recordings();
    const row = await recordingById(db, recordingId);
    const storage = storageConfig();
    if (!row || row.cleared_at || !storage) return missing();
    try {
      if (await this.access.barred(row.server_id, address, claimed))
        return missing();
      await this.recordingRights(
        this.clientsOf(undefined).read,
        row.server_id,
        row.channel_id,
        this.callers.actorFor(address, claimed),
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

  private resumeTimer: ReturnType<typeof setTimeout> | undefined;

  // ── files ───────────────────────────────────────────────────────────────

  private routes: ScopedRouteHandle[] = [];
  private filesPath: string | null = null;
  private picturesPath: string | null = null;
  private leavePath: string | null = null;
  private runPath: string | null = null;
  private answersPath: string | null = null;

  /** Every route asks first whether a ban keeps its caller out. */
  private behindTheDoor() {
    return routesBehindTheDoor(this.http, (address, claimed) =>
      this.lockouts.shutOut(this.callers.actorFor(address, claimed)),
    );
  }

  /** What browsers fetch: recordings, files, the pictures of links, pages. */
  openForPeople(): void {
    const http = this.behindTheDoor();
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
          this.ringing.calls.closed(ctx.params.windowId);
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
  }

  /** Where services send their answers to messages. */
  openForAnswers(): void {
    const http = this.behindTheDoor();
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
  }

  /** What an owner's computer calls to be linked and to get its work. */
  openForComputers(): void {
    const http = this.behindTheDoor();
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
  }

  /** Takes every route away again. */
  close(): void {
    for (const route of this.routes.splice(0)) route.dispose();
  }

  // What lockout.ts asks before every call; see behindTheDoor there.

  letIn(...call: Parameters<Entrance["letIn"]>) {
    return this.entrance.letIn(...call);
  }

  lastWord(...call: Parameters<Entrance["lastWord"]>) {
    return this.entrance.lastWord(...call);
  }

  // What outgoing-calls.ts asks of the chat itself.

  /** Who acts: see {@link Callers.actor}. */
  actor(...call: Parameters<Callers["actor"]>) {
    return this.callers.actor(...call);
  }

  assertCanUseServer(...call: Parameters<Access["assertCanUseServer"]>) {
    return this.access.assertCanUseServer(...call);
  }

  moderator(...call: Parameters<Access["moderator"]>) {
    return this.access.moderator(...call);
  }

  requireMember(...call: Parameters<Access["requireMember"]>) {
    return this.access.requireMember(...call);
  }

  /** Whether this Switchboard vouches for the caller. */
  vouched(request: Context) {
    return this.callers.vouched(request);
  }

  override async onSetup(): Promise<void> {
    await super.onSetup();
    clearInterval(this.voiceTimer);
    this.voiceTimer = setInterval(() => {
      void this.voice.checkVoice();
      void this.grants.retryMirrors();
      this.tendRecordings();
    }, CHECK_EVERY_MS);
    this.voiceTimer.unref();
    clearInterval(this.callTimer);
    this.callTimer = setInterval(() => this.ringing.calls.tick(), 1000);
    this.callTimer.unref();
    this.closed = false;
    clearTimeout(this.resumeTimer);
    const startedAt = now();
    this.resumeTimer = setTimeout(() => {
      void this.telling
        .resumePushes(startedAt)
        .catch((error: Error) =>
          console.warn(
            `[power-chat] couldn't go on notifying: ${error.message}`,
          ),
        );
    }, RESUME_PUSHES_AFTER_MS);
    this.resumeTimer.unref();
    void this.standing.catchUpWithBans();
    this.openForPeople();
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
    this.openForAnswers();
    this.outgoing.start(box);
    this.openForComputers();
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
    this.tables.catchingUp.stop();
    this.stopTending();
    this.close();
    await this.webhooks.stop();
    await this.outgoing.stop();
    await this.bots.stop();
    await super.onDisconnect();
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
    const mayRead = this.access.readerOf(address, claimed);
    const readable = async (ids: readonly string[]) => {
      const messages = await this.finding.findMessages([...new Set(ids)]);
      const may = await Promise.all(
        messages.map((message) => mayRead(message).catch(() => false)),
      );
      return messages.filter((_, i) => may[i]);
    };
    const asked = await readable(messageIds.slice(0, MAX_PREVIEWED));
    const closed = await this.previews
      .closedFor(
        asked.map(({ id }) => id),
        this.callers.actorFor(address, claimed),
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
    const caller = this.callers.actorFor(address, claimed);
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
    const message = await this.finding.findMessage(messageId);
    // A chat that can't be loaded is one that can't be read.
    const mayRead = (of: MessageDto) =>
      this.access
        .readerOf(
          address,
          claimed,
        )(of)
        .catch(() => false);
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
    const message = await this.finding.findMessage(messageId);
    if (!message || !looksUpLinks()) return missing();
    if (!(await this.access.readerOf(address, claimed)(message)))
      return missing();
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
    (ids) => this.finding.messagesNow(ids),
  );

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
    const { state } = await this.servers.loadServer(read, place.serverId);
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
    const state = await this.access.requireMember(read, serverId, actor);
    const { conversation } = await this.servers.loadServer(read, serverId);
    if (conversation) await this.access.assertNotBlocked(conversation, actor);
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
    const [message] = await this.finding.messagesNow([messageId]);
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
      picturesPath: this.callers.checksIdentity() ? "/pictures" : null,
      summarizedBy: summary && summarizedBy(summary),
      checksIdentity: this.callers.checksIdentity(),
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
      chat: (serverId) => this.servers.chatNow(serverId),
      conversation: async (id) => {
        try {
          return (await this.servers.loadServer(read(), id)).conversation;
        } catch (error) {
          if (await this.servers.isThere(id)) throw error;
          return null;
        }
      },
      isGone: (serverId) => this.servers.isChatGone(serverId),
      isShutOut: (placeId, userId) => this.access.isOutOf(placeId, userId),
      isBanned: async (serverId, userId) =>
        (await this.door.rules(serverId)).banned.has(userId),
      isBlocked: async (conversation, userId) => {
        try {
          await this.access.assertNotBlocked(conversation, userId);
          return false;
        } catch (error) {
          const { extensions } = error as { extensions?: { code?: unknown } };
          if (extensions?.code === "NOT_DELIVERED") return true;
          throw error;
        }
      },
      people: (serverId, state) => this.names.withFormerNames(serverId, state),
      formerNames: async (serverId, { members }) =>
        formerNames(await this.tables.profiles(), serverId, members),
      change: (serverId, changes) => this.changeForBots(serverId, changes),
      changeGroup: (groupId, actor, change) =>
        this.talks.changeConversation(
          this.ownWriter.ready(),
          groupId,
          actor,
          (group) => {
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
          },
        ),
      canPost: () => serverWriter() !== undefined,
      find: (ids) => this.finding.messagesNow(ids),
      page: async (of) => {
        const listed = await pageOf(this.tables.index(), of).catch(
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
        const messages = (await this.finding.messagesNow([...ids]))
          .filter((m) => !m.deleted)
          .sort((a, b) => (isBefore(a, b) ? -1 : 1));
        return of.after
          ? messages.slice(0, of.limit)
          : messages.slice(-of.limit);
      },
      search: async (what) =>
        this.finding.messagesNow(await searchOf(this.tables.index(), what)),
      bytesOf: async (message, file) => {
        const client = serverAttachments();
        const whole = (
          await this.finding.findMessage(message.id)
        )?.attachments.find(({ id }) => id === file.id);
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
        const clients = this.ownWriter.unasked();
        if (!clients) throw new Error("the archive drive isn't ready");
        // Before a restart it had arrived already.
        if (await this.finding.findMessage(message.id)) return;
        const { state, conversation } = await this.servers.loadServer(
          clients.read,
          message.serverId,
        );
        // Before anyone's page hears of it.
        if (isQuiet) told().hush(message.id);
        const { message: stored, posted } = await this.messages.storeMessage(
          clients,
          {
            ...message,
            createdAt: now(),
            reply: replyTo
              ? await this.finding.findMessage(replyTo.id)
              : undefined,
            files: files.map(({ ref, ...file }) => ({
              ...file,
              file: ref as `attachment://v${number}:${string}`,
            })),
            mayBeThere: true,
          },
          conversation,
        );
        if (posted && !isQuiet) this.telling.notifyOf(stored, state);
      },
      edit: async (id, content) => {
        const clients = this.ownWriter.unasked();
        const message = await this.finding.findMessage(id);
        if (!clients) throw new Error("the archive drive isn't ready");
        if (!message || message.deleted || message.content === content) return;
        const editedAt = now();
        await this.messages.applyToMessage(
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
      needs: (task, botName) => this.telling.notifyOfAsk(task, botName),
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
    const clients = this.ownWriter.ready();
    const former: Array<{ id: string; name: string }> = [];
    await withLock(`server:${serverId}`, async () => {
      const { state } = await this.servers.loadServer(clients.read, serverId);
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
          await this.tables.profiles(),
          serverId,
          id,
          name,
          Date.now(),
        );
      }
    });
    for (const { id } of former) {
      await this.talks.renameInConversations(clients, serverId, id);
    }
  }

  /** The caller of a call that only a chat's administrators may make. */
  async botKeeper(
    request: Context,
    { serverId, userId }: { serverId: string; userId: string },
  ): Promise<By> {
    const { state, actor } = await this.access.moderator(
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
    const vouch = (chat: ServerState) =>
      this.access.assertVouchedFor(request, chat);
    return { ...by, vouch };
  }

  /** The caller in a chat or a conversation; null if they aren't in it. */
  private async placeCaller(
    request: Context,
    serverId: string,
    userId: string,
  ): Promise<ChangesBy | null> {
    const actor = this.callers.actor(request, userId);
    await this.access.assertCanUseServer(serverId, request, actor, "ANY");
    const { state } = await this.access.viewOf(
      request.clients.read,
      serverId,
      actor,
    );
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
    const botChange = await this.access
      .viewOf(read, serverId, viewer)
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
          const { state, document } = await this.servers.glance(serverId);
          return isMarkedDeleted(document) ? null : state;
        } catch (error) {
          if (await this.servers.isThere(serverId)) throw error;
          return null;
        }
      },
      isGone: (serverId) => this.servers.isChatGone(serverId),
      isKeptOut: async (serverId, userId) =>
        (await this.access.refusal(
          serverId,
          RENOWN_ADDRESS.test(userId) ? userId : undefined,
          userId,
        )) !== null,
      people: (serverId, state) => this.names.withFormerNames(serverId, state),
      formerNames: (serverId, state) => this.names.namesBefore(serverId, state),
      canPost: () => serverWriter() !== undefined,
      post: async (message, state) => {
        const clients = this.ownWriter.unasked();
        if (!clients) throw new Error("the archive drive isn't ready");
        // Sent again, though it had arrived.
        if (message.mayBeThere && (await this.finding.findMessage(message.id)))
          return;
        const { message: stored, posted } = await this.messages.storeMessage(
          clients,
          { ...message, createdAt: now() },
          null,
        );
        if (posted) this.telling.notifyOf(stored, state);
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
      chat: (serverId) => this.servers.chatNow(serverId),
      isGone: (serverId) => this.servers.isChatGone(serverId),
      isShutOut: (serverId, userId) => this.access.isOutOf(serverId, userId),
      people: (serverId, state) => this.names.withFormerNames(serverId, state),
      formerNames: (serverId, state) => this.names.namesBefore(serverId, state),
      find: (messageId) => this.finding.findMessage(messageId),
      canPost: () => serverWriter() !== undefined,
      post: async ({ replyToId, ...message }) => {
        const clients = this.ownWriter.unasked();
        if (!clients) throw new Error("the archive drive isn't ready");
        if (message.mayBeThere && (await this.finding.findMessage(message.id)))
          return;
        const { state } = await this.servers.loadServer(
          clients.read,
          message.serverId,
        );
        const reply = await this.finding.findMessage(replyToId);
        const { message: stored, posted } = await this.messages.storeMessage(
          clients,
          { ...message, createdAt: now(), reply },
          null,
        );
        if (posted) this.telling.notifyOf(stored, state);
      },
      react: (messageId, emoji, userId) =>
        this.reactAs(messageId, emoji, userId),
      provesPeople: () => this.callers.checksIdentity(),
      answersAt: () =>
        this.answersPath && this.knowsAddress()
          ? withoutAt(`${this.http.baseUrl}${this.answersPath}`)
          : null,
      linkTo: async ({ id, serverId, channelId }) => {
        if (!this.knowsAddress()) return null;
        const { read } = this.clientsOf(undefined);
        const driveId = await this.servers.serverDriveId(read, serverId);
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

  /** Has a bot or a webhook react to a message. */
  private async reactAs(messageId: string, emoji: string, userId: string) {
    const clients = this.ownWriter.unasked();
    const message = await this.finding.findMessage(messageId);
    if (!clients || !message) throw new Error("The message is gone");
    await this.messages.applyToMessage(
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
    const message = await this.finding.findMessage(messageId);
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
    if (!(await this.access.readerOf(address, claimed)(at))) return missing();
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

  /** A bot's task, for whoever can read where it is. Null for all others. */
  async taskFor(request: Context, taskId: string, claimed: string) {
    const task = await this.bots.taskRow(taskId);
    if (!task) return null;
    const { place_id: placeId, channel_id: channelId } = task;
    const { read } = request.clients;
    const viewer = this.callers.actor(request, claimed);
    try {
      await this.access.assertCanUseServer(placeId, request, viewer, "ANY");
      const { state, conversation } = await this.servers.loadServer(
        read,
        placeId,
      );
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
    await this.access.assertNotBlocked(conversation, viewer);
    const name = state.members.find(({ id }) => id === viewer)?.name ?? "";
    return { ...at, person: { id: viewer, name } };
  }

  /** A page of a channel, as the caller may see it. */
  async page(
    request: Context,
    args: {
      serverId: string;
      channelId: string;
      before?: string | null | undefined;
      after?: string | null | undefined;
      limit?: number | null | undefined;
      viewerId?: string | null | undefined;
    },
  ) {
    await this.access.assertCanUseServer(
      args.serverId,
      request,
      this.callers.actor(request, args.viewerId ?? ""),
      "ANY",
    );
    await this.access.assertCanReadChannel(
      request.clients.read,
      args.serverId,
      args.channelId,
      this.callers.actor(request, args.viewerId ?? ""),
    );
    const start = performance.now();
    const limit = Math.min(Math.max(args.limit ?? 50, 1), 200);
    let query = this.tables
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
        eb(eb.refTuple("created_at", "message_id"), ">", eb.tuple(at, id)),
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
          eb(eb.refTuple("created_at", "message_id"), "<", eb.tuple(at, id)),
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
          this.archive.archiveReads(request.clients.read),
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
      this.finding.toDtos(rows),
      this.finding.channelTotal(args.channelId),
      // Older pages lack nothing.
      !args.before && !hasNewer
        ? this.tables.catchingUp.inChannel(args.channelId)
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
  }

  /** The page of a channel that a message stands on. */
  async around(
    request: Context,
    args: {
      serverId: string;
      messageId: string;
      limit?: number | null | undefined;
      viewerId?: string | null | undefined;
    },
  ) {
    await this.access.assertCanUseServer(
      args.serverId,
      request,
      this.callers.actor(request, args.viewerId ?? ""),
      "ANY",
    );
    const start = performance.now();
    const half = Math.min(Math.max(args.limit ?? 25, 1), 100);
    const target = await this.tables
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
    await this.access.assertCanReadChannel(
      request.clients.read,
      args.serverId,
      target.channel_id,
      this.callers.actor(request, args.viewerId ?? ""),
    );
    const tuple = [target.created_at, target.message_id] as const;
    const [older, newer] = await Promise.all([
      this.tables
        .index()
        .selectFrom("messages")
        .selectAll()
        .where("channel_id", "=", target.channel_id)
        .where((eb) =>
          eb(eb.refTuple("created_at", "message_id"), "<", eb.tuple(...tuple)),
        )
        .orderBy("created_at", "desc")
        .orderBy("message_id", "desc")
        .limit(half + 1)
        .execute(),
      this.tables
        .index()
        .selectFrom("messages")
        .selectAll()
        .where("channel_id", "=", target.channel_id)
        .where((eb) =>
          eb(eb.refTuple("created_at", "message_id"), ">", eb.tuple(...tuple)),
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
      this.finding.toDtos(rows),
      this.finding.channelTotal(target.channel_id),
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
  }

  /** Messages with these words, in what the caller may read. */
  async search(
    request: Context,
    args: {
      serverId: string;
      query: string;
      channelId?: string | null | undefined;
      limit?: number | null | undefined;
      viewerId?: string | null | undefined;
    },
  ) {
    await this.access.assertCanUseServer(
      args.serverId,
      request,
      this.callers.actor(request, args.viewerId ?? ""),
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
    const { visible } = await this.access.viewOf(
      request.clients.read,
      args.serverId,
      this.callers.actor(request, args.viewerId ?? ""),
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
    let base = this.tables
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
      base.selectAll().orderBy("created_at", "desc").limit(limit).execute(),
      base
        .select("message_id")
        .limit(CAP + 1)
        .execute(),
    ]);
    return {
      messages: await this.finding.toDtos(rows),
      total: Math.min(counted.length, CAP),
      totalCapped: counted.length > CAP,
      tookMs: ms(start),
    };
  }

  /** How much a server holds, for its overview. */
  async stats(
    request: Context,
    args: {
      serverId: string;
      channelId?: string | null | undefined;
      viewerId?: string | null | undefined;
    },
  ) {
    await this.access.assertCanUseServer(
      args.serverId,
      request,
      this.callers.actor(request, args.viewerId ?? ""),
      "ANY",
    );
    const { visible } = await this.access.viewOf(
      request.clients.read,
      args.serverId,
      this.callers.actor(request, args.viewerId ?? ""),
    );
    const start = performance.now();
    const [perChannel, sealed, reactions, recent] = await Promise.all([
      this.tables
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
      this.tables
        .index()
        .selectFrom("buckets")
        .select((eb) => eb.fn.countAll<number>().as("count"))
        .where("server_id", "=", args.serverId)
        .where("sealed", "=", true)
        .executeTakeFirst(),
      this.tables
        .index()
        .selectFrom("reactions")
        .select((eb) => eb.fn.countAll<number>().as("count"))
        .executeTakeFirst(),
      (args.channelId
        ? this.tables
            .index()
            .selectFrom("buckets")
            .selectAll()
            .where("server_id", "=", args.serverId)
            .where("channel_id", "=", args.channelId)
            .orderBy("sequence", "desc")
            .limit(72)
        : this.tables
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
  }

  /** Takes a message, stores it, and tells whoever is to hear of it. */
  async post(
    request: Context,
    args: {
      serverId: string;
      channelId: string;
      content: string;
      authorId: string;
      authorName: string;
      authorColor?: string | null | undefined;
      replyToId?: string | null | undefined;
      id?: string | null | undefined;
      attachments?: string | null | undefined;
    },
  ) {
    await this.access.assertCanUseServer(
      args.serverId,
      request,
      this.callers.actor(request, args.authorId),
      "ANY",
    );
    const clients = request.clients;
    const actor = this.callers.actor(request, args.authorId);
    const { state, conversation } = await this.servers.loadServer(
      clients.read,
      args.serverId,
    );
    if (!isMember(state, actor)) {
      throw new ForbiddenError("to post on a server you haven't joined");
    }
    if (!canPostIn(state, actor, args.channelId)) {
      throw new ForbiddenError("to post in this channel");
    }
    await this.access.assertNotBlocked(conversation, actor);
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
      const known = await this.finding.findMessage(args.id);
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
      ? await this.finding.findMessageIn(args.serverId, args.replyToId)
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
      : await this.names.shownAs(request, args.serverId, actor, {
          name: args.authorName,
        });
    const authorName = member?.name ?? shown?.name ?? args.authorName;
    const authorColor = member?.avatarColor ?? args.authorColor ?? null;
    const { message, posted } = await this.messages.storeMessage(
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
      this.telling.notifyOf(message, state);
      this.bots.heard(message, state, conversation);
      this.outgoing.heard(
        message,
        conversation !== null,
        this.callers.vouched(request),
      );
    }
    return message;
  }

  /** Writes the caller's own message anew. */
  async edit(
    request: Context,
    args: {
      serverId: string;
      messageId: string;
      content: string;
      actorId: string;
    },
  ) {
    const read = once(request.clients.read);
    await this.access.assertCanUseServer(
      args.serverId,
      request,
      this.callers.actor(request, args.actorId),
      "ANY",
    );
    const actor = this.callers.actor(request, args.actorId);
    await this.access.requireMember(read, args.serverId, actor);
    const { conversation } = await this.servers.loadServer(read, args.serverId);
    await this.access.assertNotBlocked(conversation, actor);
    const message = await this.finding.findMessageIn(
      args.serverId,
      args.messageId,
    );
    if (message.authorId !== actor) {
      throw new ForbiddenError("to edit someone else's message");
    }
    if (isCallNote(message.id)) {
      throw new ForbiddenError("to edit what became of a call");
    }
    await this.access.assertCanReadChannel(
      read,
      args.serverId,
      message.channelId,
      actor,
    );
    return this.messages.applyToMessage(
      request.clients,
      message,
      MessageBucket.actions.editMessage({
        id: message.id,
        content: args.content,
        editedAt: now(),
      }),
      "MESSAGE_UPDATED",
    );
  }

  /** Deletes a message, and what hangs on it. */
  async remove(
    request: Context,
    args: { serverId: string; messageId: string; actorId: string },
  ) {
    await this.access.assertCanUseServer(
      args.serverId,
      request,
      this.callers.actor(request, args.actorId),
      "ANY",
    );
    const actor = this.callers.actor(request, args.actorId);
    const state = await this.access.requireMember(
      request.clients.read,
      args.serverId,
      actor,
    );
    const message = await this.finding.findMessageIn(
      args.serverId,
      args.messageId,
    );
    const level = channelLevel(
      state,
      actor,
      state.channels.find((c) => c.id === message.channelId),
    );
    const moderates = can(state, actor, "MANAGE_MESSAGES") || level === "ADMIN";
    if (
      message.authorId === actor
        ? !atLeast(level, "READ") && !moderates
        : !moderates
    ) {
      throw new ForbiddenError("to delete this message");
    }
    const deleted = await this.messages.applyToMessage(
      request.clients,
      message,
      MessageBucket.actions.deleteMessage({
        id: message.id,
        deletedAt: now(),
      }),
      "MESSAGE_DELETED",
    );
    await this.forgetPreviewsOf(message.id);
    // Its pin is left out from now on; the row is only tidied up.
    await this.pins.remove(message.id).catch(() => undefined);
    await this.bots
      .messageGone(message.id)
      .catch((error: Error) =>
        console.warn(`[power-chat] couldn't end a task: ${error.message}`),
      );
    return deleted;
  }

  /** Adds a reaction, or takes it back. */
  async react(
    request: Context,
    args: {
      serverId: string;
      messageId: string;
      emoji: string;
      userId: string;
      add: boolean;
    },
  ) {
    const read = once(request.clients.read);
    await this.access.assertCanUseServer(
      args.serverId,
      request,
      this.callers.actor(request, args.userId),
      "ANY",
    );
    const actor = this.callers.actor(request, args.userId);
    await this.access.requireMember(
      read,
      args.serverId,
      actor,
      "ADD_REACTIONS",
    );
    const { conversation } = await this.servers.loadServer(read, args.serverId);
    await this.access.assertNotBlocked(conversation, actor);
    const message = await this.finding.findMessageIn(
      args.serverId,
      args.messageId,
    );
    await this.access.assertCanReadChannel(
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
    return this.messages.applyToMessage(
      request.clients,
      message,
      args.add
        ? MessageBucket.actions.addReaction(input)
        : MessageBucket.actions.removeReaction(input),
      "MESSAGE_UPDATED",
    );
  }

  /** Fills a server with messages, to try it out. */
  async seed(
    request: Context,
    args: { serverId: string; count: number; actorId: string },
  ) {
    await this.access.assertCanUseServer(
      args.serverId,
      request,
      this.callers.actor(request, args.actorId),
    );
    const start = performance.now();
    const clients = request.clients;
    const actor = this.callers.actor(request, args.actorId);
    const { state } = await this.servers.loadServer(
      clients.read,
      args.serverId,
    );
    if (!can(state, actor, "MANAGE_SERVER")) {
      throw new ForbiddenError("to seed history without MANAGE_SERVER");
    }
    await this.ensureCast(clients, args.serverId, state);
    const channels = state.channels.filter((c) => c.kind !== "VOICE");
    if (channels.length === 0) {
      return { written: 0, buckets: 0, tookMs: ms(start) };
    }
    const total = Math.min(Math.max(args.count, 0), MAX_SEED_PER_CALL);
    // Seed the template's channels only, so channels people add stay
    // theirs; a server without them gets every text channel seeded.
    const known = channels.map((c) => SEED_WEIGHTS[c.name] ?? 0);
    const weights = known.some((w) => w > 0) ? known : channels.map(() => 1);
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
      const floor = await this.channelFloor(channel.id);
      const messages = generateMessages(
        channel.name,
        count,
        floor.minMs - 60_000,
        generateId,
      );
      const chunks: (typeof messages)[] = [];
      for (let end = messages.length; end > 0; end -= BUCKET_CAPACITY) {
        chunks.push(messages.slice(Math.max(0, end - BUCKET_CAPACITY), end));
      }
      let sequence = floor.minSequence;
      for (const chunk of chunks) {
        sequence -= 1;
        const seq = sequence;
        buckets += 1;
        jobs.push(() =>
          this.writeSealedBucket(clients, args.serverId, channel, seq, chunk),
        );
      }
      cache().floors.set(channel.id, {
        minMs: Date.parse(messages[0].createdAt),
        minSequence: sequence,
      });
    }
    await runPool(jobs, 2);
    return { written: total, buckets, tookMs: ms(start) };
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
        resolve: ({ args, request, subgraph }) => subgraph.page(request, args),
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
        resolve: ({ args, request, subgraph }) =>
          subgraph.around(request, args),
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
        resolve: ({ args, request, subgraph }) =>
          subgraph.search(request, args),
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
        resolve: ({ args, request, subgraph }) => subgraph.stats(request, args),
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
          const viewer = subgraph.callers.actor(request, args.viewerId ?? "");
          await subgraph.access.assertCanUseServer(
            args.serverId,
            request,
            viewer,
            "ANY",
          );
          await subgraph.access.assertCanReadChannel(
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
          const actor = subgraph.callers.actor(request, args.actorId);
          await subgraph.access.assertCanUseServer(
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
          const { state } = await subgraph.access.moderator(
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
          await subgraph.access.moderator(
            request,
            serverId,
            userId,
            "ADMINISTRATOR",
          );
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
          const viewer = subgraph.callers.actor(request, args.viewerId);
          await subgraph.access.assertCanUseServer(
            args.serverId,
            request,
            viewer,
          );
          await subgraph.access.requireMember(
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
          const { state, actor } = await subgraph.access.moderator(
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
          const { state, actor } = await subgraph.access.moderator(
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
          const { state } = await subgraph.access.moderator(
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
          await subgraph.access.moderator(
            request,
            serverId,
            userId,
            "ADMINISTRATOR",
          );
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
          await subgraph.access.moderator(
            request,
            serverId,
            userId,
            "ADMINISTRATOR",
          );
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
          const actor = subgraph.callers.actor(request, args.viewerId);
          await subgraph.access.assertCanUseServer(serverId, request, actor);
          const state = await subgraph.access.requireMember(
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
          const viewer = subgraph.callers.actor(request, args.viewerId);
          await subgraph.access.assertCanUseServer(
            serverId,
            request,
            viewer,
            "ANY",
          );
          const { state, visible } = await subgraph.access.viewOf(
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
          const actor = subgraph.callers.actor(request, args.viewerId);
          await subgraph.access.assertCanUseServer(
            serverId,
            request,
            actor,
            "ANY",
          );
          const { state } = await subgraph.access.viewOf(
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
          const viewer = subgraph.callers.actor(request, args.viewerId);
          await subgraph.access.assertCanUseServer(
            serverId,
            request,
            viewer,
            "ANY",
          );
          const { state, visible } = await subgraph.access.viewOf(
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
          const actor = subgraph.callers.actor(request, args.userId);
          await subgraph.access.assertCanUseServer(
            serverId,
            request,
            actor,
            "ANY",
          );
          const state = await subgraph.access.requireMember(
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
          const actor = subgraph.callers.actor(request, args.userId);
          await subgraph.access.assertCanUseServer(serverId, request, actor);
          const state = await subgraph.access.requireMember(
            request.clients.read,
            serverId,
            actor,
          );
          if (!quiet) subgraph.access.assertVouchedFor(request, state);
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
          const viewer = subgraph.callers.actor(request, args.viewerId ?? "");
          await subgraph.access.assertCanUseServer(
            args.serverId,
            request,
            viewer,
            "ANY",
          );
          const { read } = request.clients;
          if (args.fresh && subgraph.callers.vouched(request)) {
            await subgraph.names.book.latest(viewer);
            if (!(await subgraph.servers.isConversation(read, args.serverId))) {
              // The names known so far do, should this fail.
              await subgraph.names
                .takeRenownNames(args.serverId)
                .catch(() => undefined);
            }
          }
          subgraph.names.tendProfiles(args.serverId);
          return subgraph.names.profilesIn(read, args.serverId, viewer);
        },
      }),

      schema.query("powerChatOwnProfile", {
        description:
          "The signed-in caller's name at Renown. Null for guests, and on a Switchboard that doesn't check identity.",
        args: {},
        type: ph.ref(PowerChatOwnProfile),
        resolve: async ({ request, subgraph }) => {
          const address = request.user?.address;
          if (!address || !subgraph.callers.vouched(request)) return null;
          const profile = await subgraph.names.book.latest(
            address.toLowerCase(),
          );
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
          await subgraph.access.assertCanUseServer(
            args.serverId,
            request,
            subgraph.callers.actor(request, args.viewerId ?? ""),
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
          await subgraph.access.assertCanUseServer(
            args.serverId,
            request,
            subgraph.callers.actor(request, args.viewerId ?? ""),
            "ANY",
          );
          return subgraph.unread.unreadOf(
            request.clients.read,
            args.serverId,
            subgraph.callers.actor(request, args.viewerId ?? ""),
          );
        },
      }),

      schema.query("powerChatPushSettings", {
        description:
          "What the signed-in caller wants to be notified of in a server.",
        args: { serverId: ph.String({ required: true }) },
        type: ph.ref(PowerChatPushSettings, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const user = await subgraph.devices.pushMember(
            request,
            args.serverId,
            "ANY",
          );
          return subgraph.devices.pushSettings(user, args.serverId);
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
          const user = await subgraph.devices.pushMember(
            request,
            args.serverId,
          );
          return saveSubscription(
            await subgraph.tables.pushes(),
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
          subgraph.telling.mayTell(subgraph.devices.pushUser(request), {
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
          const user = await subgraph.devices.pushMember(
            request,
            args.serverId,
          );
          return subgraph.devices.testPush(user, args.serverId, args.endpoint);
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
            await subgraph.tables.pushes(),
            args.endpoint,
            subgraph.devices.pushUser(request),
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
          const user = await subgraph.devices.pushMember(
            request,
            args.serverId,
            "ANY",
          );
          if (!LEVELS.includes(args.level as Level)) {
            throw new GraphQLError("The level is ALL, MENTIONS or NOTHING.");
          }
          await setPreference(
            await subgraph.tables.pushes(),
            user,
            args.serverId,
            "",
            { level: args.level as Level },
          );
          return subgraph.devices.pushSettings(user, args.serverId);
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
          const user = await subgraph.devices.pushMember(
            request,
            args.serverId,
            "ANY",
          );
          if (args.channelId) {
            const { visible } = await subgraph.access.viewOf(
              request.clients.read,
              args.serverId,
              user,
            );
            if (!visible.has(args.channelId)) {
              throw new ForbiddenError("to mute this channel");
            }
          }
          await setPreference(
            await subgraph.tables.pushes(),
            user,
            args.serverId,
            args.channelId ?? "",
            { mutedUntil: muteUntil(args.minutes, Date.now()) },
          );
          return subgraph.devices.pushSettings(user, args.serverId);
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
        resolve: ({ args, request, subgraph }) =>
          subgraph.unread.markSeen(request, args),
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
          await subgraph.access.assertCanUseServer(
            args.serverId,
            request,
            subgraph.callers.actor(request, args.viewerId ?? ""),
            "ANY",
          );
          return subgraph.here.presenceFor(
            request.clients.read,
            args.serverId,
            subgraph.callers.actor(request, args.viewerId ?? ""),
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
        resolve: ({ args, request, subgraph }) =>
          subgraph.joining.ensureServer(request, args),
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
        resolve: ({ args, request, subgraph }) =>
          subgraph.joining.join(request, args),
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
          await subgraph.access.assertCanUseServer(args.serverId, request);
          const address = request.user?.address;
          if (!address || !subgraph.callers.vouched(request)) {
            throw new GraphQLError("Sign in with Renown to choose a name.", {
              extensions: { code: "SIGN_IN" },
            });
          }
          if (
            !(await subgraph.names.book.choose(
              address.toLowerCase(),
              args.kind,
            ))
          ) {
            throw new GraphQLError("Renown has no such name for you now.", {
              extensions: { code: "NO_SUCH_NAME" },
            });
          }
          // The person's other chats follow the next time someone is there.
          await subgraph.names.takeRenownNames(args.serverId, request.clients);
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
        resolve: ({ args, request, subgraph }) =>
          subgraph.managing.manage(request, args),
      }),

      schema.query("powerChatModeration", {
        description:
          "Who is banned from a server, and whether it lets guests in. For who may manage the server.",
        args: {
          serverId: ph.String({ required: true }),
          actorId: ph.String({ required: true }),
        },
        type: ph.ref(PowerChatModeration, { required: true }),
        resolve: ({ args, request, subgraph }) =>
          subgraph.bans.overview(request, args),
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
          const { actor, state } = await subgraph.access.moderator(
            request,
            args.serverId,
            args.actorId,
          );
          return subgraph.bans.banEffect(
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
          const { actor, state } = await subgraph.access.moderator(
            request,
            args.serverId,
            args.actorId,
          );
          // Both or neither: asked before anyone is banned.
          if (args.keepGuestsOut) {
            subgraph.bans.assertMayCloseToGuests(request, state);
          }
          const userId = RENOWN_ADDRESS.test(args.userId)
            ? args.userId.toLowerCase()
            : args.userId.slice(0, 255);
          await subgraph.bans.ban(
            request.clients,
            args.serverId,
            actor,
            userId,
            args.reason ?? "",
          );
          if (args.keepGuestsOut) {
            await subgraph.bans.setGuests(args.serverId, false);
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
          const { actor } = await subgraph.access.moderator(
            request,
            args.serverId,
            args.actorId,
          );
          await subgraph.bans.closeDrive(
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
          const { actor } = await subgraph.access.moderator(
            request,
            args.serverId,
            args.actorId,
          );
          // Their open window tries the door again.
          await subgraph.bans.unban(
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
          const { state } = await subgraph.access.moderator(
            request,
            args.serverId,
            args.actorId,
          );
          if (!args.allowed)
            subgraph.bans.assertMayCloseToGuests(request, state);
          await subgraph.bans.setGuests(args.serverId, args.allowed);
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
        resolve: ({ args, request, subgraph }) => subgraph.post(request, args),
      }),

      schema.mutation("powerChatEdit", {
        args: {
          serverId: ph.String({ required: true }),
          messageId: ph.String({ required: true }),
          content: ph.String({ required: true }),
          actorId: ph.String({ required: true }),
        },
        type: ph.ref(PowerChatMessage, { required: true }),
        resolve: ({ args, request, subgraph }) => subgraph.edit(request, args),
      }),

      schema.mutation("powerChatDelete", {
        args: {
          serverId: ph.String({ required: true }),
          messageId: ph.String({ required: true }),
          actorId: ph.String({ required: true }),
        },
        type: ph.ref(PowerChatMessage, { required: true }),
        resolve: ({ args, request, subgraph }) =>
          subgraph.remove(request, args),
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
        resolve: ({ args, request, subgraph }) => subgraph.react(request, args),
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
        resolve: ({ args, request, subgraph }) =>
          subgraph.here.typing(request, args),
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
        resolve: ({ args, request, subgraph }) =>
          subgraph.here.heartbeat(request, args),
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
          await subgraph.access.assertCanUseServer(
            args.serverId,
            request,
            subgraph.callers.actor(request, args.userId),
            "ANY",
          );
          if (!isEmoji(args.emoji)) return false;
          const userId = subgraph.voice.voiceUser(request, args.userId);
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
          await subgraph.access.assertCanUseServer(
            args.serverId,
            request,
            subgraph.callers.actor(request, args.userId),
          );
          return subgraph.listRecordings(
            request.clients.read,
            args.serverId,
            args.channelId,
            subgraph.callers.actor(request, args.userId),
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
          await subgraph.access.assertCanUseServer(
            args.serverId,
            request,
            subgraph.callers.actor(request, args.userId),
          );
          const read = request.clients.read;
          const { row } = await subgraph.recordingFor(
            read,
            args.serverId,
            args.recordingId,
            subgraph.callers.actor(request, args.userId),
          );
          if (row.state !== "READY" && row.state !== "INCOMPLETE") return [];
          const db = await subgraph.tables.recordings();
          const [lines, people, nameNow] = await Promise.all([
            linesOf(db, row.id),
            answersOf(db, row.id),
            subgraph.names.namesNow(row.server_id),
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
          await subgraph.access.assertCanUseServer(
            args.serverId,
            request,
            subgraph.callers.actor(request, args.userId),
          );
          return subgraph.record(
            request.clients,
            args.serverId,
            args.channelId,
            subgraph.voice.voiceUser(request, args.userId),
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
          const db = await subgraph.tables.recordings();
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
          const db = await subgraph.tables.recordings();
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
          const db = await subgraph.tables.recordings();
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
          await subgraph.access.assertCanUseServer(
            args.serverId,
            request,
            subgraph.callers.actor(request, args.userId),
            "ANY",
          );
          const id = subgraph.voice.voiceUser(request, args.userId);
          const shown = await subgraph.names.shownAs(
            request,
            args.serverId,
            id,
            {
              name: args.userName,
            },
          );
          return subgraph.voice.joinVoice(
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
        resolve: ({ args, request, subgraph }) => subgraph.seed(request, args),
      }),

      schema.query("powerChatConversationsCatchingUp", {
        description:
          "Whether conversations or messages in them are stored and not listed yet, as after an update of the Switchboard. Nothing is lost.",
        args: {
          viewerId: ph.String({ required: true }),
        },
        type: ph.Boolean({ required: true }),
        resolve: ({ args, request, subgraph }) =>
          subgraph.tables.catchingUp.inConversationsOf(
            subgraph.talks.correspondent(request, args.viewerId),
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
          const viewer = subgraph.talks.correspondent(request, args.viewerId);
          return subgraph.talkList.listConversations(viewer);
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
          subgraph.ringing.callsOf(
            subgraph.talks.correspondent(request, args.viewerId),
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
          await subgraph.access.assertCanUseServer(
            args.serverId,
            request,
            subgraph.callers.actor(request, args.userId),
            "ANY",
          );
          await subgraph.ringing.ringOthers(
            request.clients,
            args.serverId,
            subgraph.voice.voiceUser(request, args.userId),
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
          await subgraph.access.assertCanUseServer(
            args.serverId,
            request,
            subgraph.callers.actor(request, args.userId),
            "ANY",
          );
          return subgraph.ringing.calls.answer(
            args.serverId,
            subgraph.voice.voiceUser(request, args.userId),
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
          const actor = subgraph.talks.correspondent(request, args.actorId);
          await subgraph.access.assertCanUseServer(
            args.serverId,
            request,
            actor,
          );
          return subgraph.talks.startConversation(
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
          const actor = subgraph.talks.correspondent(request, args.actorId);
          await subgraph.access.assertCanUseServer(
            args.serverId,
            request,
            actor,
          );
          await subgraph.talks.addToConversation(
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
          const actor = subgraph.talks.correspondent(request, args.actorId);
          const isBot = isBotMember(args.userId);
          const userId = isBot
            ? args.userId
            : subgraph.callers.actorFor(undefined, args.userId) ||
              args.userId.toLowerCase();
          await subgraph.talks.changeConversation(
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
          const actor = subgraph.talks.correspondent(request, args.actorId);
          await subgraph.talks.changeConversation(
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
          const actor = subgraph.talks.correspondent(request, args.actorId);
          await subgraph.access.assertCanUseServer(
            args.conversationId,
            request,
            actor,
            "ANY",
          );
          await closeConversation(
            await subgraph.tables.personal(),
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
          const actor = subgraph.talks.correspondent(request, args.actorId);
          const userId = args.userId.toLowerCase().slice(0, 255);
          if (userId === actor) {
            throw new GraphQLError("You can't block yourself.");
          }
          await setBlocked(
            await subgraph.tables.personal(),
            actor,
            userId,
            args.blocked,
            now(),
          );
          // A call they are in ends too.
          void subgraph.voice.checkVoice();
          return true;
        },
      }),

      schema.subscription("powerChatMyEvents", {
        description:
          "Live events of all the caller's direct conversations and groups.",
        args: { viewerId: ph.String({ required: true }) },
        type: ph.ref(PowerChatEvent, { required: true }),
        subscribe: ({ args, request, subgraph }) => {
          const viewer = subgraph.talks.correspondent(request, args.viewerId);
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
          await subgraph.access.assertCanUseServer(
            args.serverId,
            request,
            subgraph.callers.actor(request, args.viewerId ?? ""),
            "ANY",
          );
          const viewer = subgraph.callers.actor(request, args.viewerId ?? "");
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
      const server = await this.servers.glance(serverId);
      if (last?.server !== server) {
        // They may have lost the drive, or left, since they opened the stream.
        const barred = await this.access.barred(
          serverId,
          address,
          viewer,
          server,
        );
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
      this.tables
        .index()
        .selectFrom("messages")
        .select("created_at")
        .where("channel_id", "=", channelId)
        .orderBy("created_at", "asc")
        .limit(1)
        .executeTakeFirst(),
      this.tables
        .index()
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
    const bucketId = await this.buckets.createBucket(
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
