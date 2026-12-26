import { describe, expect, it } from "vitest";
import {
  keptRoute,
  type Route,
  routeLine,
  routesOf,
  usualOf,
  wayOf,
} from "./sound-route.js";

const AGENTS = {
  iphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1",
  chrome:
    "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36",
  samsung:
    "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36",
  firefox:
    "Mozilla/5.0 (Android 15; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0",
  desktop:
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36",
};
const way = (agent: keyof typeof AGENTS, canSetSink: boolean) =>
  wayOf({ userAgent: AGENTS[agent] }, agent !== "desktop", canSetSink);
const mic = (label: string, deviceId = `id of ${label}`) =>
  ({ kind: "audioinput", label, deviceId }) as const;
const out = (label: string, deviceId = `id of ${label}`) =>
  ({ kind: "audiooutput", label, deviceId }) as const;
const kinds = (routes: Route[]) => routes.map((r) => r.kind);

/** What Chromium's CommunicationDeviceSelector lists. */
const ANDROID = [
  mic("Default", "default"),
  mic("Speakerphone"),
  mic("Headset earpiece"),
  out("Default", "default"),
];
const IPHONE = [
  mic("iPhone Microphone"),
  out("Default - Speaker", "default"),
  out("Speaker"),
  out("Receiver"),
];

describe("the way to move the sound", () => {
  it("is the microphone on Android, and only in Chrome and its kin", () => {
    // Chrome has setSinkId there too. It changes nothing.
    expect(way("chrome", true)).toBe("microphone");
    expect(way("samsung", true)).toBe("microphone");
    expect(way("firefox", false)).toBeNull();
    expect(way("firefox", true)).toBeNull();
  });
  it("is the output on an iPhone that has it, and nothing on an older one", () => {
    expect(way("iphone", true)).toBe("output");
    expect(way("iphone", false)).toBeNull();
  });
  it("is nothing on a computer", () => {
    expect(way("desktop", true)).toBeNull();
    expect(routesOf(null, [...ANDROID, ...IPHONE])).toEqual([]);
  });
});

describe("the places to choose from", () => {
  it("are the ear and out loud on an Android phone, which starts out loud", () => {
    const routes = routesOf("microphone", ANDROID);
    expect(routes).toEqual([
      {
        id: "id of Speakerphone",
        kind: "speaker",
        name: "Loudspeaker",
      },
      { id: "id of Headset earpiece", kind: "ear", name: "Ear speaker" },
    ]);
    expect(usualOf(routes)?.kind).toBe("speaker");
  });
  it("have the headset too, which gets the sound by itself", () => {
    const routes = routesOf("microphone", [
      ...ANDROID,
      mic("Bluetooth headset"),
    ]);
    expect(kinds(routes)).toEqual(["speaker", "ear", "bluetooth"]);
    expect(usualOf(routes)?.kind).toBe("bluetooth");
    // Chrome's own order: a cable before Bluetooth.
    const both = routesOf("microphone", [
      ...ANDROID,
      mic("Bluetooth headset"),
      mic("Wired headset"),
    ]);
    expect(usualOf(both)?.kind).toBe("wired");
  });
  it("are none before the browser may name them, or for names nobody knows", () => {
    expect(routesOf("microphone", [mic("", "")])).toEqual([]);
    expect(routesOf("output", [out("", "x")])).toEqual([]);
    expect(routesOf("microphone", [mic("Fake Audio Input 1")])).toEqual([]);
  });
  it("are the ear and out loud on an iPhone, in its language", () => {
    const routes = routesOf("output", IPHONE);
    expect(kinds(routes)).toEqual(["speaker", "ear"]);
    expect(usualOf(routes)?.kind).toBe("speaker");
    expect(
      kinds(routesOf("output", [out("Lautsprecher"), out("Hörer")])),
    ).toEqual(["speaker", "ear"]);
  });
  it("tell an iPhone's own speaker from one that is called so", () => {
    const routes = routesOf("output", [...IPHONE, out("Kitchen Speaker")]);
    expect(routes.at(-1)).toMatchObject({
      kind: "other",
      name: "Kitchen Speaker",
    });
    expect(usualOf(routes)?.name).toBe("Kitchen Speaker");
  });
  it("keep a name nobody knows, and leave the phone's own way as a choice", () => {
    const routes = routesOf("output", [out("Kaiutin"), out("Kuuloke")]);
    expect(routes.map((r) => r.name)).toEqual([
      "Automatic",
      "Kaiutin",
      "Kuuloke",
    ]);
    expect(usualOf(routes)?.kind).toBe("auto");
  });
});

describe("a choice", () => {
  const plain = routesOf("microphone", ANDROID);
  const withHeadset = routesOf("microphone", [
    ...ANDROID,
    mic("Bluetooth headset"),
  ]);
  const ear = plain[1];
  it("holds while the devices stay", () => {
    expect(keptRoute(ear, plain, plain)).toEqual(ear);
    expect(keptRoute(ear, withHeadset, withHeadset)).toEqual(ear);
    expect(keptRoute(ear, withHeadset, plain)).toEqual(ear);
    expect(keptRoute(null, plain, withHeadset)).toBeNull();
  });
  it("gives way to a headset that is connected, and ends with its place", () => {
    expect(keptRoute(ear, plain, withHeadset)).toBeNull();
    expect(keptRoute(withHeadset[2], withHeadset, plain)).toBeNull();
  });
});

it("says in the settings what the phone offers and how it is switched", () => {
  expect(routeLine("microphone", ANDROID, "NotReadableError: no")).toBe(
    "Speakers: Default. Microphones: Default, Speakerphone, Headset earpiece. Switched by the microphone. The last switch failed: NotReadableError: no.",
  );
  expect(routeLine(null, [mic("", "")], null)).toBe(
    "Speakers: none. Microphones: (no name yet). This browser can't switch between them.",
  );
});
