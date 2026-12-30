/** Who is told that Connect can be installed, and when. */
import { beforeEach, expect, it, vi } from "vitest";
// Before the modules are loaded anew: its hooks and `draw` have to be of one copy.
import "react";
import { draw, nameOf } from "../lib/test-draw.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/test-draw.js")).hooks,
}));
vi.mock("../lib/push-browser.js", async () => {
  const { createPushAsk } = await import("../lib/push-ask.js");
  const storage = {
    getItem: (key: string) => localStorage.getItem(key),
    setItem: (key: string, value: string) => localStorage.setItem(key, value),
  };
  return { pushSupport: () => "ready", pushAsk: createPushAsk(storage) };
});
vi.mock("@powerhousedao/reactor-browser", async (real) => ({
  ...(await real<object>()),
  useRenown: () => null,
  useRenownUrl: () => undefined,
}));

const mobile = "Chrome/159.0.0.0 Mobile Safari/537.36";
const ANDROID = `Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) ${mobile}`;
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1";
const COMPUTER =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";

const settled = () => new Promise((done) => setTimeout(done, 0));
const kept = new Map<string, string>();
const ME = "0xme";
/** What this browser keeps of the questions about notifications. */
const keepPush = (more: object) =>
  kept.set("power-chat:push-asked", JSON.stringify({ address: ME, ...more }));
beforeEach(() => {
  kept.clear();
  keepPush({ visits: { "turn-on": 3 } });
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 30, 9) });
});

/** Somebody opens the chat, in a page that loads anew. */
const open = async (
  userAgent: string,
  {
    standalone = false,
    offered = false,
    /** Where they are as the chat is first drawn, and who. */
    at = {},
    /** The browser has `navigator.install()`, and the manifest an id. */
    installs = false,
    /** The manifest is still on its way. */
    slow = false,
  } = {},
) => {
  vi.resetModules();
  const page = Object.assign(new EventTarget(), {
    matchMedia: () => ({ matches: standalone }),
  });
  const persist = vi.fn(() => Promise.resolve(true));
  const storage = { persist, persisted: () => Promise.resolve(false) };
  vi.stubGlobal("window", page);
  const install = installs ? () => Promise.resolve({}) : undefined;
  vi.stubGlobal("navigator", { userAgent, storage, install });
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  });
  vi.stubGlobal("document", {
    title: "Team · Connect",
    ...{ activeElement: null, body: {} },
    querySelector: () => ({ href: "https://c/manifest.webmanifest" }),
  });
  const manifest = { short_name: "WorkOS", id: installs ? "/" : undefined };
  let answer = () => {};
  const answered = new Promise<void>((done) => (answer = done));
  if (!slow) answer();
  vi.stubGlobal("fetch", () =>
    answered.then(() => ({ json: () => Promise.resolve(manifest) })),
  );
  const { keepInstallOffer } = await import("../lib/install-offer.js");
  keepInstallOffer();
  const prompt = vi.fn(() => Promise.resolve());
  const offer = (outcome: string) =>
    page.dispatchEvent(
      Object.assign(new Event("beforeinstallprompt"), {
        ...{ prompt, userChoice: Promise.resolve({ outcome }) },
      }),
    );
  // Before the chat is there.
  if (offered) offer("accepted");
  const Node = class {
    static DOCUMENT_POSITION_FOLLOWING = 4;
  };
  vi.stubGlobal("Node", Node);
  const { InstallAsk, InstallField, useAppHere } =
    await import("./InstallApp.js");
  // The dialog's buttons around the entry: Close before it, Done after it.
  const close = { ...{ at: 2 }, focus: vi.fn() };
  const done = { ...{ at: 4 }, focus: vi.fn() };
  const entry = {
    closest: () => ({ querySelectorAll: () => [close, done] }),
    compareDocumentPosition: (each: { at: number }) => each.at,
  };
  /** As it first shows, before anything answered. */
  const look = (component: unknown) => {
    const view = draw(component, {}, () => entry);
    const part = (name: string) =>
      view.find((each) => nameOf(each) === name)?.props;
    return {
      ...view,
      bar: () => part("Bar") as { title: string; onClose: () => void },
      button: () =>
        (part("PrimaryButton") ?? part("GhostButton")) as {
          children: string;
          onClick: () => void;
        },
      steps: () =>
        (part("PushSteps")?.advice as { steps: string[] } | undefined)?.steps,
      text: () => JSON.stringify(view.now().map(({ props }) => props.children)),
    };
  };
  const show = async (component: unknown) => {
    const seen = look(component);
    await settled();
    return seen;
  };
  const screen = draw(
    (about: Parameters<typeof useAppHere>[0]) =>
      useAppHere(about) ? <InstallAsk /> : null,
    {
      ...{ serverId: "s1", address: ME, pushHere: "off" },
      ...{ isDrawn: true, inChannel: true, ...at },
    },
  );
  /** Goes somewhere, where the column starts over, and looks for the bar. */
  const goTo = (to: object = {}) =>
    look(screen.change(to).length ? InstallAsk : () => null);
  const bar = goTo();
  await settled();
  return {
    ...{ bar, prompt, persist, page, done, answer, goTo, offer },
    field: () => show(InstallField),
    fieldAtOnce: () => look(InstallField),
  };
};
const nextDay = () => vi.setSystemTime(Date.now() + 24 * 60 * 60_000);

