/** The bell's dialog: notifications on this device, what to hear, and mutes. */
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { ChatApi, PushLevel, PushSettings } from "../lib/api.js";
import { useClock24h } from "../lib/clock.js";
import { plainError } from "../lib/plain-error.js";
import { drivePathOf, muteLabel } from "../lib/push.js";
import {
  pushAsk,
  pushDevice,
  pushKeeper,
  pushSupport,
  usePushHere,
} from "../lib/push-browser.js";
import { SOUNDS, type SoundName } from "../lib/sound.js";
import {
  previewSound,
  soundSettings,
  useSoundSettings,
} from "../lib/use-sound.js";
import { pushAttempts } from "../lib/push-attempts.js";
import { arrivesWhen, pushFailureBehind } from "../lib/push-problem.js";
import { OPEN_ONLY } from "./NotificationAsk.js";
import {
  PushBlocked,
  pushEnvNow,
  type PushError,
  pushErrorOf,
  PushProblem,
} from "./PushProblem.js";
import { TestNotification } from "./TestNotification.js";
import { GhostButton, Modal, PrimaryButton, Switch } from "./ui.js";

const LEVELS: Array<{ level: PushLevel; label: string; hint: string }> = [
  { level: "ALL", label: "All messages", hint: "Every new message" },
  {
    level: "MENTIONS",
    label: "Only mentions",
    hint: "@you, @here and replies to you",
  },
  { level: "NOTHING", label: "Nothing", hint: "No notifications" },
];
const MUTES = [
  { label: "1 hour", minutes: 60 },
  { label: "8 hours", minutes: 480 },
  { label: "Until I turn it back on", minutes: -1 },
];

const INSTALL_FIRST =
  "On iPhone and iPad, add Connect to your Home Screen first: tap Share, then Add to Home Screen, and open it from there.";

