import { describe, expect, it, vi } from "vitest";
import {
  behindTheDoor,
  claimedIn,
  Lockouts,
  routesBehindTheDoor,
  untilShutOut,
} from "./lockout.js";

const wallet = (digit: string) => "0x" + digit.repeat(40);
const [ANN, BOB, CLEO, DAN, EVE] = ["a", "b", "c", "d", "e"].map(wallet);

const EARLY = "2026-12-01T10:00:00.000Z";
const BANNED = "2026-12-10T10:00:00.000Z";
const LATE = "2026-12-20T10:00:00.000Z";

type Been = Record<string, Array<string | [string, string]>>;

/**
 * A Switchboard with these chats and conversations, and these bans. Who has
 * been in which chat is said apart from its members, since anyone can put
 * anyone on those: someone alone came early, or it says when.
 */
function world(
  chats: Record<string, string[]>,
  conversations: Record<string, string[]>,
  bans: Array<[string, string] | [string, string, "old"]>,
  been: Been,
) {
  const deps = {
    bans: vi.fn(async () =>
      bans.map(([serverId, userId, old]) => ({
        serverId,
        userId,
        at: BANNED,
        old: old === "old",
      })),
    ),
    chats: vi.fn(async () => Object.keys(chats)),
    isThere: vi.fn(async (id: string) => id in chats),
    people: async (id: string) => chats[id] ?? conversations[id] ?? [],
    visits: vi.fn(async (at: string[], people: string[]) =>
      Object.entries(been).flatMap(([serverId, who]) => {
        const rows = who.map((one) => {
          const [userId, since] = typeof one === "string" ? [one, EARLY] : one;
          return { serverId, userId, since };
        });
        return at.includes(serverId) ||
          rows.some((row) => people.includes(row.userId))
          ? rows
          : [];
      }),
    ),
    isConversation: async (id: string) => id in conversations,
  };
  return { deps, lockouts: new Lockouts(deps, 1000), bans, chats, been };
}

describe("with one chat", () => {
  // Cleo was banned and is no member any more; she was in two conversations.
  const { lockouts } = world(
    { team: [ANN, BOB] },
    { direct: [BOB, CLEO], group: [ANN, BOB, CLEO] },
    [["team", CLEO]],
    { team: [ANN, BOB, CLEO] },
  );
  it("a banned person is out of the chat", async () => {
    expect(await lockouts.shutOut(CLEO, "team")).toBe(true);
    expect(await lockouts.shutOut(BOB, "team")).toBe(false);
  });
  it("and out of Power Chat altogether: conversations, and what belongs to no chat", async () => {
    expect(await lockouts.shutOut(CLEO)).toBe(true);
    expect(await lockouts.shutOut(CLEO, "direct")).toBe(true);
    expect(await lockouts.shutOut(CLEO, "group")).toBe(true);
    expect(await lockouts.shutOut(BOB)).toBe(false);
    expect(await lockouts.shutOut(BOB, "direct")).toBe(false);
  });
  it("whatever they name: a place nobody knows opens nothing", async () => {
    expect(await lockouts.shutOut(CLEO, "made-up")).toBe(true);
    expect(await lockouts.shutOut(BOB, "made-up")).toBe(false);
  });
  it("however their address is spelled", async () => {
    const spelled = CLEO.toUpperCase().replace("0X", "0x");
    expect(await lockouts.shutOut(spelled, "direct")).toBe(true);
  });
  it("the others see who of a conversation is shut out", async () => {
    expect(await lockouts.shutOutAmong([ANN, BOB, CLEO])).toEqual(
      new Set([CLEO]),
    );
    expect(await lockouts.shutOutAmong([ANN, BOB])).toEqual(new Set());
    expect(await lockouts.shutOutWith(CLEO, [BOB])).toBe(true);
  });
  it("nobody without an id is banned", async () => {
    expect(await lockouts.shutOut("")).toBe(false);
  });
  it("a ban from before 1.17.0 counts, also where nobody noted that they were there", async () => {
    const { lockouts: before } = world(
      { team: [ANN, BOB] },
      { direct: [BOB, CLEO] },
      [["team", CLEO, "old"]],
      { team: [ANN, BOB] },
    );
    expect(await before.shutOut(CLEO, "direct")).toBe(true);
    // Also once they made up a chat of their own.
    const { lockouts: again } = world(
      { team: [ANN, BOB], mine: [CLEO] },
      { direct: [BOB, CLEO] },
      [["team", CLEO, "old"]],
      { team: [ANN, BOB], mine: [[CLEO, LATE]] },
    );
    expect(await again.shutOut(CLEO)).toBe(false);
    expect(await again.shutOut(CLEO, "direct")).toBe(true);
  });
});

