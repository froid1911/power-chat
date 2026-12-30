/** What a ban does before the chat of the open drive is known. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { draw, nameOf } from "../lib/test-draw.js";

/** The server, and what Connect has open. */
const world = vi.hoisted(() => ({
  drive: "a",
  chats: { a: "chat-a" } as Record<string, string>,
  /** Why it doesn't set a drive up. */
  refuses: {} as Record<string, string | undefined>,
  setUps: [] as string[],
  /** What the drive's list names. */
  nodes: [] as object[],
  /** The chat's document can't be read. */
  isClosed: false,
  /** How often it was read since the ban. */
  reads: 0,
  /** What asking for the unread ones is refused with. */
  unread: "FORBIDDEN",
  me: null as object | null,
}));
const ann = { id: "0x1", name: "Ann", color: "#fff", signedIn: true };

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/test-draw.js")).hooks,
}));
vi.mock("@powerhousedao/reactor-browser", async (real) => ({
  ...(await real<object>()),
  useSelectedDriveSafe: () => [
    {
      header: { id: world.drive },
      state: { global: { nodes: world.nodes } },
    },
    undefined,
  ],
  // The drive's list, as Connect has it, doesn't name the chat yet.
  useDocumentsByIds: () => none,
  useDocumentSafe: () => ({ status: "initial" }),
  useReactorClient: () => undefined,
  getPHStore: () => undefined,
  getDriveName: ({ header }: { header: { id: string } }) => header.id,
}));
const none: never[] = [];
vi.mock("../lib/api.js", async (real) => {
  const refusal = (code: string) => Object.assign(new Error(code), { code });
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
  class ChatApi {
    forViewer = () => this;
    ensureServer = async (drive: string) => {
      world.setUps.push(drive);
      await wait(10);
      const why = world.refuses[drive];
      if (why) throw refusal(why);
      return world.chats[drive];
    };
    documentState = async (id: string) => {
      await wait(10);
      world.reads++;
      if (world.isClosed) return null;
      return { revision: 1, global: { name: id, members: [] } };
    };
    // They are in another chat: for what is no chat, no ban is named.
    unread = async () => {
      await wait(10);
      throw refusal(world.unread);
    };
  }
  return {
    ...(await real<object>()),
    ChatApi,
    useGraphqlBase: () => "http://here",
  };
});
vi.mock("../lib/use-session.js", () => ({
  useSession: () => ({ address: "0x1", problem: null }),
}));
vi.mock("../lib/push-browser.js", () => ({ usePushSignOut: () => undefined }));
vi.mock("../lib/identity.js", async (real) => ({
  ...(await real<object>()),
  useMe: () => ({ me: world.me, save: () => null }),
}));
vi.mock("../lib/profiles.js", () => ({
  useOwnProfile: () => null,
  useRenownEditUrl: () => null,
}));
vi.mock("../kit/browser-icon.js", () => ({ driveIconAction: () => null }));
vi.mock("./ServerScreen.js", () => ({ ServerScreen: () => null }));
vi.mock("../lib/chat.js", () => ({ ChatProvider: () => null }));

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const open = async () => {
  const { PowerChatApp } = await import("./App.js");
  const app = draw(PowerChatApp, {});
  const has = (name: string) => app.find((e) => nameOf(e) === name);
  return {
    app,
    chat: () => has("ChatProvider")?.props.serverId,
    isKeptOut: () => !!has("KeptOut"),
    checkName: (name: string) =>
      (
        app.find(({ props }) => !!props.firstRun)?.props.checkName as (
          name: string,
        ) => unknown
      )(name),
  };
};

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(world, { drive: "a", refuses: {}, setUps: [], me: ann });
  Object.assign(world, { nodes: [], isClosed: false, unread: "FORBIDDEN" });
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("asks only now and then for someone who is banned where Connect lacks the chat", async () => {
  world.refuses.a = "BANNED";
  const { app, chat, isKeptOut } = await open();
  await wait(14_000);
  expect(isKeptOut()).toBe(true);
  expect(world.setUps.length).toBeLessThan(4);
  // The ban is lifted.
  world.refuses.a = undefined;
  await wait(16_000);
  expect(isKeptOut()).toBe(false);
  expect(chat()).toBe("chat-a");
  app.end();
});

describe("a page that was opened during a ban", () => {
  const openBanned = async () => {
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal(
      "document",
      Object.assign(new EventTarget(), { hidden: false }),
    );
    world.nodes = [{ id: "chat-a", documentType: "powerchat/chat-server" }];
    Object.assign(world, { isClosed: true, unread: "BANNED" });
    world.refuses.a = "FORBIDDEN";
    const { refusals } = await import("../lib/bans.js");
    const page = await open();
    await wait(100);
    refusals.tell("BANNED", { serverId: "chat-a" });
    await wait(100);
    expect(page.isKeptOut()).toBe(true);
    world.reads = 0;
    return page;
  };
  /** Until it says no more that they are banned. */
  const letIn = async (isKeptOut: () => boolean) => {
    for (let i = 0; i < 4_000 && isKeptOut(); i++) await wait(5);
    expect(isKeptOut()).toBe(false);
  };

  it("goes from there to the chat once it is lifted, with no error between", async () => {
    const { app, chat, isKeptOut } = await openBanned();
    Object.assign(world, { isClosed: false, unread: "FORBIDDEN" });
    await letIn(isKeptOut);
    expect(chat()).toBe("chat-a");
    app.end();
  });

  it("says no more that they are banned only once the drive is given back, a moment later", async () => {
    const { app, chat, isKeptOut } = await openBanned();
    world.unread = "FORBIDDEN";
    // The page has asked, and was refused the chat once or twice.
    for (let i = 0; i < 4_000 && world.reads < 2; i++) await wait(5);
    expect(world.reads).toBeGreaterThan(1);
    expect(isKeptOut()).toBe(true);
    world.isClosed = false;
    await letIn(isKeptOut);
    expect(chat()).toBe("chat-a");
    app.end();
  });

  it("goes to the chat that Connect lacks once the drive is given back", async () => {
    world.refuses.a = "BANNED";
    const { app, chat, isKeptOut } = await open();
    await wait(1_000);
    expect(isKeptOut()).toBe(true);
    world.refuses.a = "FORBIDDEN";
    const asked = world.setUps.length;
    for (let i = 0; i < 4_000 && world.setUps.length < asked + 3; i++)
      await wait(5);
    expect(isKeptOut()).toBe(true);
    world.refuses.a = undefined;
    await letIn(isKeptOut);
    await wait(100);
    expect(chat()).toBe("chat-a");
    app.end();
  });

  it("opens by itself, too, where the drive is given back much later", async () => {
    const { app, chat, isKeptOut } = await openBanned();
    world.unread = "FORBIDDEN";
    await letIn(isKeptOut);
    expect(chat()).toBeUndefined();
    world.isClosed = false;
    await wait(16_000);
    expect(chat()).toBe("chat-a");
    app.end();
  });
});

it("takes no reserved name from whoever opens a chat first", async () => {
  world.me = null;
  const { app, checkName } = await open();
  await wait(100);
  expect(checkName("here")).toBe("“here” is reserved for @mentions.");
  expect(checkName("Ann")).toBeNull();
  app.end();
});
