/** What bots' screens ask for and say as things go on, without a browser. */
import type * as React from "react";
import { Children, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type {
  Bot,
  BotEntry,
  BotJob,
  BotRun,
  BotTask,
  ChatApi,
  ChatEvent,
  BotApp,
  Talk,
} from "../lib/api.js";
import { BotAppsBook } from "../lib/bot-apps.js";
import { newWhen } from "../lib/bot-jobs.js";
import { NEW_BOT } from "../lib/bots.js";
import type { Room } from "../lib/bot-rooms.js";
import type { ServerState } from "../lib/server.js";
import type { OutgoingWebhook } from "../lib/services-api.js";
import { type TaskDesk, TaskDeskContext } from "../lib/task-desk.js";
import type { BotPageProps } from "./bot-parts.js";

/** What a hook kept from the last draw. */
type Slot = { value: unknown; deps?: readonly unknown[] };
const hooks = vi.hoisted(() => ({
  /** Of the screen that is drawn again and again; null for all others. */
  slots: null as Slot[] | null,
  at: 0,
  effects: [] as Array<() => unknown>,
  /** What is closed at first is drawn open. */
  opens: false,
}));
vi.mock("react", async (real) => {
  const react = await real<typeof React>();
  const slot = (first: () => unknown): Slot =>
    (hooks.slots![hooks.at++] ??= { value: first() });
  const isNew = (kept: Slot, deps?: readonly unknown[]) => {
    const before = kept.deps;
    kept.deps = deps;
    return !before || !deps || deps.some((dep, i) => dep !== before[i]);
  };
  const effect = (work: () => unknown, deps?: readonly unknown[]) => {
    if (
      hooks.slots &&
      isNew(
        slot(() => null),
        deps,
      )
    )
      hooks.effects.push(work);
  };
  return {
    ...react,
    useState: (first: unknown) => {
      if (!hooks.slots)
        return react.useState(hooks.opens && first === false ? true : first);
      const kept = slot(() => (typeof first === "function" ? first() : first));
      const set = (next: unknown) => {
        kept.value = typeof next === "function" ? next(kept.value) : next;
      };
      return [kept.value, set];
    },
    useRef: (current: unknown) =>
      hooks.slots ? slot(() => ({ current })).value : react.useRef(current),
    useCallback: (call: () => void, deps: unknown[]) => {
      if (!hooks.slots) return react.useCallback(call, deps);
      const kept = slot(() => call);
      if (isNew(kept, deps)) kept.value = call;
      return kept.value;
    },
    useMemo: (make: () => unknown, deps: unknown[]) => {
      if (!hooks.slots) return react.useMemo(make, deps);
      const kept = slot(() => null);
      if (isNew(kept, deps)) kept.value = make();
      return kept.value;
    },
    useId: () => (hooks.slots ? "id" : react.useId()),
    useContext: (context: React.Context<unknown>) =>
      hooks.slots
        ? (context as unknown as { _currentValue: unknown })._currentValue
        : react.useContext(context),
    useEffect: effect,
    useLayoutEffect: effect,
    useSyncExternalStore: (_watch: unknown, now: () => unknown) => now(),
  };
});
vi.mock("@powerhousedao/reactor-browser", async (real) => ({
  ...(await real<object>()),
  useRenown: () => null,
  useRenownUrl: () => undefined,
}));
vi.stubGlobal("document", { activeElement: null });
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });

const now = {
  connected: true,
  jobs: [] as BotJob[],
  features: {} as object,
  talks: [] as Talk[] | null,
  task: null as BotTask | null,
  room: { room: undefined, failed: false } as Room,
  hear: (_: Partial<ChatEvent>): void => undefined,
};
vi.mock("../lib/chat.js", async (real) => ({
  ...(await real<object>()),
  useChat: () => ({
    ...{ api: {}, serverId: "s", writer: "w", rooms: {} },
    features: now.features,
    connected: now.connected,
  }),
  useChatEvents: (hear: typeof now.hear) => void (now.hear = hear),
  useJobs: () => ({ book: {}, jobs: now.jobs }),
  useTasksIn: () => (now.task ? [now.task] : []),
  useBotTask: () => now.task,
  useBotRoom: () => now.room,
}));
vi.mock("../lib/use-talks.js", async (real) => ({
  ...(await real<object>()),
  useTalks: () => now.talks,
}));
vi.mock("../lib/back.js", async (real) => ({
  ...(await real<object>()),
  useBack: () => undefined,
}));
vi.mock("../lib/profiles.js", async (real) => ({
  ...(await real<object>()),
  useBotFaces: () => new Map([["bot:1", { name: "Ada", color: "#112233" }]]),
}));

