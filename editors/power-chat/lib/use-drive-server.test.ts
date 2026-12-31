/**
 * The chat of a drive that stays on the Switchboard: Connect's own store,
 * cache and client for a server, and `from-server.ts`. Only the network and
 * React are stand-ins. What is asked of the server is counted here.
 */
import type * as Connect from "@powerhousedao/reactor-browser";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  vi,
} from "vitest";
import type { ChatApi } from "./api.js";

const { box, page } = vi.hoisted(() => {
  // Connect's parts look once, as they load, whether there is a page.
  const page = globalThis as Record<string, any>;
  page.window = new EventTarget();
  page.document = Object.assign(new EventTarget(), { hidden: false });
  const box = { cells: [] as any[], at: 0, again: false, due: [] as any[] };
  return { box, page };
});

const isSame = (a: unknown[] | undefined, b: unknown[]) =>
  !!a && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
const cell = () => (box.cells[box.at++] ??= {});
const useMemo = (make: () => unknown, deps: unknown[]) => {
  const mine = cell();
  if (!isSame(mine.deps, deps)) Object.assign(mine, { deps, value: make() });
  return mine.value;
};
vi.mock("react", async (real) => ({
  ...(await real<object>()),
  useMemo: (make: () => unknown, deps: unknown[]) => useMemo(make, deps),
  useCallback: (call: unknown, deps: unknown[]) => useMemo(() => call, deps),
  useRef: (current: unknown) => useMemo(() => ({ current }), []),
  useState: (first: unknown) => {
    const mine = cell();
    mine.set ??= (to: unknown) => {
      const value = typeof to === "function" ? to(mine.value) : to;
      if (Object.is(mine.value, value)) return;
      mine.value = value;
      box.again = true;
    };
    if (!(`value` in mine)) mine.value = first;
    return [mine.value, mine.set];
  },
  useEffect: (run: () => unknown, deps: unknown[]) => {
    const mine = cell();
    if (isSame(mine.deps, deps)) return;
    mine.deps = deps;
    box.due.push(() => {
      mine.end?.();
      mine.end = run();
    });
  },
}));

const store = () => page.window.ph as Record<string, any>;
/** What the hooks give at this moment. */
vi.mock("@powerhousedao/reactor-browser", async (real) => ({
  ...(await real<object>()),
  ambientRenownTokenProvider: () => Promise.resolve(`a-token`),
  useReactorClient: () => store().reactorClient,
  useSelectedDriveSafe: () => [
    store().drives.find((d: any) => d.header.id === store().selectedDriveId),
  ],
  // Each whole document of the drive: nothing here may use it.
  useDocumentsInSelectedDrive: () =>
    store().drives[0].state.global.nodes.flatMap(
      ({ id }: { id: string }) => store().documentCache.get(id).value ?? [],
    ),
  useDocumentsByIds: (ids?: string[]) => {
    const all = (ids ?? []).map((id) => store().documentCache.get(id));
    return all.flatMap(({ value }) => value ?? []);
  },
  useDocumentSafe: (id?: string | null) => {
    if (!id) return { status: `initial` };
    const { status, value } = store().documentCache.get(id);
    return { status: status === `rejected` ? `error` : status, data: value };
  },
}));
const connect =
  (await import("@powerhousedao/reactor-browser")) as unknown as typeof Connect &
    Record<string, any>;
const { ChatApi: Api } = await import("./api.js");
const { ChatServer } = await import("document-models/chat-server");
const { serveFromServer } = await import("./from-server.js");
const { useDriveServer } = await import("./use-drive-server.js");

const SERVER = "https://sb.example.org/graphql";
const CHAT = "powerchat/chat-server";
const NOTE = "some/note";
const PAGE = Symbol.for("workos.from-server.1");
const LINES = Symbol.for("workos.from-server.lines.1");
const DAY = "2026-12-30T10:00:00.000Z";
const APP = "power-chat";
const DRIVE = "powerhouse/document-drive";
const NOT_FOUND = "Document not found";
const OPEN = 1;

type Kept = { type: string; revision: number; global: object; made?: string };
/** What the Switchboard has. */
let there: Record<string, Kept>;
/** What the reactor in the page has. */
let here: Record<string, Kept>;
let asked: string[];
let online: boolean;
let sockets: any[];
let remote: any;
let api: ChatApi;

const chat = (revision: number, name: string): Kept => ({
  type: CHAT,
  revision,
  global: { ...ChatServer.utils.createDocument().state.global, name },
});
const listOf = (...ids: string[]): Kept => ({
  type: DRIVE,
  revision: ids.length,
  global: {
    nodes: ids.map((id) => ({
      id,
      kind: `file`,
      documentType: id.startsWith(`chat`) ? CHAT : NOTE,
    })),
  },
});
/** A document as Connect holds it. */
const held = (id: string, { type, revision, global, made = DAY }: Kept) => ({
  header: {
    id,
    documentType: type,
    createdAtUtcIso: made,
    revision: { global: revision },
    meta: { preferredEditor: APP },
  },
  state: { global },
});
/** The same as the Switchboard gives it out. */
const sent = (id: string, { type, revision, global, made = DAY }: Kept) => ({
  id,
  name: id,
  slug: id,
  documentType: type,
  createdAtUtcIso: made,
  lastModifiedAtUtcIso: DAY,
  revisionsList: [{ scope: `global`, revision }],
  state: { global },
});

