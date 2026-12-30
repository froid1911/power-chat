/** The app as someone goes from drive to drive, without a browser. */
import type * as React from "react";
import { Children, isValidElement, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

/** What the hooks kept from the last draw. */
type Slot = { value: unknown; deps?: readonly unknown[] };
const hooks = vi.hoisted(() => ({
  slots: [] as Slot[],
  at: 0,
  effects: [] as Array<() => unknown>,
}));
vi.mock("react", async (real) => {
  const slot = (first: () => unknown): Slot =>
    (hooks.slots[hooks.at++] ??= { value: first() });
  const isNew = (kept: Slot, deps?: readonly unknown[]) => {
    const before = kept.deps;
    kept.deps = deps;
    return !before || !deps || deps.some((dep, i) => dep !== before[i]);
  };
  const useMemo = (make: () => unknown, deps: unknown[]) => {
    const kept = slot(() => null);
    if (isNew(kept, deps)) kept.value = make();
    return kept.value;
  };
  return {
    ...(await real<typeof React>()),
    useState: (first: unknown) => {
      const kept = slot(() => (typeof first === "function" ? first() : first));
      const set = (next: unknown) => {
        kept.value = typeof next === "function" ? next(kept.value) : next;
      };
      return [kept.value, set];
    },
    useRef: (current: unknown) => slot(() => ({ current })).value,
    useMemo,
    useCallback: (call: () => void, deps: unknown[]) =>
      useMemo(() => call, deps),
    useEffect: (work: () => unknown, deps?: readonly unknown[]) => {
      if (
        isNew(
          slot(() => null),
          deps,
        )
      )
        hooks.effects.push(work);
    },
  };
});

const now = vi.hoisted(() => ({
  drive: { header: { id: "", name: "" }, state: {} },
  api: {} as Record<string, unknown>,
  me: { id: "guest-1", name: "Tom", color: "", signedIn: false },
}));
vi.mock("@powerhousedao/reactor-browser", async (real) => ({
  ...(await real<object>()),
  getDriveName: (drive: typeof now.drive) => drive.header.name,
  useSelectedDriveSafe: () => [now.drive, undefined],
  getPHStore: () => undefined,
  useReactorClient: () => undefined,
  useDocumentsByIds: () => [],
  useDocumentSafe: () => ({ status: "initial" }),
}));
vi.mock("../lib/api.js", async (real) => ({
  ...(await real<object>()),
  useGraphqlBase: () => "/graphql",
  ChatApi: function () {
    return now.api;
  },
}));
vi.mock("../lib/identity.js", async (real) => ({
  ...(await real<object>()),
  useMe: () => ({ me: now.me, save: () => undefined }),
  profileIn: () => now.me,
}));
vi.mock("../lib/profiles.js", async (real) => ({
  ...(await real<object>()),
  useOwnProfile: () => null,
  useRenownEditUrl: () => null,
}));
vi.mock("../lib/use-session.js", () => ({
  useSession: () => ({ address: null, problem: null }),
}));
vi.mock("../lib/push-browser.js", () => ({ usePushSignOut: () => undefined }));
const quiet = vi.hoisted(() => ({
  banned: false,
  onRefused: () => undefined,
  ask: () => undefined,
}));
vi.mock("../lib/use-banned.js", () => ({ useBanned: () => quiet }));
vi.mock("./ServerScreen.js", () => ({ ServerScreen: () => null }));

const { PowerChatApp } = await import("./App.js");
const { CHAT_SERVER } = await import("../lib/unread.js");

type Props = { children?: ReactNode; serverId?: string };
/** The chat that shows, or else what is said. */
const shown = (node: ReactNode): string =>
  Children.toArray(node)
    .map((one) =>
      isValidElement<Props>(one)
        ? one.props.serverId
          ? `[${one.props.serverId}]`
          : shown(one.props.children)
        : String(one as string),
    )
    .join("");
const draw = () => {
  Object.assign(hooks, { at: 0, effects: [] });
  const drawn = PowerChatApp();
  for (const work of hooks.effects) work();
  return shown(drawn);
};
const look = async () => {
  for (let i = 0; i < 4; i++) {
    draw();
    await new Promise((done) => setTimeout(done));
  }
  return draw();
};
/** Goes to a drive, which lists the chat it has, if any. */
const goTo = (name: string, chat?: string) => {
  const nodes = chat ? [{ id: chat, documentType: CHAT_SERVER }] : [];
  now.drive = { header: { id: name, name }, state: { global: { nodes } } };
  return look();
};

type Answer = { done: (serverId: string) => void; fail: (e: Error) => void };
/** The drives being set up, whose answers are given by hand. */
let asked: Record<string, Answer>;
beforeEach(() => {
  hooks.slots = [];
  asked = {};
  now.api = {
    ensureServer: vi.fn(
      (driveId: string) =>
        new Promise<string>((done, fail) => {
          asked[driveId] = { done, fail };
        }),
    ),
    documentState: async (name: string) => ({
      revision: 1,
      global: { name, members: [] },
    }),
  };
});
afterEach(() => vi.unstubAllGlobals());

it("shows no drive the chat of another one, nor its error", async () => {
  await goTo("A");
  asked.A.done("chat-a");
  expect(await look()).toBe("[chat-a]");

  expect(await goTo("B")).toBe("Setting up chat for B…");
  asked.B.fail(new Error("No room."));
  expect(await look()).toContain("couldn't be set up for B: No room.");
  expect(await goTo("C")).toBe("Setting up chat for C…");
  expect(await goTo("A")).toBe("[chat-a]");
});

it("sets up a drive while another one is still being set up", async () => {
  await goTo("A");
  expect(await goTo("B")).toBe("Setting up chat for B…");
  expect(Object.keys(asked)).toEqual(["A", "B"]);
  asked.B.done("chat-b");
  expect(await look()).toBe("[chat-b]");
  // The slower answer changes nothing here, and is there on the way back.
  asked.A.done("chat-a");
  expect(await look()).toBe("[chat-b]");
  expect(await goTo("A")).toBe("[chat-a]");
  expect(now.api.ensureServer).toHaveBeenCalledTimes(2);
});

it("keeps what shows when a drive that was left answers late", async () => {
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("document", new EventTarget());
  const reads: Record<string, Answer> = {};
  now.api.documentState = (name: string) =>
    new Promise((done, fail) => {
      const global = { name, members: [] };
      reads[name] = { done: () => done({ revision: 1, global }), fail };
    });
  await goTo("A", "chat-a");
  await goTo("B", "chat-b");
  reads["chat-b"].done("");
  expect(await look()).toBe("[chat-b]");
  reads["chat-a"].done("");
  expect(await look()).toBe("[chat-b]");

  await goTo("A", "chat-a");
  await goTo("C", "chat-c");
  reads["chat-c"].fail(new Error("No answer."));
  expect(await look()).toContain("couldn't be set up for C: No answer.");
  reads["chat-a"].fail(new Error("Too slow."));
  expect(await look()).toContain("couldn't be set up for C: No answer.");
});

it("keeps why a drive couldn't be set up when another one fails later", async () => {
  await goTo("A");
  await goTo("B");
  asked.B.fail(new Error("No room."));
  expect(await look()).toContain("couldn't be set up for B: No room.");
  asked.A.fail(new Error("Too slow."));
  expect(await look()).toContain("couldn't be set up for B: No room.");
  expect(await goTo("A")).toContain("couldn't be set up for A: Too slow.");
});

it("says that the chat was asked for again only once it is there", async () => {
  await goTo("A", "chat-a");
  let give = (_name: string) => {};
  now.api.documentState = () =>
    new Promise((done) => {
      give = (name) => done({ revision: 2, global: { name, members: [] } });
    });
  type Screen = { name: string; onRefresh: () => Promise<void> };
  const screen = () => {
    hooks.at = 0;
    const provider = (PowerChatApp().props as Props).children;
    return (provider as React.ReactElement<{ children: React.ReactElement }>)
      .props.children.props as Screen;
  };
  let isThere = false;
  const refreshed = Promise.resolve(screen().onRefresh()).then(
    () => (isThere = true),
  );
  await new Promise((done) => setTimeout(done));
  expect(isThere).toBe(false);
  give("Renamed");
  await refreshed;
  expect(screen().name).toBe("Renamed");
});