describe("with several chats", () => {
  // Cleo is banned from the team's chat and still welcome in the club, where
  // she and Dan have long been.
  const { lockouts } = world(
    { team: [ANN, BOB, DAN], club: [CLEO, DAN, BOB, EVE] },
    {
      withAnn: [ANN, CLEO],
      withDan: [CLEO, DAN],
      withBob: [CLEO, BOB],
      withEve: [CLEO, EVE],
      mixed: [ANN, CLEO, DAN],
    },
    [["team", CLEO]],
    {
      team: [ANN, BOB, CLEO, DAN],
      // Bob came to the club only after the ban.
      club: [CLEO, DAN, [BOB, LATE], EVE],
    },
  );
  it("whoever manages one chat doesn't lock a person out of another", async () => {
    expect(await lockouts.shutOut(CLEO, "team")).toBe(true);
    expect(await lockouts.shutOut(CLEO, "club")).toBe(false);
    expect(await lockouts.shutOut(CLEO)).toBe(false);
  });
  it("nor out of conversations with people they were together with elsewhere before, or never in that chat", async () => {
    expect(await lockouts.shutOut(CLEO, "withDan")).toBe(false);
    expect(await lockouts.shutOut(CLEO, "withEve")).toBe(false);
  });
  it("conversations with people of the chat that banned them are closed", async () => {
    expect(await lockouts.shutOut(CLEO, "withAnn")).toBe(true);
    expect(await lockouts.shutOutAmong([ANN, CLEO])).toEqual(new Set([CLEO]));
  });
  it("where one came only after the ban, nothing opens", async () => {
    expect(await lockouts.shutOut(CLEO, "withBob")).toBe(true);
  });
  it("in a group one such person is enough", async () => {
    expect(await lockouts.shutOut(CLEO, "mixed")).toBe(true);
    expect(await lockouts.shutOutAmong([ANN, CLEO, DAN])).toEqual(
      new Set([CLEO]),
    );
  });
  it("a chat that bans them too welcomes them no more", async () => {
    const { lockouts: both } = world(
      { team: [ANN, BOB], club: [CLEO, DAN] },
      { withDan: [CLEO, DAN] },
      [
        ["team", CLEO],
        // Banned, and by some slip still on the members.
        ["club", CLEO],
      ],
      { team: [ANN, BOB, CLEO], club: [CLEO, DAN] },
    );
    expect(await both.shutOut(CLEO)).toBe(true);
    expect(await both.shutOut(CLEO, "withDan")).toBe(true);
  });
  it("a chat they left, which never banned them, still has them", async () => {
    // Banned by a stranger, just when they are a member nowhere.
    const left = (since: string) =>
      world(
        { team: [ANN], strange: [EVE] },
        { withAnn: [ANN, CLEO], withEve: [CLEO, EVE] },
        [["strange", CLEO]],
        { team: [ANN, [CLEO, since]], strange: [CLEO, EVE] },
      ).lockouts;
    expect(await left(EARLY).shutOut(CLEO)).toBe(false);
    expect(await left(EARLY).shutOut(CLEO, "withAnn")).toBe(false);
    expect(await left(EARLY).shutOut(CLEO, "withEve")).toBe(true);
    // Only looked at after the ban, it doesn't.
    expect(await left(LATE).shutOut(CLEO)).toBe(true);
  });
  it("a chat that can't be read welcomes nobody", async () => {
    const { lockouts: broken, deps } = world(
      { team: [ANN], club: [CLEO] },
      {},
      [["team", CLEO]],
      { team: [ANN, CLEO], club: [[CLEO, LATE]] },
    );
    deps.people = async () => {
      throw new Error("not to be read");
    };
    expect(await broken.shutOut(CLEO)).toBe(true);
  });
});

