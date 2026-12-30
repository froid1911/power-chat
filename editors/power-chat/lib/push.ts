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

/** A chat turned off here, which its server may not know yet. */
type TurnedOff = {
  address: string;
  endpoint: string;
  /** Tells one time from the next: only the last one settles it. */
  id: string;
};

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
/** Chats turned off here whose server has to be told. */
const OFF_KEY = "power-chat:push-turned-off";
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
  const readOff = (): Record<string, TurnedOff> => {
    try {
      return JSON.parse(storage.getItem(OFF_KEY) ?? "{}") as Record<
        string,
        TurnedOff
      >;
    } catch {
      return {};
    }
  };
  const changeOff = (key: string, off: TurnedOff | null) => {
    const { [key]: old, ...others } = readOff();
    if (!off && !old) return;
    storage.setItem(
      OFF_KEY,
      JSON.stringify(off ? { ...others, [key]: off } : others),
    );
  };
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

  /** Clicks that turn a chat on, while its server is told. */
  const clicks = new Map<string, Promise<unknown>>();
  const tellOff = async (
    api: PushApi,
    target: Pick<PushTarget, "serverId" | "address">,
  ): Promise<void> => {
    const { serverId, address } = target;
    const key = keyOf(api, serverId);
    await clicks.get(key);
    const off = readOff()[key];
    if (off?.address !== address) return;
    try {
      await api.pushUnsubscribe(off.endpoint, serverId);
      if (readOff()[key]?.id === off.id) changeOff(key, null);
    } finally {
      // No click waits for this. So where one turned them on again meanwhile,
      // the server may have got this after that.
      await clicks.get(key);
      if (get(api, serverId)) await renew(api, { ...target, drivePath: null });
    }
  };
  /** Remembered until the server knows: another chat may keep the address alive. */
  const turnedOff = (
    api: PushApi,
    target: Pick<PushTarget, "serverId" | "address">,
    endpoint: string,
  ): Promise<void> => {
    const key = keyOf(api, target.serverId);
    const id = crypto.randomUUID();
    changeOff(key, { address: target.address, endpoint, id });
    return tellOff(api, target);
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
    /** For a renewal, asked at the end: they may have signed out meanwhile. */
    isWanted?: () => boolean,
  ): Promise<void> => {
    const { serverId, drivePath, address, publicKey } = options;
    const key = keyOf(api, serverId);
    let seen = hides(key);
    let { hideText } = options;
    /** An answer may take long: a newer choice counts. */
    const heed = () => {
      const now = kept(key)?.hideText ?? seen;
      if (now !== seen) hideText = seen = now;
    };
    /** What the server was last told about it. */
    let toldHide = hideText;
    /** A click was answered, and holds here from then on. */
    let isAnswered = false;
    const keep = () => {
      change(key, { publicKey, address, hideText, drivePath });
      changeOpen(key, null);
    };
    const save = async () => {
      // Before anything else: the browser may ask only during the click.
      const subscription = await browser.subscribe(publicKey);
      const endpoint = subscription.endpoint ?? "";
      heed();
      toldHide = hideText;
      const told = api.pushSubscribe({
        serverId,
        endpoint,
        p256dh: subscription.keys?.p256dh ?? "",
        auth: subscription.keys?.auth ?? "",
        drivePath,
        hideText,
      });
      if (isWanted) return (await told) ? null : endpoint;
      const answer = told.then((isTaken) => {
        if (!isTaken) return endpoint;
        // Turned off since the first answer: that counts.
        if (isAnswered && !get(api, serverId)) return null;
        isAnswered = true;
        changeOff(key, null);
        heed();
        keep();
        return null;
      });
      clicks.set(
        key,
        answer.catch(() => undefined),
      );
      return answer;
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
      // Chosen while the server was being told the one before, also by a click
      // that it hasn't answered yet.
      for (;;) {
        if (isWanted) await clicks.get(key);
        heed();
        if (hideText === toldHide) break;
        if (!isWanted?.() && !get(api, serverId)) break;
        await save();
      }
    } catch (error) {
      if (!isUsed(publicKey)) await browser.unsubscribe(publicKey);
      // They want them, and allowed them. What an open page shows needs no
      // push service.
      const isStillWanted = isWanted ? isWanted() : !isAnswered;
      if (browser.allows() && !read()[key] && isStillWanted) {
        heed();
        changeOpen(key, { address, hideText });
      }
      throw error;
    }
    if (!isWanted) return;
    if (isWanted()) keep();
    else if (!isUsed(publicKey)) await browser.unsubscribe(publicKey);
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
    if (!entry) return tellOff(api, target);
    const drivePath = target.drivePath ?? entry.drivePath;
    if (entry.address !== target.address || !drivePath) return;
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
    ).finally(async () => {
      // What a click changes is known here only once the server has answered.
      await clicks.get(key);
      const endpoint = (await browser.current(publicKey))?.endpoint;
      // Turned off meanwhile: the server may have got this after that.
      if (endpoint && !read()[key]) await turnedOff(api, target, endpoint);
    });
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

    /** Ends once the server knows, which may take long. */
    async turnOff(
      api: PushApi,
      serverId: string,
      /** They are off here: from now on they can be turned on again. */
      isOffHere?: () => void,
    ): Promise<void> {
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
      const target = { serverId, address: entry.address };
      // It is noted at once that the server has to be told.
      const told = endpoint && turnedOff(api, target, endpoint);
      isOffHere?.();
      // Offline, the next renewal tells the server.
      if (told) await told.catch(() => undefined);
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