it("tells somebody on a phone once they are back on another day", async () => {
  expect((await open(ANDROID, { offered: true })).bar.bar()).toBeUndefined();
  expect((await open(ANDROID, { offered: true })).bar.bar()).toBeUndefined();
  nextDay();
  const { bar, prompt } = await open(ANDROID, { offered: true });
  expect(bar.bar().title).toBe("Install Connect on your phone");
  bar.button().onClick();
  await settled();
  expect(prompt).toHaveBeenCalledOnce();
  expect(bar.bar()).toBeUndefined();
  nextDay();
  expect((await open(ANDROID, { offered: true })).bar.bar()).toBeUndefined();
});

it("never asks again after Not now", async () => {
  await open(IPHONE);
  nextDay();
  (await open(IPHONE)).bar.bar().onClose();
  nextDay();
  expect((await open(IPHONE)).bar.bar()).toBeUndefined();
});

it("shows the steps on an iPhone, which has no question", async () => {
  await open(IPHONE);
  nextDay();
  const { bar } = await open(IPHONE);
  expect(bar.button().children).toBe("Show how");
  expect(bar.steps()).toBeUndefined();
  bar.button().onClick();
  expect(bar.steps()?.join(" ")).toContain("Add to Home Screen");
});

it("has the bar at once in every channel, with its steps as they were", async () => {
  await open(IPHONE);
  nextDay();
  const { bar, goTo, answer } = await open(IPHONE, { slow: true });
  // Connect's manifest isn't there yet: by the name in the page's title.
  const title = "Install Connect on your phone";
  expect(bar.bar().title).toBe(title);
  answer();
  await settled();
  // It doesn't change under one's eyes.
  expect(bar.bar().title).toBe(title);
  bar.button().onClick();
  bar.now();
  const next = goTo();
  expect(next.bar()).toBeDefined();
  expect(next.steps()).toEqual(bar.steps());
  expect(next.steps()).toBeDefined();
  next.button().onClick();
  next.now();
  expect(goTo().steps()).toBeUndefined();
  next.bar().onClose();
  expect(goTo().bar()).toBeUndefined();
});

it("never drops into a chat that is open: what comes late is for next time", async () => {
  await open(ANDROID);
  nextDay();
  const late = await open(ANDROID);
  late.offer("accepted");
  expect(late.bar.bar()).toBeUndefined();
  expect(late.goTo().bar()).toBeUndefined();
  const { bar } = await open(ANDROID, { offered: true });
  expect(bar.bar()).toBeDefined();
});

it("doesn't come after midnight in a page that stays open", async () => {
  const { goTo } = await open(ANDROID, { offered: true });
  nextDay();
  expect(goTo().bar()).toBeUndefined();
});

it("doesn't come where somebody goes later, nor once they sign in", async () => {
  await open(IPHONE);
  nextDay();
  const talk = await open(IPHONE, { at: { inChannel: false } });
  expect(talk.goTo({ inChannel: true }).bar()).toBeUndefined();
  const guest = await open(IPHONE, { at: { address: null } });
  expect(guest.goTo({ address: ME }).bar()).toBeUndefined();
  const { bar, goTo } = await open(IPHONE);
  expect(bar.bar()).toBeDefined();
  expect(goTo({ serverId: "s2" }).bar()).toBeUndefined();
});

it("waits with it until last time's conversation is there or gone", async () => {
  await open(IPHONE);
  nextDay();
  const { bar, goTo } = await open(IPHONE, { at: { isDrawn: false } });
  expect(bar.bar()).toBeUndefined();
  expect(goTo({ isDrawn: true }).bar()).toBeDefined();
});

it("lets the question about notifications go first, in a page of its own", async () => {
  await open(IPHONE);
  nextDay();
  keepPush({ visits: {} });
  const { bar, goTo } = await open(IPHONE);
  expect(bar.bar()).toBeUndefined();
  // Answered now, the bar still waits for the next time.
  keepPush({ visits: { "turn-on": 3 } });
  expect(goTo().bar()).toBeUndefined();
  expect((await open(IPHONE)).bar.bar()).toBeDefined();
});