vi.stubGlobal("window", new EventTarget());

const { AiPages } = await import("./AiPages.js");
const { AboutFields, BotAbout } = await import("./BotAbout.js");
const { BotActivity } = await import("./BotActivity.js");
const { AppList, BotApps } = await import("./BotApps.js");
const { BotChannels } = await import("./BotChannels.js");
const { BotJobs } = await import("./BotJobs.js");
const { BotLimits } = await import("./BotLimits.js");
const { BotList } = await import("./BotList.js");
const { useBotLoginEnd } = await import("./BotLogin.js");
const { BotPage } = await import("./BotPage.js");
const { BotSettings } = await import("./BotSettings.js");
const { BotSetup } = await import("./BotSetup.js");
const { BotTaskRoom } = await import("./BotTaskRoom.js");
const { OutgoingDetails } = await import("./OutgoingDetails.js");
const { OutgoingForm } = await import("./OutgoingForm.js");
const { Note } = await import("./settings-parts.js");
const { ChannelJobs } = await import("./JobsButton.js");
const { useAiBots } = await import("../lib/use-ai-bots.js");

const nothing = () => undefined;
/** A part that is open, whose parts are looked at one by one. */
const opened = (part: () => ReactNode) => {
  const slots: Slot[] = [];
  return () => {
    Object.assign(hooks, { slots, at: 0, effects: [] });
    const drawn = part();
    hooks.slots = null;
    for (const work of hooks.effects) work();
    return drawn;
  };
};
/** A screen that is open. It is drawn when somebody looks. */
const open = (part: () => ReactNode) => {
  const look = opened(part);
  return () => renderToStaticMarkup(look()).replace(/<[^>]*>/g, " ");
};
type Props = { children?: ReactNode; [name: string]: unknown };
type Fits = (type: unknown, props: Props) => boolean;
/** The first of the parts in it that fits. */
const partIn = (node: ReactNode, fits: Fits): React.ReactElement | null => {
  for (const one of Children.toArray(node)) {
    if (!isValidElement<Props>(one)) continue;
    const found = fits(one.type, one.props)
      ? one
      : partIn(one.props.children, fits);
    if (found) return found;
  }
  return null;
};
/** What a component in it is given. */
const givenTo = <P,>(node: ReactNode, component: (props: P) => ReactNode): P =>
  partIn(node, (type) => type === component)?.props as P;
/** A component in it that isn't exported, opened. */
const openedIn = (node: ReactNode, name: string) => {
  const { type, props } = partIn(
    node,
    (type) => typeof type === "function" && type.name === name,
  )!;
  return opened(() => (type as (props: unknown) => ReactNode)(props));
};
/** Something asked of the server, answered by hand. */
const waiting = <T,>() => {
  let done!: (answer: T) => void;
  const answer = new Promise<T>((resolve) => (done = resolve));
  return { ask: vi.fn(() => answer), done };
};
const event = { preventDefault: nothing };
const settle = () => vi.advanceTimersByTimeAsync(1_000);