export function NotificationSettings({
  api,
  serverId,
  address,
  channel,
  settings,
  hasVoice,
  onChange,
  onClose,
}: {
  api: ChatApi;
  serverId: string;
  /** The signed-in wallet; guests get no notifications. */
  address: string | null;
  channel: { id: string; name: string } | null;
  settings: PushSettings | null;
  /** Whether this Switchboard has a voice server. */
  hasVoice: boolean;
  onChange: (settings: PushSettings) => void;
  onClose: () => void;
}) {
  const { here, problem } = usePushHere(api, serverId, address);
  const saidProblem = useMemo(
    () =>
      problem && plainError({ message: problem }, "renew your notifications"),
    [problem],
  );
  // `problem` can be the same words again: only this tells that a renewal has
  // ended, and what was behind it is known only then.
  useSyncExternalStore(pushAttempts.subscribe, pushAttempts.get);
  const isOn = here === "on";
  const isOpenOnly = here === "open-only";
  const [hideText, setHideText] = useState(() =>
    pushDevice.hidesText(api, serverId),
  );
  /** What was last asked for: trying again asks for that. */
  const wanted = useRef(hideText);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<PushError | null>(null);
  /** What failed is about this device: that is said beside its switches. */
  const [isOfDevice, setIsOfDevice] = useState(false);

  // The dialog may open before the settings are known: ask, so the switch
  // has the key it needs the moment it is clicked.
  useEffect(() => {
    if (!address) return;
    let open = true;
    api.pushSettings(serverId).then(
      (next) => open && onChange(next),
      (e: Error) => open && setError(pushErrorOf(e)),
    );
    return () => {
      open = false;
    };
  }, [api, serverId, address, onChange]);

  const run = (
    job: () => Promise<unknown>,
    failed?: () => void,
    ofDevice = false,
  ) => {
    setBusy(true);
    setError(null);
    setIsOfDevice(ofDevice);
    job()
      .catch((e: Error) => {
        setError(pushErrorOf(e));
        failed?.();
      })
      .finally(() => {
        pushKeeper.changed();
        setBusy(false);
      });
  };
  const turnOn = (hide: boolean) => {
    const drivePath = drivePathOf(window.location.pathname);
    if (!settings || !address || !drivePath) return;
    const { publicKey } = settings;
    const target = { serverId, drivePath, address, publicKey };
    wanted.current = hide;
    run(
      () =>
        pushDevice
          .turnOn(api, { ...target, hideText: hide })
          .then(() => pushKeeper.saved(api, target))
          // Where that failed, what was saved before still holds.
          .finally(() => setHideText(pushDevice.hidesText(api, serverId))),
      () => pushKeeper.saveAgain(api, { serverId, address }),
      true,
    );
  };

  if (!address) {
    return (
      <Modal title="Notifications" onClose={onClose}>
        <p className="text-[15px] leading-6 text-[var(--pc-text-2)]">
          Sign in to Connect to get notifications. They are tied to your wallet,
          so that only you receive them.
        </p>
        <SoundSection hasVoice={hasVoice} />
      </Modal>
    );
  }

  const support = pushSupport();
  // What went wrong just now, or keeps them from arriving though they are on.
  const failure = error
    ? error.failure
    : pushFailureBehind(isOn ? problem : null, pushAttempts.get());
  const said = error && !error.failure && (
    <p role="alert" className="mt-3 text-[14px] text-[var(--pc-danger)]">
      {error.message}
    </p>
  );
  const channelMute = channel
    ? (settings?.mutedChannels.find((c) => c.channelId === channel.id)?.until ??
      null)
    : null;

  return (
    <Modal title="Notifications" onClose={onClose}>
      <section className="mb-5">
        <div className="flex items-center justify-between gap-4">
          <span className="text-[15px] font-medium">On this device</span>
          <Switch
            label="Notifications on this device"
            checked={isOn || isOpenOnly}
            disabled={
              busy || !settings || (!isOn && !isOpenOnly && support !== "ready")
            }
            onChange={(on) => {
              // Whoever decides here isn't asked in the chat.
              pushAsk.answered(address, serverId, "turn-on");
              if (on) turnOn(hideText);
              else
                run(
                  () =>
                    // The switch waits only until they are off here.
                    new Promise<void>((done, failed) => {
                      pushDevice
                        .turnOff(api, serverId, done)
                        // Offline, the server has yet to hear of it.
                        .finally(() =>
                          pushKeeper.saveAgain(api, { serverId, address }),
                        )
                        .then(done, failed);
                    }),
                  undefined,
                  true,
                );
            }}
          />
        </div>
        {support === "ready" || support === "install-first" ? (
          <p className="mt-1 text-[13.5px] leading-5 text-[var(--pc-text-2)]">
            {support !== "ready"
              ? INSTALL_FIRST
              : here === "not-allowed"
                ? "They were on, but your browser no longer allows them. Turn them on again to be asked."
                : isOpenOnly
                  ? `This browser couldn't reach its push service. ${OPEN_ONLY}`
                  : arrivesWhen(pushEnvNow())}
          </p>
        ) : (
          !failure && <PushBlocked support={support} />
        )}
        <PushProblem
          failure={failure}
          busy={busy}
          onRetry={() => turnOn(wanted.current)}
        />
        {isOpenOnly && !failure && (
          <GhostButton
            className="mt-2"
            disabled={busy || !settings}
            onClick={() => turnOn(hideText)}
          >
            Try again
          </GhostButton>
        )}
        {isOn && problem && !failure && (
          <p
            role="alert"
            className="mt-1 text-[13.5px] leading-5 text-[var(--pc-danger)]"
          >
            Nothing arrives here right now. {saidProblem}
          </p>
        )}
        {isOn && address && (
          <div className="mt-2">
            <TestNotification api={api} serverId={serverId} address={address} />
          </div>
        )}
        <div className="mt-3 flex items-center justify-between gap-4">
          <span className="text-[14px] text-[var(--pc-text-2)]">
            Hide who wrote and what
          </span>
          <Switch
            label="Hide who wrote and what"
            checked={hideText}
            disabled={busy || !settings}
            onChange={(hide) => {
              setHideText(hide);
              wanted.current = hide;
              if (!isOn) {
                pushDevice.hide(api, serverId, address, hide);
                pushKeeper.saveAgain(api, { serverId, address });
              }
              if (isOn || isOpenOnly) turnOn(hide);
            }}
          />
        </div>
        {isOfDevice && said}
      </section>
      <SoundSection hasVoice={hasVoice} />

      {settings && (
        <>
          <fieldset
            className="mb-5 border-t border-[var(--pc-line)] pt-4"
            disabled={busy}
          >
            <legend className="float-left mb-2 w-full text-[15px] font-medium">
              Notify me about
            </legend>
            {LEVELS.map(({ level, label, hint }) => (
              <label
                key={level}
                className="clear-both flex cursor-pointer items-baseline gap-2.5 rounded-md px-2 py-1.5 hover:bg-[var(--pc-hover)]"
              >
                <input
                  type="radio"
                  name="pc-push-level"
                  checked={settings.level === level}
                  onChange={() => {
                    pushAsk.choosing(address, serverId);
                    run(async () =>
                      onChange(await api.pushLevel(serverId, level)),
                    );
                  }}
                  className="accent-[var(--pc-amber)]"
                />
                <span className="text-[15px]">{label}</span>
                <span className="text-[13px] text-[var(--pc-text-3)]">
                  {hint}
                </span>
              </label>
            ))}
            <p className="mt-2 text-[13.5px] leading-5 text-[var(--pc-text-2)]">
              Direct messages always notify you, unless you mute the
              conversation. While you use Power Chat, what is new elsewhere in
              it makes a sound and is marked in the list, and nothing pops up.
            </p>
          </fieldset>
          <MuteRow
            what="this server"
            until={settings.mutedUntil}
            busy={busy}
            onMute={(minutes) =>
              run(async () => onChange(await api.mute(serverId, null, minutes)))
            }
          />
          {channel && (
            <MuteRow
              what={`#${channel.name}`}
              until={channelMute}
              busy={busy}
              onMute={(minutes) =>
                run(async () =>
                  onChange(await api.mute(serverId, channel.id, minutes)),
                )
              }
            />
          )}
        </>
      )}
      {!isOfDevice && said}
    </Modal>
  );
}

