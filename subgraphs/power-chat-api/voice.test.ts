import type { Context } from "@powerhousedao/reactor-api";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatServerV1 } from "../../document-models/chat-server/index.js";
import { Conversation } from "../../document-models/conversation/index.js";
import { PowerChatApiSubgraph } from "./stand-in-api.js";
import type { ServerState } from "./permissions.js";
import {
  allRooms,
  callOf,
  checkRooms,
  entryPass,
  type InRoom,
  isEmoji,
  liveKit,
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
import { EMOJI_GROUPS } from "../../editors/power-chat/components/emoji-data.js";

const { actions, reducer, utils } = ChatServerV1;
const member = (id: string) =>
  actions.addMember({ id, name: id, joinedAt: "2026-12-22T10:00:00.000Z" });
const level = (memberId: string, value: "READ" | "WRITE") =>
  actions.setChannelAccess({ channelId: "secret", memberId, level: value });

const base = [
  actions.addChannel({ id: "general", name: "general", kind: "TEXT" }),
  actions.addChannel({ id: "lounge", name: "Lounge", kind: "VOICE" }),
  actions.addChannel({ id: "secret", name: "Secret", kind: "VOICE" }),
  actions.setChannelPrivacy({ channelId: "secret", private: true }),
  member("ann"),
  member("reader"),
  member("writer"),
  level("reader", "READ"),
  level("writer", "WRITE"),
];
function server(list: Array<Parameters<typeof reducer>[1]>): ServerState {
  const doc = list.reduce<ReturnType<typeof utils.createDocument>>(
    (d, action) => reducer(d, action),
    utils.createDocument(),
  );
  for (const op of doc.operations.global) expect(op.error).toBeUndefined();
  return doc.state.global;
}
const state = server(base);
const quiet: ServerState = {
  ...state,
  roles: state.roles.map((role) => ({
    ...role,
    permissions: role.permissions.filter((p) => p !== "CONNECT_VOICE"),
  })),
};

const env = {
  LIVEKIT_URL: "wss://voice.example.com/",
  LIVEKIT_API_KEY: "key",
  LIVEKIT_API_SECRET: "a-secret-nobody-may-see",
};
const config = voiceConfig(env)!;
const read = (token: string) => {
  const [head, body, signature] = token.split(".");
  expect(signature).toBe(
    createHmac("sha256", env.LIVEKIT_API_SECRET)
      .update(`${head}.${body}`)
      .digest("base64url"),
  );
  return JSON.parse(Buffer.from(body, "base64url").toString()) as {
    exp: number;
    sub: string;
    iss: string;
    video: Record<string, unknown>;
  };
};

describe("the settings", () => {
  it("need the address, the key and the secret", () => {
    expect(config).toMatchObject({
      url: "wss://voice.example.com",
      api: "https://voice.example.com",
    });
    for (const name of Object.keys(env)) {
      expect(voiceConfig({ ...env, [name]: " " })).toBeNull();
    }
    expect(voiceConfig({ ...env, LIVEKIT_URL: "voice" })).toBeNull();
  });
});

describe("who may enter a voice channel", () => {
  it.each<[string, string, VoiceRight]>([
    ["ann", "lounge", "TALK"],
    ["ann", "secret", "NONE"],
    ["reader", "secret", "LISTEN"],
    ["writer", "secret", "TALK"],
    ["stranger", "lounge", "NONE"],
    ["ann", "general", "NONE"],
    ["ann", "nowhere", "NONE"],
  ])("%s in %s: %s", (who, channel, right) =>
    expect(voiceRight(state, who, channel)).toBe(right),
  );
  it("takes CONNECT_VOICE", () => {
    expect(voiceRight(quiet, "ann", "lounge")).toBe("NONE");
    expect(voiceRight(quiet, "writer", "secret")).toBe("NONE");
  });
});

describe("a pass", () => {
  it("is for one person, one room, five minutes, sound and pictures", () => {
    const now = Date.parse("2026-12-22T10:00:00.000Z");
    const claims = read(
      entryPass(config, { id: "ann", name: "Ann" }, "pc-1", "TALK", now),
    );
    expect(claims).toMatchObject({ sub: "ann", iss: "key", name: "Ann" });
    expect(claims.exp).toBe(now / 1000 + 300);
    expect(claims.video).toEqual({
      room: "pc-1",
      roomJoin: true,
      canSubscribe: true,
      canPublish: true,
      canPublishData: false,
      canPublishSources: [
        "camera",
        "microphone",
        "screen_share",
        "screen_share_audio",
      ],
    });
  });
  it("lets a listener listen only", () => {
    const pass = entryPass(config, { id: "r", name: "R" }, "pc-1", "LISTEN");
    expect(read(pass).video.canPublish).toBe(false);
  });
});

describe("the voice server's API", () => {
  it("doesn't take the recorder for a person", async () => {
    const participants = [
      { identity: "EG_1", kind: "EGRESS" },
      {
        identity: "ann",
        kind: "STANDARD",
        tracks: [
          { sid: "TR_cam", source: "CAMERA" },
          { sid: "TR_mic", source: "MICROPHONE" },
        ],
      },
    ];
    const api = liveKit(config, (() =>
      Promise.resolve(Response.json({ participants }))) as typeof fetch);
    expect(await api.people("pc-1")).toEqual([
      { identity: "ann", joinedAt: 0, canPublish: false, microphone: "TR_mic" },
    ]);
  });

  it("is asked with a short pass, never with the secret itself", async () => {
    const request = vi.fn(async (_url: string, _init: RequestInit) =>
      Response.json({ num_participants: 3 }),
    );
    const api = liveKit(config, request as unknown as typeof fetch);
    expect(await api.open("pc-1")).toBe(3);
    const [url, init] = request.mock.calls[0];
    expect(url).toBe(
      "https://voice.example.com/twirp/livekit.RoomService/CreateRoom",
    );
    expect(JSON.stringify(init)).not.toContain(env.LIVEKIT_API_SECRET);
    expect(JSON.parse(init.body as string)).toMatchObject({
      name: "pc-1",
      max_participants: 50,
    });
  });
  it("takes someone already gone as removed, and says other failures", async () => {
    const answer = (code: string, status: number) =>
      liveKit(config, (async () =>
        Response.json({ code }, { status })) as typeof fetch);
    await answer("not_found", 404).remove("pc-1", "ann");
    await expect(
      answer("unauthenticated", 401).remove("pc-1", "ann"),
    ).rejects.toThrow("401");
  });
});

describe("a channel's room", () => {
  it("stays the same until it is replaced", async () => {
    const db =
      await createTestRelationalDb().createNamespace<VoiceDB>(VOICE_NAMESPACE);
    await setUpVoice(db);
    const [first, again] = await Promise.all([
      roomOf(db, "s", "lounge"),
      roomOf(db, "s", "lounge"),
    ]);
    expect(again).toBe(first);
    expect(await roomOf(db, "s", "secret")).not.toBe(first);
    const old = { serverId: "s", channelId: "lounge", room: first };
    await replaceRoom(db, old);
    const next = await roomOf(db, "s", "lounge");
    expect(next).not.toBe(first);
    // Another replica was slower: the new room stays.
    await replaceRoom(db, old);
    expect(await roomOf(db, "s", "lounge")).toBe(next);
    expect(await allRooms(db)).toHaveLength(2);
    // The old one is closed for a day, should an old pass open it again.
    expect(await retiredRooms(db)).toEqual([first]);
    expect(await retiredRooms(db, Date.now() + 25 * 3600_000)).toEqual([]);
  });
});

describe("the check of who is there", () => {
  const setUp = (
    people: Record<string, InRoom[]>,
    right: (channelId: string, id: string) => VoiceRight,
  ) => {
    const did: string[] = [];
    const current = new Map<string, string>();
    const retired: string[] = [];
    const live: VoiceServer = {
      open: async () => 0,
      among: async (rooms) => rooms.filter((room) => people[room]),
      people: async (room) => people[room],
      remove: async (room, id) => void did.push(`remove ${id} from ${room}`),
      allow: async (room, id, to) =>
        void did.push(`${id} may ${to} in ${room}`),
      close: async (room) => void did.push(`close ${room}`),
    };
    const run = () =>
      checkRooms({
        server: live,
        rooms: async () =>
          ["r1", "r2", "empty"].map((room) => ({
            serverId: "s",
            channelId: `c-${room}`,
            room,
          })),
        replace: async ({ room }) => void did.push(`replace ${room}`),
        retired: async () => retired,
        current: async (id) => current.get(id),
        right: async (_server, channelId, id) => right(channelId, id),
        isGone: async () => false,
      });
    return { did, current, retired, run };
  };
  const p = (identity: string, joinedAt = 1, canPublish = true): InRoom => ({
    identity,
    joinedAt,
    canPublish,
  });

  it("leaves everyone alone who may be there", async () => {
    const { did, run } = setUp({ r1: [p("ann"), p("bob")] }, () => "TALK");
    await run();
    expect(did).toEqual([]);
  });
  it("gives the room up when someone lost access, new name first", async () => {
    const { did, run } = setUp(
      { r1: [p("ann"), p("bob")], r2: [p("cat")] },
      (_channel, id) => (id === "bob" ? "NONE" : "TALK"),
    );
    await run();
    expect(did).toEqual(["replace r1", "close r1"]);
  });
  it("turns someone into a listener, and back", async () => {
    const { did, run } = setUp(
      { r1: [p("ann"), p("bob", 1, false)] },
      (_channel, id) => (id === "ann" ? "LISTEN" : "TALK"),
    );
    await run();
    expect(did).toEqual(["ann may LISTEN in r1", "bob may TALK in r1"]);
  });
  it("keeps one call per person: the last one they asked for", async () => {
    const people = { r1: [p("ann", 5)], r2: [p("ann", 9)] };
    const known = setUp(people, () => "TALK");
    known.current.set("ann", "r1");
    await known.run();
    expect(known.did).toEqual(["remove ann from r2"]);
    // After a restart nothing is known: the later one counts.
    const fresh = setUp(people, () => "TALK");
    await fresh.run();
    expect(fresh.did).toEqual(["remove ann from r1"]);
  });
  it("closes a given-up room as long as it is open", async () => {
    const { did, retired, run } = setUp({ old: [p("bob")] }, () => "TALK");
    retired.push("old", "gone");
    await run();
    expect(did).toEqual(["close old"]);
  });
  it("ends no call because something can't be read", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { did, run } = setUp({ r1: [p("ann")], r2: [p("bob")] }, (c) => {
      if (c === "c-r1") throw new Error("database away");
      return "NONE";
    });
    await run();
    expect(did).toEqual(["replace r2", "close r2"]);
  });
});

