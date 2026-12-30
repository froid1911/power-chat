/** What the chat knows about installing Connect, without a browser. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  type AppManifest,
  createInstallAsk,
  installSteps,
  isPhone,
} from "./install.js";
import { type EnvHints, pushEnvOf } from "./push-problem.js";

const webkit = "AppleWebKit/605.1.15 (KHTML, like Gecko)";
const blink = "AppleWebKit/537.36 (KHTML, like Gecko)";
const android = `Mozilla/5.0 (Linux; Android 10; K) ${blink} Chrome/159.0.0.0`;
const iphone = `Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) ${webkit}`;
const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)";
const windows = "Mozilla/5.0 (Windows NT 10.0; Win64; x64)";
const UA = {
  chromeAndroid: `${android} Mobile Safari/537.36`,
  chromeTablet: `${android} Safari/537.36`,
  edgeAndroid: `${android} Mobile Safari/537.36 EdgA/159.0.0.0`,
  webView: `Mozilla/5.0 (Linux; Android 15; Pixel 9; wv) ${blink} Version/4.0 Chrome/159.0.0.0 Mobile Safari/537.36`,
  samsung: `Mozilla/5.0 (Linux; Android 10; K) ${blink} SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36`,
  firefoxAndroid:
    "Mozilla/5.0 (Android 15; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0",
  safariIphone: `${iphone} Version/26.1 Mobile/15E148 Safari/604.1`,
  chromeIphone: `${iphone} CriOS/159.0.0.0 Mobile/15E148 Safari/604.1`,
  inAppIphone: `${iphone} Mobile/15E148`,
  chromeWindows: `${windows} ${blink} Chrome/159.0.0.0 Safari/537.36`,
  edgeWindows: `${windows} ${blink} Chrome/159.0.0.0 Safari/537.36 Edg/159.0.0.0`,
  firefoxWindows: `${windows.replace(")", "; rv:146.0)")} Gecko/20100101 Firefox/146.0`,
  safariMac: `${mac} ${webkit} Version/26.1 Safari/605.1.15`,
  oldSafariMac: `${mac} ${webkit} Version/16.6 Safari/605.1.15`,
};
const stepsIn = (userAgent: string, hints: EnvHints = {}) =>
  installSteps(pushEnvOf(userAgent, hints), userAgent)?.steps.join(" ") ?? null;

it("says where each browser keeps it, in that browser's words", () => {
  expect(stepsIn(UA.safariIphone)).toContain("Add to Home Screen");
  expect(stepsIn(UA.chromeIphone)).toContain("Share");
  // An iPad calls itself a Mac.
  expect(stepsIn(UA.safariMac, { touchPoints: 5 })).toContain("Share");
  expect(stepsIn(UA.chromeAndroid)).toContain("Install app");
  expect(stepsIn(UA.edgeAndroid)).toContain("Add to phone");
  expect(stepsIn(UA.samsung)).toContain("Add page to");
  expect(stepsIn(UA.firefoxAndroid)).toContain("Add app to Home screen");
  expect(stepsIn(UA.chromeWindows)).toContain("Install page as app");
  expect(stepsIn(UA.edgeWindows)).toContain("Install this site as an app");
  expect(stepsIn(UA.safariMac)).toContain("Add to Dock");
});

it("says nothing where it can't be installed", () => {
  const { firefoxWindows, oldSafariMac, webView, inAppIphone } = UA;
  for (const each of [firefoxWindows, oldSafariMac, webView, inAppIphone])
    expect(stepsIn(each)).toBeNull();
});

it("tells phones from tablets and computers", () => {
  const { chromeAndroid, samsung, firefoxAndroid, safariIphone } = UA;
  for (const each of [chromeAndroid, samsung, firefoxAndroid, safariIphone])
    expect(isPhone(each)).toBe(true);
  for (const each of [UA.chromeTablet, UA.safariMac, UA.chromeWindows])
    expect(isPhone(each)).toBe(false);
});

const device = () => {
  const kept = new Map<string, string>();
  const storage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  };
  /** Opens the chat on that day; tells whether the bar shows. */
  return (day: string, mayShow = true) => {
    const ask = createInstallAsk(
      () => storage,
      () => day,
    );
    ask.drawn("chat", () => mayShow);
    return { ...ask, shows: () => ask.showsIn("chat") };
  };
};

it("goes away by itself after three visits, and not during one", () => {
  const visit = device();
  expect(visit("Monday").shows()).toBe(false);
  // A visit in which it couldn't show doesn't count.
  expect(visit("Tuesday", false).shows()).toBe(false);
  for (const day of ["Tuesday", "Wednesday", "Thursday"]) {
    const ask = visit(day);
    // It starts over with each channel.
    ask.drawn("chat", () => true);
    expect(ask.shows()).toBe(true);
  }
  expect(visit("Friday").shows()).toBe(false);
});

