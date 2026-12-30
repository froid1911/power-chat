/** Installing Connect as an app: in one's profile, and once in the chat. */
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  type AppManifest,
  askBrowser,
  canAskBrowser,
  hasManifest,
  installAsk,
  installSteps,
  isPhone,
  keepData,
  neverOffers,
  readManifest,
} from "../lib/install.js";
import { installOffer } from "../lib/install-offer.js";
import { DownloadIcon } from "./icons.js";
import { Bar, OUTLINED } from "./NotificationAsk.js";
import { pushEnvNow, PushSteps } from "./PushProblem.js";
import { GhostButton, PrimaryButton } from "./ui.js";

/** How this page can be installed here; null where it can't, or is the app. */
function useInstall() {
  const { subscribe, get, isInstalled } = installOffer;
  const offer = useSyncExternalStore(subscribe, get, get);
  const installed = useSyncExternalStore(subscribe, isInstalled, isInstalled);
  const [manifest, setManifest] = useState<AppManifest | null>(null);
  const [open, setOpen] = useState(false);
  const env = hasManifest() ? pushEnvNow() : null;
  const steps = env && installSteps(env, navigator.userAgent);
  const can = !!env && !env.installed && (installed || !!offer || !!steps);
  useEffect(() => {
    if (!can) return;
    let alive = true;
    void readManifest().then((read) => alive && setManifest(read));
    return () => {
      alive = false;
    };
  }, [can]);
  if (!can || !manifest) return null;
  const asks = canAskBrowser(offer, manifest);
  return {
    ...{ installed, env, offered: !!offer },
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

/** Among what one sets for this device. */
export function InstallField() {
  const install = useInstall();
  if (!install) return null;
  const { installed, name, steps, button, press } = install;
  return (
    <div className="mb-4">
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
      <div role="status">{steps && <PushSteps advice={steps} />}</div>
    </div>
  );
}

/** Once on a phone, for somebody who came back; see `createInstallAsk`. */
export function InstallAsk() {
  const install = useInstall();
  const [closed, setClosed] = useState(false);
  const shows =
    !!install &&
    !closed &&
    !install.installed &&
    isPhone(navigator.userAgent) &&
    // Where a browser that offers it doesn't, it may be installed already.
    (install.offered || !!install.steps || neverOffers(install.env)) &&
    installAsk.isDue();
  useEffect(() => {
    if (shows) installAsk.shown();
  }, [shows]);
  if (!shows) return null;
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

/** What the open chat does for the app on this device, unseen. */
export function useAppHere(notified: boolean): void {
  useEffect(() => {
    const env = pushEnvNow();
    installAsk.seen();
    // On Android the browser shares its storage with the app.
    if (env.installed) installAsk.answered();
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
}
