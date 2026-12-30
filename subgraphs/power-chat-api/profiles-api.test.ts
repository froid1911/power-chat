import type { Context } from "@powerhousedao/reactor-api";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { describe, expect, it, vi } from "vitest";
import { ChatServer } from "../../document-models/chat-server/index.js";
import { setServerWriter } from "../../processors/message-index/server-writer.js";
import { PowerChatApiSubgraph } from "./stand-in-api.js";
import { ProfileBook } from "./profile-book.js";
import {
  formerNames,
  PROFILES_NAMESPACE,
  type ProfilesDB,
  setUpProfiles,
} from "./profile-store.js";
import { realNames, RenownSource } from "./renown.js";

const ANN = `0x${"a".repeat(36)}0001`;
const BOB = `0x${"b".repeat(36)}0002`;
const CLEO = `0x${"c".repeat(36)}0003`;

/**
 * The API over one real Chat Server document in memory, with `renown` for
 * what Renown says; null while it is down.
 */
async function setUp(
  members: Array<[string, string]>,
  renown: { says: Record<string, { name?: string; ens?: string }> | null },
  policy = "DOCUMENT_PERMISSIONS",
) {
  const db =
    await createTestRelationalDb().createNamespace<ProfilesDB>(
      PROFILES_NAMESPACE,
    );
  await setUpProfiles(db);
  let document = ChatServer.utils.createDocument();
  for (const [id, name] of members) {
    document = ChatServer.reducer(
      document,
      ChatServer.actions.addMember({
        id,
        name,
        joinedAt: "2026-12-23T10:00:00.000Z",
      }),
    );
  }
  let time = 1_000_000;
  const jobs: unknown[] = [];
  const execute = vi.fn(
    (
      _id: string,
      _branch: string,
      actions: Array<Parameters<typeof ChatServer.reducer>[1]>,
    ) => {
      const outcomes = actions.map((action) => {
        document = ChatServer.reducer(document, action);
        const failed = document.operations.global.at(-1)?.error;
        return { kind: failed ? "rejected" : "applied" };
      });
      jobs.push({ result: { actions: outcomes } });
      return Promise.resolve({
        id: String(jobs.length - 1),
        status: "PENDING",
      });
    },
  );
  const clients = {
    read: { waitForJob: (id: string) => Promise.resolve(jobs[Number(id)]) },
  };
  // Outside a mutation, a request's own write client refuses.
  setServerWriter({ execute } as never);
  const host = Object.create(
    PowerChatApiSubgraph.prototype,
  ) as PowerChatApiSubgraph;
  for (const [key, value] of Object.entries({
    authorizationService: { config: { policy } },
    syncing: new Map(),
    profiles: () => Promise.resolve(db),
    book: new ProfileBook(
      () => Promise.resolve(db),
      new RenownSource("https://renown.example"),
      () => time,
      (addresses) =>
        renown.says
          ? Promise.resolve(
              new Map(
                addresses.map((a) => {
                  const { name, ens } = renown.says?.[a] ?? {};
                  return [a, realNames({ displayName: name, username: ens })];
                }),
              ),
            )
          : Promise.reject(new Error("down")),
    ),
    clientsOf: () => clients,
    loadServer: () =>
      Promise.resolve({ state: document.state.global, version: 2, document }),
    refreshNameOf: () => Promise.resolve(),
    barred: (_server: string, address?: string) =>
      Promise.resolve(address === CLEO ? "FORBIDDEN" : null),
  })) {
    Object.defineProperty(host, key, { value, configurable: true });
  }
  const as = (address?: string) =>
    ({
      user: address ? { address } : undefined,
      clients,
    }) as unknown as Context;
  return {
    host,
    db,
    as,
    execute,
    later: () => (time += 10 * 60_000),
    names: () => document.state.global.members.map((m) => m.name),
    state: () => document.state.global,
  };
}

