/**
 * Push notifications on this device: which servers it is subscribed to, kept
 * in the browser's storage, and in step with the browser and the server.
 */

import { formatTime } from "./clock.js";

/** Reactor-browser's push functions; see push-browser.ts. */
export type PushBrowser = {
  support(): "ready" | "install-first" | "denied" | "unsupported";
  /** Whether it shows notifications already, without asking for it. */
  allows(): boolean;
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
  /** False for an address that no longer works: the browser needs a new one. */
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
  /** Where the drive is in this Connect. */
  drivePath?: string;
  /** They signed out, or their sign-in ran out: on again once they are back. */
  signedOut?: true;
};

/**
 * Notifications here: on; off; on, but the browser lets none through; or only
 * from an open page, where the browser's push service can't be had.
 */
export type PushHere = "on" | "off" | "not-allowed" | "open-only";

/** What an open page may show by itself. */
export type OpenOnly = { address: string; hideText: boolean };

export type PushTarget = {
  serverId: string;
  /** Null where the drive isn't open; the one from before is used then. */
  drivePath: string | null;
  address: string;
};

const STORAGE_KEY = "power-chat:push";
/** Chats whose notifications come from an open page only. */
const OPEN_KEY = "power-chat:push-open-only";
/** What was chosen about hiding texts where notifications are off. */
const HIDE_KEY = "power-chat:push-hide";
/** Stands for this browser where it has no address. */
const DEVICE_KEY = "power-chat:device";
/** The longest that a renewal waits for the one before it. */
const TURN_MS = 30_000;

