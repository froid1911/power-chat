/**
 * What the chat writes through Connect while its drive stays on the
 * Switchboard: the real shared part and Connect's own actions, on a server
 * that is a stand-in.
 */
import { beforeEach, expect, it, vi } from "vitest";

const { there, page } = vi.hoisted(() => {
  const page = globalThis as Record<string, any>;
  page.window = new EventTarget();
  page.document = Object.assign(new EventTarget(), { hidden: true });
  return { page, there: { client: {} as Record<string, any> } };
});
vi.mock("@powerhousedao/reactor-browser", async (real) => ({
  ...(await real<object>()),
  GraphQLReactorClient: class {
    constructor() {
      Object.assign(this, there.client);
    }
  },
}));
const connect = (await import("@powerhousedao/reactor-browser")) as any;
const { serveFromServer } = await import("./from-server.js");
const { setUpWorkflow } = await import("./set-up-workflow.js");
const { driveIconAction } = await import("../kit/browser-icon.js");
const { refusedAt } = await import("./unlock.js");
const { CONNECTION, PIECE, WORKFLOW } = await import("./meeting-workflow.js");

const PAGE = Symbol.for("workos.from-server.1");
const NOT_FOUND = "Document not found: ";
const DRIVE = "powerhouse/document-drive";
const URL_OF_SYNC = "https://sb.example.org/graphql/r";
const OURS = {
  trigger: { pieceName: PIECE },
  steps: [{ pieceName: PIECE, actionName: `add-to-vault` }],
};

type Doc = { header: any; state: any };
const documentOf = (id: string, documentType: string, global: object = {}) => ({
  header: { id, documentType, name: id, revision: { global: 1 }, meta: {} },
  state: { global },
});
const driveOf = (id: string, app: string, ...nodes: string[]): Doc => {
  const list = nodes.map((node) => ({ id: node, kind: `file` }));
  const drive = documentOf(id, DRIVE, { nodes: list, icon: null });
  return {
    ...drive,
    header: { ...drive.header, meta: { preferredEditor: app } },
  };
};
/** A reactor with these documents, that writes down what is changed in it. */
function reactor(...documents: Doc[]) {
  const all = new Map(documents.map((one) => [one.header.id as string, one]));
  const written: string[] = [];
  const get = (id: string) =>
    all.has(id)
      ? Promise.resolve(all.get(id))
      : Promise.reject(new Error(`${NOT_FOUND}${id}`));
  const handle = (document: unknown) => ({
    readable: Promise.resolve({ job: {} }),
    document: () => Promise.resolve(document),
  });
  let made = 0;
  const client: Record<string, any> = {
    get,
    subscribe: () => () => {},
    getDocumentModelModule: () => Promise.resolve({}),
    newDocument: (type: string) => {
      made += 1;
      return Promise.resolve(documentOf(`new-${made}`, type));
    },
    write: {
      execute: async (id: string, _: string, actions: { type: string }[]) => {
        await get(id);
        for (const { type } of actions) written.push(`${id} ${type}`);
        return handle(all.get(id));
      },
      drives: {
        addFile: async (driveId: string, document: Doc) => {
          await get(driveId);
          all.set(document.header.id, document);
          written.push(`${driveId} + ${document.header.documentType}`);
          return handle(document);
        },
      },
    },
  };
  client.read = client;
  return { client, written };
}
const remoteOf = (driveId: string, ...documentId: string[]) => ({
  meta: {
    name: driveId,
    collectionId: { driveId },
    channelConfig: { parameters: { url: URL_OF_SYNC } },
    filter: { documentId, scope: [], branch: `main` },
    options: {},
  },
  channel: {
    outbox: { items: [] },
    getConnectionState: () => ({ state: `error`, requiresAuth: true }),
  },
});
const ph = () => page.window.ph;
/** Opens the chat, with one reactor in the page and another on the server. */
function open(
  own: Record<string, any>,
  drives: Doc[],
  remotes: object[],
  onPull = (_name: string) => {},
) {
  const syncManager = { list: () => remotes, triggerPull: onPull };
  const syncModule = { syncManager };
  connect.bindPHStoreToWindow(
    connect.createPHStore({
      drives,
      selectedDriveId: `chat`,
      reactorClient: own,
      documentCache: new connect.DocumentCache(own),
      reactorClientModule: { client: own, reactorModule: { syncModule } },
    }),
  );
  serveFromServer(`power-chat`);
}
const chat = driveOf("chat", "power-chat");

beforeEach(() => {
  delete page[PAGE as never];
});

it("writes the drive's icon on the server", async () => {
  const own = reactor(chat);
  const server = reactor(chat);
  there.client = server.client;
  open(own.client, [chat], [remoteOf(`chat`, `chat`)]);
  await connect.dispatchActions(driveIconAction(chat as never), chat);
  expect(server.written).toEqual([`chat SET_DRIVE_ICON`]);
  expect(own.written).toEqual([]);
});

/** The changes that a new workflow is made with. */
const isMade = (written: string[], driveId: string) => {
  expect(written[0]).toBe(`${driveId} + ${CONNECTION}`);
  expect(written).toContain(`${driveId} + ${WORKFLOW}`);
  expect(written.slice(-2)).toEqual([
    `new-2 PUBLISH_WORKFLOW`,
    `new-2 SET_WORKFLOW_STATUS`,
  ]);
};