describe("the room of a deleted chat", () => {
  afterEach(() => vi.useRealTimers());
  const MINUTE = 60_000;
  type Gone = { is: boolean | Error; isOpen?: boolean };
  const start = (serverId: string, gone: Gone) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const did: string[] = [];
    const run = () =>
      checkRooms({
        server: {
          open: async () => 0,
          among: async (rooms) => (gone.isOpen === false ? [] : rooms),
          people: async () => [
            { identity: "ann", joinedAt: 1, canPublish: true },
          ],
          remove: async () => undefined,
          allow: async () => undefined,
          close: async (room) => void did.push(`close ${room}`),
        },
        rooms: async () => [{ serverId, channelId: "lounge", room: "r" }],
        replace: async ({ room }) => void did.push(`replace ${room}`),
        retired: async () => [],
        current: async () => undefined,
        right: () => Promise.reject(new Error("This chat was deleted.")),
        isGone: async () => {
          if (gone.is instanceof Error) throw gone.is;
          return gone.is;
        },
      });
    /** Looks twice a minute, as it really does. */
    const after = async (minutes: number) => {
      for (let i = 0; i < minutes * 2; i++) {
        vi.setSystemTime(Date.now() + MINUTE / 2);
        await run();
      }
    };
    return { did, run, after };
  };

  it("closes once the chat has been gone for a few minutes", async () => {
    const { did, run, after } = start("deleted", { is: true });
    await run();
    await after(4);
    expect(did).toEqual([]);
    await after(1);
    expect(did).toEqual(["replace r", "close r"]);
  });

  it("stays while a Switchboard in trouble doesn't find the chat", async () => {
    const gone: { is: boolean | Error } = { is: true };
    const { did, run, after } = start("troubled", gone);
    await run();
    gone.is = false;
    await after(4);
    gone.is = true;
    await after(4);
    expect(did).toEqual([]);
    gone.is = new Error("database away");
    await after(10);
    expect(did).toEqual([]);
  });

  it.each([
    ["the chat couldn't be read", { is: new Error("database away") }],
    ["nobody was in a call", { isOpen: false }],
  ])("stays for one wrong look after a time when %s", async (_, meanwhile) => {
    const gone: Gone = { is: true };
    const { did, run, after } = start(`wrong ${_}`, gone);
    await run();
    Object.assign(gone, meanwhile);
    await after(60);
    Object.assign(gone, { is: true, isOpen: true });
    await run();
    await after(4);
    expect(did).toEqual([]);
    await after(1);
    expect(did).toEqual(["replace r", "close r"]);
  });
});