describe("a chat that someone made up", () => {
  const talks = {
    withAnn: [ANN, CLEO],
    withBob: [BOB, CLEO],
    group: [ANN, BOB, CLEO],
  };
  it("opens nothing to a banned person, also when others open it", async () => {
    const { lockouts } = world(
      { team: [ANN, BOB], mine: [CLEO, ANN, BOB] },
      talks,
      [["team", CLEO]],
      // Bob helps: he followed the link.
      {
        team: [ANN, BOB, CLEO],
        mine: [
          [CLEO, LATE],
          [BOB, LATE],
        ],
      },
    );
    for (const id of Object.keys(talks)) {
      expect([id, await lockouts.shutOut(CLEO, id)]).toEqual([id, true]);
    }
  });
  it("nor one prepared before the ban, for those who came later or never", async () => {
    const { lockouts } = world(
      { team: [ANN, BOB], mine: [CLEO, ANN, BOB] },
      talks,
      [["team", CLEO]],
      { team: [ANN, BOB, CLEO], mine: [CLEO, [BOB, LATE]] },
    );
    for (const id of Object.keys(talks)) {
      expect([id, await lockouts.shutOut(CLEO, id)]).toEqual([id, true]);
    }
  });
  it("nor one that a helper prepared, where the banned person came only after", async () => {
    const { lockouts } = world(
      { team: [ANN, BOB], bobs: [BOB, CLEO] },
      talks,
      [["team", CLEO]],
      { team: [ANN, BOB, CLEO], bobs: [BOB, [CLEO, LATE]] },
    );
    expect(await lockouts.shutOut(CLEO)).toBe(false);
    expect(await lockouts.shutOut(CLEO, "withBob")).toBe(true);
  });
  it("closes nothing to someone who never was there, whomever it bans", async () => {
    const { lockouts } = world(
      { team: [ANN, BOB], strange: [DAN, ANN, BOB] },
      { talk: [ANN, BOB], alone: [ANN, EVE], withDan: [ANN, DAN] },
      [["strange", ANN]],
      { team: [ANN, BOB], strange: [DAN, BOB] },
    );
    expect(await lockouts.shutOut(ANN, "strange")).toBe(true);
    expect(await lockouts.shutOut(ANN)).toBe(false);
    for (const id of ["team", "talk", "alone", "withDan"]) {
      expect([id, await lockouts.shutOut(ANN, id)]).toEqual([id, false]);
    }
  });
  it("nor to someone lured there, with people from the chats they had", async () => {
    // Bob has left the team since; that they were there together counts.
    const { lockouts } = world(
      { team: [ANN], strange: [DAN, BOB] },
      { talk: [ANN, BOB], withDan: [ANN, DAN] },
      [["strange", ANN]],
      { team: [ANN, BOB], strange: [DAN, ANN, BOB] },
    );
    expect(await lockouts.shutOut(ANN, "talk")).toBe(false);
    expect(await lockouts.shutOut(ANN, "withDan")).toBe(true);
  });
});

describe("a chat that was deleted", () => {
  it("bans nobody any more", async () => {
    const { lockouts, deps } = world(
      { team: [ANN, BOB] },
      { talk: [ANN, BOB] },
      [["strange", ANN]],
      { team: [ANN, BOB], strange: [ANN, BOB] },
    );
    expect(await lockouts.bannedIn(ANN)).toBeUndefined();
    expect(await lockouts.shutOut(ANN, "talk")).toBe(false);
    lockouts.forget();
    expect(await lockouts.shutOut(ANN)).toBe(false);
    // Not looked for again and again.
    expect(deps.isThere).toHaveBeenCalledTimes(1);
  });
  it("isn't one that the index only lost for a moment", async () => {
    const { lockouts, deps } = world(
      { team: [ANN, BOB] },
      { talk: [CLEO, BOB] },
      [["team", CLEO]],
      { team: [ANN, BOB, CLEO] },
    );
    deps.chats.mockResolvedValue([]);
    expect(await lockouts.shutOut(CLEO, "talk")).toBe(true);
    expect(await lockouts.shutOut(CLEO, "team")).toBe(true);
  });
});

