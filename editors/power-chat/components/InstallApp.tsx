/** Installing Connect as an app: in one's profile, and once in the chat. */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  askBrowser,
  canAskBrowser,
  hasManifest,
  installAsk,
  installSteps,
  isPhone,
  keepData,
  manifestNow,
  neverOffers,
  readManifest,
} from "../lib/install.js";
import { installOffer } from "../lib/install-offer.js";
import { useKeepsFocus } from "../lib/keep-focus.js";
import type { PushHere } from "../lib/push.js";
import { questionFor } from "../lib/push-ask.js";
import { pushAsk, pushSupport } from "../lib/push-browser.js";
import { DownloadIcon } from "./icons.js";
import { Bar, OUTLINED } from "./NotificationAsk.js";
import { pushEnvNow, PushSteps } from "./PushProblem.js";
import { GhostButton, PrimaryButton } from "./ui.js";

/** How this page can be installed here; null where it can't, or is the app. */
function wayHere() {
  const env = hasManifest() ? pushEnvNow() : null;
  if (!env || env.installed) return null;
  const steps = installSteps(env, navigator.userAgent);
  const offer = installOffer.get();
  if (!offer && !steps && !installOffer.isInstalled()) return null;
  const manifest = manifestNow();
  return { env, steps, offer, manifest, asks: canAskBrowser(offer, manifest) };
}

function useInstall(startsOpen = false) {
  // As it was when this came on the screen: what is heard later moves nothing.
  const [way] = useState(wayHere);
  const { subscribe, isInstalled } = installOffer;
  const installed = useSyncExternalStore(subscribe, isInstalled, isInstalled);
  const [open, setOpen] = useState(startsOpen);
  if (!way) return null;
  const { asks, manifest, steps } = way;
  return {
    installed,
    name: manifest.name,
    steps: open ? steps : null,
    button: {
      children: asks ? "Install" : "Show how",
      "aria-label": asks ? "Install app" : "Show how to install the app",
      "aria-expanded": asks ? undefined : open,
    },
    /** Tells whether the browser asked, and got an answer. */
    press: async (): Promise<boolean> => {
      if (!asks) {
        setOpen(!open);
        return false;
      }
      const answer = await askBrowser(manifest);
      setOpen(answer === "no-question");
      return answer !== "no-question";
    },
  };
}

/** The dialog's next button after this. */
const nextButton = (field: HTMLElement): HTMLElement | null =>
  [
    ...(field
      .closest("[role=dialog]")
      ?.querySelectorAll<HTMLElement>("button:enabled") ?? []),
  ].find(
    (each) =>
      field.compareDocumentPosition(each) === Node.DOCUMENT_POSITION_FOLLOWING,
  ) ?? null;

/** Among what one sets for this device. */
export function InstallField() {
  const install = useInstall();
  const field = useRef<HTMLDivElement>(null);
  const focus = useKeepsFocus(field, nextButton);
  if (!install) return null;
  const { installed, name, steps, button, press } = install;
  return (
    <div ref={field} {...focus} className="mb-4">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[15px]">Install app</p>
          <p
            role="status"
            className="text-[13px] leading-[1.4] text-[var(--pc-text-2)]"
          >
            {installed
              ? `${name} is installed. Open it from its icon.`
              : `${name} then opens from its own icon, without the browser around it.`}
          </p>
        </div>
        {!installed && (
          <GhostButton
            {...button}
            onClick={() => void press()}
            className={`shrink-0 ${OUTLINED}`}
          />
        )}
      </div>
      <div role="status">
        {!installed && steps && <PushSteps advice={steps} />}
      </div>
    </div>
  );
}

/** Kept until the page is left: the column starts over with each channel. */
let stepsOpen = false;

/** On a phone, for somebody who came back: `useAppHere` says whether. */
export function InstallAsk() {
  const install = useInstall(stepsOpen);
  const [closed, setClosed] = useState(false);
  const opened = !!install?.steps;
  useEffect(() => {
    stepsOpen = opened;
  }, [opened]);
  if (!install || install.installed || closed) return null;
  const { name, steps, button, press } = install;
  const close = () => {
    installAsk.answered();
    setClosed(true);
  };
  return (
    <Bar
      label="Install app"
      icon={DownloadIcon}
      title={`Install ${name} on your phone`}
      text="It then opens at once from its own icon."
      closing={steps ? "Close" : "Not now"}
      onClose={close}
    >
      <PrimaryButton
        {...button}
        onClick={() => void press().then((answered) => answered && close())}
      />
      <div role="status">{steps && <PushSteps advice={steps} />}</div>
    </Bar>
  );
}

/**
 * What the open chat does for the app on this device. Tells whether the bar
 * shows, by what the browser knows as the first chat in this page is drawn.
 */
export function useAppHere(about: {
  serverId: string;
  /** The signed-in wallet; a guest has none. */
  address: string | null;
  pushHere: PushHere;
  /** Not while it waits for last time's conversation. */
  isDrawn: boolean;
  /**
   * Only a channel has a place for the bar, and not one on the way to
   * somewhere else: that may take a while, and the bar would drop in then.
   */
  inChannel: boolean;
}): boolean {
  const { serverId, address, pushHere, isDrawn, inChannel } = about;
  const chat = `${serverId}|${address}`;
  if (isDrawn)
    installAsk.drawn(
      chat,
      () =>
        !!address &&
        inChannel &&
        isOffered() &&
        !asksOfPush(address, serverId, pushHere),
    );
  const notified = pushHere === "on";
  useEffect(() => {
    const env = pushEnvNow();
    // On Android the browser shares its storage with the app.
    if (env.installed) installAsk.answered();
    // For the name, before somebody opens their profile.
    else void readManifest();
    if (env.installed || notified) void keepData(env);
  }, [notified]);
  // Also when it was installed from the browser's own menu.
  useEffect(
    () =>
      installOffer.subscribe(() => {
        if (installOffer.isInstalled()) installAsk.answered();
      }),
    [],
  );
  return installAsk.showsIn(chat);
}

const isOffered = (): boolean => {
  const way = isPhone(navigator.userAgent) ? wayHere() : null;
  // Where a browser that offers it doesn't, it may be installed already.
  return !!way && (!!way.offer || neverOffers(way.env));
};

/** Whether the question about notifications is still open: it goes first. */
const asksOfPush = (
  address: string,
  serverId: string,
  here: PushHere,
): boolean => {
  const settings = pushAsk.heard(address, serverId);
  const about = { support: pushSupport(), here, settings, alone: false };
  const question = questionFor(about);
  return !!question && !pushAsk.isAnswered(address, serverId, question);
};