describe("joining", () => {
  afterEach(() => vi.unstubAllEnvs());
  const host = async (
    policy = "DOCUMENT_PERMISSIONS",
    document: unknown = {},
  ) => {
    const api = Object.create(
      PowerChatApiSubgraph.prototype,
    ) as PowerChatApiSubgraph;
    const db =
      await createTestRelationalDb().createNamespace<VoiceDB>(VOICE_NAMESPACE);
    await setUpVoice(db);
    Object.defineProperties(api, {
      authorizationService: { value: { config: { policy } } },
      voices: { value: async () => db },
      loadServer: {
        configurable: true,
        value: async () => ({ id: "s", state, version: 2, document }),
      },
    });
    return api;
  };
  const live = (count = 0, inside: string[] = []) => ({
    open: vi.fn(async () => count),
    people: vi.fn(async () =>
      inside.map((identity) => ({ identity, joinedAt: 1, canPublish: true })),
    ),
    remove: vi.fn(async () => undefined),
    among: vi.fn(),
    allow: vi.fn(),
    close: vi.fn(),
  });
  const none = undefined as never;
  const stub = () => {
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  };

  it("needs a sign-in where identity is checked, and a guest will do elsewhere", async () => {
    const guest = {} as Context;
    const closed = await host();
    expect(() => closed.voiceUser(guest, "guest-1")).toThrow(/sign in/i);
    const signedIn = {
      user: { address: "0x" + "AB".repeat(20) },
    } as unknown as Context;
    expect(closed.voiceUser(signedIn, "someone else")).toBe(
      "0x" + "ab".repeat(20),
    );
    expect((await host("OPEN")).voiceUser(guest, "guest-1")).toBe("guest-1");
  });
  it("is off without a voice server", async () => {
    vi.stubEnv("LIVEKIT_URL", "");
    const api = await host();
    await expect(
      api.joinVoice(
        none,
        "s",
        "lounge",
        { id: "ann", name: "Ann", windowId: "w" },
        live(),
      ),
    ).rejects.toThrow(/isn't set up/);
  });
  it("refuses who may not enter before anything opens", async () => {
    stub();
    const voice = live();
    const api = await host();
    await expect(
      api.joinVoice(
        none,
        "s",
        "secret",
        { id: "ann", name: "Ann", windowId: "w" },
        voice,
      ),
    ).rejects.toThrow(/permission|join this voice/i);
    expect(voice.open).not.toHaveBeenCalled();
  });
  it("isn't possible in a deleted chat that can still be read", async () => {
    stub();
    const voice = live();
    const deleted = { state: { document: { isDeleted: true } } };
    const api = await host(undefined, deleted);
    const writer = { id: "writer", name: "W", windowId: "w" };
    await expect(
      api.joinVoice(none, "s", "lounge", writer, voice),
    ).rejects.toThrow("This chat was deleted.");
    expect(voice.open).not.toHaveBeenCalled();
  });
  it("isn't possible in a deleted conversation that can still be read", async () => {
    stub();
    const voice = live();
    const api = await host();
    // As it really loads: a conversation comes without its document.
    Reflect.deleteProperty(api, "loadServer");
    const document = Conversation.utils.createDocument();
    Object.assign(document.state.document, { isDeleted: true });
    const read = { get: async () => document } as never;
    const ann = { id: "ann", name: "Ann", windowId: "w" };
    await expect(
      api.joinVoice(read, "c1", "general", ann, voice),
    ).rejects.toThrow("This chat was deleted.");
    expect(voice.open).not.toHaveBeenCalled();
  });
  it("ends the call in another room, not one in the same", async () => {
    stub();
    const voice = live();
    const api = await host();
    const writer = { id: "writer", name: "W", windowId: "w" };
    const first = await api.joinVoice(none, "s", "lounge", writer, voice);
    await api.joinVoice(none, "s", "lounge", writer, voice);
    expect(voice.remove).not.toHaveBeenCalled();
    await api.joinVoice(none, "s", "secret", writer, voice);
    expect(voice.remove).toHaveBeenCalledWith(
      read(first.token).video.room,
      "writer",
    );
  });
  it("isn't given back to a device whose call went on elsewhere", async () => {
    stub();
    const api = await host();
    const from = (windowId: string, rejoin = false) =>
      api.joinVoice(
        none,
        "s",
        "lounge",
        { id: "ann", name: "Ann", windowId, rejoin },
        live(),
      );
    await from("laptop");
    await from("laptop", true);
    await from("phone");
    await expect(from("laptop", true)).rejects.toThrow(/another device/);
    // Pressing Join there is another matter.
    await from("laptop");
    expect((await callOf(await api.voices(), "ann"))?.windowId).toBe("laptop");
  });
  it("goes to the channel's new room when it changes meanwhile", async () => {
    stub();
    const api = await host();
    const db = await api.voices();
    const old = await roomOf(db, "s", "lounge");
    const voice = live();
    voice.open.mockImplementationOnce(async () => {
      await replaceRoom(db, { serverId: "s", channelId: "lounge", room: old });
      return 0;
    });
    const ann = { id: "ann", name: "Ann", windowId: "w" };
    const pass = await api.joinVoice(none, "s", "lounge", ann, voice);
    expect(read(pass.token).video.room).toBe(await roomOf(db, "s", "lounge"));
    expect(read(pass.token).video.room).not.toBe(old);
  });
  it("keeps the latest call only", async () => {
    const db = await (await host()).voices();
    await setCall(db, "ann", { room: "a", windowId: "1" });
    await setCall(db, "ann", { room: "b", windowId: "2" });
    expect(await callOf(db, "ann")).toEqual({ room: "b", windowId: "2" });
  });
  it("is refused when the room is full, but not for who is in it", async () => {
    stub();
    const api = await host();
    const ann = { id: "ann", name: "Ann", windowId: "w" };
    await expect(
      api.joinVoice(none, "s", "lounge", ann, live(50, ["bob"])),
    ).rejects.toThrow("This room is full.");
    await api.joinVoice(none, "s", "lounge", ann, live(50, ["ann"]));
  });
});

describe("reactions in a call", () => {
  it.each([
    "👍",
    "❤️",
    "❤",
    "👩‍💻",
    "👋🏽",
    "🇩🇪",
    "1️⃣",
    // Without the sign for the colourful form, as some keyboards send it.
    "❤\u200d🔥",
    "🏳\u200d🌈",
  ])("may be %s", (emoji) => expect(isEmoji(emoji)).toBe(true));
  it.each([
    "",
    "1",
    "#",
    "hi",
    "👍 buy now",
    "<b>",
    "👍".repeat(40),
    "👍👍",
    "👍❤️",
    "🇩🇪🇫🇷",
    "👍1",
    "555👍",
    "1️⃣2️⃣",
    "👍#*",
    "👍\u200d👎\u200d😀",
    "👍🏻🏼🏽",
    "🇽🇽",
  ])("may not be %j", (text) => expect(isEmoji(text)).toBe(false));
  it("may be every emoji the app offers", () => {
    const refused = EMOJI_GROUPS.flatMap((group) => group.emojis)
      .map(([emoji]) => emoji)
      .filter((emoji) => !isEmoji(emoji));
    expect(refused).toEqual([]);
  });
  it("come at a bearable pace, each person for themselves", () => {
    const pace = new Pace(2, 1000);
    expect(pace.allows("ann", 0)).toBe(true);
    expect(pace.allows("ann", 10)).toBe(true);
    expect(pace.allows("ann", 20)).toBe(false);
    expect(pace.allows("bob", 20)).toBe(true);
    expect(pace.allows("ann", 1005)).toBe(true);
  });
});