describe("what is known", () => {
  it("is asked once for a moment, and again after a ban changed", async () => {
    const { lockouts, deps, bans } = world({ team: [ANN] }, {}, [], {});
    expect(await lockouts.shutOut(CLEO, "team")).toBe(false);
    bans.push(["team", CLEO]);
    expect(await lockouts.shutOut(CLEO, "team")).toBe(false);
    expect(deps.bans).toHaveBeenCalledTimes(1);
    lockouts.forget();
    expect(await lockouts.shutOut(CLEO, "team")).toBe(true);
    expect(deps.bans).toHaveBeenCalledTimes(2);
  });
  it("a failure isn't kept, and lets nobody through", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { lockouts, deps } = world({ team: [ANN] }, {}, [["team", CLEO]], {});
    deps.bans.mockRejectedValueOnce(new Error("database away"));
    await expect(lockouts.shutOut(CLEO, "team")).rejects.toMatchObject({
      extensions: { code: "UNAVAILABLE" },
    });
    expect(await lockouts.shutOut(CLEO, "team")).toBe(true);
  });
  it("asks nothing more where nobody is banned", async () => {
    const { lockouts, deps } = world(
      { team: [ANN] },
      { t: [ANN, BOB] },
      [],
      {},
    );
    expect(await lockouts.shutOutAmong([ANN, BOB])).toEqual(new Set());
    expect(deps.chats).not.toHaveBeenCalled();
    expect(deps.visits).not.toHaveBeenCalled();
  });
  it("asks once for many conversations", async () => {
    const { lockouts, deps } = world(
      { team: [ANN, BOB], club: [CLEO, BOB] },
      {},
      [["team", CLEO]],
      { team: [ANN, BOB, CLEO], club: [CLEO, BOB] },
    );
    for (let i = 0; i < 30; i++) {
      expect(await lockouts.shutOutAmong([ANN, BOB, CLEO])).toEqual(
        new Set([CLEO]),
      );
    }
    for (const asked of [deps.bans, deps.chats, deps.visits]) {
      expect(asked).toHaveBeenCalledTimes(1);
    }
  });
  it("a guest is banned by the id their browser says", async () => {
    const { lockouts } = world({ team: [ANN] }, {}, [["team", "Guest-1"]], {});
    expect(await lockouts.shutOut("Guest-1", "team")).toBe(true);
    expect(await lockouts.shutOut("guest-1", "team")).toBe(false);
  });
});

describe("who a call says is calling", () => {
  it("is the actor where someone else is named too", () => {
    expect(claimedIn({ actorId: "me", userId: "them" })).toBe("me");
    expect(claimedIn({ userId: "me" })).toBe("me");
    expect(claimedIn({ viewerId: "me" })).toBe("me");
    expect(claimedIn({ authorId: "me", ownerId: "x" })).toBe("me");
    expect(claimedIn({})).toBe("");
    expect(claimedIn(undefined)).toBe("");
  });
});