it("makes the workflow in Connect where its drive is copied, as before", async () => {
  const studio = driveOf(`flows`, `workflow-studio`);
  const own = reactor(chat, studio);
  const server = reactor(chat);
  there.client = server.client;
  open(
    own.client,
    [chat, studio],
    [remoteOf(`chat`, `chat`), remoteOf(`flows`)],
  );
  expect(await setUpWorkflow(`flows`, null, `0x1`)).toBe(`new-2`);
  isMade(own.written, `flows`);
  expect(server.written).toEqual([]);
});

it("makes it on the server where its drive stays there too", async () => {
  const studio = driveOf(`flows`, `workflow-studio`);
  const own = reactor(chat, studio);
  const server = reactor(chat, studio);
  there.client = server.client;
  const remotes = [remoteOf(`chat`, `chat`), remoteOf(`flows`, `flows`)];
  open(own.client, [chat, studio], remotes);
  expect(await setUpWorkflow(`flows`, null, `0x1`)).toBe(`new-2`);
  isMade(server.written, `flows`);
  expect(own.written).toEqual([]);
});

it("turns on the workflow there is, also one that is newer than the list", async () => {
  const known = documentOf(`flow`, WORKFLOW, OURS);
  const before = driveOf(`flows`, `workflow-studio`);
  const after = driveOf(`flows`, `workflow-studio`, `flow`);
  const own = reactor(chat, before);
  const server = reactor(chat, after, known);
  there.client = server.client;
  const remotes = [remoteOf(`chat`, `chat`), remoteOf(`flows`, `flows`)];
  open(own.client, [chat, before], remotes, (name) => {
    if (name === `flows`) connect.setDrives([chat, after]);
  });
  expect(await setUpWorkflow(`flows`, `flow`, `0x1`)).toBe(`flow`);
  expect(server.written).toEqual([
    `flow PUBLISH_WORKFLOW`,
    `flow SET_WORKFLOW_STATUS`,
  ]);
});

it("makes a new one where the drive of the one there is isn't in this Connect", async () => {
  const studio = driveOf(`flows`, `workflow-studio`);
  const own = reactor(chat, studio);
  // It can be read there, but not changed from here.
  const server = reactor(chat, documentOf(`flow`, WORKFLOW, OURS));
  there.client = server.client;
  open(
    own.client,
    [chat, studio],
    [remoteOf(`chat`, `chat`), remoteOf(`flows`)],
  );
  expect(await setUpWorkflow(`flows`, `flow`, `0x1`)).toBe(`new-2`);
  isMade(own.written, `flows`);
});

/** The Workflows drive on the server, with the workflow that is known. */
const withKnown = () => {
  const studio = driveOf(`flows`, `workflow-studio`, `flow`);
  const server = reactor(chat, studio, documentOf(`flow`, WORKFLOW, OURS));
  there.client = server.client;
  const remotes = [remoteOf(`chat`, `chat`), remoteOf(`flows`, `flows`)];
  open(reactor(chat, studio).client, [chat, studio], remotes);
  const get = server.client.get as (id: string) => Promise<unknown>;
  const failing = (message: string) => (id: string) =>
    id === `flow` ? Promise.reject(new Error(message)) : get(id);
  return { server, get, failing };
};

it("makes no second workflow while the one there is can't be read", async () => {
  const { server, get, failing } = withKnown();
  for (const why of [
    `Failed to fetch`,
    `Forbidden: authentication required`,
    `GraphQL Error (Code: 502): not found`,
  ]) {
    server.client.get = failing(why);
    await expect(setUpWorkflow(`flows`, `flow`, `0x1`)).rejects.toThrow(
      `Try again in a moment.`,
    );
  }
  expect(server.written).toEqual([]);
  server.client.get = get;
  expect(await setUpWorkflow(`flows`, `flow`, `0x1`)).toBe(`flow`);
});

it.each([
  `${NOT_FOUND}flow`,
  `Document flow has been deleted`,
  `Forbidden: insufficient permissions to read`,
])("makes a new one where the one there was says: %s", async (why) => {
  const { server, failing } = withKnown();
  server.client.get = failing(why);
  expect(await setUpWorkflow(`flows`, `flow`, why)).toBe(`new-2`);
  isMade(server.written, `flows`);
});

it("goes on with the workflow of a try that broke off, for the same person", async () => {
  const studio = driveOf(`flows`, `workflow-studio`);
  const server = reactor(chat, studio);
  there.client = server.client;
  const remotes = [remoteOf(`chat`, `chat`), remoteOf(`flows`, `flows`)];
  open(reactor(chat, studio).client, [chat, studio], remotes);
  const { execute } = server.client.write;
  server.client.write.execute = (id: string, on: string, actions: any[]) =>
    actions[0].type === `PUBLISH_WORKFLOW`
      ? Promise.reject(new Error(`Failed to fetch`))
      : execute(id, on, actions);
  await expect(setUpWorkflow(`flows`, null, `0x3`)).rejects.toThrow();
  server.client.write.execute = execute;
  // What stands in for the reactor keeps no state.
  const made = await server.client.get(`new-2`);
  made.state.global = OURS;
  expect(await setUpWorkflow(`flows`, null, `0x3`)).toBe(`new-2`);
  // Nobody has the server note it: the next press finds it again.
  expect(await setUpWorkflow(`flows`, null, `0x3`)).toBe(`new-2`);
  expect(server.written.filter((one) => one.includes(` + `))).toHaveLength(2);
  // It works with the rights of whoever publishes it.
  expect(await setUpWorkflow(`flows`, null, `0x4`)).toBe(`new-4`);
});

it("still sees that the sync of a drive was refused", () => {
  const list = () => [remoteOf(`chat`, `chat`)];
  expect(refusedAt({ list } as never, `chat`)).toBe(URL_OF_SYNC);
});