/** The sound of new messages while the chat is open, on this device. */
function SoundSection({ hasVoice }: { hasVoice: boolean }) {
  const settings = useSoundSettings();
  const { on, name, rooms, calls } = settings;
  return (
    <section className="mb-5 mt-5 border-t border-[var(--pc-line)] pt-4">
      <div className="flex items-center justify-between gap-4">
        <span className="text-[15px] font-medium">Message sound</span>
        <Switch
          label="Sound for new messages"
          checked={on}
          onChange={(next) => {
            soundSettings.set({ ...settings, on: next });
            if (next) previewSound(name);
          }}
        />
      </div>
      <p className="mt-1 text-[13.5px] leading-5 text-[var(--pc-text-2)]">
        Plays while Power Chat is open in a tab. Turned off, or once Power Chat
        is closed, you hear your system's own notification sound.
      </p>
      {on && (
        <div
          role="radiogroup"
          aria-label="Which sound"
          className="mt-3 flex flex-wrap gap-2"
        >
          {(Object.keys(SOUNDS) as SoundName[]).map((sound) => (
            <button
              key={sound}
              type="button"
              role="radio"
              aria-checked={name === sound}
              onClick={() => {
                soundSettings.set({ ...settings, name: sound });
                previewSound(sound);
              }}
              className={`rounded-lg border px-3 py-1.5 text-[14px] ${
                name === sound
                  ? "border-[var(--pc-amber)] text-[var(--pc-text)]"
                  : "border-[var(--pc-line)] text-[var(--pc-text-2)] hover:text-[var(--pc-text)]"
              }`}
            >
              {SOUNDS[sound].label}
            </button>
          ))}
        </div>
      )}
      {hasVoice && (
        <div className="mt-4 flex items-center justify-between gap-4">
          <span>
            <span className="block text-[15px] font-medium">
              Voice room sounds
            </span>
            <span className="text-[13.5px] text-[var(--pc-text-2)]">
              When people join or leave your room, and when you mute
            </span>
          </span>
          <Switch
            label="Voice room sounds"
            checked={rooms}
            onChange={(next) => {
              soundSettings.set({ ...settings, rooms: next });
              if (next) previewSound("join");
            }}
          />
        </div>
      )}
      {hasVoice && (
        <div className="mt-4 flex items-center justify-between gap-4">
          <span>
            <span className="block text-[15px] font-medium">Ringing</span>
            <span className="text-[13.5px] text-[var(--pc-text-2)]">
              When someone calls you, for up to 45 seconds
            </span>
          </span>
          <Switch
            label="Ringing"
            checked={calls}
            onChange={(next) => soundSettings.set({ ...settings, calls: next })}
          />
        </div>
      )}
    </section>
  );
}

function MuteRow({
  what,
  until,
  busy,
  onMute,
}: {
  what: string;
  until: string | null;
  busy: boolean;
  onMute: (minutes: number) => void;
}) {
  const is24h = useClock24h();
  return (
    <section className="border-t border-[var(--pc-line)] py-4 last:pb-0!">
      <h3 className="mb-2 text-[15px] font-medium">Mute {what}</h3>
      {until ? (
        <div className="flex items-center justify-between gap-4">
          <span className="text-[14px] text-[var(--pc-text-2)]">
            {muteLabel(until, is24h)}
          </span>
          <PrimaryButton
            aria-label={`Unmute ${what}`}
            disabled={busy}
            onClick={() => onMute(0)}
          >
            Unmute
          </PrimaryButton>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {MUTES.map(({ label, minutes }) => (
            <GhostButton
              key={minutes}
              aria-label={`Mute ${what}: ${label}`}
              disabled={busy}
              onClick={() => onMute(minutes)}
            >
              {label}
            </GhostButton>
          ))}
        </div>
      )}
    </section>
  );
}
