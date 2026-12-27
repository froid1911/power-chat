/**
 * The subgraph for tests that put something else in the place of a part of it.
 *
 * The chat is made of parts, each of which is handed what it needs. A test
 * would rather have one object: call any method on it, and say what a single
 * method or field is to be, wherever that lies. So here every method of every
 * part can be reached on the subgraph itself, and what a test defines there is
 * what the parts work with.
 *
 *     const api = Object.create(PowerChatApiSubgraph.prototype);
 *     Object.defineProperty(api, "loadServer", { value: async () => loaded });
 *
 * Only tests import this.
 */
import { Tables } from "./core/tables.js";
import { Callers } from "./access/callers.js";
import { Servers } from "./places/servers.js";
import { ArchiveDrive } from "./places/archive-drive.js";
import { OwnWriter } from "./core/own-writer.js";
import { Finding } from "./messages/finding.js";
import { ChannelGrants } from "./access/channel-grants.js";
import { Access } from "./access/access.js";
import { Entrance } from "./access/entrance.js";
import { Names } from "./members/names.js";
import { Buckets } from "./messages/buckets.js";
import { MessageStore } from "./messages/storing.js";
import { Devices } from "./notices/devices.js";
import { Telling } from "./notices/telling.js";
import { Unread } from "./notices/unread.js";
import { VoiceRooms } from "./rooms/voice-rooms.js";
import { Ringing } from "./rooms/ringing.js";
import { BeingHere } from "./rooms/being-here.js";
import { Talks } from "./talks/talks.js";
import { TalkList } from "./talks/listing.js";
import { DriveRights } from "./access/drive-rights.js";
import { Standing } from "./access/standing.js";
import { Managing } from "./members/managing.js";
import { Bans } from "./access/bans.js";
import { Joining } from "./members/joining.js";
import { LinkPreviews } from "./links/link-previews.js";
import { Pinning } from "./messages/pinning.js";
import { Files } from "./files/files.js";
import { Gifs } from "./files/gifs.js";
import { Hearing } from "./spoken/hearing.js";
import { Whereabouts } from "./spoken/whereabouts.js";
import { Posting } from "./messages/posting.js";
import { MessageChanges } from "./messages/changing.js";
import { History } from "./messages/history.js";
import { Seeding } from "./messages/seeding.js";
import { Tending } from "./meetings/tending.js";
import { Recordings } from "./meetings/recordings.js";
import { MeetingVaults } from "./meetings/vaults.js";
import { LiveEvents } from "./live/live-events.js";
import { OtherApps } from "./hosting/other-apps.js";
import { ServerActs } from "./hosting/server-acts.js";
import { BotHost } from "./hosting/bot-host.js";
import { HookHost } from "./hosting/hook-host.js";
import { BotCallers } from "./access/bot-callers.js";
import { Routes } from "./routes.js";
import { Features } from "./features.js";
import { PowerChatApiSubgraph as Real } from "./index.js";

/** Each part's name on the subgraph, its class, and its fields that tests use. */
const PARTS = {
  tables: [
    Tables,
    "readsDb",
    "moderationDb",
    "profilesDb",
    "personalDb",
    "catchingUpDb",
    "catchingUp",
    "voiceDb",
    "recordingDb",
    "pushDb",
  ],
  callers: [Callers],
  servers: [Servers],
  archive: [ArchiveDrive],
  ownWriter: [OwnWriter],
  finding: [Finding],
  grants: [ChannelGrants],
  access: [Access],
  entrance: [Entrance],
  names: [Names, "book", "syncing", "profilesTended"],
  buckets: [Buckets],
  messages: [MessageStore],
  devices: [Devices, "pushService"],
  telling: [Telling, "pushSender"],
  unread: [Unread],
  voice: [VoiceRooms, "voiceCheck", "voiceCheckAgain"],
  ringing: [Ringing, "calls", "callNotes", "callPush"],
  here: [BeingHere],
  talks: [Talks],
  talkList: [TalkList],
  driveRights: [DriveRights],
  standing: [Standing, "noted"],
  managing: [Managing],
  bans: [Bans],
  joining: [Joining],
  links: [LinkPreviews, "previewsDb", "linkPictures", "previews"],
  pinning: [Pinning, "pins"],
  files: [Files],
  gifs: [Gifs],
  hearing: [Hearing],
  whereabouts: [Whereabouts],
  posting: [Posting],
  changing: [MessageChanges],
  history: [History],
  seeding: [Seeding],
  tending: [Tending, "courses", "orphansAt"],
  meetings: [Recordings],
  vaults: [MeetingVaults],
  live: [LiveEvents],
  apps: [OtherApps],
  acts: [ServerActs],
  botHost: [BotHost, "botBook", "botAi"],
  hookHost: [HookHost, "webhookBook", "outgoingBook", "gatheringBook"],
  botCallers: [BotCallers],
  paths: [
    Routes,
    "routes",
    "filesPath",
    "picturesPath",
    "leavePath",
    "runPath",
    "answersPath",
    "recordingsPath",
  ],
  offers: [Features],
} as const;

