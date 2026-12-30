import {
  type CSSProperties,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  audioCapture,
  available,
  type Device,
  isAway,
} from "../lib/call-devices.js";
import { meter, testRecording, testSound } from "../lib/call-test.js";
import { useAudioSettings } from "../lib/audio-settings.js";
import { useSoundSettings, soundSettings } from "../lib/use-sound.js";
import {
  addPicture,
  backgroundsWork,
  listPictures,
  removePicture,
  whyNotAdded,
  type Background,
  type BackgroundPicture,
} from "../lib/background.js";
import { LayoutChoice } from "./CallLayout.js";
import { Heading, Note } from "./settings-parts.js";
import {
  MicIcon,
  SpeakerIcon,
  VideoIcon,
  ImageIcon,
  LayoutIcon,
  SettingsIcon,
} from "./icons.js";
import { echoLine } from "../lib/echo-report.js";
import { useVoiceOptions, voiceOptions } from "../lib/voice-options.js";
import { useVoice, voice, micMessage, type MicReport } from "../lib/voice.js";
import {
  Field,
  inputClass,
  Modal,
  PrimaryButton,
  GhostButton,
  Switch,
} from "./ui.js";

const said = (value: boolean | string | undefined) =>
  value === undefined ? "unknown" : value === true ? "on" : value || "off";

/** How often the guard's measure is read while it is on show. */
const ECHO_MS = 1000;

function Report({
  mic,
  phone,
  guard,
}: {
  mic: MicReport;
  phone: boolean;
  /** The echo guard is switched on; null while nothing is sent through it. */
  guard: boolean | null;
}) {
  const [echo, setEcho] = useState(() => voice.echo());
  useEffect(() => {
    if (!mic.guard) return undefined;
    const read = () => setEcho(voice.echo());
    read();
    const reading = setInterval(read, ECHO_MS);
    return () => clearInterval(reading);
  }, [mic.guard]);
  return (
    <>
      Echo cancellation: {said(mic.echoCancellation)}. Browser's noise
      suppression: {said(mic.noiseSuppression)}. Volume control:{" "}
      {said(mic.autoGainControl)}.{" "}
      {guard === null ? null : phone ? (
        <span data-echo-report className="text-[var(--pc-text-2)]">
          {echoLine(mic.guard ? echo : null, { on: mic.guard, wanted: guard })}
        </span>
      ) : (
        `Background noise: ${mic.denoise ? "suppressed" : "not suppressed"}.`
      )}
    </>
  );
}

/** Which speakers a phone lets the app choose from, should that not work. */
function Speakers() {
  const { routes, route, phase } = useVoice();
  const [line, setLine] = useState("");
  useEffect(() => {
    void voice.routeReport().then(setLine);
  }, [routes, route, phase]);
  return (
    <p
      data-route-report
      className="mt-3 text-[13px] leading-5 text-[var(--pc-text-3)]"
    >
      {line}
    </p>
  );
}

const { phone, set } = voiceOptions;

function Toggle({
  label,
  on,
  change,
}: {
  label: string;
  on: boolean;
  change: (on: boolean) => void;
}) {
  return (
    <div className="my-3 flex min-h-8 items-center justify-between gap-4 text-sm">
      <span>{label}</span>
      <Switch label={label} checked={on} onChange={change} />
    </div>
  );
}

function DeviceList({
  kind,
  devices,
}: {
  kind: MediaDeviceKind;
  devices: Device[];
}) {
  const [key, label] = (
    {
      audioinput: ["microphone", "Microphone"],
      audiooutput: ["speaker", "Speaker"],
      videoinput: ["camera", "Camera"],
    } as const
  )[kind];
  const id = useVoiceOptions()[key];
  const selected = available(devices, kind, id);
  return (
    <>
      <Field label={label}>
        <select
          className={inputClass}
          value={selected}
          onChange={(e) => set({ [key]: e.target.value })}
        >
          <option value="">Default</option>
          {devices
            .filter(
              (d) => d.kind === kind && d.deviceId && d.deviceId !== "default",
            )
            .map((d, i) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label || `${label} ${i + 1}`}
              </option>
            ))}
        </select>
      </Field>
      {isAway(devices, kind, id) && (
        <Note>
          Using Default until your {key} comes back.{" "}
          <button
            type="button"
            className="underline"
            onClick={() => set({ [key]: "" })}
          >
            Keep Default
          </button>
        </Note>
      )}
    </>
  );
}

type Devices = { devices: Device[]; refresh: () => void };