const bot: Bot = {
  ...NEW_BOT,
  id: "1",
  memberId: "bot:1",
  name: "Ada",
  owner: "0x1",
  ownerName: "Tom",
  standing: "ON",
  createdAt: "2026-12-20T10:00:00.000Z",
  lastAt: null,
  ai: null,
  model: "a/b",
  modelName: "Sonnet",
  channels: [
    { channelId: "general", listening: "MENTIONED", since: null, quiet: false },
  ],
  spentMonthUsd: 0,
  spentTodayUsd: 0,
  questionsToday: 0,
};
const page = {
  state: {
    ...{ members: [], roles: [], categories: [] },
    channels: [{ id: "general", name: "general", kind: "TEXT" }],
  } as unknown as ServerState,
  me: { id: "0x1", name: "Tom", color: "", signedIn: true },
  serverId: "s",
  driveId: null,
  run: async (work: () => Promise<void>) => {
    await work();
    return true;
  },
  busy: false,
  bot,
};
const task = (more: Partial<BotTask> = {}): BotTask => ({
  id: "r1",
  botId: "bot:1",
  serverId: "s",
  channelId: "general",
  messageId: "card",
  questionId: "q",
  jobId: null,
  askerId: "0x1",
  askerName: "Tom",
  title: "Prices compared",
  state: "WORKING",
  steps: [],
  doing: null,
  startedAt: "2026-12-26T10:00:00.000Z",
  workedSeconds: 372,
  updatedAt: "2026-12-26T10:06:12.000Z",
  endedAt: null,
  endedWhy: null,
  files: 0,
  costUsd: 0.11,
  resultId: null,
  ask: null,
  revision: 1,
  ...more,
});

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(now, { connected: true, jobs: [], task: null });
  Object.assign(now, { features: {}, talks: [] });
  hooks.opens = false;
});
afterEach(() => void vi.useRealTimers());

it("shows that a longer task is over as soon as that is told", async () => {
  const run = {
    ...{ id: "r1", at: "2026-12-26T10:00:00.000Z", askerId: "0x1" },
    ...{ askerName: "Tom", channelId: "general", result: "RUNNING" },
    ...{ reason: null, steps: 0, read: 0, files: 0, costUsd: 0, seconds: 0 },
    ...{ model: null, messageId: null, task: true },
  } as BotRun;
  const botRuns = vi.fn(async () => [{ ...run }]);
  const api = { botRuns };
  const props = { ...page, api } as unknown as BotPageProps;
  const look = open(() => BotActivity(props));
  look();
  await settle();
  expect(look()).toContain("Is at work");

  run.result = "ANSWERED";
  const tell = async (more: Partial<BotTask>) => {
    now.hear({ kind: "BOT_TASK", botTask: task(more) });
    await settle();
  };
  // Neither a step of it nor another bot's end changes the list.
  await tell({});
  await tell({ botId: "bot:2", state: "DONE" });
  expect(botRuns).toHaveBeenCalledTimes(1);
  await tell({ state: "DONE" });
  expect(look()).not.toContain("Is at work");
  expect(botRuns).toHaveBeenCalledTimes(2);
});

it("offers older runs also when the first ones came with an event", async () => {
  const fifty = Array.from({ length: 50 }, (_, at) => ({
    ...{ id: `r${at}`, at: "2026-12-26T10:00:00.000Z", askerName: "Tom" },
    ...{ channelId: "general", result: "ANSWERED", read: 0, files: 0 },
  }));
  const botRuns = vi
    .fn<() => Promise<unknown[]>>()
    .mockRejectedValueOnce(new Error("Not now."))
    .mockResolvedValue(fifty);
  const run = (work: () => Promise<void>) =>
    work().then(
      () => true,
      () => false,
    );
  const props = { ...page, run, api: { botRuns } } as unknown as BotPageProps;
  const look = open(() => BotActivity(props));
  look();
  await settle();
  expect(look()).toContain("Try again");
  now.hear({ kind: "BOT_TASK", botTask: task({ state: "DONE" }) });
  await settle();
  expect(look()).toContain("Show more");
});

it("shows what a bot has spent once its longer task is over", async () => {
  const bots = vi.fn(async () => [bot]);
  const props = { ...page, api: { bots } as unknown as ChatApi };
  const look = open(() => {
    useAiBots(props);
    return null;
  });
  look();
  await settle();
  const tell = async (more: Partial<BotTask>) => {
    now.hear({ kind: "BOT_TASK", botTask: task(more) });
    await settle();
  };
  await tell({});
  expect(bots).toHaveBeenCalledTimes(1);
  await tell({ state: "DONE" });
  expect(bots).toHaveBeenCalledTimes(2);
});

