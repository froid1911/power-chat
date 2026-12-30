import { afterEach, beforeEach, expect, it, vi } from "vitest";

/** Connect's store, as far as this part looks at it. */
const { store, watchers, server, sockets, place } = vi.hoisted(() => ({
  /** The address of the page, and what each drive says of itself. */
  place: { path: "/", apps: {} as Record<string, string> },
  store: {} as Record<string, any>,
  watchers: new Map<string, Set<() => void>>(),
  server: {} as Record<string, any>,
  sockets: [] as any[],
}));
const put = (key: string, value: unknown) => {
  store[key] = value;
  for (const watch of [...(watchers.get(key) ?? [])]) watch();
};

vi.mock("@powerhousedao/reactor-browser", () => ({
  ambientRenownTokenProvider: () => Promise.resolve("a-token"),
  makeAuthConnectionParams: () => () =>
    Promise.resolve({ authorization: "Bearer a-token" }),
  subscriptionsUrlFromGraphqlUrl: (url: string) =>
    `${url.replace("https", "wss")}/subscriptions`,
  DriveCollectionId: { forDrive: (driveId: string) => ({ driveId }) },
  DocumentCache: class {
    documents = new Map<string, unknown>();
    get = vi.fn(() => Promise.resolve());
    dispose = vi.fn();
    constructor(readonly client: unknown) {}
  },
  GraphQLReactorClient: class {
    constructor(readonly options: { url: string }) {
      Object.assign(this, server);
    }
  },
  getPHStore: () => store,
  getCurrentPathname: () => place.path,
  extractDriveSlugFromPath: (path: string) =>
    /^\/d\/([^/]+)/.exec(path)?.[1] ?? "",
  findDriveBySlug: (drives: any[], slug: string) =>
    drives.find((d) => d.header.slug === slug),
  fetchDriveInfo: vi.fn((url: string) => {
    const id = url.split("/").at(-1)!;
    const app = place.apps[id];
    return app
      ? Promise.resolve({
          id,
          slug: `the-${id}`,
          meta: { preferredEditor: app },
        })
      : Promise.reject(new Error("404"));
  }),
  invalidateDriveNodes: vi.fn(),
  setDocumentCache: (value: unknown) => put("documentCache", value),
  setDrives: (value: unknown) => put("drives", value),
  setFullReactorClient: (value: unknown) => put("fullReactorClient", value),
  setReactorClient: (value: unknown) => put("reactorClient", value),
  subscribeToPHValue: (key: string, on: () => void) =>
    watchers.set(key, (watchers.get(key) ?? new Set()).add(on)),
}));
const { selectAppReactorClient } = vi.hoisted(() => ({
  selectAppReactorClient: vi.fn(),
}));
vi.mock("@powerhousedao/connect-core/runtime", () => ({
  selectAppReactorClient,
}));
const { hear, isMoving, serveFromServer } = await import("./from-server.js");

const PAGE = Symbol.for("workos.from-server.1");
const LINES = Symbol.for("workos.from-server.lines.1");
const drive = (id: string, app: string, nodes: string[], revision = 1) => ({
  header: {
    id,
    revision: { global: revision },
    meta: { preferredEditor: app },
  },
  state: { global: { nodes: nodes.map((node) => ({ id: node })) } },
});
const remote = (driveId: string, waiting: unknown[] = []) => ({
  meta: {
    name: `to-${driveId}`,
    collectionId: { driveId },
    channelConfig: {
      type: "gql",
      parameters: { url: "https://sb.example.org/graphql/r" },
    },
    filter: { documentId: [] as string[], scope: [], branch: "main" },
    options: { sinceTimestampUtcMs: "0" },
  },
  channel: { outbox: { items: waiting } },
});
const soon = () => vi.advanceTimersByTimeAsync(1);

