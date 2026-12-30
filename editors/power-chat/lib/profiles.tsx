/**
 * Names and pictures of the signed-in people in a chat, from their Renown
 * profiles. The names are the Power Chat API's, which sees to it that nobody
 * has someone else's; the pictures the browser gets from Renown itself.
 */
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import type { ChatApi, OwnProfile, Profile } from "./api.js";
import type { AiBots, BotBook, KnownBots } from "./bot-book.js";
import type { KnownBot } from "./bot-directory.js";
import { isBot } from "./bot-ids.js";
import { type Details, freshDetails, knownDetails } from "./details.js";
import { type Pictures, picturesAt } from "./pictures.js";
import type { KnownWebhooks, WebhookFaces } from "./webhook-faces.js";
import { type Attempt, isRefusal, keepTrying } from "./retry.js";
import { useRenownBase } from "./use-renown-base.js";
import { isWebhook } from "./webhooks.js";

/** How often an open window looks for changes made at Renown. */
const LOOK_EVERY_MS = 60_000;

type Profiles = {
  people: ReadonlyMap<string, Profile>;
  /** What the person looking was called here before. */
  former: readonly string[];
  /** Null where nobody has a Renown profile. */
  pictures: Pictures | null;
  /** The pictures of webhooks, which aren't people. */
  faces: WebhookFaces | null;
  /** The bots; null outside a chat. */
  bots: BotBook | null;
};

const NOBODY: Profiles = {
  people: new Map(),
  former: [],
  pictures: null,
  faces: null,
  bots: null,
};
const ProfilesContext = createContext<Profiles>(NOBODY);

export function ProfilesProvider({
  api,
  serverId,
  fromRenown,
  myId,
  signedIn,
  onServerChange,
  faces,
  bots,
  children,
}: {
  api: ChatApi;
  serverId: string;
  /** False on an open Switchboard, where an address may be anyone's. */
  fromRenown: boolean;
  myId: string;
  signedIn: boolean;
  /** Calls back when the server's members may have changed. */
  onServerChange: (listener: () => void) => () => void;
  faces: WebhookFaces;
  bots: BotBook;
  children: ReactNode;
}) {
  const [found, setFound] = useState<{
    people: ReadonlyMap<string, Profile>;
    former: string[];
  }>({ people: new Map(), former: [] });
  const renownUrl = useRenownBase();
  const pictures = fromRenown && renownUrl ? picturesAt(renownUrl) : null;
  useEffect(() => {
    if (!fromRenown) return;
    let live = true;
    let soon: ReturnType<typeof setTimeout> | undefined;
    const look = (fresh: boolean) =>
      void api
        .profiles(serverId, fresh)
        .then(({ people, former }) => {
          if (!live) return;
          const next = {
            people: new Map(people.map((p) => [p.userId, p])),
            former,
          };
          // The same again redraws nothing.
          setFound((now) =>
            JSON.stringify([[...now.people.values()], now.former]) ===
            JSON.stringify([people, former])
              ? now
              : next,
          );
        })
        .catch(() => undefined);
    look(signedIn);
    const timer = setInterval(() => {
      if (document.hidden) return;
      look(false);
      pictures?.refresh();
    }, LOOK_EVERY_MS);
    // Back from Renown's page in another tab.
    const seen = () => {
      if (document.hidden) return;
      look(signedIn);
      pictures?.refresh(myId);
    };
    document.addEventListener("visibilitychange", seen);
    const off = onServerChange(() => {
      soon ??= setTimeout(() => {
        soon = undefined;
        look(false);
      }, Math.random() * 1500);
    });
    return () => {
      live = false;
      clearInterval(timer);
      clearTimeout(soon);
      document.removeEventListener("visibilitychange", seen);
      off();
    };
  }, [api, serverId, fromRenown, pictures, myId, signedIn, onServerChange]);
  const value = useMemo(
    (): Profiles => ({ ...found, pictures, faces, bots }),
    [found, pictures, faces, bots],
  );
  return (
    <ProfilesContext.Provider value={value}>
      {children}
    </ProfilesContext.Provider>
  );
}

/** A person's Renown profile here, if they have one. */
export function useProfile(userId: string | undefined): Profile | undefined {
  const { people } = useContext(ProfilesContext);
  return userId === undefined ? undefined : people.get(userId);
}

/** Everyone's pictures; null where nobody has a Renown profile. */
export function usePictures(): Pictures | null {
  return useContext(ProfilesContext).pictures;
}

export function useFormerNames(): readonly string[] {
  return useContext(ProfilesContext).former;
}

/**
 * What to call someone: their name now where it comes from Renown, also on
 * messages from before they changed it.
 */
export function useNames(): (userId: string, name: string) => string {
  const { people } = useContext(ProfilesContext);
  return useCallback(
    (userId, name) => {
      const profile = people.get(userId);
      return profile?.fromRenown ? profile.name : name;
    },
    [people],
  );
}

/**
 * Someone's picture, or a webhook's or bot's, ready to show. Null without one,
 * undefined until that is known and when it can't be loaded.
 */
