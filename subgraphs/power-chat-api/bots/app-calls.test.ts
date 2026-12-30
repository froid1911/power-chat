/**
 * How often the Switchboard is asked for the tab "Connected apps", and how
 * many times it has to wait for one answer before it can ask on.
 */
import type { PHDocument } from "document-model";
import { expect, it } from "vitest";
import { ChatServer } from "../../../document-models/chat-server/index.js";
import { type AppSource, appsOn } from "./app-source.js";
import { standIn } from "./stand-in.js";
import { putApp } from "./store.js";

const DRIVE = "powerhouse/document-drive";
const REACTOR_DRIVE = "powerhouse/reactor-drive";
const [LONG, FILE, ARCHIVE] = ["long", "file", "archive"];
/** As far away as a database that is busy. */
const FAR_MS = 30;
const APPS = 10;
const DOCUMENTS = 60;
const EDITORS = ["knowledge-vault", "power-bd"];
const KINDS = ["bai/knowledge-note", "powerbd/lead"];
/** The last one is a reactor drive, whose documents are linked to it. */
const [PAPER, POSTS] = ["masthead", "masthead/post"];
const isLast = (n: number) => n === APPS - 1;
const editorOf = (n: number) => (isLast(n) ? PAPER : EDITORS[n % 2]);
const kindIn = (n: number) => (isLast(n) ? POSTS : KINDS[n % 2]);
const driveNamed = (n: number) => `d${n}`;
const numberOf = (driveId: string) => Number(driveId.slice(1));

const lookedFor = (search: object) => `find ${JSON.stringify(search)}`;
const listed = (driveId: string) => `nodes of ${driveId}`;
const mayIt = (who: string | undefined, id: string) => `${who} reads ${id}`;

const document = (id: string, documentType: string, preferredEditor = LONG) => {
  const lastModifiedAtUtcIso = new Date(0).toISOString();
  const meta = { preferredEditor };
  const names = { id, documentType, name: id, slug: id };
  const header = { ...names, lastModifiedAtUtcIso, meta };
  const state = { global: { text: LONG }, document: {} };
  return { header, state } as unknown as PHDocument;
};
const drives = Array.from({ length: APPS }, (_, n) =>
  document(driveNamed(n), isLast(n) ? REACTOR_DRIVE : DRIVE, editorOf(n)),
);
const inside = (driveId: string) =>
  Array.from({ length: DOCUMENTS }, (_, n) =>
    document(`${driveId}-${n}`, kindIn(numberOf(driveId))),
  );

type Search = {
  type?: string;
  parentId?: string;
  ids?: string[];
};

/** A Switchboard that takes its time, and counts. */
function far() {
  const calls: string[] = [];
  let steps = 0;
  let done = 0;
  /** Documents that were read with all that is in them. */
  let whole = 0;
  /** Documents that were looked at at all: the database is asked for each. */
  let lookedAt = 0;
  const slowly = async <T>(what: string, answer: () => T): Promise<T> => {
    calls.push(what);
    const step = done + 1;
    steps = Math.max(steps, step);
    await new Promise((resolve) => setTimeout(resolve, FAR_MS));
    done = Math.max(done, step);
    return answer();
  };
  const find = (search: Search, view?: object) =>
    slowly(lookedFor(search), () => {
      const { type, parentId, ids } = search;
      const all = parentId
        ? inside(parentId)
        : drives.filter(({ header }) => !ids || ids.includes(header.id));
      const isAsked = ({ header }: PHDocument) =>
        !type || header.documentType === type;
      const results = all.filter(isAsked);
      // In a drive, the Switchboard reads them all before it looks at types.
      const { length } = parentId ? all : results;
      lookedAt += length;
      if (!view) whole += length;
      return { results };
    });
  const nodeOf = ({ header: { id, documentType } }: PHDocument) => ({
    id,
    kind: FILE,
    documentType,
  });
  const listNodes = (driveId: string) =>
    slowly(listed(driveId), () => ({ results: inside(driveId).map(nodeOf) }));
  /** What somebody can't open any more. */
  const shut = new Set<string>();
  const no = () => Promise.resolve(false);
  const unused = () => Promise.reject(new Error());
  const source: AppSource = {
    read: {
      ...{ get: unused, find, drives: { listNodes } },
      getIncomingRelationshipEdges: (id) =>
        slowly(`links to ${id}`, () => ({ results: [] })),
    },
    archiveId: () => slowly(ARCHIVE, () => ARCHIVE),
    canRead: (id, address) =>
      slowly(
        mayIt(address, id),
        () => address !== undefined && !shut.has(mayIt(address, id)),
      ),
    hasLists: true,
    isAdmin: () => false,
    hasGrant: no,
    ask: () => Promise.resolve({ data: { knowledgeGraphTopics: [] } }),
    canWrite: no,
    change: unused,
  };
  /** What it took since the last time this was asked. */
  const took = () => {
    const twice = calls.filter((one, at) => calls.indexOf(one) !== at).length;
    const all = { calls: calls.length, steps, whole, lookedAt, twice };
    calls.length = steps = done = whole = lookedAt = 0;
    return all;
  };
  return { source, took, calls, shut };
}

const [ANN, OLGA, CLEO, DAN] = ["ann", "olga", "cleo", "dan"];
const DAN_NAME = "Dan";
const PEOPLE = [ANN, OLGA, CLEO, DAN];
const walletOf = (id: string) =>
  PEOPLE.includes(id) ? `0x${String(PEOPLE.indexOf(id)).repeat(40)}` : id;