type Parts = typeof PARTS;
type Of<Name extends keyof Parts> = InstanceType<Parts[Name][0]>;
/** Every method of every part, on one object. */
type Flat = {
  [Name in keyof Parts]: (part: Pick<Of<Name>, keyof Of<Name>>) => void;
}[keyof Parts] extends (part: infer All) => void
  ? All
  : never;

type Named = Record<PropertyKey, unknown>;

/** Has a part work with what the test defined on the subgraph. */
function linked<T>(host: object, part: T): T {
  const target = part as Named;
  const inherited = Object.getOwnPropertyDescriptors(
    Object.getPrototypeOf(part) as object,
  );
  const fields = Object.getOwnPropertyDescriptors(target);
  for (const name of new Set([
    ...Object.keys(inherited),
    ...Object.keys(fields),
  ])) {
    if (name === "constructor" || name === "deps") continue;
    let isField = name in fields;
    let value: unknown = fields[name]?.value;
    Object.defineProperty(target, name, {
      configurable: true,
      get() {
        if (Object.hasOwn(host, name)) {
          const given = (host as Named)[name];
          return typeof given === "function"
            ? (given.bind(host) as unknown)
            : given;
        }
        if (isField) return value;
        const own: PropertyDescriptor = inherited[name];
        return (own.get ? own.get.call(target) : own.value) as unknown;
      },
      set(next: unknown) {
        isField = true;
        value = next;
      },
    });
  }
  return part;
}

class StandIn extends Real {
  protected override part<T>(name: string, make: () => T): T {
    return super.part(name, () => linked(this, make()));
  }
}

for (const [prop, [{ prototype }, ...fields]] of Object.entries(PARTS)) {
  const methods = Object.getOwnPropertyDescriptors(prototype) as Record<
    string,
    PropertyDescriptor
  >;
  for (const name of [...Object.keys(methods), ...(fields as string[])]) {
    if (name === "constructor") continue;
    if (Object.hasOwn(StandIn.prototype, name) && name !== "part") {
      throw new Error(`Two parts have a "${name}": tests couldn't say which.`);
    }
    const method = methods[name]?.value as
      | ((...args: unknown[]) => unknown)
      | undefined;
    Object.defineProperty(
      StandIn.prototype,
      name,
      method
        ? {
            configurable: true,
            writable: true,
            value(this: Record<string, unknown>, ...args: unknown[]) {
              return method.apply(this[prop], args);
            },
          }
        : {
            configurable: true,
            get(this: Record<string, Named>) {
              return this[prop][name];
            },
            set(this: object, value: unknown) {
              Object.defineProperty(this, name, {
                configurable: true,
                writable: true,
                value,
              });
            },
          },
    );
  }
}

export type PowerChatApiSubgraph = StandIn & Flat;
export const PowerChatApiSubgraph = StandIn as unknown as Omit<
  typeof Real,
  "prototype"
> &
  (new (
    ...args: ConstructorParameters<typeof Real>
  ) => PowerChatApiSubgraph) & {
    prototype: PowerChatApiSubgraph;
  };
