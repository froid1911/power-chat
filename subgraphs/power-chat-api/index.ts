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
import type { ChatApi, Schema } from "./chat-api.js";
import {
  type Context,
  type SchemaBuilder,
  Subgraph,
  type SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { Access } from "./access/access.js";
import { Bans } from "./access/bans.js";
import { BotCallers } from "./access/bot-callers.js";
import { Callers } from "./access/callers.js";
import { ChannelGrants } from "./access/channel-grants.js";
import { DriveRights } from "./access/drive-rights.js";
import { Entrance } from "./access/entrance.js";
import { accessEntries } from "./access/graphql.js";
import { Standing } from "./access/standing.js";
import { KeyBox } from "./bot-ai/index.js";
import { botAppEntries } from "./bots-graphql/apps.js";
import { botJobEntries } from "./bots-graphql/jobs.js";
import { botKeyEntries } from "./bots-graphql/keys.js";
import { botEntries } from "./bots-graphql/settings.js";
import { botTaskEntries } from "./bots-graphql/tasks.js";
import { OwnWriter } from "./core/own-writer.js";
import { Tables } from "./core/tables.js";
import { now } from "./core/time.js";
import { Features } from "./features.js";
import { Files } from "./files/files.js";
import { Gifs } from "./files/gifs.js";
import { fileEntries } from "./files/graphql.js";
import { BotHost } from "./hosting/bot-host.js";
import { HookHost } from "./hosting/hook-host.js";
import { OtherApps } from "./hosting/other-apps.js";
import { ServerActs } from "./hosting/server-acts.js";
import { linkEntries } from "./links/graphql.js";
import { LinkPreviews } from "./links/link-previews.js";
import { liveEntries } from "./live/graphql.js";
import { LiveEvents } from "./live/live-events.js";
import { behindTheDoor, Lockouts } from "./lockout.js";
import { meetingEntries } from "./meetings/graphql.js";
import { Recordings } from "./meetings/recordings.js";
import { Tending } from "./meetings/tending.js";
import { MeetingVaults } from "./meetings/vaults.js";
import { memberEntries } from "./members/graphql.js";
import { Joining } from "./members/joining.js";
import { Managing } from "./members/managing.js";
import { Names } from "./members/names.js";
import { Buckets } from "./messages/buckets.js";
import { MessageChanges } from "./messages/changing.js";
import { Finding } from "./messages/finding.js";
import { messageEntries } from "./messages/graphql.js";
import { History } from "./messages/history.js";
import { Pinning } from "./messages/pinning.js";
import { Posting } from "./messages/posting.js";
import { Seeding } from "./messages/seeding.js";
import { MessageStore } from "./messages/storing.js";
import { bansOf, Door, everyBan, guestsAllowed } from "./moderation.js";
import { Devices } from "./notices/devices.js";
import { noticeEntries } from "./notices/graphql.js";
import { Telling } from "./notices/telling.js";
import { Unread } from "./notices/unread.js";
import { outgoingCalls } from "./outgoing-calls.js";
import { ArchiveDrive } from "./places/archive-drive.js";
import { placeEntries } from "./places/graphql.js";
import { Servers } from "./places/servers.js";
import { visitsWith } from "./reads.js";
import { BeingHere } from "./rooms/being-here.js";
import { roomEntries } from "./rooms/graphql.js";
import { Ringing } from "./rooms/ringing.js";
import { VoiceRooms } from "./rooms/voice-rooms.js";
import { Routes } from "./routes.js";
import { talkEntries } from "./talks/graphql.js";
import { TalkList } from "./talks/listing.js";
import { Talks } from "./talks/talks.js";
import { CHECK_EVERY_MS } from "./voice.js";
import { webhookEntries } from "./webhooks-graphql.js";
/**
 * When notifications go on after a restart: open windows report every 15
 * seconds, so by then it is known again who uses the chat.
 */
const RESUME_PUSHES_AFTER_MS = 20_000;

export class PowerChatApiSubgraph extends Subgraph implements ChatApi {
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

  get links(): LinkPreviews {
    return this.part(
      "links",
      () =>
        new LinkPreviews({
          relationalDb: this.relationalDb,
          callers: this.callers,
          finding: this.finding,
          access: this.access,
          picturesPath: () => this.paths.picturesPath,
        }),
    );
  }

  get pinning(): Pinning {
    return this.part(
      "pinning",
      () =>
        new Pinning({
          relationalDb: this.relationalDb,
          servers: this.servers,
          finding: this.finding,
          access: this.access,
        }),
    );
  }

  get files(): Files {
    return this.part(
      "files",
      () =>
        new Files({
          finding: this.finding,
          access: this.access,
          bots: () => this.bots,
        }),
    );
  }

  get gifs(): Gifs {
    return this.part("gifs", () => new Gifs());
  }

  get posting(): Posting {
    return this.part(
      "posting",
      () =>
        new Posting({
          callers: this.callers,
          servers: this.servers,
          finding: this.finding,
          access: this.access,
          names: this.names,
          messages: this.messages,
          telling: this.telling,
          bots: () => this.bots,
          outgoing: () => this.outgoing,
        }),
    );
  }

  get changing(): MessageChanges {
    return this.part(
      "changing",
      () =>
        new MessageChanges({
          callers: this.callers,
          servers: this.servers,
          finding: this.finding,
          access: this.access,
          messages: this.messages,
          links: this.links,
          pinning: this.pinning,
          bots: () => this.bots,
        }),
    );
  }

  get history(): History {
    return this.part(
      "history",
      () =>
        new History({
          tables: this.tables,
          callers: this.callers,
          archive: this.archive,
          finding: this.finding,
          access: this.access,
        }),
    );
  }

  get seeding(): Seeding {
    return this.part(
      "seeding",
      () =>
        new Seeding({
          tables: this.tables,
          callers: this.callers,
          servers: this.servers,
          access: this.access,
          buckets: this.buckets,
        }),
    );
  }

  get tending(): Tending {
    return this.part(
      "tending",
      () =>
        new Tending({
          clientsOf: (request) => this.clientsOf(request),
          authorizationService: this.authorizationService,
          tables: this.tables,
          servers: this.servers,
          names: this.names,
          voice: this.voice,
          isClosed: () => this.closed,
        }),
    );
  }

  get meetings(): Recordings {
    return this.part(
      "meetings",
      () =>
        new Recordings({
          clientsOf: (request) => this.clientsOf(request),
          tables: this.tables,
          callers: this.callers,
          servers: this.servers,
          archive: this.archive,
          access: this.access,
          names: this.names,
          voice: this.voice,
          tending: this.tending,
        }),
    );
  }

  get vaults(): MeetingVaults {
    return this.part(
      "vaults",
      () =>
        new MeetingVaults({
          tables: this.tables,
          callers: this.callers,
          servers: this.servers,
          access: this.access,
          voice: this.voice,
          tending: this.tending,
          meetings: this.meetings,
        }),
    );
  }

  get live(): LiveEvents {
    return this.part(
      "live",
      () =>
        new LiveEvents({
          clientsOf: (request) => this.clientsOf(request),
          servers: this.servers,
          access: this.access,
          lockouts: this.lockouts,
          bots: () => this.bots,
        }),
    );
  }

  get apps(): OtherApps {
    return this.part(
      "apps",
      () =>
        new OtherApps({
          clientsOf: (request) => this.clientsOf(request),
          authorizationService: this.authorizationService,
          documentPermissionService: this.documentPermissionService,
          relationalDb: this.relationalDb,
          graphqlManager: this.graphqlManager,
          reactorClient: this.reactorClient,
        }),
    );
  }

  get acts(): ServerActs {
    return this.part(
      "acts",
      () =>
        new ServerActs({
          tables: this.tables,
          servers: this.servers,
          ownWriter: this.ownWriter,
          finding: this.finding,
          messages: this.messages,
          talks: this.talks,
        }),
    );
  }

  get botHost(): BotHost {
    return this.part(
      "botHost",
      () =>
        new BotHost({
          clientsOf: (request) => this.clientsOf(request),
          relationalDb: this.relationalDb,
          tables: this.tables,
          servers: this.servers,
          ownWriter: this.ownWriter,
          finding: this.finding,
          access: this.access,
          names: this.names,
          messages: this.messages,
          telling: this.telling,
          talks: this.talks,
          files: this.files,
          apps: this.apps,
          acts: this.acts,
          door: this.door,
        }),
    );
  }

  get hookHost(): HookHost {
    return this.part(
      "hookHost",
      () =>
        new HookHost({
          clientsOf: (request) => this.clientsOf(request),
          relationalDb: this.relationalDb,
          http: this.http,
          callers: this.callers,
          servers: this.servers,
          ownWriter: this.ownWriter,
          finding: this.finding,
          access: this.access,
          names: this.names,
          messages: this.messages,
          telling: this.telling,
          acts: this.acts,
          answersPath: () => this.paths.answersPath,
        }),
    );
  }

  get botCallers(): BotCallers {
    return this.part(
      "botCallers",
      () =>
        new BotCallers({
          callers: this.callers,
          servers: this.servers,
          access: this.access,
          botHost: this.botHost,
        }),
    );
  }

  get paths(): Routes {
    return this.part(
      "paths",
      () =>
        new Routes({
          http: this.http,
          callers: this.callers,
          ringing: this.ringing,
          links: this.links,
          files: this.files,
          meetings: this.meetings,
          botHost: this.botHost,
          hookHost: this.hookHost,
          lockouts: this.lockouts,
        }),
    );
  }

  get offers(): Features {
    return this.part(
      "offers",
      () =>
        new Features({
          callers: this.callers,
          meetings: this.meetings,
          botHost: this.botHost,
          hookHost: this.hookHost,
          paths: this.paths,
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
  private voiceTimer: ReturnType<typeof setInterval> | undefined;

  // ── calls in conversations ──────────────────────────────────────────────

  private callTimer: ReturnType<typeof setInterval> | undefined;

  private closed = false;

  private resumeTimer: ReturnType<typeof setTimeout> | undefined;

  /** The chat's bots; see bots/. */
  get bots() {
    return this.botHost.bots;
  }

  /** Through which services write into channels; see webhooks.ts. */
  get webhooks() {
    return this.hookHost.webhooks;
  }

  /** Through which messages go to services; see outgoing.ts. */
  get outgoing() {
    return this.hookHost.outgoing;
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
      this.tending.tendRecordings();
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
    this.paths.openForPeople();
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
    this.paths.openForAnswers();
    this.outgoing.start(box);
    this.paths.openForComputers();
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
    this.tending.stopTending();
    this.paths.close();
    await this.webhooks.stop();
    await this.outgoing.stop();
    await this.bots.stop();
    await super.onDisconnect();
  }

  // ── schema ──────────────────────────────────────────────────────────────

  static override getSchema(
    open: SchemaBuilder<PowerChatApiSubgraph>,
  ): readonly SubgraphSchemaEntry<PowerChatApiSubgraph>[] {
    // Every call below asks first whether a ban keeps its caller out.
    const schema = behindTheDoor(open);
    // The calls of an area know the parts they work with, and not this class.
    const chat = schema as unknown as Schema;
    return [
      ...messageEntries(chat),
      ...linkEntries(chat),
      ...placeEntries(chat),
      ...webhookEntries(chat),

      ...outgoingCalls(schema),
      ...botEntries(chat),
      ...botAppEntries(chat),
      ...botJobEntries(chat),
      ...botTaskEntries(chat),
      ...botKeyEntries(chat),
      ...accessEntries(chat),
      ...memberEntries(chat),
      ...fileEntries(chat),
      ...noticeEntries(chat),
      ...roomEntries(chat),
      ...meetingEntries(chat),
      ...talkEntries(chat),
      ...liveEntries(chat),
    ];
  }
}
