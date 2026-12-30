import type { Context } from "@powerhousedao/reactor-api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatServer } from "../../../document-models/chat-server/index.js";
import { PowerChatApiSubgraph } from "../stand-in-api.js";

const ANN = `0x${"a".repeat(40)}`;
const BOB = `0x${"b".repeat(40)}`;
const CACHE = Symbol.for("power-chat.cache");
const holder = globalThis as unknown as Record<symbol, unknown>;

const { actions, reducer, utils } = ChatServer;
type Action = Parameters<typeof reducer>[1];

/** The API over one chat: Ann and Bob, an open voice room and a private one. */
function setUp(policy = "DOCUMENT_PERMISSIONS") {
  let document = utils.createDocument();
  const change = (...list: Action[]) => {
    for (const action of list) {
      document = reducer(document, action);
      expect(document.operations.global.at(-1)?.error).toBeUndefined();
    }
  };
  const joinedAt = "2026-12-22T10:00:00.000Z";
  change(
    actions.addChannel({ id: "lounge", name: "Lounge", kind: "VOICE" }),
    actions.addChannel({ id: "secret", name: "Secret", kind: "VOICE" }),
    actions.setChannelPrivacy({ channelId: "secret", private: true }),
    actions.addMember({ id: ANN, name: "Ann", joinedAt }),
    actions.addMember({ id: BOB, name: "Bob", joinedAt }),
    actions.addMember({ id: "guest-1", name: "Gus", joinedAt }),
    actions.setChannelAccess({
      channelId: "secret",
      memberId: ANN,
      level: "WRITE",
    }),
    actions.setChannelAccess({
      channelId: "secret",
      memberId: BOB,
      level: "WRITE",
    }),
  );
  const get = vi.fn(() => Promise.resolve(document));
  const api = Object.create(
    PowerChatApiSubgraph.prototype,
  ) as PowerChatApiSubgraph;
  Object.defineProperties(api, {
    authorizationService: { value: { config: { policy } } },
    assertCanUseServer: { value: () => Promise.resolve() },
  });
  /** One beat: whom it is told of, by name and room, and its loads of the chat. */
  const beat = async (userId: string, voiceChannelId: string | null) => {
    get.mockClear();
    const people = await api.heartbeat(
      {
        user: userId.startsWith("0x") ? { address: userId } : undefined,
        clients: { read: { get } },
      } as unknown as Context,
      {
        serverId: "s",
        userId,
        userName: "As the app says",
        voiceChannelId,
        windowId: `w-${userId}`,
      },
    );
    return {
      loads: get.mock.calls.length,
      rooms: Object.fromEntries(
        people.map((person) => [person.userName, person.voiceChannelId]),
      ),
    };
  };
  return { beat, change };
}

beforeEach(() => {
  holder[CACHE] = { open: new Map(), recent: new Map(), locks: new Map() };
});
afterEach(() => {
  delete holder[CACHE];
});

describe("a beat from a voice room", () => {
  it("loads the chat once, for the right, the name and who else is there", async () => {
    const { beat } = setUp();
    expect(await beat(ANN, "lounge")).toEqual({
      loads: 1,
      rooms: { Ann: "lounge" },
    });
  });

  it("loads it once for a guest, too", async () => {
    const { beat } = setUp("OPEN");
    expect(await beat("guest-1", "lounge")).toEqual({
      loads: 1,
      rooms: { "As the app says": "lounge" },
    });
  });

  it("goes by the chat as it is at each beat", async () => {
    const { beat, change } = setUp();
    await beat(ANN, "secret");
    expect((await beat(BOB, "secret")).rooms).toEqual({
      Ann: "secret",
      Bob: "secret",
    });
    change(
      actions.removeChannelAccess({ channelId: "secret", memberId: BOB }),
      actions.updateMember({ id: BOB, name: "Bobby" }),
    );
    // He no longer shows up there, nor sees who does.
    expect(await beat(BOB, "secret")).toEqual({
      loads: 1,
      rooms: { Ann: null, Bobby: null },
    });
    expect((await beat(ANN, "secret")).rooms).toEqual({
      Ann: "secret",
      Bobby: null,
    });
  });
});

it("loads the chat once for a beat from outside, while others talk", async () => {
  const { beat } = setUp();
  await beat(ANN, "lounge");
  expect(await beat(BOB, null)).toEqual({
    loads: 1,
    rooms: { Ann: "lounge", Bob: null },
  });
});