describe("the door in front of every call", () => {
  const refuse = new Error("banned");
  const keeper = (open: () => boolean) => ({
    letIn: vi.fn(async () => {
      if (!open()) throw refuse;
    }),
    lastWord: () => ({ kind: "BYE" }),
  });
  const plain = {
    query: (name: string, spec: unknown) => ({ name, spec }),
    mutation: (name: string, spec: unknown) => ({ name, spec }),
    subscription: (name: string, spec: unknown) => ({ name, spec }),
    other: "kept",
  };
  type Entry = {
    spec: {
      description: string;
      resolve: (call: unknown) => Promise<unknown>;
      subscribe: (call: unknown) => Promise<AsyncIterableIterator<unknown>>;
    };
  };

  it.each(["query", "mutation"] as const)(
    "asks before a %s runs, and passes the rest on",
    async (kind) => {
      const resolve = vi.fn(() => "answer");
      const built = behindTheDoor(plain)[kind]("x", {
        description: "said",
        resolve,
      }) as Entry;
      expect(built.spec.description).toBe("said");
      let open = true;
      const subgraph = keeper(() => open);
      const call = { args: { a: 1 }, request: "request", subgraph };
      expect(await built.spec.resolve(call)).toBe("answer");
      expect(subgraph.letIn).toHaveBeenCalledWith("request", { a: 1 }, "x");
      open = false;
      await expect(built.spec.resolve(call)).rejects.toBe(refuse);
      expect(resolve).toHaveBeenCalledTimes(1);
    },
  );
  it("isn't in front of what holds nothing of a chat", async () => {
    const built = behindTheDoor(plain).query("powerChatFeatures", {
      resolve: () => "all of it",
    }) as Entry;
    const subgraph = keeper(() => false);
    expect(await built.spec.resolve({ args: {}, request: 1, subgraph })).toBe(
      "all of it",
    );
  });
  it("keeps what else the builders have", () => {
    expect(behindTheDoor(plain).other).toBe("kept");
  });
  it("opens no live line for someone who is banned", async () => {
    const subscribe = vi.fn();
    const built = behindTheDoor(plain).subscription("news", {
      subscribe,
    }) as Entry;
    const subgraph = keeper(() => false);
    await expect(
      built.spec.subscribe({ args: {}, request: 1, subgraph }),
    ).rejects.toBe(refuse);
    expect(subscribe).not.toHaveBeenCalled();
  });
  it("ends an open live line with one last word once they are banned", async () => {
    const left = vi.fn();
    async function* events() {
      try {
        yield { news: 1 };
        yield { news: 2 };
        yield { news: 3 };
      } finally {
        left();
      }
    }
    let open = true;
    const subgraph = keeper(() => open);
    const built = behindTheDoor(plain).subscription("news", {
      subscribe: () => events(),
    }) as Entry;
    const line = await built.spec.subscribe({ args: {}, request: 1, subgraph });
    expect(await line.next()).toEqual({ value: { news: 1 }, done: false });
    open = false;
    // Not the second event: only that something changed.
    expect(await line.next()).toEqual({
      value: { news: { kind: "BYE" } },
      done: false,
    });
    expect(left).toHaveBeenCalled();
    expect((await line.next()).done).toBe(true);
    expect((await line.next()).done).toBe(true);
  });
  it("leaves the bus when the reader does", async () => {
    const left = vi.fn(async () => ({ value: undefined, done: true as const }));
    const inner = {
      next: async () => ({ value: 1, done: false as const }),
      return: left,
      [Symbol.asyncIterator]() {
        return inner;
      },
    };
    const line = untilShutOut(
      inner,
      async () => undefined,
      () => 0,
    );
    expect(await line.next()).toEqual({ value: 1, done: false });
    await line.return?.();
    expect(left).toHaveBeenCalledTimes(1);
    expect((await line.next()).done).toBe(true);
  });
});

describe("the door in front of every route", () => {
  const routes = () => {
    const made: Array<{
      method: string;
      path: string;
      handler: (request: Request, ctx: object) => Promise<Response>;
    }> = [];
    const http = {
      get: (path: string, _options: never, handler: never) =>
        made.push({ method: "get", path, handler }),
      post: (path: string, _options: never, handler: never) =>
        made.push({ method: "post", path, handler }),
      patch: (path: string, _options: never, handler: never) =>
        made.push({ method: "patch", path, handler }),
    };
    return { made, http };
  };
  const shutOut = async (address: string | undefined, claimed: string) =>
    address === CLEO || claimed === "guest-1";
  const ask = (url = "http://x/files/1") => new Request(url);

  it("answers a banned caller 403, and never runs the route", async () => {
    const { made, http } = routes();
    const handler = vi.fn(async () => new Response("the file"));
    routesBehindTheDoor(http, shutOut).get(
      "files/:id",
      { auth: "renown-optional" } as never,
      handler as never,
    );
    const banned = await made[0].handler(ask(), { user: { address: CLEO } });
    expect(banned.status).toBe(403);
    expect(await banned.json()).toMatchObject({ code: "BANNED" });
    const guest = await made[0].handler(ask("http://x/f?viewer=guest-1"), {});
    expect(guest.status).toBe(403);
    expect(handler).not.toHaveBeenCalled();
    const fine = await made[0].handler(ask(), { user: { address: BOB } });
    expect(await fine.text()).toBe("the file");
  });
  it("asks nothing where a route knows no caller", async () => {
    const { made, http } = routes();
    const asked = vi.fn(shutOut);
    routesBehindTheDoor(http, asked).post(
      "leave/:id",
      { auth: "public" } as never,
      (async () => new Response(null, { status: 204 })) as never,
    );
    expect((await made[0].handler(ask(), {})).status).toBe(204);
    expect(asked).not.toHaveBeenCalled();
  });
});
