import { afterEach, expect, it, vi } from "vitest";
import { ASKS_ITSELF, runSyncPace, sceneOf } from "./sync-pace-run.js";
import { PULL_EVENT } from "./sync-pull.js";

const connect = vi.hoisted(() => ({ store: {} as object }));
vi.mock("@powerhousedao/reactor-browser", () => ({
  getPHStore: () => connect.store,
  subscribeToPHValue: () => () => undefined,
}));
let stop = () => {};
afterEach(() => {
  stop();
  stop = () => {};
  vi.unstubAllGlobals();
});

const drive = (id: string, preferredEditor: string) => ({
  header: { id, meta: { preferredEditor } },
});
const store = (selectedDriveId: string | undefined) =>
  ({
    selectedDriveId,
    drives: [
      drive("chat", "power-chat"),
      drive("cal", "calendar"),
      drive("issues", "workspace-app"),
      drive("office", "atelier-office"),
      drive("bills", "billing"),
      drive("plain", ""),
    ],
  }) as never;
const used = (selected: string | undefined, hidden = false) => {
  const scene = sceneOf(store(selected), hidden);
  return ["chat", "cal", "issues", "office", "bills", "plain"].filter(
    scene.inUse,
  );
};

it("counts the open drive as in use, unless its app has a stream of its own", () => {
  expect(used(undefined)).toEqual([]);
  expect(used("issues")).toEqual(["issues"]);
  expect(used("plain")).toEqual(["plain"]);
  expect(used("chat")).toEqual([]);
  expect(used("cal")).toEqual([]);
});

it("counts every drive as in use while an app is open that reads several", () => {
  const all = ["chat", "cal", "issues", "office", "bills", "plain"];
  expect(used("office")).toEqual(all);
  expect(used("bills")).toEqual(all);
});

it("leaves an open drive alone whose app asks for its news itself", () => {
  const page = globalThis as { [ASKS_ITSELF]?: Set<string> };
  page[ASKS_ITSELF] = new Set(["issues"]);
  expect(used("issues")).toEqual([]);
  expect(used("office")).toContain("issues");
  page[ASKS_ITSELF].delete("issues");
  expect(used("issues")).toEqual(["issues"]);
  delete page[ASKS_ITSELF];
});

/** A page of Connect with two drives. Gives what each step asks for. */
function pageOf() {
  const pulls: string[] = [];
  const list = ["chat", "issues"].map((driveId) => {
    let ms = 2000;
    const poller = {
      getIntervalMs: () => ms,
      setIntervalMs: (to: number) => void (ms = to),
    };
    const meta = { name: driveId, collectionId: { driveId } };
    return { meta, channel: { poller } };
  });
  const syncManager = {
    list: () => list,
    triggerPull: (name: string) => void pulls.push(name),
  };
  const reactorModule = { syncModule: { syncManager } };
  const open = (id: string) => {
    const plain: object = store(id);
    connect.store = { ...plain, reactorClientModule: { reactorModule } };
  };
  const page = Object.assign(new EventTarget(), { hidden: false });
  const frame = new EventTarget();
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", frame);
  const asked = () => pulls.splice(0).sort();
  return {
    open,
    turn(hidden: boolean) {
      page.hidden = hidden;
      page.dispatchEvent(new Event("visibilitychange"));
      return asked();
    },
    ask(driveId?: string) {
      frame.dispatchEvent(new CustomEvent(PULL_EVENT, { detail: { driveId } }));
      return asked();
    },
  };
}

it("asks each drive once when the page is seen again", () => {
  const { open, turn } = pageOf();
  open("issues");
  stop = runSyncPace();
  expect(turn(true)).toEqual([]);
  expect(turn(false)).toEqual(["chat", "issues"]);
  // At once again: the long wait of a hidden page has to end each time.
  expect(turn(true)).toEqual([]);
  expect(turn(false)).toEqual(["chat", "issues"]);
});

it("asks once for a drive that gets faster as its app asks for it", () => {
  const { open, ask } = pageOf();
  open("plain");
  stop = runSyncPace();
  open("issues");
  expect(ask("issues")).toEqual(["issues"]);
  expect(ask("issues")).toEqual(["issues"]);
  open("plain");
  expect(ask("chat")).toEqual(["chat"]);
  open("issues");
  expect(ask()).toEqual(["chat", "issues"]);
});

it("knows nothing before Connect has its store", () => {
  expect(sceneOf(undefined, true).hidden).toBe(true);
  expect(sceneOf(undefined, false).inUse("chat")).toBe(false);
});

it("never counts a drive as in use whose documents stay on the Switchboard", () => {
  const remote = (driveId: string, ...documentId: string[]) => ({
    meta: {
      name: driveId,
      collectionId: { driveId },
      channelConfig: { parameters: { url: `https://sb.example/graphql/r` } },
      filter: { documentId },
    },
  });
  const list = () => [
    remote(`issues`, `issues`),
    remote(`office`, `office`),
    remote(`bills`),
    // Someone else's choice of documents is still copied.
    remote(`plain`, `plain`, `one-more`),
  ];
  const reactorModule = { syncModule: { syncManager: { list } } };
  const served = (selected: string) =>
    [`chat`, `cal`, `issues`, `office`, `bills`, `plain`].filter(
      sceneOf(
        Object.assign(store(selected), {
          reactorClientModule: { reactorModule },
        }),
        false,
      ).inUse,
    );
  expect(served(`issues`)).toEqual([]);
  expect(served(`plain`)).toEqual([`plain`]);
  // Also while an app is open that reads several.
  const copied = [`chat`, `cal`, `bills`, `plain`];
  expect(served(`bills`)).toEqual(copied);
  expect(served(`office`)).toEqual(copied);
});