export function usePicture(
  userId: string | undefined,
): string | null | undefined {
  const { pictures, faces, bots } = useContext(ProfilesContext);
  const address =
    userId && /^0x[\da-f]{40}$/i.test(userId) ? userId.toLowerCase() : null;
  const webhook = userId && isWebhook(userId) ? userId : null;
  const bot = userId && isBot(userId) ? userId : null;
  const [from, id] = webhook ? [faces, webhook] : [pictures, address];
  const watch = useCallback(
    (changed: () => void) =>
      bot
        ? (bots?.subscribe(changed) ?? (() => {}))
        : from && id
          ? from.watch(id, changed)
          : () => {},
    [from, id, bots, bot],
  );
  return useSyncExternalStore(watch, () =>
    bot ? bots?.pictureOf(bot) : from && id ? from.of(id) : null,
  );
}

const NO_BOTS = new Map<string, never>();
const nobody = () => NO_BOTS;
const never = () => () => {};

/** Every bot that is known, whoever answers for it, by the id it writes with. */
export function useBots(): KnownBots {
  const { bots } = useContext(ProfilesContext);
  return useSyncExternalStore<KnownBots>(
    bots?.subscribe ?? never,
    bots?.known ?? nobody,
    nobody,
  );
}

/** One of them; undefined for anyone else, and until it is known. */
export function useBot(id: string): KnownBot | undefined {
  const { bots } = useContext(ProfilesContext);
  const now = () => bots?.known().get(id);
  return useSyncExternalStore(bots?.subscribe ?? never, now, now);
}

/** Those of them that an AI answers for, by member id. */
export function useBotFaces(): AiBots {
  const { bots } = useContext(ProfilesContext);
  return useSyncExternalStore<AiBots>(
    bots?.subscribe ?? never,
    bots?.knownAi ?? nobody,
    nobody,
  );
}

const NO_WEBHOOKS: KnownWebhooks = new Map();
const noWebhook = () => NO_WEBHOOKS;

/** The webhooks that are known, by the id they write with. */
export function useWebhookFaces(): KnownWebhooks {
  const { faces } = useContext(ProfilesContext);
  return useSyncExternalStore(
    faces?.subscribe ?? never,
    faces?.known ?? noWebhook,
    noWebhook,
  );
}

/**
 * What someone says about themselves at Renown: undefined until it answers,
 * null without a profile there. `away` when it can't be asked.
 */
export function useDetails(userId: string): {
  details: Details | null | undefined;
  away: boolean;
} {
  const { pictures } = useContext(ProfilesContext);
  const base = useRenownBase();
  const address =
    pictures && /^0x[\da-f]{40}$/i.test(userId) ? userId.toLowerCase() : null;
  const [found, setFound] = useState<{
    address: string;
    details: Details | null | undefined;
    away: boolean;
  } | null>(null);
  useEffect(() => {
    if (!address || !base) return;
    let live = true;
    void freshDetails(address, base).then(
      (details) => live && setFound({ address, details, away: false }),
      () =>
        live &&
        setFound({ address, details: knownDetails(address, base), away: true }),
    );
    return () => {
      live = false;
    };
  }, [address, base]);
  if (!address || !base) return { details: null, away: false };
  return found?.address === address
    ? found
    : { details: knownDetails(address, base), away: false };
}

/** Someone's page at the Renown that Connect uses. */
export function useRenownPage(handle: string | null | undefined) {
  const base = useRenownBase();
  return base && handle ? `${base}/@${encodeURIComponent(handle)}` : null;
}

/** How long someone new waits for an answer before they are asked for a name. */
const PATIENCE_MS = 2_500;

/**
 * What Renown says about the person signed in, asked for one address or not
 * at all. Undefined until known, null where Renown has no say, and while the
 * server doesn't answer: that is tried again until it does.
 */
export function useOwnProfile(
  api: ChatApi,
  address: string | null,
): OwnProfile | null | undefined {
  const [found, setFound] = useState<{
    address: string;
    own: OwnProfile | null;
  } | null>(null);
  useEffect(() => {
    if (!address) return;
    let live = true;
    const start = Date.now();
    let attempt: Attempt<OwnProfile | null> | undefined;
    /** What was known before holds where `own` says nothing. */
    const set = (own: OwnProfile | null, isAnswer: boolean) => {
      if (!live) return;
      setFound((last) =>
        !isAnswer && last?.address === address ? last : { address, own },
      );
    };
    const ask = () => {
      attempt?.stop();
      attempt = keepTrying(
        () =>
          api.ownProfile().catch((error) => {
            if (isRefusal(error)) return null;
            throw error;
          }),
        () => {
          if (Date.now() - start >= PATIENCE_MS) set(null, false);
        },
      );
      void attempt.done.then((own) => set(own, own?.known !== false));
    };
    ask();
    // Back from setting a name at Renown.
    const seen = () => {
      if (document.hidden) attempt?.stop();
      else ask();
    };
    document.addEventListener("visibilitychange", seen);
    return () => {
      live = false;
      attempt?.stop();
      document.removeEventListener("visibilitychange", seen);
    };
  }, [api, address]);
  return found && found.address === address ? found.own : undefined;
}

/** Where people edit their name and picture. */
export function useRenownEditUrl(): string | null {
  const base = useRenownBase();
  return base && `${base}/profile/edit`;
}
