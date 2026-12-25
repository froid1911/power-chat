/**
 * Push notifications on this device: which servers it is subscribed to, kept
 * in the browser's storage, and in step with the browser and the server.
 */

import { formatTime } from "./clock.js";

/** Reactor-browser's push functions; see push-browser.ts. */
export type PushBrowser = {
  support(): "ready" | "install-first" | "denied" | "unsupported";
  /** Asks for permission if it must: call it straight from a click. */
  subscribe(publicKey: string): Promise<{
    endpoint?: string;
    keys?: Record<string, string>;
  }>;
  current(publicKey: string): Promise<{ endpoint?: string } | null>;
  unsubscribe(publicKey: string): Promise<string | null>;
};

export type PushApi = {
  readonly graphqlBase: string;
  pushSettings(serverId: string): Promise<{ publicKey: string }>;
  pushSubscribe(args: {
    serverId: string;
    endpoint: string;
    p256dh: string;
    auth: string;
    drivePath: string;
    hideText: boolean;
  }): Promise<boolean>;
  pushUnsubscribe(endpoint: string, serverId: string): Promise<boolean>;
};

/** A server this device gets notifications of. */
export type PushEntry = {
  publicKey: string;
  /** The wallet they are for. */
  address: string;
  hideText: boolean;
};

type Target = { serverId: string; drivePath: string; address: string };

const STORAGE_KEY = "power-chat:push";

export function createPushDevice(deps: {
  browser: PushBrowser;
  storage: Pick<Storage, "getItem" | "setItem">;
}) {
  const { browser, storage } = deps;
  const keyOf = (api: PushApi, serverId: string) =>
    `${api.graphqlBase}|${serverId}`;

  const read = (): Record<string, PushEntry> => {
    try {
      return JSON.parse(storage.getItem(STORAGE_KEY) ?? "{}") as Record<
        string,
        PushEntry
      >;
    } catch {
      return {};
    }
  };
  const write = (entries: Record<string, PushEntry>) => {
    storage.setItem(STORAGE_KEY, JSON.stringify(entries));
  };
  const change = (key: string, entry: PushEntry | null) => {
    const { [key]: _old, ...entries } = read();
    write(entry ? { ...entries, [key]: entry } : entries);
  };
  const isUsed = (publicKey: string) =>
    Object.values(read()).some((entry) => entry.publicKey === publicKey);

  const turnOn = async (
    api: PushApi,
    options: Target & { publicKey: string; hideText: boolean },
  ): Promise<void> => {
    const { serverId, drivePath, address, publicKey, hideText } = options;
    // Before anything else: the browser may ask only during the click.
    const subscription = await browser.subscribe(publicKey);
    try {
      await api.pushSubscribe({
        serverId,
        endpoint: subscription.endpoint ?? "",
        p256dh: subscription.keys?.p256dh ?? "",
        auth: subscription.keys?.auth ?? "",
        drivePath,
        hideText,
      });
    } catch (error) {
      if (!isUsed(publicKey)) await browser.unsubscribe(publicKey);
      throw error;
    }
    change(keyOf(api, serverId), { publicKey, address, hideText });
  };

  return {
    get(api: PushApi, serverId: string): PushEntry | null {
      return read()[keyOf(api, serverId)] ?? null;
    },

    turnOn,

    /** This browser's address for a server's notifications, if it has one. */
    async endpoint(api: PushApi, serverId: string): Promise<string | null> {
      const entry = read()[keyOf(api, serverId)];
      if (!entry) return null;
      return (await browser.current(entry.publicKey))?.endpoint ?? null;
    },

    /** The same for a conversation: any chat's notifications tell of it. */
    async endpointAt(
      api: Pick<PushApi, "graphqlBase">,
    ): Promise<string | null> {
      const entry = Object.entries(read()).find(([key]) =>
        key.startsWith(`${api.graphqlBase}|`),
      )?.[1];
      if (!entry) return null;
      return (await browser.current(entry.publicKey))?.endpoint ?? null;
    },

    async turnOff(api: PushApi, serverId: string): Promise<void> {
      const key = keyOf(api, serverId);
      const entry = read()[key];
      if (!entry) return;
      const endpoint = (await browser.current(entry.publicKey))?.endpoint;
      change(key, null);
      if (!isUsed(entry.publicKey)) await browser.unsubscribe(entry.publicKey);
      // Offline, the server finds out when its next push is refused.
      if (endpoint) {
        await api.pushUnsubscribe(endpoint, serverId).catch(() => false);
      }
    },

    /**
     * Saves the subscription again, where notifications are on: browsers
     * replace subscriptions, and the server may have dropped one.
     */
    async renew(api: PushApi, target: Target): Promise<void> {
      const entry = read()[keyOf(api, target.serverId)];
      if (!entry || entry.address !== target.address) return;
      if (browser.support() !== "ready") return;
      // A Switchboard whose database was replaced signs with a new key.
      const { publicKey } = await api.pushSettings(target.serverId);
      await turnOn(api, { ...entry, ...target, publicKey });
      if (publicKey !== entry.publicKey && !isUsed(entry.publicKey)) {
        await browser.unsubscribe(entry.publicKey);
      }
    },

    /**
     * Ends the notifications of everyone but this wallet, or of everyone.
     * Ending the subscription in the browser is enough, and works without
     * the token, which is gone after signing out.
     */
    async keepOnly(address: string | null): Promise<void> {
      const entries = Object.entries(read());
      const kept = entries.filter(([, entry]) => entry.address === address);
      if (kept.length === entries.length) return;
      write(Object.fromEntries(kept));
      const ended = new Set(
        entries
          .filter(([, entry]) => entry.address !== address)
          .map(([, entry]) => entry.publicKey),
      );
      for (const publicKey of ended) await browser.unsubscribe(publicKey);
    },
  };
}

/** Which notification tells of a channel: there is one for each. */
export const channelTag = (serverId: string, channelId: string): string =>
  `${serverId}:${channelId}`;

/** The drive's page, from the address of anything open in it. */
export function drivePathOf(pathname: string): string | null {
  return /^(?:\/.*)?\/d\/[^/]+/.exec(pathname)?.[0] ?? null;
}

export function muteLabel(
  until: string,
  is24h: boolean,
  now = new Date(),
): string {
  if (until === "forever") return "Muted until you turn it back on";
  const end = new Date(until);
  const sameDay = end.toDateString() === now.toDateString();
  return `Muted until ${formatTime(end, is24h, sameDay ? {} : { weekday: "short" })}`;
}
