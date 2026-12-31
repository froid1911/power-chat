/**
 * Opening a document of another app whose drive stays on the Switchboard: only
 * the drive document is in the page, and nothing else of it ever arrives.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const page = vi.hoisted(() => ({
  drives: [] as any[],
  remotes: [] as any[],
  pulls: [] as string[],
  onPull: () => {},
  onAdd: () => {},
  get: (() => {}) as any,
  waited: 0,
}));
vi.mock("@powerhousedao/reactor-browser", async (real) => ({
  ...(await real<object>()),
  ambientRenownTokenProvider: () => Promise.resolve(`a-token`),
  getPHStore: () => ({
    drives: page.drives,
    reactorClient: { get: page.get },
    reactorClientModule: {
      reactorModule: {
        syncModule: {
          syncManager: {
            list: () => page.remotes,
            triggerPull: (name: string) => {
              page.pulls.push(name);
              page.onPull();
            },
          },
        },
      },
    },
  }),
  addRemoteDrive: () => Promise.resolve(page.onAdd()),
  untilDriveListed: () => Promise.resolve(),
  getFullReactorClient: () => ({ read: {} }),
  // As in Connect, for a document that the page never gets.
  waitForDocumentReady: (_: unknown, id: string, given: any) => {
    page.waited += 1;
    return new Promise((_resolve, reject) =>
      setTimeout(() => reject(new Error(id)), given.timeoutMs),
    );
  },
}));
/** Anew for each test: it keeps answers for a moment. */
const load = () => import("./open-source.js");

const SERVER = "https://other.example/graphql";
const APP = "Tasks";
const GONE =
  "Tasks is in your Connect now, but we couldn't find this in it. It may have been deleted.";
const URL_OF_IT = "https://other.example/d/d1";
const NOTE = { driveId: `d1`, documentId: `n1`, kind: null };
const LISTED = { id: `n1`, kind: `file`, parentFolder: `f1` };

const driveWith = (...nodes: object[]) => ({
  header: { id: `d1`, slug: `tasks` },
  state: { global: { nodes } },
});
const remoteOf = (...documentId: string[]) => ({
  meta: {
    name: `r1`,
    collectionId: { driveId: `d1` },
    channelConfig: { parameters: { url: `${SERVER}/r` } },
    filter: { documentId },
  },
});
let requests: { url: string; token: string | null; id: string }[];
let answer: () => object;

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(page, {
    drives: [driveWith(LISTED)],
    remotes: [remoteOf(`d1`)],
    pulls: [],
    onPull: () => {},
    onAdd: () => {},
    get: vi.fn(() => Promise.reject(new Error(`Not here`))),
    waited: 0,
  });
  requests = [];
  answer = () => ({ data: { document: null } });
  vi.stubGlobal(`fetch`, (url: string, init: any) => {
    const token = new Headers(init.headers).get(`authorization`);
    const { id } = JSON.parse(init.body).variables;
    requests.push({ url: String(url), token, id });
    return Promise.resolve(Response.json(answer()));
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
});

/** What is said once it can be opened or not, and how long that took. */
async function bring() {
  const { bringSource } = await load();
  const from = Date.now();
  let done = { said: undefined as unknown, ms: -1 };
  void bringSource(NOTE, URL_OF_IT, APP, () => {}).then((said) => {
    done = { said, ms: Date.now() - from };
  });
  for (let i = 0; i < 400 && done.ms < 0; i++)
    await vi.advanceTimersByTimeAsync(100);
  return done;
}

it("opens at once what the drive lists, and asks for nothing", async () => {
  const { said, ms } = await bring();
  expect(said).toBeNull();
  expect(ms).toBeLessThanOrEqual(100);
  expect(page.pulls).toEqual([]);
  expect(page.waited).toBe(0);
  expect(requests).toEqual([]);
});

it("asks once for a newer list, and opens what is in that", async () => {
  page.drives = [driveWith()];
  page.onPull = () => {
    setTimeout(() => (page.drives = [driveWith(LISTED)]), 1_000);
  };
  expect((await bring()).ms).toBeLessThan(1_500);
  expect(page.pulls).toEqual([`r1`]);
});

it("leaves it to Connect after a while to say that it is gone", async () => {
  page.drives = [driveWith()];
  const { said, ms } = await bring();
  expect(said).toBeNull();
  expect(ms).toBeGreaterThanOrEqual(5_000);
  expect(ms).toBeLessThan(5_500);
  expect(page.pulls).toEqual([`r1`]);
});

it("opens it in a drive that was only just added, and is narrowed after that", async () => {
  page.drives = [];
  page.remotes = [];
  page.onAdd = () => {
    page.drives = [driveWith(LISTED)];
    page.remotes = [remoteOf()];
    setTimeout(() => (page.remotes = [remoteOf(`d1`)]), 2_000);
  };
  const { said, ms } = await bring();
  expect(said).toBeNull();
  expect(ms).toBeLessThan(2_500);
});

it("says so where a drive that was just added doesn't have it", async () => {
  page.drives = [];
  page.onAdd = () => {
    page.drives = [driveWith()];
  };
  const { said, ms } = await bring();
  expect(said).toEqual({ problem: GONE });
  expect(ms).toBeLessThan(6_000);
});

it("asks the drive's own Switchboard once what a document is, signed in", async () => {
  const revisionsList = [{ scope: `global`, revision: 1 }];
  const state = { global: {} };
  const document = { documentType: `atelier/file`, state, revisionsList };
  answer = () => ({ data: { document: { document } } });
  const { placeFound } = await load();
  // The pointer comes near, the link gets the focus, and it is clicked.
  await Promise.all([placeFound(NOTE), placeFound(NOTE)]);
  // The folder is in the list of the drive.
  expect(await placeFound(NOTE)).toEqual({ hash: `#files?folder=f1&file=n1` });
  expect(requests).toEqual([
    { url: `${SERVER}/r`, token: `Bearer a-token`, id: `n1` },
  ]);
  expect(page.get).not.toHaveBeenCalled();
});

it("goes without where the Switchboard refuses, and keeps no refusal", async () => {
  const { placeFound } = await load();
  expect(await placeFound(NOTE)).toEqual({ nodeSlug: `n1` });
  answer = () => ({ errors: [{ message: `Forbidden` }] });
  expect(await placeFound(NOTE)).toEqual({ nodeSlug: `n1` });
  expect(requests).toHaveLength(2);
});

it("speaks of an app without a name in the middle of a sentence", async () => {
  page.drives = [driveWith()];
  const { bringSource } = await load();
  const wait = vi.fn();
  void bringSource(NOTE, URL_OF_IT, null, wait);
  await vi.advanceTimersByTimeAsync(600);
  expect(wait.mock.calls).toEqual([["Getting it from this app…"]]);
});