it("asks for the jobs once, and again only when something is new", async () => {
  const botJobs = vi.fn(async () => []);
  const api = { botJobs };
  let shown = bot;
  const look = open(() =>
    BotJobs({
      ...{ ...page, bot: shown, api },
    } as unknown as BotPageProps),
  );
  const asked = async () => {
    look();
    await settle();
    look();
    await settle();
    return botJobs.mock.calls.length;
  };
  expect(await asked()).toBe(1);
  // The bots were asked for again, and nothing about this one is new.
  shown = { ...bot, channels: bot.channels.map((one) => ({ ...one })) };
  expect(await asked()).toBe(1);
  shown = { ...shown, standing: "PAUSED" };
  expect(await asked()).toBe(2);
  shown = { ...shown, channels: [] };
  expect(await asked()).toBe(3);
  // Nothing was heard during a break.
  now.connected = false;
  await asked();
  const before = botJobs.mock.calls.length;
  now.connected = true;
  expect(await asked()).toBe(before + 1);
});

it("keeps the newer list of jobs when an older answer comes last", async () => {
  const job = (title: string) =>
    ({ id: title, title, task: "", state: "ON", when: newWhen() }) as BotJob;
  const [first, second] = [waiting<BotJob[]>(), waiting<BotJob[]>()];
  const botJobs = vi.fn(second.ask).mockImplementationOnce(first.ask);
  const props = { ...page, api: { botJobs } } as unknown as BotPageProps;
  const look = open(() => BotJobs(props));
  look();
  now.hear({ kind: "BOT_JOB" });
  await settle();
  expect(botJobs).toHaveBeenCalledTimes(2);
  second.done([job("Newer")]);
  await settle();
  expect(look()).toContain("Newer");
  first.done([job("Older")]);
  await settle();
  expect(look()).toContain("Newer");
  expect(look()).not.toContain("Older");
});

it("finishes a sign-in once, and knows how it went when opened again", async () => {
  const back = (code: string) => ({
    ...{ botId: "1", settingUp: false, answer: { code, state: "s" } },
  });
  const BUSY = "Finishing the sign-in";
  let end = nothing as () => void;
  const good = vi.fn(() => new Promise<void>((done) => (end = done)));
  const first = back("good");
  expect(open(() => useBotLoginEnd(first, good))()).toContain(BUSY);
  // Left and opened again while it is under way.
  const again = open(() => useBotLoginEnd(first, good));
  expect(again()).toContain(BUSY);
  end();
  await settle();
  expect(again()).toBe("");
  expect(open(() => useBotLoginEnd(first, good))()).toBe("");
  expect(good).toHaveBeenCalledTimes(1);

  const away = Object.assign(new Error("No answer."), { code: "UNREACHABLE" });
  const bad = vi.fn(() => Promise.reject(away));
  const second = back("bad");
  open(() => useBotLoginEnd(second, bad))();
  await settle();
  const later = open(() => useBotLoginEnd(second, bad))();
  expect(later).toMatch(/No answer\..*Try again/);
  expect(bad).toHaveBeenCalledTimes(1);
});

it("says that nobody answered only once the answer can be there", () => {
  const ask = {
    ...{ id: "a1", question: "Count the deposit?", options: [] },
    ...{ anyone: false, at: "2026-12-26T10:00:00.000Z" },
  };
  const asked: BotEntry = {
    ...{ id: "a1", at: ask.at, kind: "ASKED", text: ask.question },
    ...{ authorId: "bot:1", authorName: "Ada", options: [] },
    ...{ askId: "a1", file: null },
  };
  const desk = {
    ...{ isMine: () => true, answering: null },
    may: () => ({ stop: true, answer: true, add: true }),
  } as unknown as TaskDesk;
  const room = (then: BotTask) => {
    now.room = { room: { task: then, entries: [asked] }, failed: false };
    return renderToStaticMarkup(
      <TaskDeskContext value={desk}>
        <BotTaskRoom
          taskId="r1"
          who={{ name: "Tom", former: [], others: [] }}
          colorOf={() => null}
          onClose={nothing}
          onJump={nothing}
        />
      </TaskDeskContext>,
    );
  };
  // It goes on, and what was said in the room is on its way.
  now.task = task({ state: "WAITING", revision: 3 });
  const during = room(task({ state: "ASKING", ask, revision: 2 }));
  expect(during).toContain("Count the deposit?");
  expect(during).not.toContain("Nobody answered.");
  expect(room(now.task)).toContain("Nobody answered.");
});

