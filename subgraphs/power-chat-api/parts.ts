/**
 * The parts of the chat, and what each of them is handed. A part is made when
 * it is first asked for, together with the parts it works with. Where two need
 * each other, one gets the other as a function, to ask for it later.
 *
 * To add a part: write a class with its deps in the folder of its area, give
 * it a getter here, and, if GraphQL calls use it, a line in chat-api.ts. For
 * tests, add it to the list in stand-in-api.ts too.
 */
import { Subgraph } from "@powerhousedao/reactor-api";
import { Access } from "./access/access.js";
import { Bans } from "./access/bans.js";
import { BotCallers } from "./access/bot-callers.js";
import { Callers } from "./access/callers.js";
import { ChannelGrants } from "./access/channel-grants.js";
import { DriveRights } from "./access/drive-rights.js";
import { Entrance } from "./access/entrance.js";
import { Standing } from "./access/standing.js";
import type { ChatApi } from "./chat-api.js";
import { OwnWriter } from "./core/own-writer.js";
import { Tables } from "./core/tables.js";
import { Features } from "./features.js";
import { Files } from "./files/files.js";
import { Gifs } from "./files/gifs.js";
import { TRIGGERS } from "./bots/triggers.js";
import { resting } from "./events/gathering.js";
import { PASSING } from "./service-bots/passing.js";
import { BotHost } from "./hosting/bot-host.js";
import { HookHost } from "./hosting/hook-host.js";
import { OtherApps } from "./hosting/other-apps.js";
import { ServerActs } from "./hosting/server-acts.js";
import { LinkPreviews } from "./links/link-previews.js";
import { LiveEvents } from "./live/live-events.js";
import { Lockouts } from "./lockout.js";
import { Recordings } from "./meetings/recordings.js";
import { Tending } from "./meetings/tending.js";
import { MeetingVaults } from "./meetings/vaults.js";
import { Joining } from "./members/joining.js";
import { Managing } from "./members/managing.js";
import { Names } from "./members/names.js";
import { Buckets } from "./messages/buckets.js";
import { MessageChanges } from "./messages/changing.js";
import { Finding } from "./messages/finding.js";
import { History } from "./messages/history.js";
import { Pinning } from "./messages/pinning.js";
import { Posting } from "./messages/posting.js";
import { Seeding } from "./messages/seeding.js";
import { MessageStore } from "./messages/storing.js";
import { bansOf, Door, everyBan, guestsAllowed } from "./moderation.js";
import { Devices } from "./notices/devices.js";
import { Telling } from "./notices/telling.js";
import { Unread } from "./notices/unread.js";
import { ArchiveDrive } from "./places/archive-drive.js";
import { Servers } from "./places/servers.js";
import { visitsWith } from "./reads.js";
import { BeingHere } from "./rooms/being-here.js";
import { Ringing } from "./rooms/ringing.js";
import { VoiceRooms } from "./rooms/voice-rooms.js";
import { Routes } from "./routes.js";
import { Hearing } from "./spoken/hearing.js";
import { Whereabouts } from "./spoken/whereabouts.js";
import { TalkList } from "./talks/listing.js";
import { Talks } from "./talks/talks.js";

export abstract class ChatParts extends Subgraph implements ChatApi {
  private parts: Map<string, unknown> | undefined;

  /** Whether this subgraph is stopped, or replaced after a change of the code. */
  protected closed = false;

  /** A part of the chat, made when it is first asked for. */
  protected part<T>(name: string, make: () => T): T {
    const parts = (this.parts ??= new Map<string, unknown>());
    if (!parts.has(name)) parts.set(name, make());
    return parts.get(name) as T;
  }

  // ── What everything stands on ─────────────────────────────────────────────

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
          reactorClient: this.reactorClient,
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

  // ── Who may do what ───────────────────────────────────────────────────────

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
          documentPermissionService: this.documentPermissionService,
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

  /** Which servers are closed to whom; asked at every call. */
  readonly door = new Door(async (serverId) => {
    const db = await this.tables.moderation();
    const [bans, guests] = await Promise.all([
      bansOf(db, serverId),
      guestsAllowed(db, serverId),
    ]);
    return { banned: new Set(bans.map((ban) => ban.userId)), guests };
  });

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

  // ── Messages ──────────────────────────────────────────────────────────────

  get finding(): Finding {
    return this.part(
      "finding",
      () =>
        new Finding({
          tables: this.tables,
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
          hearing: () => this.hearing,
          reading: () => this.outgoing.reading,
        }),
    );
  }

  /** Has bots and services hear what is said to them, each once. */
  get hearing(): Hearing {
    return this.part(
      "hearing",
      () =>
        new Hearing({
          db: () => this.tables.spoken(),
          now: () => Date.now(),
          bots: () => this.bots,
          services: () => this.outgoing,
          find: (id, bucketId) => this.whereabouts.findSurely(id, bucketId),
          warn: (text) => console.warn(`[power-chat] ${text}`),
        }),
    );
  }

  /** Finds messages in the documents they were written to. */
  get whereabouts(): Whereabouts {
    return this.part(
      "whereabouts",
      () =>
        new Whereabouts({
          db: () => this.tables.spoken(),
          now: () => Date.now(),
          read: () => this.clientsOf(undefined).read,
          finding: this.finding,
          messages: this.messages,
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

  // ── People ────────────────────────────────────────────────────────────────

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

  get managing(): Managing {
    return this.part(
      "managing",
      () =>
        new Managing({
          tables: this.tables,
          callers: this.callers,
          servers: this.servers,
          grants: this.grants,
          access: this.access,
          names: this.names,
          voice: this.voice,
          bots: () => this.bots,
          talks: () => this.talks,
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

  // ── Telling them ──────────────────────────────────────────────────────────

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

  // ── Rooms, calls and meetings ─────────────────────────────────────────────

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

  // ── Bots, webhooks and the way in ─────────────────────────────────────────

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
          whereabouts: this.whereabouts,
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
          outgoing: () => this.outgoing,
          whereabouts: this.whereabouts,
          door: this.door,
          callers: this.callers,
          hooks: () => this.hookHost,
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
          bots: () => this.bots,
          followers: () => {
            const { triggers, isOn } = this.bots;
            return {
              [TRIGGERS]: isOn ? triggers : resting(triggers),
              [PASSING]: this.outgoing.passing,
            };
          },
          whereabouts: this.whereabouts,
          hearing: () => this.hearing,
          answersPath: () => this.paths.answersPath,
          callsPath: () => this.paths.serviceBotsPath,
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
}
