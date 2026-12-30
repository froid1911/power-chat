/** Push notifications on this device, for the components. */
import {
  currentPushSubscription,
  keepPushIcon,
  pushSupport,
  subscribeToPush,
  unsubscribeFromPush,
  useLoginStatus,
  useUser,
} from "@powerhousedao/reactor-browser";
import { useEffect, useSyncExternalStore } from "react";
import type { ChatApi } from "./api.js";
import { forgetStills } from "./stills.js";
import { isShown, takeDown } from "./notices.js";
import {
  createPushDevice,
  drivePathOf,
  type PushApi,
  TEST_TAG,
} from "./push.js";
import { createPushAsk } from "./push-ask.js";
import { createPushKeeper } from "./push-keeper.js";
import { pushAttempts } from "./push-attempts.js";
import { testHere } from "./push-test.js";

const storage = {
  getItem: (key: string) => localStorage.getItem(key),
  setItem: (key: string, value: string) => localStorage.setItem(key, value),
};

export const pushDevice = createPushDevice({
  browser: {
    support: pushSupport,
    allows: () =>
      typeof Notification !== "undefined" &&
      Notification.permission === "granted",
    subscribe: pushAttempts.watch(subscribeToPush),
    current: currentPushSubscription,
    unsubscribe: unsubscribeFromPush,
  },
  storage,
});
export const pushKeeper = createPushKeeper(pushDevice);
export const pushAsk = createPushAsk(storage);

/** While Connect starts, nobody is signed in yet: wait before believing it. */
const SIGNED_OUT_AFTER_MS = 5_000;

/**
 * Pauses a wallet's notifications here once it is signed out, and ends them
 * when another signs in.
 */
export function usePushSignOut(): void {
  const user = useUser() as { address?: string } | undefined;
  const address = user?.address?.toLowerCase() ?? null;
  const status = useLoginStatus();
  useEffect(() => {
    if (address) {
      void pushDevice.keepOnly(address).catch(() => {});
      return;
    }
    if (status !== "initial" && status !== "not-authorized") return;
    const timer = setTimeout(() => {
      forgetStills();
      void pushDevice.signedOut().catch(() => {});
    }, SIGNED_OUT_AFTER_MS);
    return () => clearTimeout(timer);
  }, [address, status]);
}

const subscribe = (listener: () => void) => {
  const stop = pushKeeper.subscribe(listener);
  // Back from the browser's settings, or changed in another tab.
  const events = ["focus", "storage"];
  for (const type of events) window.addEventListener(type, listener);
  document.addEventListener("visibilitychange", listener);
  return () => {
    stop();
    for (const type of events) window.removeEventListener(type, listener);
    document.removeEventListener("visibilitychange", listener);
  };
};

/** Whether a server's notifications come here, and what is in the way. */
export function usePushHere(
  api: PushApi | null,
  serverId: string | null,
  address: string | null,
) {
  const target = api && serverId && address ? { serverId, address } : null;
  const here = useSyncExternalStore(subscribe, () =>
    api && target ? pushDevice.here(api, target.serverId) : "off",
  );
  const problem = useSyncExternalStore(subscribe, () =>
    api && target ? pushKeeper.problem(api, target) : null,
  );
  return { here, problem };
}

/** Keeps a server's notifications working here, and their icon fresh. */
export function usePushRenewal(
  api: PushApi | null,
  serverId: string | null,
  address: string | null,
  drive: { id: string; icon: string | null } | null,
  /** The drive's page, where it is open. */
  drivePath: string | null,
): void {
  useEffect(() => {
    if (!api || !serverId || !address) return;
    return pushKeeper.watch(api, { serverId, address, drivePath });
  }, [api, serverId, address, drivePath]);
  useEffect(() => {
    window.addEventListener("online", pushKeeper.wake);
    return () => window.removeEventListener("online", pushKeeper.wake);
  }, []);
  const { here } = usePushHere(api, serverId, address);
  useEffect(() => {
    if (!api || !serverId || !address) return;
    pushKeeper.seen(api, { serverId, address }, here);
  }, [api, serverId, address, here]);
  const driveId = drive?.id;
  const icon = drive?.icon;
  useEffect(() => {
    if (here === "on" && driveId && icon) void keepPushIcon(driveId, icon);
  }, [here, driveId, icon]);
}

/** Sends this device a notification, and looks whether it arrives. */
export const testPushHere = (
  api: ChatApi,
  target: { serverId: string; address: string },
  sent: (service: string) => void,
) =>
  testHere({
    sent,
    clear: () => takeDown(TEST_TAG),
    renew: async () => {
      const drivePath = drivePathOf(window.location.pathname);
      await pushDevice.renew(api, { ...target, drivePath });
      pushKeeper.saved(api, target);
    },
    send: async () => {
      const endpoint = await pushDevice.endpoint(api, target.serverId);
      if (!endpoint) return { result: "UNKNOWN", service: "" };
      return api.pushTest(target.serverId, endpoint);
    },
    isShown: () => isShown(TEST_TAG),
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  });

export { pushSupport };