describe("names from Renown in a server", () => {
  it("replace the chosen ones; the earlier of two keeps a name", async () => {
    const renown = {
      says: { [ANN]: { name: "Frank" }, [BOB]: { name: "Frаnk" } },
    };
    const { host, names, db, state } = await setUp(
      [
        [ANN, "Frank"],
        [BOB, "Bobby"],
        [CLEO, "Cleo"],
        ["guest-1", "Gus"],
      ],
      renown,
    );
    await host.syncProfiles("s");
    expect(names()).toEqual(["Frank", "Frаnk (0002)", "Cleo", "Gus"]);
    const former = await formerNames(db, "s", state().members);
    expect(former.get(BOB)).toEqual(["Bobby"]);
  });

  it("stay with two who had them before case stopped counting", async () => {
    const renown = {
      says: { [ANN]: { name: "Мария" }, [BOB]: { name: "мария" } },
    };
    const { host, names, execute } = await setUp(
      [
        [ANN, "Мария"],
        [BOB, "мария"],
      ],
      renown,
    );
    await host.syncProfiles("s");
    expect(names()).toEqual(["Мария", "мария"]);
    expect(execute).not.toHaveBeenCalled();
  });
  it("aren't inherited from someone who is still here, but come back to them", async () => {
    const says: Record<string, { name: string }> = {
      [ANN]: { name: "Ann" },
      [BOB]: { name: "Ann" },
    };
    const { host, names, later } = await setUp(
      [
        [ANN, "Ann"],
        [BOB, "Bob"],
      ],
      { says },
    );
    await host.syncProfiles("s");
    expect(names()).toEqual(["Ann", "Ann (0002)"]);
    says[ANN] = { name: "Ada" };
    for (let i = 0; i < 2; i++) {
      later();
      await host.syncProfiles("s");
      expect(names()).toEqual(["Ada", "Ann (0002)"]);
    }
    says[ANN] = { name: "Ann" };
    later();
    await host.syncProfiles("s");
    expect(names()).toEqual(["Ann", "Ann (0002)"]);
  });

  it("change nothing when nothing changed, and nothing while Renown is down", async () => {
    const renown: Parameters<typeof setUp>[1] = {
      says: { [ANN]: { name: "Ann" } },
    };
    const { host, names, execute, later } = await setUp([[ANN, "Ann"]], renown);
    await host.syncProfiles("s");
    renown.says = null;
    later();
    await host.syncProfiles("s");
    expect(execute).not.toHaveBeenCalled();
    renown.says = { [ANN]: { name: "Anna" } };
    later();
    await host.syncProfiles("s");
    expect(names()).toEqual(["Anna"]);
  });

  it("stay when someone takes their name away at Renown", async () => {
    const renown = { says: { [ANN]: { name: "Ann" } } as object };
    const { host, names, later } = await setUp([[ANN, "x"]], renown as never);
    await host.syncProfiles("s");
    renown.says = {};
    later();
    await host.syncProfiles("s");
    expect(names()).toEqual(["Ann"]);
  });

  it("aren't used on a Switchboard that doesn't check who calls", async () => {
    const renown = { says: { [ANN]: { name: "Frank" } } };
    const { host, names, as } = await setUp([[ANN, "Ann"]], renown, "OPEN");
    await host.syncProfiles("s");
    expect(names()).toEqual(["Ann"]);
    const pick = await host.nameToJoin(as(ANN), ANN, "Mine");
    expect(pick({ members: [] })).toBe("Mine");
  });
});

describe("the name someone goes by", () => {
  const both = { [ANN]: { name: "Ann", ens: "ann.eth" } };
  it("is the one they chose, here and in what they were called", async () => {
    const { host, names, db, state, later } = await setUp([[ANN, "Ann"]], {
      says: both,
    });
    await host.syncProfiles("s");
    expect(names()).toEqual(["Ann"]);
    expect(await host.book.choose(ANN, "USERNAME")).toBe(true);
    await host.takeRenownNames("s");
    expect(names()).toEqual(["ann.eth"]);
    expect((await formerNames(db, "s", state().members)).get(ANN)).toEqual([
      "Ann",
    ]);
    later();
    await host.syncProfiles("s");
    expect(names()).toEqual(["ann.eth"]);
    // And back: the earlier name was still theirs.
    await host.book.choose(ANN, "DISPLAY_NAME");
    await host.takeRenownNames("s");
    expect(names()).toEqual(["Ann"]);
  });
  it("can't become someone else's", async () => {
    const { host, names } = await setUp(
      [
        [BOB, "ann.eth"],
        [ANN, "Ann"],
      ],
      { says: both },
    );
    await host.syncProfiles("s");
    await host.book.choose(ANN, "USERNAME");
    await host.takeRenownNames("s");
    expect(names()).toEqual(["ann.eth", "ann.eth (0001)"]);
  });
});