it("goes when it was answered, also in another tab", () => {
  const visit = device();
  visit("Monday");
  const [one, other] = [visit("Tuesday"), visit("Tuesday")];
  one.answered();
  expect([one.shows(), other.shows()]).toEqual([false, false]);
  expect(visit("Friday").shows()).toBe(false);
});

const page = new EventTarget();
const offer = (outcome: string) =>
  Object.assign(new Event("beforeinstallprompt", { cancelable: true }), {
    prompt: vi.fn(() => Promise.resolve()),
    userChoice: Promise.resolve({ outcome }),
  });
/** A page that was loaded anew, with what its browser can do. */
const load = async (browser: object = {}) => {
  vi.resetModules();
  vi.stubGlobal("window", page);
  vi.stubGlobal("navigator", browser);
  const { installOffer, keepInstallOffer } = await import("./install-offer.js");
  keepInstallOffer();
  return { installOffer, ...(await import("./install.js")) };
};
const app = (hasId: boolean): AppManifest => ({ name: "WorkOS", hasId });
beforeEach(() => {
  vi.stubGlobal("document", {
    title: "(3) Team · WorkOS",
    querySelector: () => ({ href: "https://c/manifest.webmanifest" }),
  });
});
afterEach(() => vi.unstubAllGlobals());

it("opens the browser's question with the offer that came early", async () => {
  const { askBrowser, canAskBrowser, installOffer } = await load();
  expect(await askBrowser(app(false))).toBe("no-question");
  const early = offer("dismissed");
  page.dispatchEvent(early);
  // The browser's own small bar still shows.
  expect(early.defaultPrevented).toBe(false);
  expect(canAskBrowser(installOffer.get(), app(false))).toBe(true);
  expect(await askBrowser(app(false))).toBe("dismissed");
  // An offer opens it only once, and a new one comes after a "no".
  expect(await askBrowser(app(false))).toBe("no-question");
  expect(early.prompt).toHaveBeenCalledOnce();
  page.dispatchEvent(offer("accepted"));
  expect(await askBrowser(app(false))).toBe("accepted");
  page.dispatchEvent(new Event("appinstalled"));
  expect([installOffer.get(), installOffer.isInstalled()]).toEqual([
    null,
    true,
  ]);
});

it("uses navigator.install() only where the manifest has an id", async () => {
  const install = vi.fn(() => Promise.resolve({}));
  const { askBrowser, canAskBrowser } = await load({ install });
  expect(canAskBrowser(null, app(false))).toBe(false);
  expect(await askBrowser(app(false))).toBe("no-question");
  expect(install).not.toHaveBeenCalled();
  expect(canAskBrowser(null, app(true))).toBe(true);
  expect(await askBrowser(app(true))).toBe("accepted");
  const refuse = (name: string) =>
    install.mockRejectedValueOnce(Object.assign(new Error(), { name }));
  refuse("AbortError");
  expect(await askBrowser(app(true))).toBe("dismissed");
  refuse("DataError");
  expect(await askBrowser(app(true))).toBe("no-question");
});

it("calls the app what Connect calls it", async () => {
  const answer = vi.fn();
  const read = async () => {
    const { readManifest } = await load();
    vi.stubGlobal("fetch", answer);
    return readManifest;
  };
  answer.mockResolvedValueOnce(Response.json({ name: "A", short_name: "B" }));
  expect(await (await read())()).toEqual({ name: "B", hasId: false });
  const again = await read();
  answer.mockRejectedValueOnce(new Error("offline"));
  expect(await again()).toEqual({ name: "WorkOS", hasId: false });
  answer.mockResolvedValueOnce(Response.json({ name: "A", id: "/" }));
  expect(await again()).toEqual({ name: "A", hasId: true });
  // Read once, it stays.
  expect(await again()).toEqual({ name: "A", hasId: true });
  expect(answer).toHaveBeenCalledTimes(3);
});

it("has the browser keep the data, and never makes Firefox ask", async () => {
  const persist = vi.fn(() => Promise.resolve(true));
  const persisted = vi.fn(() => Promise.resolve(false));
  const browser = { storage: { persist, persisted } };
  const keepOn = async (userAgent: string) => {
    const { keepData } = await load(browser);
    await keepData(pushEnvOf(userAgent));
    await keepData(pushEnvOf(userAgent));
  };
  await keepOn(UA.firefoxAndroid);
  await keepOn(UA.firefoxWindows);
  expect(persist).not.toHaveBeenCalled();
  await keepOn(UA.chromeAndroid);
  expect(persist).toHaveBeenCalledOnce();
  await keepOn(UA.safariIphone);
  expect(persist).toHaveBeenCalledTimes(2);
  persisted.mockResolvedValue(true);
  await keepOn(UA.chromeAndroid);
  expect(persist).toHaveBeenCalledTimes(2);
});
