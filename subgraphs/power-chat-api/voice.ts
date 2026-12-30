/**
 * Voice rooms: who may enter one, the pass that lets them in, and putting
 * out those who may no longer be there. The audio itself runs between the
 * browsers and a LiveKit server, never through Switchboard.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createHmac, randomBytes } from "node:crypto";
import { atLeast, can, channelLevel, type ServerState } from "./permissions.js";

export const MAX_IN_ROOM = 50;
/** Time to connect with a pass. LiveKit renews it for who is connected. */
const PASS_SECONDS = 5 * 60;
/** Between two checks of who is in the rooms. */
export const CHECK_EVERY_MS = 30_000;

// ── settings ──────────────────────────────────────────────────────────────

export type VoiceConfig = {
  /** Where browsers connect: ws:// or wss://. */
  url: string;
  /** The same server's API: http:// or https://. */
  api: string;
  key: string;
  secret: string;
};

/** The LiveKit server from the settings, or null when voice isn't set up. */
export function voiceConfig(
  env: Record<string, string | undefined> = process.env,
): VoiceConfig | null {
  const key = env.LIVEKIT_API_KEY?.trim();
  const secret = env.LIVEKIT_API_SECRET?.trim();
  const address = env.LIVEKIT_URL?.trim().replace(/\/+$/, "");
  if (!key || !secret || !address) return null;
  if (!/^(ws|http)s?:\/\/[^/]/i.test(address)) return null;
  return {
    url: address.replace(/^http/i, "ws"),
    api: address.replace(/^ws/i, "http"),
    key,
    secret,
  };
}

// ── who may do what ───────────────────────────────────────────────────────

export type VoiceRight = "NONE" | "LISTEN" | "TALK";

/** Seeing the channel and CONNECT_VOICE let someone in; READ on a private one, to listen. */
export function voiceRight(
  state: ServerState,
  memberId: string,
  channelId: string,
): VoiceRight {
  const channel = state.channels.find((c) => c.id === channelId);
  if (channel?.kind !== "VOICE") return "NONE";
  const level = channelLevel(state, memberId, channel);
  if (level === "NONE" || !can(state, memberId, "CONNECT_VOICE")) return "NONE";
  return !channel.private || atLeast(level, "WRITE") ? "TALK" : "LISTEN";
}

// ── passes ────────────────────────────────────────────────────────────────

const part = (value: object) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

/** A LiveKit access token: a JWT signed with the API secret. */
export function signToken(
  config: VoiceConfig,
  claims: { sub?: string; name?: string; video: Record<string, unknown> },
  seconds: number,
  now = Date.now(),
): string {
  const at = Math.floor(now / 1000);
  const body = `${part({ alg: "HS256", typ: "JWT" })}.${part({
    ...claims,
    iss: config.key,
    // A little early, for a clock that runs behind.
    nbf: at - 10,
    exp: at + seconds,
  })}`;
  const signature = createHmac("sha256", config.secret)
    .update(body)
    .digest("base64url");
  return `${body}.${signature}`;
}

/** What someone may send, by LiveKit's name and number for it. */
const SOURCES = {
  camera: 1,
  microphone: 2,
  screen_share: 3,
  screen_share_audio: 4,
};

const permission = (right: VoiceRight) => ({
  canSubscribe: true,
  canPublish: right === "TALK",
  canPublishData: false,
});

/** Lets one person into one room, to listen or also to talk. */
export function entryPass(
  config: VoiceConfig,
  person: { id: string; name: string },
  room: string,
  right: VoiceRight,
  now = Date.now(),
): string {
  return signToken(
    config,
    {
      sub: person.id,
      name: person.name,
      video: {
        room,
        roomJoin: true,
        ...permission(right),
        canPublishSources: Object.keys(SOURCES),
      },
    },
    PASS_SECONDS,
    now,
  );
}

// ── the LiveKit server's API ──────────────────────────────────────────────

export type InRoom = {
  identity: string;
  joinedAt: number;
  canPublish: boolean;
  /** Their microphone's track, muted or not, once they turned it on. */
  microphone?: string;
};

export interface VoiceServer {
  /** Opens a room, or finds it open, and says how many are in it. */
  open(room: string): Promise<number>;
  /** The names of the open rooms among these. */
  among(rooms: string[]): Promise<string[]>;
  people(room: string): Promise<InRoom[]>;
  remove(room: string, identity: string): Promise<void>;
  allow(room: string, identity: string, right: VoiceRight): Promise<void>;
  close(room: string): Promise<void>;
}

