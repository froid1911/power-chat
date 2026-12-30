/**
 * Asks someone, once on each of their devices, whether and of what they want
 * to be notified; see push-ask.ts. The browser's own question comes only after
 * a click here.
 */
import {
  type ComponentType,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { ChatApi, PushLevel, PushSettings } from "../lib/api.js";
import { drivePathOf, type PushHere } from "../lib/push.js";
import { type Question, questionFor } from "../lib/push-ask.js";
import {
  pushAsk,
  pushDevice,
  pushKeeper,
  pushSupport,
  usePushHere,
} from "../lib/push-browser.js";
import { BellIcon, CloseIcon } from "./icons.js";
import { explainSupport } from "../lib/push-problem.js";
import {
  adviceOn,
  pushEnvNow,
  type PushError,
  pushErrorOf,
  PushSteps,
  PushWaiting,
} from "./PushProblem.js";
import { TestNotification } from "./TestNotification.js";
import { GhostButton, IconButton, PrimaryButton } from "./ui.js";

const heardOf = ({ level }: PushSettings) =>
  level === "ALL" ? "all messages" : "direct messages, mentions and replies";

const textsOf = (
  question: Question,
  settings: PushSettings,
): { title: string; text: string } => {
  switch (question) {
    case "turn-on":
      return {
        title: "Get notified when someone writes?",
        text: settings.chosen
          ? `On this device, also with Power Chat closed. As on your other devices, you hear of ${heardOf(settings)}.`
          : "On this device, also with Power Chat closed. Direct messages are always included.",
      };
    case "install":
      return {
        title: "Get notified when someone writes?",
        text: "An iPhone or iPad can do that once this page is on your Home Screen: tap Share (the square with the arrow), then Add to Home Screen, and open it from there.",
      };
    case "again":
      return {
        title: "Notifications have stopped on this device",
        text: "Your browser no longer allows them. Turn them on again to be asked.",
      };
    case "blocked":
      return {
        title: "Your browser blocks notifications here",
        text: "They are on for this chat, but none can show in this browser until you allow them again.",
      };
    case "what-about":
      return {
        title: "Which messages do you want to hear of?",
        text: "So far it's direct messages, mentions and replies. Other messages in channels come without a notification.",
      };
  }
};

type Visit = {
  /** What was asked; for this visit it stays at that. */
  asked: Question | null;
  closed: boolean;
};
/** Kept until the page is left: the column starts over with each channel. */
const visits = new Map<string, Visit>();

export function NotificationAsk({
  api,
  serverId,
  address,
  alone,
  settings,
  onChange,
  otherwise = null,
}: {
  api: ChatApi;
  serverId: string;
  /** The signed-in wallet. */
  address: string;
  /** Nobody else is in this chat yet. */
  alone: boolean;
  /** What they chose; null until it was asked for. */
  settings: PushSettings | null;
  onChange: (settings: PushSettings) => void;
  /** What may show instead, in a visit in which there is nothing to ask. */
  otherwise?: ReactNode;
}) {
  const { here } = usePushHere(api, serverId, address);
  const key = `${api.graphqlBase}|${serverId}|${address}`;
  const [visit, setVisit] = useState<Visit>(
    () => visits.get(key) ?? { asked: null, closed: false },
  );
  const { asked, closed } = visit;
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [failed, setFailed] = useState<
    | (PushError & {
        /** How things stood then. */
        here: PushHere;
        chosen: boolean;
      })
    | null
  >(null);

  const about = { support: pushSupport(), here, settings };
  const question = questionFor({ ...about, alone });
  // One question in a visit, if it isn't answered yet.
  const isNew =
    question !== null &&
    !asked &&
    !pushAsk.isAnswered(address, serverId, question);
  if (isNew && settings) setVisit({ asked: question, closed: false });
  useEffect(() => {
    if (!isNew || settings) return;
    let alive = true;
    api.pushSettings(serverId).then(
      (known) => alive && onChange(known),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [api, serverId, isNew, settings, onChange]);
  useEffect(() => {
    if (!visit.asked) return;
    if (!visits.has(key)) pushAsk.shown(address, serverId, visit.asked);
    visits.set(key, visit);
  }, [address, serverId, key, visit]);
  // Whatever breaks next is news again.
  useEffect(() => {
    if (here !== "on") return;
    pushAsk.forget(address, serverId, "again");
    pushAsk.forget(address, serverId, "blocked");
  }, [address, serverId, here]);

  if (!asked && !isNew) {
    // Once somebody joins, this one asks first.
    const next = alone && questionFor({ ...about, alone: false });
    const waits = next && !pushAsk.isAnswered(address, serverId, next);
    return waits ? null : otherwise;
  }
  if (!settings || !asked || closed) return null;
  // Settled elsewhere meanwhile, such as in the bell's dialog.
  if (settings.level === "NOTHING" || settings.mutedUntil) return null;
  if (done && here !== "on") return null;
  const isMended =
    here === "on" &&
    (failed?.here !== "on" || (settings.chosen && !failed.chosen));
  const error = isMended ? null : failed;
  // While it turns them on, they may be on before what they tell of is saved.
  const isSaving = busy && asked !== "what-about";
  if (!done && !error && !isSaving && asked !== question) return null;

  const close = () => setVisit({ asked, closed: true });
  /** Whoever wants none on this device wants none of any chat. */
  const decline = () => {
    pushAsk.answered(address, asked === "what-about" ? serverId : null, asked);
    close();
  };
  /** Straight from a click: the browser asks for permission only then. */
  const choose = (level: PushLevel | null) => {
    const drivePath = drivePathOf(window.location.pathname);
    if (!drivePath) return;
    const { publicKey } = settings;
    const hideText = pushDevice.hidesText(api, serverId);
    const target = { serverId, drivePath, address, publicKey, hideText };
    const fail = (error: PushError) =>
      setFailed({
        ...error,
        here: pushDevice.here(api, serverId),
        chosen: settings.chosen,
      });
    // While the browser takes its time they may choose again, under the bell
    // or in another channel.
    const isLast = level && pushAsk.choosing(address, serverId);
    setBusy(true);
    setFailed(null);
    const turnOn = () =>
      pushDevice.turnOn(api, target).then(() => pushKeeper.saved(api, target));
    const turnedOn = here === "on" ? Promise.resolve() : turnOn();
    void turnedOn
      .then(
        () => null,
        (e: Error) => {
          // They may be on, with the server yet to hear what to hide.
          pushKeeper.saveAgain(api, target);
          // An open page still notifies, and goes by the level.
          if (pushDevice.here(api, serverId) === "open-only")
            return pushErrorOf(e);
          throw e;
        },
      )
      .then(async (error) => {
        if (level && isLast?.()) onChange(await api.pushLevel(serverId, level));
        if (error) return fail(error);
        pushAsk.answered(address, serverId, asked);
        setDone(true);
      })
      .catch((e: Error) => fail(pushErrorOf(e)))
      .finally(() => {
        setBusy(false);
        pushKeeper.changed();
      });
  };

  if (done) {
    return (
      <Bar
        title="Notifications are on here"
        text={`You hear of ${heardOf(settings)}. The bell above changes that.`}
        closing="Close"
        onClose={close}
      >
        <TestNotification api={api} serverId={serverId} address={address} />
      </Bar>
    );
  }
  if (error) {
    // Whoever forbade it has answered. Another time it may work.
    const isDenied = pushSupport() === "denied";
    const advice = error.failure && adviceOn(error.failure);
    return (
      <Bar
        title={advice?.title ?? "That didn't work"}
        text={advice?.text ?? error.message}
        closing="Close"
        onClose={isDenied ? decline : close}
      >
        {advice && <PushSteps advice={advice} />}
        {here === "open-only" && (
          <p className="mt-2 text-[13.5px] leading-5">{OPEN_ONLY}</p>
        )}
      </Bar>
    );
  }
  const { title, text } = textsOf(asked, settings);
  return (
    <Bar title={title} text={text} closing="Not now" onClose={decline}>
      {asked === "blocked" && (
        <div className="mb-2.5">
          <PushSteps advice={explainSupport("denied", pushEnvNow())} />
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {asked === "install" || asked === "blocked" ? (
          <GhostButton onClick={decline} className={OUTLINED}>
            Got it
          </GhostButton>
        ) : asked === "again" || settings.chosen ? (
          <PrimaryButton disabled={busy} onClick={() => choose(null)}>
            {asked === "again" ? "Turn on again" : "Turn on"}
          </PrimaryButton>
        ) : (
          <>
            <PrimaryButton disabled={busy} onClick={() => choose("ALL")}>
              All messages
            </PrimaryButton>
            <GhostButton
              disabled={busy}
              onClick={() => choose("MENTIONS")}
              className={OUTLINED}
            >
              Only mentions and replies
            </GhostButton>
          </>
        )}
      </div>
      <PushWaiting className="mt-2.5" />
    </Bar>
  );
}

export const OPEN_ONLY =
  "Until it can, they come only while Power Chat is open in a tab of this browser, also behind others.";

export const OUTLINED = "border border-white/15 text-[var(--pc-text)]!";

/** Under the channel's header, where it covers nothing. */
export function Bar({
  label = "Notifications",
  icon: Icon = BellIcon,
  title,
  text,
  closing,
  onClose,
  children,
}: {
  label?: string;
  icon?: ComponentType<{ size?: number; className?: string }>;
  title: string;
  text: string;
  /** What closing it means. */
  closing: string;
  onClose: () => void;
  children?: ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);
  // Closed by its own button, that would leave the keys with nothing. Not the
  // message box: on a phone that opens the keyboard.
  useLayoutEffect(() => {
    const bar = ref.current;
    return () => {
      if (!bar?.contains(document.activeElement)) return;
      bar.parentElement
        ?.querySelector<HTMLElement>("[data-notifications-bell]")
        ?.focus({ preventScroll: true });
    };
  }, []);
  return (
    <section
      ref={ref}
      aria-label={label}
      className="flex shrink-0 items-start gap-3 border-b border-black/25 bg-[var(--pc-raised)] py-3 pl-4 pr-2"
    >
      <Icon size={20} className="mt-0.5 shrink-0 text-[var(--pc-amber)]" />
      <div className="min-w-0 flex-1">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        <p className="text-[13.5px] leading-5 text-[var(--pc-text-2)]">
          {text}
        </p>
        {children && <div className="mt-2.5">{children}</div>}
      </div>
      <IconButton label={closing} onClick={onClose}>
        <CloseIcon size={18} />
      </IconButton>
    </section>
  );
}