it("has a bot in its own colour, at a task as at a job", () => {
  hooks.opens = true;
  now.task = task();
  now.jobs = [
    {
      ...{ id: "j1", botId: "bot:1", serverId: "s", channelId: "general" },
      ...{ title: "Weekly numbers", task: "Sum up", when: newWhen() },
      ...{ nextAt: null, lastAt: null, lastResult: null, lastWhy: null },
      ...{ lastMessageId: null, state: "ON", pausedWhy: null, running: false },
      ...{ madeBy: "0x1", madeByName: "Tom", mayChange: false },
      madeAt: "2026-12-26T10:00:00.000Z",
    },
  ];
  const html = renderToStaticMarkup(
    <ChannelJobs
      channelId="general"
      notify={nothing}
      onJump={nothing}
      onLastGone={nothing}
    />,
  );
  const faces = html.match(/radial-gradient\([^"]*/g);
  expect(faces).toHaveLength(2);
  for (const face of faces ?? []) expect(face).toContain("#112233");
});

it("keeps what is typed about a bot while it is saved", async () => {
  const { ask, done } = waiting<boolean>();
  const props = { ...page, services: [], save: ask, onDelete: nothing };
  const look = opened(() => BotAbout(props as never));
  const fields = () => givenTo(look(), AboutFields);
  const form = () =>
    partIn(look(), (type) => type === "form")!.props as {
      onSubmit: (e: unknown) => void;
    };
  fields().onChange({ name: "Bea" });
  form().onSubmit(event);
  fields().onChange({ purpose: "Counts" });
  props.bot = { ...bot, name: "Bea" };
  done(true);
  await settle();
  expect(fields().about).toMatchObject({ name: "Bea", purpose: "Counts" });
  // What was saved isn't held on to: another's change shows.
  props.bot = { ...bot, name: "Cora" };
  expect(fields().about.name).toBe("Cora");
});

it("keeps what is typed as a limit while others are saved", async () => {
  const { ask, done } = waiting<boolean>();
  const props = { ...page, save: ask };
  const look = opened(() => BotLimits(props as never));
  const input = (what: string) =>
    partIn(look(), (_, props) => props["aria-describedby"] === `id-${what}`)!
      .props as { value: string; onChange: (e: unknown) => void };
  const type = (what: string, value: string) =>
    input(what).onChange({ target: { value } });
  type("month", "7");
  const form = partIn(look(), (type) => type === "form")!;
  (form.props as { onSubmit: (e: unknown) => void }).onSubmit(event);
  type("day", "3");
  props.bot = { ...bot, monthlyLimitUsd: 7 };
  done(true);
  await settle();
  expect(input("month").value).toBe("7");
  expect(input("day").value).toBe("3");
});

it("keeps who is chosen while the people are saved", async () => {
  const { ask, done } = waiting<boolean>();
  const chosen = { ...bot, askers: "PEOPLE", askerIds: ["a"] };
  const props = { ...page, bot: chosen, save: ask } as unknown as BotPageProps;
  const askers = openedIn(BotChannels(props), "Askers");
  const look = openedIn(askers(), "WhoMay");
  const list = () =>
    partIn(look(), (_, props) => props.selected instanceof Set)!.props as {
      selected: Set<string>;
      onChange: (ids: Set<string>) => void;
    };
  const save = () =>
    partIn(look(), (_, { children }) => children === "Save people")!.props as {
      onClick: () => void;
    };
  list().onChange(new Set(["a", "b"]));
  save().onClick();
  list().onChange(new Set(["a", "b", "c"]));
  done(true);
  await settle();
  expect([...list().selected]).toEqual(["a", "b", "c"]);
});

it("keeps what is typed while a picture is read", () => {
  const props = { ...page, services: [], onDelete: nothing };
  const about = opened(() => BotAbout(props as never));
  const setup = opened(() =>
    BotSetup({ ...page, bot: null, step: 1, services: [] } as never),
  );
  const drafts = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => drafts.get(key) ?? null,
    setItem: (key: string, draft: string) => void drafts.set(key, draft),
    removeItem: (key: string) => void drafts.delete(key),
  });
  for (const look of [about, openedIn(setup(), "First")]) {
    const fields = () => givenTo(look(), AboutFields);
    // The picture was chosen first, and is there last.
    const { onChange } = fields();
    fields().onChange({ purpose: "Counts" });
    onChange({ picture: "data:image/png;base64,AA" });
    expect(fields().about).toMatchObject({
      purpose: "Counts",
      picture: "data:image/png;base64,AA",
    });
  }
  expect([...drafts.values()].join()).toMatch(/AA.*Counts/);
  vi.stubGlobal("sessionStorage", undefined);
});

it("stays where one went before the server's answer", async () => {
  const other: Bot = { ...bot, id: "2", memberId: "bot:2", name: "Bea" };
  const made: Bot = { ...bot, id: "3", memberId: "bot:3", name: "Cleo" };
  const making = waiting<Bot>();
  const deleting = [waiting<void>(), waiting<void>()];
  const api = {
    bots: async () => [bot, other],
    saveBot: making.ask,
    deleteBot: (_s: string, _me: string, id: string) =>
      deleting[Number(id) - 1].ask(),
    services: { settings: async () => null },
  };
  const props = { ...page, api, back: null, hasAi: true } as never;
  const look = opened(() => BotSettings(props));
  look();
  await settle();
  const list = () => givenTo(look(), BotList);
  const pages = () => AiPages(givenTo(look(), AiPages));

  list().onNew();
  const setup = givenTo(pages(), BotSetup);
  void setup.onMake({} as never, () => true);
  setup.onBack();
  making.done(made);
  await settle();
  expect(list()?.bots).toHaveLength(3);

  // Made while one stays, it goes on with its next step.
  list().onNew();
  void givenTo(pages(), BotSetup).onMake({} as never, () => true);
  await settle();
  expect(givenTo(pages(), BotSetup)).toMatchObject({ step: 2, bot: made });
  givenTo(pages(), BotSetup).onBack();

  // Or stays at the first one, where something was typed since.
  list().onNew();
  void givenTo(pages(), BotSetup).onMake({} as never, () => false);
  await settle();
  expect(givenTo(pages(), BotSetup)).toMatchObject({ step: 1, bot: made });
  givenTo(pages(), BotSetup).onBack();

  list().onOpen(bot);
  const first = givenTo(pages(), BotPage);
  first.onDelete();
  first.onBack();
  list().onOpen(other);
  deleting[0].done();
  await settle();
  expect(givenTo(pages(), BotPage).bot).toBe(other);

  // On the list already, it is told who deleted it.
  const second = givenTo(pages(), BotPage);
  second.onDelete();
  second.onBack();
  deleting[1].done();
  await settle();
  expect(list()).toMatchObject({ from: "2", gone: "DELETED" });
});

it("stays where one went before the answer about a service's bot", async () => {
  const [one, two, made] = ["1", "2", "3"].map(
    (id) => ({ id, name: `Fleet ${id}` }) as OutgoingWebhook,
  );
  const saving = [waiting<OutgoingWebhook>(), waiting<OutgoingWebhook>()];
  const deleting = [waiting<void>(), waiting<void>()];
  const save = vi
    .fn()
    .mockImplementationOnce(saving[0].ask)
    .mockImplementationOnce(saving[1].ask)
    .mockResolvedValue(two);
  const api = {
    services: {
      settings: vi
        .fn()
        .mockRejectedValue(new Error("Not now."))
        .mockResolvedValueOnce({ webhooks: [one, two], available: true }),
      save,
      remove: (_s: string, _me: string, id: string) =>
        deleting[Number(id) - 1].ask(),
    },
  };
  const props = { ...page, api, back: null, hasAi: false } as never;
  const look = opened(() => BotSettings(props));
  look();
  await settle();
  const list = () => givenTo(look(), BotList);
  const pages = () => openedIn(look(), "ServicePages")();
  const form = () => givenTo(pages(), OutgoingForm);
  const details = () => givenTo(pages(), OutgoingDetails);

  list().onNew();
  const first = form();
  first.onSave({} as never);
  first.onCancel();
  saving[0].done(made);
  await settle();
  expect(list()?.services).toHaveLength(3);

  // Changed, and then being changed once more.
  list().onOpenService(two);
  details().onEdit();
  const change = form();
  change.onSave({} as never);
  change.onCancel();
  details().onEdit();
  saving[1].done(two);
  await settle();
  expect(form()?.webhook).toBe(two);
  form().onSave({} as never);
  await settle();
  expect(details().webhook).toBe(two);
  details().onBack();

  list().onOpenService(one);
  const { onDelete, onBack } = details();
  onDelete();
  onBack();
  list().onOpenService(two);
  deleting[0].done();
  await settle();
  expect(details()?.webhook).toBe(two);

  // On the list already, it is told who deleted it.
  const last = details();
  last.onDelete();
  last.onBack();
  deleting[1].done();
  await settle();
  expect(list()).toMatchObject({ from: "2", gone: "DELETED" });
});

it("keeps what is typed in the first step while that is saved", async () => {
  vi.stubGlobal("sessionStorage", undefined);
  const saved: Bot = { ...bot, name: "Bea" };
  for (const before of [bot, null]) {
    const { ask, done } = waiting<boolean>();
    const goesOn: Array<() => boolean> = [];
    const onStep = vi.fn();
    const props = {
      ...{ ...page, services: [], step: 1, onStep, save: ask },
      bot: before,
      onMake: (_: unknown, asks: () => boolean) => {
        goesOn.push(asks);
        return ask();
      },
    };
    const setup = opened(() => BotSetup(props as never));
    const first = () =>
      partIn(setup(), (type) => (type as { name?: string }).name === "First")!;
    const { key } = first();
    let given = first();
    const drawn = opened(() =>
      (given.type as (props: unknown) => ReactNode)(given.props),
    );
    const look = () => {
      given = first();
      return drawn();
    };
    const fields = () => givenTo(look(), AboutFields);
    const submit = () => {
      const form = partIn(look(), (type) => type === "form")!;
      (form.props as { onSubmit: (e: unknown) => void }).onSubmit(event);
    };
    fields().onChange({ name: "Bea" });
    submit();
    fields().onChange({ purpose: "Counts" });
    look();
    props.bot = saved;
    // It says so before the answer shows.
    expect(goesOn.map((asks) => asks())).toEqual(before ? [] : [false]);
    done(true);
    await settle();
    expect(onStep).not.toHaveBeenCalled();
    expect(fields().about).toMatchObject({ name: "Bea", purpose: "Counts" });
    // With another key it would be a new form, without what was typed.
    expect(first().key).toBe(key);

    submit();
    await settle();
    expect(onStep).toHaveBeenCalledWith(2);
  }
});

it.each([true, false])(
  "leaves the page of an app that somebody else disconnected: %s",
  async (changes) => {
    const add = { name: "add", label: "Add a note", about: "", careful: false };
    const vault: BotApp = {
      ...{ driveId: "v", name: "Team vault", appName: "Knowledge vault" },
      ...{ kind: "VAULT", open: true, topics: null, types: [], known: true },
      ...{ closedIn: [], addedAt: "", addedByName: "Tom" },
      changes: [{ ...add, mode: "ASK" }],
    };
    let apps = [vault];
    const book = new BotAppsBook(
      async () => apps,
      () => false,
    );
    await book.look();
    const props = { ...page, api: {}, book, onChannels: nothing };
    const look = opened(() => BotApps(props as never));
    givenTo(look(), AppList).onOpen({ driveId: "v", changes });
    expect(givenTo(look(), AppList)).toBeUndefined();
    apps = [];
    await book.look(true);
    look();
    expect(givenTo(look(), AppList)?.apps).toEqual([]);
    expect(renderToStaticMarkup(look())).toContain(
      "This app isn&#x27;t connected any more.",
    );
    // Connected again, it doesn't open by itself.
    apps = [vault];
    await book.look(true);
    expect(givenTo(look(), AppList)?.apps).toEqual([vault]);
  },
);

it("asks nothing any more once another start is filled in", () => {
  vi.stubGlobal("sessionStorage", undefined);
  const props = { ...page, services: [], step: 1, bot: null };
  const setup = opened(() => BotSetup(props as never));
  const look = openedIn(setup(), "First");
  const fields = () => givenTo(look(), AboutFields);
  const starts = () => {
    const found: Array<{ chosen: boolean; onChoose: () => void }> = [];
    partIn(look(), (_, props) => {
      if ("onChoose" in props) found.push(props as never);
      return false;
    });
    return found;
  };
  const asks = () =>
    !!partIn(look(), (_, { children }) => children === "Replace it");
  fields().onChange({ purpose: "Counts" });
  starts()[1].onChoose();
  expect(asks()).toBe(true);
  expect(fields().about.purpose).toBe("Counts");
  // Emptied by hand: nothing would be replaced now.
  fields().onChange({ purpose: "" });
  starts()[2].onChoose();
  expect(starts()[2].chosen).toBe(true);
  expect(asks()).toBe(false);
});

it("says nothing about groups before it knows them", () => {
  const entry = { listening: "MENTIONED", since: null, quiet: false };
  const channels = [
    { ...entry, channelId: "general" },
    { ...entry, channelId: "g" },
  ];
  const props = { ...page, api: {}, bot: { ...bot, channels } };
  const look = open(() => BotChannels(props as unknown as BotPageProps));
  now.talks = null;
  expect(look()).toContain("a private group");
  expect(look()).not.toContain("you aren&#x27;t in");
  expect(look()).toContain("It is in every channel that you see.");
  now.talks = [];
  expect(look()).toContain("a private group that you aren&#x27;t in");
  expect(look()).toContain("It is in every channel and group that you see.");
});

it("offers older messages of a private group only to who is in it", () => {
  const since = "2026-12-20T10:00:00.000Z";
  const entry = { channelId: "g", listening: "MENTIONED", since, quiet: false };
  const channels = [entry];
  const props = { ...page, api: {}, bot: { ...bot, channels } };
  const look = open(() => BotChannels(props as unknown as BotPageProps));
  expect(look()).toContain("a private group that you aren&#x27;t in");
  expect(look()).not.toContain("Also older ones");
  now.talks = [
    { id: "g", kind: "GROUP", name: "Trip", participants: [] },
  ] as unknown as Talk[];
  expect(look()).toContain("Also older ones");
});

it("counts all jobs where a bot can have no more of either kind", async () => {
  now.features = { botTriggers: true, webhooks: true, checksIdentity: true };
  const ten = Array.from({ length: 10 }, (_, at) => ({ id: `${at}` }));
  const api = {
    botJobs: async () => ten.map((one) => ({ ...one, state: "ACTIVE" })),
    botTriggers: async () => ten,
    webhooks: async () => [],
  };
  const look = opened(() => BotJobs({ ...page, api } as never));
  look();
  await settle();
  const said = (words: string) =>
    partIn(
      look(),
      (type, { children }) =>
        type === Note && [children].flat().join("").includes(words),
    );
  expect(said("as many as a bot can have")).not.toBeNull();
  expect(said("It has 20 jobs")).not.toBeNull();
});

/** The list, where one of both kinds couldn't be loaded. */
async function halfLoaded(lacks: "ai" | "services") {
  const said: string[] = [];
  const run = (work: () => Promise<void>) =>
    work().then(
      () => true,
      (e: Error) => {
        said.push(e.message);
        return false;
      },
    );
  const not = async () => Promise.reject(new Error("Not now."));
  const service = { id: "o1", name: "Fleet", standing: "PAUSED" };
  const paused = { ...bot, standing: "PAUSED" as const };
  const pauseAllBots = vi.fn(async () => [paused]);
  const settings = async () => ({ webhooks: [service], available: true });
  const api = {
    bots: lacks === "ai" ? not : async () => [bot],
    services: { settings: lacks === "services" ? not : settings },
    pauseAllBots,
  };
  const props = { ...page, api, run, back: null, hasAi: true } as never;
  const look = opened(() => BotSettings(props));
  look();
  await settle();
  const list = () => givenTo(look(), BotList);
  return { list, said, pauseAllBots };
}
it("pauses also the bots that couldn't be loaded", async () => {
  const { list, pauseAllBots } = await halfLoaded("ai");
  expect(list().bots).toEqual([]);
  expect(list().knowsAll).toBe(false);
  list().onPauseAll(true);
  await settle();
  expect(pauseAllBots).toHaveBeenCalledTimes(1);
  expect(list().bots).toMatchObject([{ standing: "PAUSED" }]);
  expect(list().knowsAll).toBe(true);
});
it("says which bots it couldn't pause, as it doesn't know them", async () => {
  const { list, said, pauseAllBots } = await halfLoaded("services");
  list().onPauseAll(true);
  await settle();
  expect(pauseAllBots).toHaveBeenCalledTimes(1);
  expect(said).toEqual([
    "Not paused: Bots that a service answers for. They couldn't be loaded.",
  ]);
  expect(list().knowsAll).toBe(false);
});
