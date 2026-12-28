/**
 * Where a phone plays a call: at the ear, or out loud. Browsers offer that in
 * two ways, and this knows which one works on this device, what there is to
 * choose from, and what the phone does by itself. voice.ts does the switching.
 *
 * - Android, in Chrome and its kin: each place is listed as a microphone.
 *   Recording from one brings all of the phone's sound there, for as long as
 *   the microphone is open (Chromium's `CommunicationDeviceSelector.java` and
 *   `audio_manager_android.cc`). Outputs can't be chosen there.
 * - iPhone, where the browser lists its speakers: `setSinkId`, see
 *   `createRelay`. Before that, WebKit played every call out loud.
 */

export type RouteKind =
  | "speaker"
  | "ear"
  | "wired"
  | "usb"
  | "bluetooth"
  | "other"
  | "auto";
export type Route = {
  /** The device's id in the browser; empty for "as the phone chooses". */
  id: string;
  kind: RouteKind;
  name: string;
};
/** What is chosen to move the sound. */
export type RouteWay = "microphone" | "output";
type Device = Pick<MediaDeviceInfo, "deviceId" | "kind" | "label">;

const NAMES = {
  speaker: "Loudspeaker",
  ear: "Ear speaker",
  wired: "Headset with a cable",
  usb: "USB headset",
  bluetooth: "Bluetooth headset",
};
/** Chromium's own names. It doesn't translate them. */
const ANDROID: Record<string, keyof typeof NAMES | undefined> = {
  Speakerphone: "speaker",
  "Headset earpiece": "ear",
  "Wired headset": "wired",
  "USB audio": "usb",
  "Bluetooth headset": "bluetooth",
};
/**
 * An iPhone names them in its own language. Whole names only: a Bluetooth box
 * may well be called "Kitchen Speaker". What isn't known here keeps its name.
 */
const IPHONE = {
  speaker:
    /^(iphone |ipad )?(speaker|lautsprecher|haut-parleur|altavoz|altoparlante|alto-falante|luidspreker|højttaler|głośnik|スピーカー|扬声器)$/i,
  ear: /^(iphone )?(receiver|earpiece|hörer|écouteur|auricular|ricevitore|auscultador|receptor|ontvanger|レシーバー|听筒)$/i,
};

/** How this device lets the sound be moved; null where it can't be. */
export function wayOf(
  { userAgent }: Pick<Navigator, "userAgent">,
  phone: boolean,
  canSetSink: boolean,
): RouteWay | null {
  if (!phone) return null;
  // Firefox on Android has neither. Chromium has `setSinkId`, without effect.
  if (/Android/i.test(userAgent)) {
    return /Chrome\//.test(userAgent) ? "microphone" : null;
  }
  return canSetSink ? "output" : null;
}

/** The places to choose from; none before the browser names its devices. */
export function routesOf(
  way: RouteWay | null,
  devices: readonly Device[],
): Route[] {
  const listed = devices.filter(
    (d) =>
      d.kind === (way === "microphone" ? "audioinput" : "audiooutput") &&
      d.deviceId !== "" &&
      d.deviceId !== "default" &&
      d.label !== "",
  );
  if (way === "microphone") {
    return listed.flatMap(({ deviceId, label }) => {
      const kind = ANDROID[label];
      return kind ? [{ id: deviceId, kind, name: NAMES[kind] }] : [];
    });
  }
  if (way === null) return [];
  const routes = listed.map(({ deviceId, label }): Route => {
    const kind = IPHONE.speaker.test(label)
      ? "speaker"
      : IPHONE.ear.test(label)
        ? "ear"
        : null;
    return kind
      ? { id: deviceId, kind, name: NAMES[kind] }
      : { id: deviceId, kind: "other", name: label };
  });
  const has = (kind: RouteKind) => routes.some((r) => r.kind === kind);
  // With a name nobody knows, it could be a headset or the phone's own: then
  // what the phone does by itself is a choice of its own.
  if (has("speaker") && (has("ear") || !has("other"))) return routes;
  return routes.length > 0
    ? [{ id: "", kind: "auto", name: "Automatic" }, ...routes]
    : [];
}

const isHeadset = ({ kind }: Route) =>
  kind !== "speaker" && kind !== "ear" && kind !== "auto";

/** Where the phone plays a call by itself: a headset first, else out loud. */
export const usualOf = (routes: readonly Route[]): Route | undefined =>
  ["auto", "wired", "usb", "bluetooth", "other", "speaker"]
    .map((kind) => routes.find((r) => r.kind === kind))
    .find((route) => route !== undefined);

/**
 * What stays of a choice once the devices changed: nothing if it is gone, or
 * if a headset came that wasn't there before, which then gets the sound.
 */
export function keptRoute(
  chosen: Route | null,
  before: readonly Route[],
  now: readonly Route[],
): Route | null {
  if (!chosen) return null;
  const came = now.some(
    (r) => isHeadset(r) && !before.some((old) => old.id === r.id),
  );
  return came ? null : (now.find((r) => r.id === chosen.id) ?? null);
}

/** For the voice settings: what the phone offers, to be read out to us. */
export function routeLine(
  way: RouteWay | null,
  devices: readonly Device[],
  failed: string | null,
): string {
  const names = (kind: MediaDeviceKind) =>
    devices
      .filter((d) => d.kind === kind)
      .map((d) => d.label || "(no name yet)")
      .join(", ") || "none";
  const how =
    way === null
      ? "This browser can't switch between them."
      : `Switched by ${way === "microphone" ? "the microphone" : "the sound output"}.`;
  return `Speakers: ${names("audiooutput")}. Microphones: ${names("audioinput")}. ${how}${failed ? ` The last switch failed: ${failed}.` : ""}`;
}

