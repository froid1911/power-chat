/**
 * What the GraphQL calls work with: the parts of the chat that index.ts puts
 * together. A `graphql.ts` takes the builders and returns the calls of its
 * area; it never needs index.ts itself.
 */
import type {
  SchemaBuilder,
  SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import type { Access } from "./access/access.js";
import type { Bans } from "./access/bans.js";
import type { BeingHere } from "./rooms/being-here.js";
import type { BotCallers } from "./access/bot-callers.js";
import type { BotHost } from "./hosting/bot-host.js";
import type { Callers } from "./access/callers.js";
import type { Devices } from "./notices/devices.js";
import type { Features } from "./features.js";
import type { Gifs } from "./files/gifs.js";
import type { History } from "./messages/history.js";
import type { HookHost } from "./hosting/hook-host.js";
import type { Joining } from "./members/joining.js";
import type { LinkPreviews } from "./links/link-previews.js";
import type { LiveEvents } from "./live/live-events.js";
import type { Managing } from "./members/managing.js";
import type { MeetingVaults } from "./meetings/vaults.js";
import type { MessageChanges } from "./messages/changing.js";
import type { Names } from "./members/names.js";
import type { Pinning } from "./messages/pinning.js";
import type { Posting } from "./messages/posting.js";
import type { Recordings } from "./meetings/recordings.js";
import type { Ringing } from "./rooms/ringing.js";
import type { Seeding } from "./messages/seeding.js";
import type { Servers } from "./places/servers.js";
import type { Tables } from "./core/tables.js";
import type { TalkList } from "./talks/listing.js";
import type { Talks } from "./talks/talks.js";
import type { Telling } from "./notices/telling.js";
import type { Tending } from "./meetings/tending.js";
import type { Unread } from "./notices/unread.js";
import type { VoiceRooms } from "./rooms/voice-rooms.js";

export interface ChatApi {
  readonly tables: Tables;
  readonly callers: Callers;
  readonly servers: Servers;
  readonly access: Access;
  readonly names: Names;
  readonly devices: Devices;
  readonly telling: Telling;
  readonly unread: Unread;
  readonly voice: VoiceRooms;
  readonly ringing: Ringing;
  readonly here: BeingHere;
  readonly talks: Talks;
  readonly talkList: TalkList;
  readonly managing: Managing;
  readonly bans: Bans;
  readonly joining: Joining;
  readonly links: LinkPreviews;
  readonly pinning: Pinning;
  readonly gifs: Gifs;
  readonly posting: Posting;
  readonly changing: MessageChanges;
  readonly history: History;
  readonly seeding: Seeding;
  readonly tending: Tending;
  readonly meetings: Recordings;
  readonly vaults: MeetingVaults;
  readonly live: LiveEvents;
  readonly botCallers: BotCallers;
  readonly offers: Features;
  readonly bots: BotHost["bots"];
  readonly webhooks: HookHost["webhooks"];
  readonly outgoing: HookHost["outgoing"];
}

/** With which an area declares its calls. */
export type Schema = Pick<
  SchemaBuilder<ChatApi>,
  "query" | "mutation" | "subscription"
>;

/** The calls of an area. */
export type Entries = SubgraphSchemaEntry<ChatApi>[];