function Microphone({ devices, refresh }: Devices) {
  const options = useVoiceOptions();
  const { guard, echo, gain, noise, volume } = options;
  const { mic, phase, route, micHeld, micProblem } = useVoice();
  const { muted, deafened } = useAudioSettings();
  const [asked, ask] = useState(0);
  const [level, showLevel] = useState(0);
  const [stream, ready] = useState<MediaStream>();
  const [problem, warn] = useState("");
  const [step, show] = useState("");
  const [busy, testing] = useState(false);
  const cancel = useRef<() => void>(undefined);
  const android = voice.routeWay === "microphone";
  const id = android
    ? micHeld
      ? (route?.id ?? "")
      : ""
    : available(devices, "audioinput", options.microphone);
  const named = devices.some((d) => d.kind === "audioinput" && d.label);
  const checking = phase === "connected" && !muted && !deafened;
  // Once the browser allows it, the level moves as soon as one looks.
  const active = (asked > 0 || named) && !checking;
  const live = checking && !!mic;
  useEffect(
    () => () => {
      cancel.current?.();
      // One that failed has ended already, and would leave its words here.
      show("");
    },
    [id, echo, gain, noise],
  );
  // What went wrong since says more than an earlier test.
  useEffect(() => {
    if (problem || micProblem) show("");
  }, [problem, micProblem]);
  useEffect(() => {
    if (checking) ask(0);
  }, [checking]);
  const open = useCallback(
    () =>
      navigator.mediaDevices.getUserMedia({
        audio: audioCapture(voiceOptions.get(), phone, id),
      }),
    [id],
  );
  useEffect(() => {
    if (!active) return;
    if (!navigator.mediaDevices) {
      warn("This browser cannot open the microphone.");
      return;
    }
    let closed = false;
    let stop: (() => void) | undefined;
    let local: MediaStream | undefined;
    warn("");
    void open()
      .then((next) => {
        if (closed) {
          next.getTracks().forEach((t) => t.stop());
          return;
        }
        local = next;
        ready(next);
        refresh();
        stop = meter(next, showLevel);
      })
      .catch((error) => {
        if (!closed) warn(micMessage(error));
      });
    return () => {
      closed = true;
      cancel.current?.();
      stop?.();
      local?.getTracks().forEach((t) => t.stop());
      ready(undefined);
      showLevel(0);
    };
  }, [active, asked, open, echo, gain, noise, refresh]);

  const actual = stream?.getAudioTracks()[0].getSettings();
  return (
    <>
      {!android && <DeviceList kind="audioinput" devices={devices} />}
      {android && <Note>Choose your microphone under Speaker.</Note>}
      <div className="mb-3 flex items-center gap-3">
        <div
          role="meter"
          aria-label="Microphone level"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={live ? undefined : Math.round(level * 100)}
          data-call-level={live || undefined}
          // In a call the level of what is sent is drawn; see call-meter.ts.
          style={live ? {} : ({ "--level": level } as CSSProperties)}
          className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-[var(--pc-rail)]"
        >
          <div
            className="h-full origin-left rounded-full bg-[var(--pc-teal)]"
            style={{ transform: "scaleX(var(--level, 0))" }}
          />
        </div>
        {stream || live || busy ? (
          <PrimaryButton
            onClick={() => {
              if (busy) cancel.current?.();
              else
                cancel.current = testRecording(
                  stream ?? open,
                  voice.testOutput(),
                  volume,
                  voice.testMic,
                  (message, running) => {
                    show(message);
                    testing(running);
                  },
                );
            }}
          >
            {busy ? "Stop" : "Test"}
          </PrimaryButton>
        ) : (
          <PrimaryButton
            disabled={checking || (active && !problem)}
            onClick={() => ask((n) => n + 1)}
          >
            {named ? "Try again" : "Allow the microphone"}
          </PrimaryButton>
        )}
      </div>
      <div role="status">
        <Note>
          {step ||
            problem ||
            micProblem ||
            "Test records 4 seconds and plays them back. Nobody else hears it."}
        </Note>
      </div>
      <Toggle
        label="Suppress background noise"
        on={noise}
        change={(on) => set(phone ? { noise: on } : { denoise: on })}
      />
      <Toggle
        label="Echo cancellation"
        on={echo}
        change={(echo) => set({ echo })}
      />
      <Toggle
        label="Adjust the volume automatically"
        on={gain}
        change={(gain) => set({ gain })}
      />
      {phone && (
        <>
          <Toggle
            label="Echo guard"
            on={guard}
            change={(guard) => set({ guard })}
          />
          <Note>
            Turns your microphone down while others speak, so they don't hear
            themselves. Speak up to be heard over them.
          </Note>
        </>
      )}
      <p
        data-mic-report
        className="mt-4 border-t border-[var(--pc-line)] pt-3 text-[13px] leading-5 text-[var(--pc-text-3)]"
      >
        {mic ? (
          <Report mic={mic} phone={phone} guard={guard} />
        ) : actual ? (
          <Report
            mic={{
              guard: false,
              denoise: false,
              echoCancellation: actual.echoCancellation,
              noiseSuppression: actual.noiseSuppression,
              autoGainControl: actual.autoGainControl,
            }}
            phone={phone}
            guard={null}
          />
        ) : phase === "connected" ? (
          "Unmute to see what your microphone goes through."
        ) : (
          "Join a voice room and unmute to see what your microphone goes through."
        )}
      </p>
    </>
  );
}