export function liveKit(
  config: VoiceConfig,
  request: typeof fetch = fetch,
): VoiceServer {
  const call = async <T>(
    method: string,
    video: Record<string, unknown>,
    body: object,
  ): Promise<T> => {
    const response = await request(
      `${config.api}/twirp/livekit.RoomService/${method}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${signToken(config, { video }, 60)}`,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(5000),
      },
    );
    if (!response.ok) {
      const said = (await response.json().catch(() => null)) as {
        code?: string;
      } | null;
      throw Object.assign(
        new Error(`LiveKit answered ${response.status} to ${method}`),
        { code: said?.code },
      );
    }
    return (await response.json()) as T;
  };
  // Someone who left, or a room that closed, is what was wanted.
  const gone = (error: unknown) => {
    if ((error as { code?: string }).code !== "not_found") throw error;
  };
  type Participant = {
    identity: string;
    joined_at?: string;
    permission?: { can_publish?: boolean };
    tracks?: Array<{ sid: string; source?: string }>;
    kind?: string;
  };
  return {
    async open(room) {
      const made = await call<{ num_participants?: number }>(
        "CreateRoom",
        { roomCreate: true },
        {
          name: room,
          empty_timeout: 120,
          departure_timeout: 20,
          max_participants: MAX_IN_ROOM,
        },
      );
      return made.num_participants ?? 0;
    },
    async among(names) {
      if (names.length === 0) return [];
      const { rooms } = await call<{ rooms?: Array<{ name: string }> }>(
        "ListRooms",
        { roomList: true },
        { names },
      );
      return (rooms ?? []).map((room) => room.name);
    },
    async people(room) {
      const { participants } = await call<{ participants?: Participant[] }>(
        "ListParticipants",
        { room, roomAdmin: true },
        { room },
      );
      // The recorder sits in the room too. It is nobody: taken for someone
      // without access, it would have the room replaced at every check. Only
      // the voice server says that it is one; no pass of ours can.
      const people = (participants ?? []).filter((p) => p.kind !== "EGRESS");
      return people.map((p) => ({
        identity: p.identity,
        joinedAt: Number(p.joined_at ?? 0),
        canPublish: p.permission?.can_publish ?? false,
        microphone: p.tracks?.find((t) => t.source === "MICROPHONE")?.sid,
      }));
    },
    async remove(room, identity) {
      await call(
        "RemoveParticipant",
        { room, roomAdmin: true },
        { room, identity },
      ).catch(gone);
    },
    async allow(room, identity, right) {
      const { canSubscribe, canPublish, canPublishData } = permission(right);
      await call(
        "UpdateParticipant",
        { room, roomAdmin: true },
        {
          room,
          identity,
          permission: {
            can_subscribe: canSubscribe,
            can_publish: canPublish,
            can_publish_data: canPublishData,
            can_publish_sources: Object.values(SOURCES),
          },
        },
      ).catch(gone);
    },
    async close(room) {
      await call("DeleteRoom", { roomCreate: true }, { room }).catch(gone);
    },
  };
}

// ── room names ────────────────────────────────────────────────────────────

export const VOICE_NAMESPACE = "power-chat-voice";

export interface VoiceDB {
  /** The LiveKit room a voice channel uses now. */
  voice_rooms: { server_id: string; channel_id: string; room: string };
  /** Rooms given up. Old passes still open them, so they are closed again. */
  voice_retired: { room: string; retired_at: string };
  /** The one call of each person: its room, and the window it runs in. */
  voice_calls: { user_id: string; room: string; window_id: string };
}

export async function setUpVoice(db: IRelationalDb<VoiceDB>): Promise<void> {
  await db.schema
    .createTable("voice_rooms")
    .ifNotExists()
    .addColumn("server_id", "varchar(255)", (col) => col.notNull())
    .addColumn("channel_id", "varchar(255)", (col) => col.notNull())
    .addColumn("room", "varchar(64)", (col) => col.notNull())
    .addPrimaryKeyConstraint("voice_rooms_pk", ["server_id", "channel_id"])
    .execute();
  await db.schema
    .createTable("voice_retired")
    .ifNotExists()
    .addColumn("room", "varchar(64)", (col) => col.primaryKey())
    .addColumn("retired_at", "varchar(32)", (col) => col.notNull())
    .execute();
  await db.schema
    .createTable("voice_calls")
    .ifNotExists()
    .addColumn("user_id", "varchar(255)", (col) => col.primaryKey())
    .addColumn("room", "varchar(64)", (col) => col.notNull())
    .addColumn("window_id", "varchar(64)", (col) => col.notNull())
    .execute();
}