it("goes by what the server said last time about notifications", async () => {
  await open(IPHONE);
  nextDay();
  const heardOf = async (pushHere: string, s1?: object) => {
    keepPush({ visits: {}, heard: s1 && { s1 } });
    return !!(await open(IPHONE, { at: { pushHere } })).bar.bar();
  };
  const usual = { level: "MENTIONS", chosen: true, mutedUntil: null };
  // They are on, but nobody knows yet whether there is something to ask.
  expect(await heardOf("on")).toBe(false);
  expect(await heardOf("on", usual)).toBe(true);
  expect(await heardOf("off", { ...usual, mutedUntil: "forever" })).toBe(true);
  const past = new Date(0).toISOString();
  expect(await heardOf("off", { ...usual, mutedUntil: past })).toBe(false);
});

it("shows no bar on a computer, in the app, or where it is installed", async () => {
  await open(COMPUTER, { offered: true });
  nextDay();
  expect((await open(COMPUTER, { offered: true })).bar.bar()).toBeUndefined();
  // Chrome offers nothing where it is installed already.
  expect((await open(ANDROID)).bar.bar()).toBeUndefined();
  const installs = await open(ANDROID, { installs: true });
  expect(installs.bar.bar()).toBeUndefined();
  const app = await open(ANDROID, { standalone: true, offered: true });
  expect(app.bar.bar()).toBeUndefined();
  expect((await app.field()).button()).toBeUndefined();
  // The browser it came from shares its storage.
  nextDay();
  expect((await open(ANDROID, { offered: true })).bar.bar()).toBeUndefined();
});

it("has an entry in the profile, on a computer too", async () => {
  const { field, prompt, page } = await open(COMPUTER, { offered: true });
  const entry = await field();
  expect(entry.button().children).toBe("Install");
  entry.button().onClick();
  await settled();
  expect(prompt).toHaveBeenCalledOnce();
  page.dispatchEvent(new Event("appinstalled"));
  expect(entry.button()).toBeUndefined();
  expect(entry.text()).toContain("WorkOS is installed");
});

it("is in the profile as that opens, however slow the network", async () => {
  const page = await open(COMPUTER, { offered: true, slow: true });
  expect(page.fieldAtOnce().button().children).toBe("Install");
});

it("changes nothing in the open profile when an offer comes late", async () => {
  // Opera's menus aren't known here, so without an offer there is no entry.
  const { fieldAtOnce, offer } = await open(`${COMPUTER} OPR/130.0.0.0`);
  const before = fieldAtOnce();
  offer("accepted");
  expect(before.now()).toEqual([]);
  expect(fieldAtOnce().button().children).toBe("Install");
  const chrome = await open(COMPUTER);
  const entry = chrome.fieldAtOnce();
  chrome.offer("accepted");
  expect(entry.button().children).toBe("Show how");
});

it("goes on with the profile's next button once it is installed", async () => {
  const { fieldAtOnce, page, done } = await open(COMPUTER, { offered: true });
  const entry = fieldAtOnce();
  const box = entry.now()[0].props as { onFocus?: () => void };
  box.onFocus?.();
  // The button is gone, and the focus with it.
  Object.assign(document, { activeElement: document.body });
  page.dispatchEvent(new Event("appinstalled"));
  expect(entry.button()).toBeUndefined();
  expect(done.focus).toHaveBeenCalled();
});

it("shows this browser's steps in the profile where the offer was missed", async () => {
  const { field, page } = await open(COMPUTER);
  const entry = await field();
  expect(entry.button().children).toBe("Show how");
  entry.button().onClick();
  expect(entry.steps()?.join(" ")).toContain("Install page as app");
  // Whoever has followed them doesn't need them any more.
  page.dispatchEvent(new Event("appinstalled"));
  expect(entry.text()).toContain("is installed");
  expect(entry.steps()).toBeUndefined();
});

it("offers it in the profile of who is signed in, and to no guest", async () => {
  await open(COMPUTER);
  const { ProfileDialog, RenownProfileDialog } = await import("./Dialogs.js");
  const nothing = () => undefined;
  const offers = (dialog: unknown, props: object) =>
    draw(dialog, {
      ...{ initialName: "Ann", initialColor: "#fff", onSave: nothing },
      ...{ userId: "0xab", name: "Ann", color: "#fff", names: [] },
      ...{ onClose: nothing, ...props },
    })
      .now()
      .some((each) => nameOf(each) === "InstallField");
  expect(offers(ProfileDialog, { firstRun: false })).toBe(false);
  expect(offers(ProfileDialog, { firstRun: false, signedIn: true })).toBe(true);
  expect(offers(RenownProfileDialog, {})).toBe(true);
});

it("has the data kept in the app and with notifications, not else", async () => {
  expect((await open(ANDROID)).persist).not.toHaveBeenCalled();
  const asked = [{ standalone: true }, { at: { pushHere: "on" } }];
  for (const how of asked)
    expect((await open(ANDROID, how)).persist).toHaveBeenCalledOnce();
});