function Speaker({ devices }: Devices) {
  const { volume } = useVoiceOptions();
  const { route, routes, routeProblem } = useVoice();
  const [problem, warn] = useState("");
  return (
    <>
      {!phone &&
        typeof HTMLMediaElement !== "undefined" &&
        "setSinkId" in HTMLMediaElement.prototype && (
          <DeviceList kind="audiooutput" devices={devices} />
        )}
      {phone &&
        (routes.length ? (
          <Field label="Play the call on">
            <select
              className={inputClass}
              value={route?.id ?? ""}
              onChange={(e) => {
                const next = routes.find((r) => r.id === e.target.value);
                if (next) void voice.setRoute(next);
              }}
            >
              {routes.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </Field>
        ) : (
          <Note>
            Where available, speaker choices appear in a call after microphone
            access.
          </Note>
        ))}
      <Field label={`Volume · ${Math.round(volume * 100)}%`}>
        <input
          type="range"
          min="0"
          max="100"
          value={Math.round(volume * 100)}
          className="w-full accent-[var(--pc-amber)]"
          onChange={(e) => set({ volume: e.target.valueAsNumber / 100 })}
        />
      </Field>
      <PrimaryButton
        onClick={() => {
          warn("");
          void testSound(voice.testOutput(), volume).catch(() =>
            warn("Couldn't play the test sound."),
          );
        }}
      >
        Play a test sound
      </PrimaryButton>
      <p role="status">{problem || routeProblem}</p>
      {phone && <Speakers />}
    </>
  );
}

function Preview({ refresh }: Pick<Devices, "refresh">) {
  const { videos, backCamera, videoProblem } = useVoice();
  const feed = videos.find((v) => v.mine && v.kind === "camera");
  const { mirror, camera, quality, background } = useVoiceOptions();
  const ref = useRef<HTMLVideoElement>(null);
  const [back, face] = useState(false);
  const [problem, warn] = useState("");
  useEffect(() => {
    const element = ref.current!;
    warn("");
    if (feed) return feed.show(element);
    if (videoProblem === voice.backgroundProblem) return;
    return voice.preview(element, (rear, error) => {
      face(rear);
      warn(error ?? "");
      refresh();
    });
  }, [feed, camera, quality, background, refresh, videoProblem]);
  return (
    // Stays in view while one looks through the pictures below it.
    <div className="sticky top-0 z-10 bg-[var(--pc-chat)] pb-1">
      <video
        ref={ref}
        aria-label="Your camera"
        muted
        autoPlay
        playsInline
        className="mx-auto mb-2 aspect-video max-h-[34dvh] rounded-xl bg-[var(--pc-rail)] object-contain"
        style={{
          transform:
            mirror && !(feed ? backCamera : back) ? "scaleX(-1)" : undefined,
        }}
      />
      <div role="status">
        <Note>
          {problem ||
            videoProblem ||
            (feed
              ? "Your camera is on in the call."
              : "Only you can see this preview.")}
        </Note>
      </div>
    </div>
  );
}

function Camera({ devices }: Devices) {
  const { mirror, quality } = useVoiceOptions();
  return (
    <>
      <DeviceList kind="videoinput" devices={devices} />
      <Toggle
        label="Mirror my own picture"
        on={mirror}
        change={(mirror) => set({ mirror })}
      />
      <Field label="What I send">
        <select
          className={inputClass}
          value={quality}
          onChange={(e) => set({ quality: e.target.value as typeof quality })}
        >
          <option value="auto">Automatic (up to 720p)</option>
          <option value="1080">Full HD 1080p</option>
          <option value="720">HD 720p</option>
          <option value="480">Standard 480p</option>
          <option value="240">Saves data 240p</option>
        </select>
      </Field>
    </>
  );
}

function Backgrounds() {
  const { background } = useVoiceOptions();
  const [pictures, list] = useState<BackgroundPicture[]>([]);
  const [problem, warn] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const works = backgroundsWork();
  useEffect(() => {
    if (works)
      void listPictures()
        .then(list)
        .catch(() => warn("Couldn't load pictures."));
  }, [works]);
  if (!works)
    return (
      <Note>
        This browser can't change your background.{" "}
        {background !== "none" && (
          <button
            type="button"
            className="underline"
            onClick={() => set({ background: "none" })}
          >
            Use None
          </button>
        )}
      </Note>
    );
  const tile = (key: Background, name: string, thumb?: string) => (
    <button
      type="button"
      key={key}
      aria-pressed={background === key}
      onClick={() => {
        warn("");
        set({ background: key });
      }}
      className={`min-h-16 w-full overflow-hidden rounded-lg border-2 bg-[var(--pc-raised)] text-sm ${background === key ? "border-[var(--pc-amber)]" : "border-transparent"}`}
    >
      {thumb ? (
        <img
          alt={name}
          src={thumb}
          className="aspect-video w-full object-cover"
        />
      ) : (
        name
      )}
    </button>
  );
  return (
    <>
      <div className="mb-3 grid grid-cols-3 gap-2 sm:grid-cols-4!">
        {tile("none", "None")}
        {tile("blur-light", "Slightly blurred")}
        {tile("blur-strong", "Blurred")}
        {pictures.map((p) => (
          <div key={p.id}>
            {tile(`picture:${p.id}`, p.name, p.thumb)}
            {p.own && (
              <button
                type="button"
                className="text-sm underline"
                aria-label={`Remove ${p.name}`}
                onClick={() => {
                  if (background === `picture:${p.id}`) {
                    warn(
                      "Choose a different background before removing this one.",
                    );
                    return;
                  }
                  void removePicture(p.id)
                    .then(() => {
                      warn("");
                      list((items) => items.filter((item) => item.id !== p.id));
                    })
                    .catch(() => warn("Couldn't remove the picture."));
                }}
              >
                Remove
              </button>
            )}
          </div>
        ))}
      </div>
      <input
        hidden
        ref={input}
        type="file"
        accept="image/*"
        aria-label="Add a picture"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          warn("");
          if (file)
            void addPicture(file)
              .then((p) => {
                list((items) => [...items, p]);
                set({ background: `picture:${p.id}` });
              })
              .catch((error) => warn(whyNotAdded(error)));
        }}
      />
      <PrimaryButton onClick={() => input.current?.click()}>
        Add a picture
      </PrimaryButton>
      <p role="status">{problem}</p>
    </>
  );
}