/** How long the browser may take before the sound goes on as before. */
const START_MS = 2000;
const inTime = (work: Promise<unknown>): Promise<unknown> =>
  Promise.race([
    work,
    new Promise((_resolve, reject) =>
      setTimeout(() => reject(new Error("took too long")), START_MS),
    ),
  ]);

/**
 * Plays the others through one element of its own, whose speaker can be chosen
 * on an iPhone. Two reasons not to do that with LiveKit's elements: WebKit
 * ignores the choice for a single WebRTC track (bug 320087, mended in July
 * 2026), and it wants a tap for each element, also for whoever joins later.
 * This one is tapped for once and stays for the visit.
 *
 * Echo: WebKit plays every MediaStream through the unit that also records and
 * takes out the echo, this one included as far as its source tells. No phone
 * was measured. The echo guard hears the others' own tracks and isn't touched.
 * `onBroken` is told when it stops, as in a phone call: nobody hears it then.
 */
function createRelay(onBroken: () => void) {
  let context: AudioContext | null = null;
  let out: MediaStreamAudioDestinationNode | null = null;
  let volume: GainNode | null = null;
  let element: HTMLAudioElement | null = null;
  let resting = true;
  const heard = new Map<
    MediaStreamTrack,
    { node: AudioNode; holder: HTMLAudioElement }
  >();

  const start = async () => {
    // Both at once: a tap counts only until the first wait.
    await inTime(Promise.all([context?.resume(), element?.play()]));
    if (context?.state !== "running") throw new Error("no audio context");
  };
  /** A pause nobody here asked for. */
  const check = () => {
    if (resting || (context?.state === "running" && !element?.paused)) return;
    void start().catch(() => !resting && onBroken());
  };
  const hear = (tracks: Iterable<MediaStreamTrack>) => {
    const now = new Set(tracks);
    for (const [track, { node, holder }] of heard) {
      if (now.has(track)) continue;
      node.disconnect();
      holder.srcObject = null;
      heard.delete(track);
    }
    for (const track of now) {
      if (heard.has(track) || !context || !volume) continue;
      const stream = new MediaStream([track]);
      // Some browsers let a track flow only once an element has it.
      const holder = new Audio();
      holder.muted = true;
      holder.srcObject = stream;
      void holder.play().catch(() => undefined);
      const node = context.createMediaStreamSource(stream);
      node.connect(volume);
      heard.set(track, { node, holder });
    }
  };
  /**
   * On an iPhone the element that started last says where all sound goes, and
   * LiveKit starts a silent one with the microphone, and when the page is
   * looked at again. So this one starts once more.
   */
  const again = () => {
    if (!element || resting || element.muted) return;
    element.muted = true;
    element.muted = false;
  };
  const looked = () => {
    if (!document.hidden) setTimeout(again, 500);
  };
  /** Keeps an iPhone from going back to "playing" while the mic is off. */
  const session = (type: "play-and-record" | "auto") => {
    const { audioSession } = navigator as { audioSession?: { type: string } };
    if (audioSession) audioSession.type = type;
  };

  return {
    /** To be called right in a tap, and before anything is waited for. */
    async to({ id, kind }: Route): Promise<void> {
      if (!context || !element) {
        context = new AudioContext({ latencyHint: "interactive" });
        out = context.createMediaStreamDestination();
        volume = context.createGain();
        volume.connect(out);
        element = new Audio();
        element.srcObject = out.stream;
        element.style.display = "none";
        document.body.append(element);
        context.addEventListener("statechange", check);
        element.addEventListener("pause", check);
        document.addEventListener("visibilitychange", looked);
      }
      resting = false;
      session(kind === "ear" ? "play-and-record" : "auto");
      await Promise.all([start(), inTime(element.setSinkId(id))]);
    },
    hear,
    volume(value: number) {
      if (volume) volume.gain.value = value;
    },
    mute(muted: boolean): void {
      if (element) element.muted = muted;
    },
    again,
    /** Between two calls; it keeps its speaker. */
    rest(): void {
      resting = true;
      hear([]);
      element?.pause();
      void context?.suspend().catch(() => undefined);
      if (context) session("auto");
    },
    async wake({ kind }: Route): Promise<void> {
      resting = false;
      if (kind === "ear") session("play-and-record");
      await start();
    },
    /** The phone's own way again. */
    close(): void {
      resting = true;
      hear([]);
      if (context) session("auto");
      // In a tap this also turns the ear speaker off for other sounds.
      void element?.setSinkId("").catch(() => undefined);
      element?.pause();
      element?.remove();
      document.removeEventListener("visibilitychange", looked);
      void context?.close().catch(() => undefined);
      context = out = volume = element = null;
    },
  };
}
export type Relay = ReturnType<typeof createRelay>;

/** What voice.ts needs of the device. */
export type Speakers = {
  way: RouteWay | null;
  list: () => Promise<Device[]>;
  onChange: (listener: () => void) => void;
  relay: (onBroken: () => void) => Relay;
};

export function speakersHere(phone: boolean): Speakers {
  const media = globalThis.navigator.mediaDevices as MediaDevices | undefined;
  return {
    way: media
      ? wayOf(
          navigator,
          phone,
          typeof HTMLMediaElement !== "undefined" &&
            "setSinkId" in HTMLMediaElement.prototype &&
            typeof AudioContext !== "undefined",
        )
      : null,
    list: async () => (await media?.enumerateDevices()) ?? [],
    onChange: (listener) => media?.addEventListener("devicechange", listener),
    relay: createRelay,
  };
}