/** The Switchboard: every document that is asked for is written down. */
const answer = (_url: string, init: { body: string }) => {
  if (!online) return Promise.reject(new TypeError(`Failed to fetch`));
  const { variables } = JSON.parse(init.body);
  const ids = Object.entries(variables).flatMap(([name, value]) =>
    /^id/.test(name) ? [value as string] : [],
  );
  const several = `i0` in variables;
  if (several) asked.push(`compare`);
  const found = (id: string) => {
    if (!several) asked.push(id);
    const kept = there[id];
    return kept ? { document: sent(id, kept), childIds: [] } : null;
  };
  const data = several
    ? Object.fromEntries(
        Object.values(variables).map((id, i) => [`d${i}`, found(id as string)]),
      )
    : { document: found(ids[0]) };
  const headers = { [`content-type`]: `application/json` };
  return Promise.resolve(new Response(JSON.stringify({ data }), { headers }));
};

class Socket {
  constructor() {
    sockets.push(this);
  }
  close() {}
  send() {}
}

const soon = async () => {
  for (let i = 0; i < 40; i++) await Promise.resolve();
  await vi.advanceTimersByTimeAsync(20);
};
/** Draws until nothing changes any more, and says what was seen on the way. */
async function draw() {
  let shown = {} as ReturnType<typeof useDriveServer>;
  const names: (string | undefined)[] = [];
  for (let i = 0; i < 12; i++) {
    do {
      box.again = false;
      box.at = 0;
      shown = useDriveServer(api);
      for (const run of box.due.splice(0)) run();
    } while (box.again);
    names.push(shown.state?.name);
    await soon();
  }
  return { ...shown, names };
}
const count = (id: string) => asked.filter((one) => one === id).length;

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(box, { cells: [], at: 0, again: false, due: [] });
  delete page[PAGE as never];
  delete page[LINES as never];
  // A new page: nothing of the test before listens to it.
  page.document = Object.assign(new EventTarget(), { hidden: false });
  asked = [];
  sockets = [];
  online = true;
  vi.stubGlobal(`fetch`, vi.fn(answer));
  vi.stubGlobal(`WebSocket`, Socket);
  const list = listOf(`note-1`, `chat-1`, `note-2`, `note-3`);
  there = { drive: list, [`chat-1`]: chat(5, `Team`) };
  here = {};
  api = new Api(SERVER);
  const own = {
    get: (id: string) =>
      here[id]
        ? Promise.resolve(held(id, here[id]))
        : Promise.reject(new Error(`${NOT_FOUND}: ${id}`)),
    subscribe: () => () => {},
    read: null as unknown,
    write: {},
  };
  own.read = own;
  remote = {
    meta: {
      name: `to-drive`,
      collectionId: { driveId: `drive` },
      channelConfig: { parameters: { url: `${SERVER}/r` } },
      filter: { documentId: [`drive`], scope: [], branch: `main` },
      options: {},
    },
    channel: { outbox: { items: [] } },
  };
  const syncManager = { list: () => [remote], triggerPull: vi.fn() };
  connect.bindPHStoreToWindow(
    connect.createPHStore({
      drives: [held(`drive`, list)],
      selectedDriveId: `drive`,
      reactorClient: own,
      documentCache: new connect.DocumentCache(own as never),
      reactorClientModule: {
        client: own,
        reactorModule: { syncModule: { syncManager } },
      },
    } as never),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Connect's cache lets each failed read go by unhandled, next to its answer. */
const CONNECTS_OWN = /Failed to fetch|Document not found/;
const UNHANDLED = "unhandledRejection";
const theirs = process.listeners(UNHANDLED);
beforeAll(() => {
  process.removeAllListeners(UNHANDLED);
  process.on(UNHANDLED, (error, promise) => {
    if (CONNECTS_OWN.test(String(error))) return;
    for (const listener of theirs) listener(error, promise);
  });
});
afterAll(() => {
  process.removeAllListeners(UNHANDLED);
  for (const listener of theirs) process.on(UNHANDLED, listener);
});

const CANT_REACH =
  "We couldn't open this chat. Check your connection and try again.";
const NOT_OPEN = "isn't open to you";
const ACK = JSON.stringify(Object.fromEntries([["type", "connection_ack"]]));

it("asks for the drive and its chat server once, and for no other document", async () => {
  serveFromServer(APP);
  const { id, state, live, loaded } = await draw();
  expect(asked.sort()).toEqual([`chat-1`, `drive`]);
  expect({ id, live, loaded }).toEqual({
    id: `chat-1`,
    live: true,
    loaded: true,
  });
  expect(state?.name).toBe(`Team`);
});

it("never shows the old copy of a browser from before", async () => {
  here = { [`chat-1`]: chat(2, `Old name`) };
  // The shared part comes a moment after the chat.
  const before = await draw();
  expect(before.live).toBe(false);
  serveFromServer(APP);
  const after = await draw();
  expect(after.live).toBe(true);
  const names = [...before.names, ...after.names];
  expect(names).not.toContain(`Old name`);
  // Nothing goes blank while the one takes over from the other.
  expect(names.indexOf(`Team`)).toBeGreaterThan(0);
  expect(names.slice(names.indexOf(`Team`))).not.toContain(undefined);
  expect(count(`chat-1`)).toBe(2);
});

it("shows what others change, and asks once when two parts want to know", async () => {
  serveFromServer(APP);
  await draw();
  sockets[0].onopen();
  sockets[0].onmessage({ data: ACK });
  await draw();
  asked = [];
  there[`chat-1`] = chat(6, `New name`);
  // The chat has heard of it on its own stream already.
  const { refresh } = await draw();
  await refresh(`chat-1`);
  const { id, documentType, revisionsList } = sent(`chat-1`, there[`chat-1`]);
  const documentChanges = {
    type: `UPDATED`,
    documents: [{ id, documentType, revisionsList }],
  };
  const news = { type: `next`, payload: { data: { documentChanges } } };
  sockets[0].onmessage({ data: JSON.stringify(news) });
  expect((await draw()).state?.name).toBe(`New name`);
  expect(asked).toEqual([`chat-1`]);
});

it("finds what changed while the page was away", async () => {
  serveFromServer(APP);
  await draw();
  page.document.hidden = true;
  page.document.dispatchEvent(new Event(`visibilitychange`));
  there[`chat-1`] = chat(9, `Changed at night`);
  asked = [];
  await vi.advanceTimersByTimeAsync(300_000);
  expect(asked).toEqual([]);
  page.document.hidden = false;
  page.document.dispatchEvent(new Event(`visibilitychange`));
  await soon();
  sockets.at(-1).onopen();
  sockets.at(-1).onmessage({ data: ACK });
  expect((await draw()).state?.name).toBe(`Changed at night`);
  expect(asked).toEqual([`compare`, `chat-1`]);
});

it("says why there is nothing without a connection, and goes on with one", async () => {
  online = false;
  serveFromServer(APP);
  const { id, state, problem, loaded } = await draw();
  expect({ id, state, loaded }).toEqual({ id: `chat-1`, loaded: true });
  expect(problem).toBe(CANT_REACH);
  online = true;
  page.window.dispatchEvent(new Event(`online`));
  const after = await draw();
  expect(after.state?.name).toBe(`Team`);
  expect(after.problem).toBeNull();
});

it("says so where the drive has a chat that this person can't read", async () => {
  delete there[`chat-1`];
  serveFromServer(APP);
  expect((await draw()).problem).toContain(NOT_OPEN);
});

it("reads Connect's own copy, as before, where the drive is copied whole", async () => {
  remote.meta.filter.documentId = [];
  here = { [`chat-1`]: chat(5, `Team`) };
  const { state, live } = await draw();
  expect(state?.name).toBe(`Team`);
  expect(live).toBe(false);
  // The copy may be behind: the server is asked, for this one alone.
  expect(asked).toEqual([`chat-1`]);
});

it("keeps the newest state when an older answer comes last", async () => {
  remote.meta.filter.documentId = [];
  here = { [`chat-1`]: chat(1, `At 1`) };
  const answers: Array<(revision: number) => void> = [];
  const documentState = () =>
    new Promise((done) => {
      answers.push((revision) =>
        done({ revision, global: chat(revision, `At ${revision}`).global }),
      );
    });
  api = { documentState } as unknown as ChatApi;
  const { refresh } = await draw();
  void refresh(`chat-1`);
  await soon();
  answers[1](3);
  expect((await draw()).state?.name).toBe(`At 3`);
  answers[0](2);
  expect((await draw()).state?.name).toBe(`At 3`);
  void refresh(`chat-1`);
  await soon();
  answers[2](4);
  expect((await draw()).state?.name).toBe(`At 4`);
});

it("takes the oldest of several chat servers", async () => {
  const list = listOf(`chat-2`, `chat-1`);
  store().drives = [held(`drive`, list)];
  const second = { ...chat(1, `Second`), made: `2026-12-31T10:00:00.000Z` };
  there = { drive: list, [`chat-1`]: chat(1, `First`), [`chat-2`]: second };
  serveFromServer(APP);
  expect((await draw()).state?.name).toBe(`First`);
});