export function createPushDevice(deps: {
  browser: PushBrowser;
  storage: Pick<Storage, "getItem" | "setItem">;
}) {
  const { browser, storage } = deps;
  const keyOf = (api: Pick<PushApi, "graphqlBase">, serverId: string) =>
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
  const keptIn = (storageKey: string) => {
    const readAll = (): Record<string, OpenOnly> => {
      try {
        return JSON.parse(storage.getItem(storageKey) ?? "{}") as Record<
          string,
          OpenOnly
        >;
      } catch {
        return {};
      }
    };
    const changeOne = (key: string, entry: OpenOnly | null) => {
      const { [key]: old, ...others } = readAll();
      if (!entry && !old) return;
      storage.setItem(
        storageKey,
        JSON.stringify(entry ? { ...others, [key]: entry } : others),
      );
    };
    return [readAll, changeOne] as const;
  };
  const [readOpen, changeOpen] = keptIn(OPEN_KEY);
  const [readHiding, changeHiding] = keptIn(HIDE_KEY);
  const kept = (key: string): OpenOnly | undefined =>
    read()[key] ?? readOpen()[key] ?? readHiding()[key];
  const hides = (key: string): boolean => kept(key)?.hideText ?? false;
  const live = () =>
    Object.entries(read()).filter(([, entry]) => !entry.signedOut);
  const isUsed = (publicKey: string) =>
    live().some(([, entry]) => entry.publicKey === publicKey);
  const get = (
    api: Pick<PushApi, "graphqlBase">,
    serverId: string,
  ): PushEntry | null => {
    const entry = read()[keyOf(api, serverId)];
    return entry && !entry.signedOut ? entry : null;
  };

  const turnOn = async (
    api: PushApi,
    options: {
      serverId: string;
      drivePath: string;
      address: string;
      publicKey: string;
      hideText: boolean;
    },
    /** Asked at the end: they may have signed out meanwhile. */
    isWanted = () => true,
  ): Promise<void> => {
    const { serverId, drivePath, address, publicKey } = options;
    const key = keyOf(api, serverId);
    let seen = hides(key);
    let { hideText } = options;
    /** An answer may take long: a newer choice counts. Whether it is another. */
    const heed = (): boolean => {
      const last = hideText;
      const now = kept(key)?.hideText ?? seen;
      if (now !== seen) hideText = seen = now;
      return hideText !== last;
    };
    const save = async () => {
      // Before anything else: the browser may ask only during the click.
      const subscription = await browser.subscribe(publicKey);
      const endpoint = subscription.endpoint ?? "";
      heed();
      const isTaken = await api.pushSubscribe({
        serverId,
        endpoint,
        p256dh: subscription.keys?.p256dh ?? "",
        auth: subscription.keys?.auth ?? "",
        drivePath,
        hideText,
      });
      return isTaken ? null : endpoint;
    };
    try {
      const ended = await save();
      if (ended !== null) {
        // The browser doesn't know that its address has ended. Unless another
        // chat or tab was told so too, and has got it a new one.
        const current = (await browser.current(publicKey))?.endpoint;
        if (current === ended) await browser.unsubscribe(publicKey);
        if ((await save()) !== null)
          throw new Error(
            "Your browser's address for notifications no longer works. Try again later.",
          );
      }
      // Chosen while the server was being told the one before.
      while ((isWanted() || get(api, serverId)) && heed()) await save();
    } catch (error) {
      if (!isUsed(publicKey)) await browser.unsubscribe(publicKey);
      // They want them, and allowed them. What an open page shows needs no
      // push service.
      if (browser.allows() && !read()[key]) {
        heed();
        changeOpen(key, { address, hideText });
      }
      throw error;
    }
    if (!isWanted()) {
      if (!isUsed(publicKey)) await browser.unsubscribe(publicKey);
      return;
    }
    change(key, { publicKey, address, hideText, drivePath });
    changeOpen(key, null);
  };

  /** One after another: all chats here share the browser's one address. */
  let last: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(job: () => Promise<T>): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    // A browser that can't reach its push service may never answer.
    const enough = new Promise((resolve) => {
      timer = setTimeout(resolve, TURN_MS);
    });
    const mine = Promise.race([last, enough])
      .finally(() => clearTimeout(timer))
      .then(job);
    last = mine.catch(() => undefined);
    return mine;
  };

  const renew = async (api: PushApi, target: PushTarget): Promise<void> => {
    const key = keyOf(api, target.serverId);
    const entry = read()[key];
    const drivePath = target.drivePath ?? entry?.drivePath;
    if (!entry || entry.address !== target.address || !drivePath) return;
    if (browser.support() !== "ready" || !browser.allows()) return;
    // Another choice about hiding is taken along, and no reason to stop.
    const now = () => {
      const held = read()[key];
      return held && JSON.stringify({ ...held, hideText: false });
    };
    const before = now();
    // A Switchboard whose database was replaced signs with a new key.
    const { publicKey } = await api.pushSettings(target.serverId);
    const { address } = entry;
    // As it is by now: the answer may have taken long.
    const { hideText } = read()[key] ?? entry;
    await turnOn(
      api,
      { serverId: target.serverId, drivePath, address, publicKey, hideText },
      () => now() === before,
    );
    if (publicKey !== entry.publicKey && !isUsed(entry.publicKey)) {
      await browser.unsubscribe(entry.publicKey);
    }
  };

  return {
    get,

    here(api: Pick<PushApi, "graphqlBase">, serverId: string): PushHere {
      if (!get(api, serverId)) {
        const isOpenOnly = !!readOpen()[keyOf(api, serverId)];
        return isOpenOnly && browser.allows() ? "open-only" : "off";
      }
      return browser.support() === "ready" && browser.allows()
        ? "on"
        : "not-allowed";
    },

    /** Whether notifications here leave out who wrote and what, once on. */
    hidesText: (api: Pick<PushApi, "graphqlBase">, serverId: string): boolean =>
      hides(keyOf(api, serverId)),

    /**
     * Keeps that choice where nothing comes right now, such as while the
     * browser allows none. The server is told with the next renewal.
     */
    hide(
      api: Pick<PushApi, "graphqlBase">,
      serverId: string,
      address: string,
      hideText: boolean,
    ): void {
      const key = keyOf(api, serverId);
      const entry = read()[key];
      if (entry) change(key, { ...entry, hideText });
      else if (readOpen()[key]) changeOpen(key, { address, hideText });
      else changeHiding(key, { address, hideText });
    },

    turnOn,

    /**
     * How an open page may notify someone of a message in a server, or, as
     * any chat's notifications tell of them, in a conversation (null). Null
     * where they are off, or the browser allows none.
     */
    fromPage(
      api: Pick<PushApi, "graphqlBase">,
      serverId: string | null,
      address: string,
    ): { hideText: boolean } | null {
      if (!browser.allows()) return null;
      const isMeant = ([key, entry]: [string, OpenOnly]) =>
        entry.address === address &&
        (serverId === null
          ? key.startsWith(`${api.graphqlBase}|`)
          : key === keyOf(api, serverId));
      const entries = [...live(), ...Object.entries(readOpen())].filter(
        isMeant,
      );
      if (entries.length === 0) return null;
      // Hidden for one chat: hidden in conversations too.
      return { hideText: entries.some(([, entry]) => entry.hideText) };
    },

    /** What this browser goes by where it has no address. */
    name(): string {
      let name = storage.getItem(DEVICE_KEY);
      if (!name) {
        name = `browser:${crypto.randomUUID()}`;
        storage.setItem(DEVICE_KEY, name);
      }
      return name;
    },

    /** This browser's address for a server's notifications, if it has one. */
    async endpoint(api: PushApi, serverId: string): Promise<string | null> {
      const entry = get(api, serverId);
      if (!entry) return null;
      return (await browser.current(entry.publicKey))?.endpoint ?? null;
    },

    /** The same for a conversation: any chat's notifications tell of it. */
    async endpointAt(
      api: Pick<PushApi, "graphqlBase">,
    ): Promise<string | null> {
      const entry = live().find(([key]) =>
        key.startsWith(`${api.graphqlBase}|`),
      )?.[1];
      if (!entry) return null;
      return (await browser.current(entry.publicKey))?.endpoint ?? null;
    },

    async turnOff(api: PushApi, serverId: string): Promise<void> {
      const key = keyOf(api, serverId);
      const entry = read()[key];
      const was = entry ?? readOpen()[key];
      if (was) {
        const { address, hideText } = was;
        changeHiding(key, { address, hideText });
      }
      changeOpen(key, null);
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
     * replace subscriptions, the server may have dropped one, and after a
     * sign-out there is none. It never asks for permission, which takes a
     * click.
     */
    renew: (api: PushApi, target: PushTarget): Promise<void> =>
      inTurn(() => renew(api, target)),

    /** Whether they are on here for anything, or were until a sign-out. */
    isUsed: (): boolean => Object.keys(read()).length > 0,

    /**
     * Nobody is signed in here any more: nothing may come here until they are
     * back. Ending the subscription in the browser is enough, and works
     * without the token, which is gone after signing out.
     */
    async signedOut(): Promise<void> {
      const ended = new Set(live().map(([, entry]) => entry.publicKey));
      if (ended.size === 0) return;
      write(
        Object.fromEntries(
          Object.entries(read()).map(([key, entry]) => [
            key,
            { ...entry, signedOut: true as const },
          ]),
        ),
      );
      for (const publicKey of ended) await browser.unsubscribe(publicKey);
    },

    /** Ends for good what someone else, or null for anyone, had on here. */
    async keepOnly(address: string | null): Promise<void> {
      for (const [key, entry] of Object.entries(readOpen())) {
        if (entry.address !== address) changeOpen(key, null);
      }
      for (const [key, entry] of Object.entries(readHiding())) {
        if (entry.address !== address) changeHiding(key, null);
      }
      const entries = Object.entries(read());
      const kept = entries.filter(([, entry]) => entry.address === address);
      if (kept.length === entries.length) return;
      const ended = new Set(
        live()
          .filter(([, entry]) => entry.address !== address)
          .map(([, entry]) => entry.publicKey),
      );
      write(Object.fromEntries(kept));
      for (const publicKey of ended) await browser.unsubscribe(publicKey);
    },
  };
}
export type PushDevice = ReturnType<typeof createPushDevice>;

/** Which notification tells of a channel: there is one for each. */
export const channelTag = (serverId: string, channelId: string): string =>
  `${serverId}:${channelId}`;

/** What a test notification goes by. */
export const TEST_TAG = "power-chat:test";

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