const newName = () => `pc-${randomBytes(16).toString("hex")}`;

export type VoiceRoom = { serverId: string; channelId: string; room: string };

/** The channel's room. Replicas agree on whichever name came first. */
export async function roomOf(
  db: IRelationalDb<VoiceDB>,
  serverId: string,
  channelId: string,
): Promise<string> {
  const read = () =>
    db
      .selectFrom("voice_rooms")
      .select("room")
      .where("server_id", "=", serverId)
      .where("channel_id", "=", channelId)
      .executeTakeFirst();
  let row = await read();
  if (!row) {
    await db
      .insertInto("voice_rooms")
      .values({ server_id: serverId, channel_id: channelId, room: newName() })
      .onConflict((oc) => oc.columns(["server_id", "channel_id"]).doNothing())
      .execute();
    row = await read();
  }
  if (!row) throw new Error("The voice room couldn't be stored.");
  return row.room;
}

export async function allRooms(
  db: IRelationalDb<VoiceDB>,
): Promise<VoiceRoom[]> {
  const rows = await db.selectFrom("voice_rooms").selectAll().execute();
  return rows.map((row) => ({
    serverId: row.server_id,
    channelId: row.channel_id,
    room: row.room,
  }));
}

/** Gives a channel a new room, unless another replica just did. */
export async function replaceRoom(
  db: IRelationalDb<VoiceDB>,
  { serverId, channelId, room }: VoiceRoom,
  now = Date.now(),
): Promise<void> {
  // First of all, so that the old room is never forgotten.
  await db
    .insertInto("voice_retired")
    .values({ room, retired_at: new Date(now).toISOString() })
    .onConflict((oc) => oc.column("room").doNothing())
    .execute();
  await db
    .updateTable("voice_rooms")
    .set({ room: newName() })
    .where("server_id", "=", serverId)
    .where("channel_id", "=", channelId)
    .where("room", "=", room)
    .execute();
}

/** LiveKit renews passes by minutes; a day later no old one is left. */
const RETIRED_MS = 24 * 60 * 60_000;

/** The rooms given up lately that no channel uses. */
export async function retiredRooms(
  db: IRelationalDb<VoiceDB>,
  now = Date.now(),
): Promise<string[]> {
  await db
    .deleteFrom("voice_retired")
    .where("retired_at", "<", new Date(now - RETIRED_MS).toISOString())
    .execute();
  const rows = await db.selectFrom("voice_retired").select("room").execute();
  const used = new Set((await allRooms(db)).map((r) => r.room));
  return rows.map((row) => row.room).filter((room) => !used.has(room));
}

// ── one call per person ───────────────────────────────────────────────────

export type Call = { room: string; windowId: string };

export async function callOf(
  db: IRelationalDb<VoiceDB>,
  userId: string,
): Promise<Call | undefined> {
  const row = await db
    .selectFrom("voice_calls")
    .select(["room", "window_id"])
    .where("user_id", "=", userId)
    .executeTakeFirst();
  return row && { room: row.room, windowId: row.window_id };
}

export async function setCall(
  db: IRelationalDb<VoiceDB>,
  userId: string,
  { room, windowId }: Call,
): Promise<void> {
  const values = { room, window_id: windowId };
  await db
    .insertInto("voice_calls")
    .values({ user_id: userId, ...values })
    .onConflict((oc) => oc.column("user_id").doUpdateSet(values))
    .execute();
}

// ── reactions ─────────────────────────────────────────────────────────────

/** What Unicode lists as one emoji: anything else joined shows as a row. */
const LISTED = new RegExp("^\\p{RGI_Emoji}$", "v");

/** Whether it is one emoji, and nothing else that would show to everyone. */
export function isEmoji(text: string): boolean {
  if (text.length > 32) return false;
  // Many leave out the sign that asks for the colourful form.
  const bare = text.replaceAll("\ufe0f", "");
  const full = bare.replace(
    /(?!\p{Emoji_Presentation})\p{Emoji}(?!\p{Emoji_Modifier})/gu,
    "$&\ufe0f",
  );
  return /^\p{Extended_Pictographic}$/u.test(bare) || LISTED.test(full);
}

