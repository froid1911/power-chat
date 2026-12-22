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
import { useEffect } from "react";
import { createPushDevice, drivePathOf, type PushApi } from "./push.js";

export const pushDevice = createPushDevice({
  browser: {
    support: pushSupport,
    subscribe: subscribeToPush,
    current: currentPushSubscription,
    unsubscribe: unsubscribeFromPush,
  },
  storage: {
    getItem: (key) => localStorage.getItem(key),
    setItem: (key, value) => localStorage.setItem(key, value),
  },
});

/** While Connect starts, nobody is signed in yet: wait before believing it. */
const SIGNED_OUT_AFTER_MS = 5_000;

/** Ends a wallet's notifications here once it signs out, or another signs in. */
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
      void pushDevice.keepOnly(null).catch(() => {});
    }, SIGNED_OUT_AFTER_MS);
    return () => clearTimeout(timer);
  }, [address, status]);
}

/** Keeps this device's subscription and icon fresh when the chat opens. */
export function usePushRenewal(
  api: PushApi,
  serverId: string,
  address: string | null,
  drive: { id: string; icon: string | null } | null,
): void {
  const driveId = drive?.id;
  const icon = drive?.icon;
  useEffect(() => {
    const drivePath = drivePathOf(window.location.pathname);
    if (!address || !drivePath || !pushDevice.get(api, serverId)) return;
    pushDevice.renew(api, { serverId, drivePath, address }).catch(() => {
      // Offline or refused: the next time the chat opens tries again.
    });
    if (driveId && icon) void keepPushIcon(driveId, icon);
  }, [api, serverId, address, driveId, icon]);
}

export { keepPushIcon, pushSupport };