const added: (() => void)[] = [];
let remotes: ReturnType<typeof remote>[];
let sync: Record<string, any>;
let own: Record<string, any>;
let connectCache: object;
let page: EventTarget & { hidden: boolean };

beforeEach(() => {
  vi.useFakeTimers();
  watchers.clear();
  sockets.length = 0;
  added.length = 0;
  for (const key of Object.keys(store)) delete store[key];
  delete (globalThis as any)[PAGE];
  delete (globalThis as any)[LINES];
  page = Object.assign(new EventTarget(), { hidden: false });
  Object.assign(place, { path: "/", apps: {} });
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal(
    "WebSocket",
    class {
      sent: any[] = [];
      close = vi.fn();
      constructor(readonly url: string) {
        sockets.push(this);
      }
      send(text: string) {
        this.sent.push(JSON.parse(text));
      }
      say(message: object) {
        (this as any).onmessage({ data: JSON.stringify(message) });
      }
    },
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(new Response('{"data":{}}'))),
  );
  remotes = [remote("office"), remote("private")];
  sync = {
    list: () => remotes,
    triggerPull: vi.fn(),
    remove: vi.fn((name: string) => {
      remotes = remotes.filter((r) => r.meta.name !== name);
      return Promise.resolve();
    }),
    add: vi.fn((name, collectionId, channelConfig, filter, options) => {
      remotes.push({
        meta: { name, collectionId, channelConfig, filter, options },
        channel: {
          outbox: {
            items: [],
            onAdded: (heard: () => void) => added.push(heard),
          },
        },
      } as never);
      return Promise.resolve();
    }),
  };
  const here = (id: string) =>
    id === "draft"
      ? Promise.resolve(`here: ${id}`)
      : Promise.reject(new Error(`Document not found: ${id}`));
  own = {
    get: vi.fn(here),
    getMany: vi.fn((ids: string[]) => Promise.all(ids.map(here))),
    subscribe: vi.fn(() => () => {}),
    read: { get: vi.fn(here), newDocument: vi.fn(() => "new here") },
    write: {
      execute: vi.fn(() => "written here"),
      drives: { addFile: vi.fn(() => "added here") },
    },
  };
  for (const key of Object.keys(server)) delete server[key];
  const there = (id: string) =>
    id === "lost"
      ? Promise.reject(new Error("Document not found: lost"))
      : Promise.resolve(
          id === "office"
            ? drive("office", "", ["plan", "lost", "fresh", "other"], 5)
            : `there: ${id}`,
        );
  Object.assign(server, {
    get: vi.fn(there),
    getMany: vi.fn((ids: string[]) => Promise.all(ids.map(there))),
    subscribe: vi.fn(() => () => {}),
    read: { get: vi.fn(there) },
    write: { execute: vi.fn(() => Promise.resolve("written there")) },
  });
  connectCache = { of: "Connect" };
  Object.assign(store, {
    reactorClientModule: {
      client: own,
      reactorModule: { syncModule: { syncManager: sync } },
    },
    reactorClient: own,
    documentCache: connectCache,
    drives: [
      drive("office", "power-chat", ["plan", "lost"]),
      drive("private", "billing", ["draft"]),
    ],
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const open = async (driveId: string | undefined) => {
  put("selectedDriveId", driveId);
  await soon();
};

it("the sync of our drive brings only the drive, when it is asked to", async () => {
  serveFromServer("power-chat");
  await soon();
  expect(sync.remove).toHaveBeenCalledExactlyOnceWith("to-office");
  expect(sync.add.mock.calls[0].slice(3)).toEqual([
    { documentId: ["office"], scope: [], branch: "main" },
    { sinceTimestampUtcMs: "0", pollBehavior: "manual" },
  ]);
  expect(sync.triggerPull).toHaveBeenCalledExactlyOnceWith("to-office");
});

it("what was changed here reaches the server before the sync is narrowed", async () => {
  const waiting = [{}];
  remotes[0] = remote("office", waiting);
  serveFromServer("power-chat");
  await open("office");
  expect(sync.remove).not.toHaveBeenCalled();
  expect(store.reactorClient).toBe(own);
  waiting.pop();
  await vi.advanceTimersByTimeAsync(2_000);
  expect(sync.remove).toHaveBeenCalledOnce();
  expect(store.reactorClient).not.toBe(own);
});

it("a drive that can't be narrowed goes on syncing as before", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const add = sync.add.getMockImplementation();
  sync.add.mockImplementationOnce(() => Promise.reject(new Error("no")));
  sync.add.mockImplementationOnce(add);
  serveFromServer("power-chat");
  await open("office");
  expect(remotes.find((r) => r.meta.name === "to-office")?.meta.filter).toEqual(
    { documentId: [], scope: [], branch: "main" },
  );
  expect(store.reactorClient).toBe(own);
});

it("our open drive is read and written there, everything else here", async () => {
  serveFromServer("power-chat");
  await open("office");
  const { reactorClient: client } = store;
  expect(store.fullReactorClient).toBe(client);
  expect(await client.get("plan")).toBe("there: plan");
  expect(await client.read.get("draft")).toBe("here: draft");
  expect(await client.write.execute("plan", "main", [])).toBe("written there");
  expect(await client.write.execute("draft", "main", [])).toBe("written here");
  expect(await client.getMany(["draft", "plan"])).toEqual([
    "here: draft",
    "there: plan",
  ]);
  expect(client.read.newDocument("some/type")).toBe("new here");
});

it("the drive that opens is there at once, and new as soon as the server says so", async () => {
  let answer = (_: unknown) => {};
  server.get.mockImplementation((id: string) =>
    id === "office"
      ? new Promise((resolve) => (answer = resolve))
      : Promise.resolve(`there: ${id}`),
  );
  serveFromServer("power-chat");
  await open("office");
  const { reactorClient: client, documentCache: cache } = store;
  const listed = store.drives[0];
  expect(await client.get("office")).toBe(listed);
  // Only the drive itself: nothing else is taken for it.
  expect(await client.get("plan")).toBe("there: plan");
  cache.documents.set("office", { value: listed });
  expect(cache.get).not.toHaveBeenCalled();
  answer(drive("office", "", ["plan", "fresh"], 5));
  await soon();
  expect(cache.get).toHaveBeenCalledExactlyOnceWith("office", true);
  // From then on the server is asked.
  server.get.mockImplementation(() => Promise.resolve("there: office"));
  expect(await client.get("office")).toBe("there: office");
});

it("without the server the drive that opens shows as Connect has it", async () => {
  server.get.mockImplementation(() => new Promise(() => {}));
  serveFromServer("power-chat");
  await open("office");
  expect((await store.reactorClient.get("office")).header.id).toBe("office");
});

it("from one of our drives to another, that one is looked at anew", async () => {
  remotes.push(remote("studio"));
  put("drives", [...store.drives, drive("studio", "power-chat", ["a"])]);
  serveFromServer("power-chat");
  await open("office");
  server.get.mockClear();
  server.get.mockImplementation(() =>
    Promise.resolve(drive("studio", "", ["a", "b"], 3)),
  );
  await open("studio");
  expect(server.get).toHaveBeenCalledExactlyOnceWith("studio");
  await open("studio");
  expect(server.get).toHaveBeenCalledOnce();
});

const paper = (id: string, revision: number) => ({
  header: { id, revision: { global: revision } },
});
/** Shows these in our drive, goes to another app, and comes back. */
const comeBack = async (...shown: ReturnType<typeof paper>[]) => {
  serveFromServer("power-chat");
  await open("office");
  for (const doc of shown)
    store.documentCache.documents.set(doc.header.id, { value: doc });
  await open("private");
  server.get.mockClear();
  let answer = (_: Record<string, number | null>) => {};
  vi.mocked(fetch).mockImplementation((_, sent) => {
    const { variables } = JSON.parse(sent!.body as string);
    return new Promise((resolve) => {
      answer = (there) =>
        resolve(
          new Response(
            JSON.stringify({
              data: Object.fromEntries(
                Object.values(variables as Record<string, string>).map(
                  (id, i) => [
                    `d${i}`,
                    there[id] == null
                      ? null
                      : {
                          document: {
                            revisionsList: [
                              { scope: "global", revision: there[id] },
                            ],
                          },
                        },
                  ],
                ),
              ),
            }),
          ),
        );
    });
  });
  await open("office");
  return async (there: Record<string, number | null>) => {
    answer(there);
    await soon();
  };
};

it("an app that opens again shows at once what it showed last", async () => {
  const [plan, fresh] = [paper("plan", 2), paper("fresh", 1)];
  const says = await comeBack(plan, fresh);
  const { reactorClient: client, documentCache: cache } = store;
  expect(await client.get("plan")).toBe(plan);
  expect(await client.getMany(["plan", "other", "fresh"])).toEqual([
    plan,
    "there: other",
    fresh,
  ]);
  expect(server.get).not.toHaveBeenCalledWith("plan");
  cache.documents.set("plan", { value: plan });
  cache.documents.set("fresh", { value: fresh });
  await says({ plan: 3, fresh: 1 });
  // Only what changed is loaded anew.
  expect(cache.get.mock.calls).toEqual([["plan", true]]);
  expect(await client.get("fresh")).toBe("there: fresh");
});

it("what the server doesn't give any more doesn't stay", async () => {
  const says = await comeBack(paper("plan", 2));
  const { documentCache: cache } = store;
  cache.documents.set("plan", { value: paper("plan", 2) });
  await says({ plan: null });
  expect(cache.get.mock.calls).toEqual([["plan", true]]);
  // Connect's cache drops what is refused as it is asked for again.
  cache.documents.delete("plan");
  await open("private");
  await open("office");
  expect(await store.reactorClient.get("plan")).not.toEqual(paper("plan", 2));
});

it("asks there for what isn't known here yet, and here for what never got there", async () => {
  own.get.mockImplementation((id: string) =>
    id === "lost"
      ? Promise.resolve("here: lost")
      : Promise.reject(new Error(`Document not found: ${id}`)),
  );
  serveFromServer("power-chat");
  await open("office");
  expect(await store.reactorClient.get("brand-new")).toBe("there: brand-new");
  expect(await store.reactorClient.get("lost")).toBe("here: lost");
});

it("Billing, and every other drive, finds Connect as it was", async () => {
  serveFromServer("power-chat");
  await open("office");
  const ours = store.documentCache;
  await open("private");
  expect(store.reactorClient).toBe(own);
  expect(store.documentCache).toBe(connectCache);
  expect(store.fullReactorClient).toBeUndefined();
  expect(ours.dispose).toHaveBeenCalledOnce();
  expect(remotes.find((r) => r.meta.name === "to-private")).toEqual(
    remote("private"),
  );
});

/** What the vault puts in for the whole page, and how it takes it out again. */
const vault = () => {
  const mine = { client: { of: "the vault" }, cache: { of: "the vault" } };
  const before = { client: store.reactorClient, cache: store.documentCache };
  put("reactorClient", mine.client);
  put("documentCache", mine.cache);
  return {
    ...mine,
    close: () => {
      if (store.reactorClient === mine.client)
        put("reactorClient", before.client);
      if (store.documentCache === mine.cache)
        put("documentCache", before.cache);
    },
  };
};
const slots = () => [store.reactorClient, store.documentCache];

it("the vault finds its own client again when our drive closes", async () => {
  const first = vault();
  serveFromServer("power-chat");
  await open("office");
  const ours = slots();
  expect(ours).not.toContain(first.client);
  await open("private");
  expect(slots()).toEqual([first.client, first.cache]);
  await open("office");
  // It may also come while our drive is open.
  const second = vault();
  expect(store.reactorClient.read).toBeDefined();
  await open("private");
  expect(slots()).toEqual([second.client, second.cache]);
});

it("nothing of a closed vault is given back, and nothing closed of ours", async () => {
  store.drives.push(drive("vault", "knowledge-vault", []));
  serveFromServer("power-chat");
  await open("office");
  // Its client was made over ours, and it opens and closes.
  const it = vault();
  await open("vault");
  expect(slots()).toEqual([it.client, it.cache]);
  await open("private");
  it.close();
  expect(slots()).toEqual([own, connectCache]);
  // It closes only after our drive has opened.
  await open("vault");
  const again = vault();
  await open("office");
  again.close();
  await open("private");
  expect(slots()).toEqual([own, connectCache]);
});

it("the sync stays quiet after the page was loaded anew", async () => {
  const poller = { isPaused: () => false, pause: vi.fn() };
  remotes[0].meta.filter.documentId = ["office"];
  Object.assign(remotes[0].channel, { poller });
  serveFromServer("power-chat");
  await soon();
  expect(poller.pause).toHaveBeenCalled();
  expect(sync.remove).not.toHaveBeenCalled();
});

it("a new file goes to the server and shows in the drive at once", async () => {
  const addFile = vi.fn(() => Promise.resolve({ readable: Promise.resolve() }));
  selectAppReactorClient.mockImplementation(() => {
    put("fullReactorClient", "the whole one");
    return Promise.resolve({
      subscribe: vi.fn(),
      write: { drives: { addFile } },
    });
  });
  serveFromServer("power-chat");
  await open("office");
  server.get.mockClear();
  const client = store.fullReactorClient;
  await client.write.drives.addFile("office", { header: { id: "fresh" } });
  await soon();
  expect(addFile).toHaveBeenCalledOnce();
  expect(own.write.drives.addFile).not.toHaveBeenCalled();
  expect(store.fullReactorClient).toBe(client);
  expect(server.get).toHaveBeenCalledWith("office");
  expect(await client.get("fresh")).toBe("there: fresh");
});

it("an older copy of the drive never takes the place of a newer one", async () => {
  serveFromServer("power-chat");
  await open("office");
  const nodes = () => store.drives[0].state.global.nodes.map((n: any) => n.id);
  expect(nodes()).toContain("fresh");
  put("drives", [drive("office", "power-chat", ["plan"], 4), store.drives[1]]);
  expect(nodes()).toContain("fresh");
  expect(store.drives[0].header.meta.preferredEditor).toBe("power-chat");
});

it("hears what changed, and loads only what is shown", async () => {
  serveFromServer("power-chat");
  await open("office");
  const [socket] = sockets;
  socket.onopen();
  socket.say({ type: "connection_ack" });
  expect(socket.sent[0].payload.authorization).toBe("Bearer a-token");
  const heard = vi.fn();
  store.reactorClient.subscribe({ type: "a/plan" }, heard);
  const cache = store.documentCache;
  cache.documents.set("plan", {
    value: { header: { id: "plan", revision: { global: 3 } } },
  });
  const change = (revision: number, documentType = "a/plan") =>
    socket.say({
      type: "next",
      payload: {
        data: {
          documentChanges: {
            type: "UPDATED",
            documents: [
              {
                id: "plan",
                documentType,
                revisionsList: [{ scope: "global", revision }],
              },
            ],
          },
        },
      },
    });
  change(3);
  expect(heard).not.toHaveBeenCalled();
  change(4, "a/letter");
  expect(heard).not.toHaveBeenCalled();
  change(4);
  expect(heard).toHaveBeenCalledOnce();
  expect(heard.mock.calls[0][0].type).toBe("updated");
});

it("compares with the server when the page is seen again, and rests while hidden", async () => {
  serveFromServer("power-chat");
  await open("office");
  const cache = store.documentCache;
  cache.documents.set("plan", {
    value: { header: { id: "plan", revision: { global: 3 } } },
  });
  page.hidden = true;
  page.dispatchEvent(new Event("visibilitychange"));
  expect(sockets[0].close).toHaveBeenCalled();
  vi.mocked(fetch).mockClear();
  await vi.advanceTimersByTimeAsync(300_000);
  expect(fetch).not.toHaveBeenCalled();
  vi.mocked(fetch).mockResolvedValue(
    new Response(
      JSON.stringify({
        data: {
          d1: {
            document: { revisionsList: [{ scope: "global", revision: 4 }] },
          },
        },
      }),
    ),
  );
  page.hidden = false;
  page.dispatchEvent(new Event("visibilitychange"));
  await soon();
  sockets[1].onopen();
  sockets[1].say({ type: "connection_ack" });
  await soon();
  expect(cache.get).toHaveBeenCalledExactlyOnceWith("plan", true);
});

it("connects again by itself, later and later", async () => {
  serveFromServer("power-chat");
  await open("office");
  sockets[0].onclose();
  await vi.advanceTimersByTimeAsync(1_001);
  expect(sockets).toHaveLength(2);
  sockets[1].onclose();
  await vi.advanceTimersByTimeAsync(1_001);
  expect(sockets).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(sockets).toHaveLength(3);
});

it("shares one connection between all who hear a server", async () => {
  serveFromServer("power-chat");
  await open("office");
  sockets[0].onopen();
  sockets[0].say({ type: "connection_ack" });
  const up = vi.fn();
  const heard = vi.fn();
  const stop = hear("https://sb.example.org/graphql", heard, up);
  await soon();
  expect(sockets).toHaveLength(1);
  expect(up).toHaveBeenCalledOnce();
  await open("private");
  expect(sockets[0].close).not.toHaveBeenCalled();
  stop();
  stop();
  expect(sockets[0].close).toHaveBeenCalledOnce();
});

it("starts the connection anew when somebody else signs in", async () => {
  serveFromServer("power-chat");
  await open("office");
  sockets[0].onopen();
  sockets[0].say({ type: "connection_ack" });
  store.renown = { ...store.renown, user: { address: "0xb" } };
  await vi.advanceTimersByTimeAsync(1_001);
  expect(sockets[0].close).toHaveBeenCalledOnce();
  expect(sockets).toHaveLength(2);
  sockets[0].onclose();
  await vi.advanceTimersByTimeAsync(5_000);
  expect(sockets).toHaveLength(2);
});

it("goes on trying when the connection is lost as a drive is moved", async () => {
  const add = sync.add.getMockImplementation();
  sync.add.mockRejectedValue(new TypeError("Failed to fetch"));
  serveFromServer("power-chat");
  await open("office");
  expect(remotes.map((r) => r.meta.collectionId.driveId)).toEqual(["private"]);
  expect(isMoving("office")).toBe(true);
  sync.add.mockImplementation(add);
  await vi.advanceTimersByTimeAsync(1_001);
  expect(isMoving("office")).toBe(false);
  expect(remotes).toHaveLength(2);
  expect(remotes[1].meta.filter.documentId).toEqual(["office"]);
  expect(await store.reactorClient.get("plan")).toBe("there: plan");
});

it("lets a drive go on syncing where the server refuses the smaller sync, and asks no more", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const add = sync.add.getMockImplementation();
  sync.add.mockImplementation((...args: any[]) =>
    args[3].documentId.length > 0
      ? Promise.reject(new Error("refused"))
      : add(...args),
  );
  serveFromServer("power-chat");
  await open("office");
  await open("private");
  await open("office");
  expect(sync.remove).toHaveBeenCalledOnce();
  expect(isMoving("office")).toBe(false);
  expect(remotes).toHaveLength(2);
  expect(store.reactorClient).toBe(own);
});

it("asks until what Connect itself changed on a drive has arrived", async () => {
  serveFromServer("power-chat");
  await open("private");
  const { outbox } = remotes.find(
    (r) => r.meta.collectionId.driveId === "office",
  )!.channel;
  sync.triggerPull.mockClear();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(sync.triggerPull).not.toHaveBeenCalled();
  outbox.items.push("a new name");
  for (const heard of added) heard();
  await vi.advanceTimersByTimeAsync(2_000);
  expect(sync.triggerPull).toHaveBeenCalledExactlyOnceWith("to-office");
  await vi.advanceTimersByTimeAsync(4_000);
  expect(sync.triggerPull).toHaveBeenCalledTimes(2);
  outbox.items.pop();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(sync.triggerPull).toHaveBeenCalledTimes(2);
});

/** A new browser: Connect has registered the drives and lists none of them. */
const firstVisit = async (path: string) => {
  Object.assign(place, {
    path,
    apps: { office: "power-chat", private: "billing" },
  });
  store.drives = [];
  store.renown = { user: { address: "0xa" } };
  serveFromServer("power-chat");
  await soon();
  await soon();
};
const listed = () => store.drives.map((d: any) => d.header.id);

it("on a first visit our drive is never fetched whole, and shows before the others are here", async () => {
  await firstVisit("/d/the-office");
  expect(sync.remove).toHaveBeenCalledExactlyOnceWith("to-office");
  expect(sync.add.mock.calls[0][3].documentId).toEqual(["office"]);
  expect(listed()).toEqual(["office"]);
  await open("office");
  expect(store.reactorClient).not.toBe(own);
  expect(await store.reactorClient.get("plan")).toBe("there: plan");
});

it("a drive that nobody opened is kept small, but listed only by Connect", async () => {
  await firstVisit("/");
  expect(sync.add.mock.calls[0][3].documentId).toEqual(["office"]);
  expect(listed()).toEqual([]);
});

it("the drive of another app is left as it is", async () => {
  await firstVisit("/d/the-private");
  expect(sync.remove).toHaveBeenCalledExactlyOnceWith("to-office");
  expect(listed()).toEqual([]);
});

it("the opened drive stays when Connect lists another, until Connect has it itself", async () => {
  await firstVisit("/d/the-office");
  put("drives", [drive("private", "billing", [])]);
  expect(listed()).toEqual(["private", "office"]);
  // Connect's own copy may be older than what is on the screen.
  put("drives", [
    drive("private", "billing", []),
    drive("office", "power-chat", ["plan"], 1),
  ]);
  expect(listed()).toEqual(["private", "office"]);
  expect(store.drives[1].header.revision).toEqual({ global: 5 });
  put("drives", [drive("private", "billing", [])]);
  expect(listed()).toEqual(["private"]);
});

it("a drive that was taken out of Connect doesn't come back", async () => {
  await firstVisit("/d/the-office");
  remotes = remotes.filter((r) => r.meta.name !== "to-office");
  put("drives", []);
  expect(listed()).toEqual([]);
});

it("somebody else who signs in doesn't see the drive of the one before", async () => {
  await firstVisit("/d/the-office");
  expect(listed()).toEqual(["office"]);
  place.apps = {};
  store.renown = { user: { address: "0xb" } };
  await vi.advanceTimersByTimeAsync(300);
  expect(listed()).toEqual([]);
});

it("a server that doesn't answer yet is asked again", async () => {
  await firstVisit("/d/nowhere");
  Object.assign(place, { path: "/d/the-late" });
  remotes.push(remote("late"));
  await vi.advanceTimersByTimeAsync(300);
  expect(sync.remove).toHaveBeenCalledTimes(1);
  place.apps.late = "power-chat";
  await vi.advanceTimersByTimeAsync(3000);
  expect(sync.remove).toHaveBeenLastCalledWith("to-late");
});