function General({ talk }: { talk: boolean }) {
  const { joinMic, joinCamera, space, smooth, receive } = useVoiceOptions();
  const sounds = useSoundSettings();
  const { phase } = useVoice();
  const [line, show] = useState("");
  useEffect(() => {
    let closed = false;
    let pending = false;
    const read = (first = false) => {
      if (pending) return;
      pending = true;
      void voice
        .connection(first)
        .then((value) => {
          if (!closed) show(value);
        })
        .finally(() => {
          pending = false;
        });
    };
    read(true);
    const timer = phase === "connected" ? setInterval(read, 2000) : undefined;
    return () => {
      closed = true;
      clearInterval(timer);
    };
  }, [phase]);
  return (
    <>
      {talk && (
        <>
          <Heading>When I join a voice channel</Heading>
          <Toggle
            label="Microphone on"
            on={joinMic}
            change={(joinMic) => set({ joinMic })}
          />
          <Toggle
            label="Camera on"
            on={joinCamera}
            change={(joinCamera) => set({ joinCamera })}
          />
        </>
      )}
      <Field label="What I receive">
        <select
          className={inputClass}
          value={receive}
          onChange={(e) => set({ receive: e.target.value as typeof receive })}
        >
          <option value="auto">Automatic</option>
          <option value="small">Saves data (small pictures)</option>
          <option value="sound">Sound only</option>
        </select>
      </Field>
      {talk && (
        <>
          <Field label="Sharing my screen">
            <select
              className={inputClass}
              value={smooth ? "motion" : "text"}
              onChange={(e) => set({ smooth: e.target.value === "motion" })}
            >
              <option value="text">Sharp text (15 pictures a second)</option>
              <option value="motion">
                Smooth motion (30 pictures a second)
              </option>
            </select>
          </Field>
          <Toggle
            label="Hold Space to talk while muted"
            on={space}
            change={(space) => set({ space })}
          />
        </>
      )}
      <Toggle
        label="Sounds when people come and go or you mute"
        on={sounds.rooms}
        change={(rooms) => soundSettings.set({ ...sounds, rooms })}
      />
      <Heading>Connection</Heading>
      <Note>{line}</Note>
    </>
  );
}