describe("the name someone joins with", () => {
  const join = async (
    says: Record<string, { name?: string }> | null,
    who: string | undefined,
    chosen: string,
  ) => {
    const { host, as, state } = await setUp([[ANN, "Frank"]], { says });
    return (await host.nameToJoin(as(who), who ?? "guest-2", chosen))(state());
  };
  it("is Renown's, whatever the browser says", async () => {
    expect(await join({ [BOB]: { name: "Bob" } }, BOB, "Ann")).toBe("Bob");
    expect(await join({ [BOB]: { name: "Frank" } }, BOB, "")).toBe(
      "Frank (0002)",
    );
  });
  it("is their own choice when they have none at Renown", async () => {
    expect(await join({}, BOB, "Bobby")).toBe("Bobby");
    expect(await join({}, BOB, " ")).toBe("0xbbbb…0002");
  });
  it("is the short address while Renown is down", async () => {
    expect(await join(null, BOB, "Ann")).toBe("0xbbbb…0002");
  });
  it("is a guest's own, as before", async () => {
    expect(await join(null, undefined, "Gus")).toBe("Gus");
  });
});

describe("names in a recorded meeting", () => {
  it("are the present ones for people named by Renown, else as they were", async () => {
    const renown = { says: { [ANN]: { name: "Ada" } } };
    const { host } = await setUp(
      [
        [ANN, "0xaaaa…0001"],
        [BOB, "Bobby"],
      ],
      renown,
    );
    await host.syncProfiles("s");
    const nameOf = await host.namesNow("s");
    expect(nameOf(ANN, "0xaaaa…0001")).toBe("Ada");
    expect(nameOf(BOB, "Bob")).toBe("Bob");
    expect(nameOf(CLEO, "Cleo, who left")).toBe("Cleo, who left");
  });
  it("are as they were when the chat is gone", async () => {
    const { host } = await setUp([[ANN, "Ann"]], { says: {} });
    Object.defineProperty(host, "loadServer", {
      value: () => Promise.reject(new Error("gone")),
    });
    expect((await host.namesNow("s"))(ANN, "Ann then")).toBe("Ann then");
  });
});

describe("how a caller is shown", () => {
  it("is as the server knows them, not as their app says", async () => {
    const { host, as } = await setUp([[ANN, "Ann"]], { says: {} });
    const claimed = { name: "Admin", color: "#fff" };
    expect(await host.shownAs(as(ANN), "s", ANN, claimed)).toEqual({
      name: "Ann",
      color: null,
    });
    expect((await host.shownAs(as(BOB), "s", BOB, claimed)).name).toBe(
      "0xbbbb…0002",
    );
    expect(await host.shownAs(as(), "s", "guest-1", claimed)).toEqual(claimed);
  });
});

describe("a change that the server makes by itself", () => {
  it("stops nobody's Switchboard when it takes too long and nobody waits", async () => {
    setServerWriter({
      execute: () => Promise.resolve({ id: "slow", status: "PENDING" }),
    } as never);
    const host = Object.create(PowerChatApiSubgraph.prototype) as object;
    const waitForJob = () => Promise.reject(new Error("Operation aborted"));
    Object.defineProperty(host, "clientsOf", {
      value: () => ({ read: { waitForJob } }),
    });
    const { write } = (
      host as {
        unasked(): {
          write: {
            execute(
              id: string,
              branch: string,
              actions: unknown[],
            ): Promise<{ readable: Promise<unknown> }>;
          };
        };
      }
    ).unasked();
    const uncaught = vi.fn();
    process.on("unhandledRejection", uncaught);
    try {
      const handle = await write.execute("bucket", "main", []);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(uncaught).not.toHaveBeenCalled();
      // Whoever does wait still learns of it.
      await expect(handle.readable).rejects.toThrow("Operation aborted");
    } finally {
      process.off("unhandledRejection", uncaught);
    }
  });
});