const [NEW, TEXT, MENTIONED] = ["new-id", "TEXT", "MENTIONED"] as const;
const CHANNELS = ["general-id", "help-id", "ops-id", NEW];
const { addChannel } = ChatServer.actions;
const [VAULT, RECORDS] = ["VAULT", "RECORDS"] as const;
const NO_CHANGES = "{}";

/** A bot of Ann's in four channels, with ten apps. */
async function ready() {
  const chat = await standIn();
  const { source, ...counted } = far();
  const { mayRead, ...deps } = appsOn(source);
  Object.assign(chat.apps.deps, {
    ...deps,
    mayRead: (id: string, who: string | null) =>
      mayRead(id, who && walletOf(who)),
  });
  chat.change([addChannel({ id: NEW, name: LONG, kind: TEXT })]);
  const id = await chat.make(
    {},
    CHANNELS.map((channelId) => [channelId, MENTIONED, true]),
  );
  for (const [n, { header }] of drives.entries()) {
    const isInVault = !isLast(n) && n % 2 === 0;
    await putApp(chat.db, {
      bot_id: id,
      drive_id: header.id,
      kind: isInVault ? VAULT : RECORDS,
      topics: null,
      types: JSON.stringify(isInVault ? [] : [kindIn(n)]),
      changes: NO_CHANGES,
      added_at: String(n),
      added_by_name: ANN,
    });
  }
  counted.took();
  return { chat, id, ...counted };
}

const [FIRST] = drives.map(({ header }) => header.id);

it("asks little for the list, and reads no app's documents for it", async () => {
  const { chat, id, took, calls: asked } = await ready();
  const apps = await chat.bots.appsOf(chat.by(ANN), id);
  // A vault has nothing to tick, so nobody goes through what lies in it.
  const vaults = apps.filter(({ kind }) => kind === VAULT);
  expect(vaults).not.toHaveLength(0);
  const lists = vaults.map(({ driveId }) => listed(driveId));
  expect(lists.filter((one) => asked.includes(one))).toEqual([]);
  expect(apps.map(({ driveId }) => driveId)).toEqual(
    drives.map(({ header }) => header.id),
  );
  // Everybody in its channels can open these, but not just anybody.
  expect(apps.every(({ open, closedIn }) => open && !closedIn.length)).toBe(
    true,
  );
  // Before, it took 151 calls in 10 steps, and 695 documents were read whole.
  const { calls, steps, whole, lookedAt } = took();
  expect(calls).toBeLessThanOrEqual(82);
  expect(steps).toBeLessThanOrEqual(5);
  expect(whole).toBe(0);
  // The drives, and what is linked to the one that doesn't list it.
  expect(lookedAt).toBeLessThanOrEqual(APPS + 1 + DOCUMENTS);
});

it("asks little for what can be connected, and still less for one", async () => {
  const { chat, id, took, calls: asked } = await ready();
  const all = await chat.bots.appChoices(chat.by(ANN), id);
  expect(all).toHaveLength(APPS);
  // Before, it took 63 calls in 26 steps, and 690 documents were read whole.
  const every = took();
  expect(every.calls).toBeLessThanOrEqual(44);
  expect(every.steps).toBeLessThanOrEqual(5);
  expect(every.whole).toBe(0);
  expect(every.twice).toBe(0);

  const one = await chat.bots.appChoice(chat.by(ANN), id, FIRST);
  expect(one).toEqual(all.find(({ driveId }) => driveId === FIRST));
  const others = drives.slice(1).map(({ header }) => header.id);
  const isOfAnother = (call: string) =>
    others.some((other) => call.includes(other));
  expect(asked.filter(isOfAnother)).toEqual([]);
  const { calls, steps, whole } = took();
  expect(calls).toBeLessThanOrEqual(6);
  expect(steps).toBeLessThanOrEqual(5);
  expect(whole).toBe(0);
});

it("reads a drive once, whichever kind of drive it is", async () => {
  const { source, calls } = far();
  const apps = appsOn(source);
  for (const { header } of [drives[0], drives[APPS - 1]]) {
    calls.length = 0;
    expect((await apps.drive(header.id))?.id).toBe(header.id);
    // Before, it was read twice: once for each type a drive can have.
    const reads = calls.filter((call) => call.includes(`"${header.id}"`));
    expect(reads).toHaveLength(1);
  }
});

it("keeps nobody's rights from one look to the next", async () => {
  const { chat, id, shut } = await ready();
  const { bots, by } = chat;
  const look = async () => (await bots.appsOf(by(ANN), id))[0];
  const before = await look();
  expect([before.open, before.closedIn]).toEqual([true, []]);

  shut.add(mayIt(walletOf(DAN), FIRST));
  const { open, closedIn } = await look();
  expect(open).toBe(true);
  const rooms = closedIn.map(({ people }) => people.join());
  expect(new Set(rooms)).toEqual(new Set([DAN_NAME]));
  expect(closedIn).toHaveLength(CHANNELS.length);

  shut.add(mayIt(walletOf(ANN), FIRST));
  expect((await look()).open).toBe(false);
  expect(await bots.appChoice(by(ANN), id, FIRST)).toBeNull();
  const all = await bots.appChoices(by(ANN), id);
  expect(all).toHaveLength(APPS - 1);
});