const pages = [
  ["Microphone", MicIcon],
  ["Speaker", SpeakerIcon],
  ["Camera", VideoIcon],
  ["Background", ImageIcon],
  ["Layout", LayoutIcon],
  ["General", SettingsIcon],
] as const;
type Page = (typeof pages)[number][0];
/** For whoever only listens, too. */
const forAll: readonly Page[] = ["Speaker", "Layout", "General"];

export function VoiceSettings({
  onClose,
  onLayout,
  mayTalk = true,
}: {
  onClose: () => void;
  /** A layout was chosen. */
  onLayout?: () => void;
  mayTalk?: boolean;
}) {
  const { canTalk, phase } = useVoice();
  const talk = mayTalk && canTalk && phase !== "connecting";
  const tabs = pages.filter(([name]) => talk || forAll.includes(name));
  const [wanted, choose] = useState<Page>(tabs[0][0]);
  const page = tabs.some(([name]) => name === wanted) ? wanted : "Speaker";
  const [devices, list] = useState<Device[]>([]);
  const refresh = useCallback(() => {
    void navigator.mediaDevices
      ?.enumerateDevices()
      .then(list)
      .catch(() => list([]));
    void voice.refreshDevices();
  }, []);
  useEffect(() => {
    refresh();
    navigator.mediaDevices?.addEventListener("devicechange", refresh);
    return () =>
      navigator.mediaDevices?.removeEventListener("devicechange", refresh);
  }, [refresh]);
  const props = { devices, refresh };
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const dialog = panel.current?.closest<HTMLElement>('[role="dialog"]');
    if (!dialog) return;
    const wrap = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const controls = dialog.querySelectorAll<HTMLElement>(
        'button:enabled:not([tabindex="-1"]),select:enabled,input:enabled:not([hidden])',
      );
      const first = controls[0],
        last = controls[controls.length - 1];
      if (document.activeElement === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    };
    dialog.addEventListener("keydown", wrap);
    return () => dialog.removeEventListener("keydown", wrap);
  }, []);
  useEffect(() => {
    if (panel.current) panel.current.scrollTop = 0;
  }, [page]);
  return (
    <Modal title="Call settings" width={820} fixed onClose={onClose}>
      <div className="flex h-[min(560px,65dvh)] gap-6 max-md:flex-col! max-md:gap-3!">
        <div
          role="tablist"
          aria-label="Call settings"
          className="flex w-36 shrink-0 flex-col gap-1 max-md:w-full! max-md:flex-row!"
        >
          {tabs.map(([name, Icon], index) => (
            <button
              type="button"
              key={name}
              role="tab"
              aria-label={name}
              title={name}
              tabIndex={name === page ? 0 : -1}
              aria-selected={name === page}
              onClick={() => choose(name)}
              onKeyDown={(e) => {
                const by = {
                  ArrowLeft: -1,
                  ArrowRight: 1,
                  ArrowDown: 1,
                  ArrowUp: -1,
                }[e.key];
                if (!by) return;
                e.preventDefault();
                const i = (index + by + tabs.length) % tabs.length;
                choose(tabs[i][0]);
                e.currentTarget.parentElement
                  ?.querySelectorAll("button")
                  [i].focus();
              }}
              className={`flex min-h-11 min-w-0 items-center gap-2 rounded-md px-2 text-sm font-medium max-md:flex-1! max-md:justify-center! ${page === name ? "bg-[var(--pc-raised)] text-[var(--pc-text)]" : "text-[var(--pc-text-2)] hover:bg-[var(--pc-hover)]"}`}
            >
              <Icon size={18} />
              <span className="max-md:hidden!">{name}</span>
            </button>
          ))}
        </div>
        <div
          role="tabpanel"
          aria-label={page}
          className="pc-scroll min-h-0 min-w-0 flex-1 overflow-y-auto px-1 text-sm [overflow-wrap:anywhere]"
          ref={panel}
        >
          <div className="mb-3 md:hidden!">
            <Heading>{page}</Heading>
          </div>
          {page === "Microphone" && <Microphone {...props} />}
          {page === "Speaker" && <Speaker {...props} />}
          {(page === "Camera" || page === "Background") && (
            <Preview refresh={refresh} />
          )}
          {page === "Camera" && <Camera {...props} />}
          {page === "Background" && <Backgrounds />}
          {page === "Layout" && <LayoutChoice onChoose={onLayout} />}
          {page === "General" && <General talk={talk} />}
        </div>
      </div>
    </Modal>
  );
}