/** Lets each person do something so often in a while, and no more. */
export class Pace {
  private readonly times = new Map<string, number[]>();
  constructor(
    private readonly most: number,
    private readonly withinMs: number,
  ) {}

  allows(personId: string, now: number): boolean {
    const recent = (this.times.get(personId) ?? []).filter(
      (at) => now - at < this.withinMs,
    );
    const ok = recent.length < this.most;
    if (ok) recent.push(now);
    this.times.delete(personId);
    this.times.set(personId, recent);
    if (this.times.size > 2000) {
      for (const oldest of this.times.keys()) {
        this.times.delete(oldest);
        break;
      }
    }
    return ok;
  }
}

// ── the check ─────────────────────────────────────────────────────────────

export type CheckDeps = {
  server: VoiceServer;
  rooms: () => Promise<VoiceRoom[]>;
  replace: (room: VoiceRoom) => Promise<void>;
  /** Rooms given up earlier. */
  retired: () => Promise<string[]>;
  /** The room someone was last let into. */
  current: (personId: string) => Promise<string | undefined>;
  /** What someone may do now; it throws when that can't be told. */
  right: (
    serverId: string,
    channelId: string,
    personId: string,
  ) => Promise<VoiceRight>;
  /** Whether a chat was deleted; it throws when that can't be told. */
  isGone: (serverId: string) => Promise<boolean>;
};

/** A Switchboard in trouble may not find a chat that is there. */
const GONE_MS = 5 * 60_000;
/** Looks further apart than this say nothing about the time between them. */
const IN_A_ROW_MS = 3 * CHECK_EVERY_MS;

/** Chats seen to be gone: since when, and when last. */
const goneChats = new Map<string, { since: number; last: number }>();

async function isGoneForGood(
  deps: CheckDeps,
  serverId: string,
): Promise<boolean> {
  if (!(await deps.isGone(serverId).catch(() => false))) {
    goneChats.delete(serverId);
    return false;
  }
  const now = Date.now();
  const before = goneChats.get(serverId);
  const since = before && now - before.last <= IN_A_ROW_MS ? before.since : now;
  goneChats.set(serverId, { since, last: now });
  return now - since >= GONE_MS;
}

/**
 * Goes through everyone in the rooms. LiveKit keeps renewing a connected
 * person's pass, and removing them doesn't cancel it. So a room with someone
 * who may no longer be there is given up: its channel gets a new name first,
 * then the old room closes. The others ask for a new pass and get one.
 * What can't be checked now stays as it is until the next time.
 */
export async function checkRooms(deps: CheckDeps): Promise<void> {
  // Closing one may have failed, or an old pass opened it again.
  for (const room of await deps.server.among(await deps.retired())) {
    await deps.server.close(room).catch(() => undefined);
  }
  const known = await deps.rooms();
  const open = new Set(await deps.server.among(known.map((r) => r.room)));
  const places = new Map<string, Array<{ room: string; joinedAt: number }>>();
  for (const room of known.filter((r) => open.has(r.room))) {
    try {
      if (await isGoneForGood(deps, room.serverId)) {
        await deps.replace(room);
        await deps.server.close(room.room);
        continue;
      }
      const people = await deps.server.people(room.room);
      const rights = await Promise.all(
        people.map((p) =>
          deps.right(room.serverId, room.channelId, p.identity),
        ),
      );
      if (rights.includes("NONE")) {
        await deps.replace(room);
        await deps.server.close(room.room);
        continue;
      }
      for (const [i, person] of people.entries()) {
        if (person.canPublish !== (rights[i] === "TALK")) {
          await deps.server.allow(room.room, person.identity, rights[i]);
        }
        const list = places.get(person.identity) ?? [];
        list.push({ room: room.room, joinedAt: person.joinedAt });
        places.set(person.identity, list);
      }
    } catch (error) {
      console.warn(
        `[power-chat] couldn't check a voice room: ${(error as Error).message}`,
      );
    }
  }
  for (const [personId, list] of places) {
    if (list.length < 2) continue;
    const latest = list.reduce((a, b) => (b.joinedAt > a.joinedAt ? b : a));
    const current = await deps.current(personId);
    const stay = list.find((p) => p.room === current) ?? latest;
    for (const place of list) {
      if (place !== stay) await deps.server.remove(place.room, personId);
    }
  }
}
