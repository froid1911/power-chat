/**
 * Names and pictures of the signed-in people in a chat, from their Renown
 * profiles as the Power Chat API gives them. Pictures come from the API too,
 * never from the address someone typed at Renown.
 */
import { useRenown, useRenownUrl } from "@powerhousedao/reactor-browser";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ChatApi, OwnProfile, Profile } from "./api.js";
import { createPictures } from "./pictures.js";

/** How often an open window looks for changes made at Renown. */
const LOOK_EVERY_MS = 60_000;

type Profiles = {
  /** The place the pictures are asked for in: a server or conversation. */
  place: string;
  people: ReadonlyMap<string, Profile>;
  /** What the person looking was called here before. */
  former: readonly string[];
  load:
    | ((place: string, userId: string, version: string) => Promise<Blob>)
    | null;
};

const NOBODY: Profiles = {
  place: "",
  people: new Map(),
  former: [],
  load: null,
};
const ProfilesContext = createContext<Profiles>(NOBODY);

export function ProfilesProvider({
  api,
  serverId,
  picturesPath,
  signedIn,
  onServerChange,
  children,
}: {
  api: ChatApi;
  serverId: string;
  /** Null where nobody has a Renown profile: an open Switchboard. */
  picturesPath: string | null;
  signedIn: boolean;
  /** Calls back when the server's members may have changed. */
  onServerChange: (listener: () => void) => () => void;
  children: ReactNode;
}) {
  const [found, setFound] = useState<{
    people: ReadonlyMap<string, Profile>;
    former: string[];
  }>({ people: new Map(), former: [] });
  useEffect(() => {
    if (!picturesPath) return;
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
      if (!document.hidden) look(false);
    }, LOOK_EVERY_MS);
    // Back from Renown's page in another tab.
    const seen = () => {
      if (!document.hidden) look(signedIn);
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
  }, [api, serverId, picturesPath, signedIn, onServerChange]);
  const value = useMemo(
    (): Profiles => ({
      place: serverId,
      ...found,
      load: picturesPath
        ? (place, userId, version) =>
            api.fetchPicture(picturesPath, place, userId, version)
        : null,
    }),
    [api, serverId, picturesPath, found],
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

const pictures = createPictures((blob) => URL.createObjectURL(blob));

/**
 * The picture of someone here, or, with `elsewhere`, in another conversation.
 * Null without one, until it has loaded, and when it doesn't.
 */
export function usePicture(
  userId: string | undefined,
  elsewhere?: { place: string; version: string | null },
): string | null {
  const { place, people, load } = useContext(ProfilesContext);
  const from = elsewhere?.place ?? place;
  const version = elsewhere
    ? elsewhere.version
    : userId === undefined
      ? null
      : (people.get(userId)?.picture ?? null);
  const key = userId && version ? `${userId}|${version}` : null;
  const [loaded, setLoaded] = useState<{ key: string; url: string } | null>(
    null,
  );
  const loader = useRef(load);
  useLayoutEffect(() => {
    loader.current = load;
  });
  const ready = load !== null;
  useEffect(() => {
    if (!key || !userId || !version || !ready) return;
    let live = true;
    void pictures
      .get(key, () => loader.current!(from, userId, version))
      .then((url) => {
        if (live && url) setLoaded({ key, url });
      });
    return () => {
      live = false;
    };
  }, [key, from, userId, version, ready]);
  if (!key) return null;
  return loaded?.key === key ? loaded.url : pictures.ready(key);
}

/**
 * What Renown says about the person signed in, asked for one address or not
 * at all. Undefined until known, null where Renown has no say.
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
    const ask = () =>
      void api
        .ownProfile()
        .catch(() => null)
        .then((own) => live && setFound({ address, own }));
    ask();
    // Back from setting a name at Renown.
    const seen = () => {
      if (!document.hidden) ask();
    };
    document.addEventListener("visibilitychange", seen);
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", seen);
    };
  }, [api, address]);
  return found && found.address === address ? found.own : undefined;
}

/** Where people edit their name and picture, at the Renown Connect uses. */
export function useRenownEditUrl(): string | null {
  const renown = useRenown();
  const configured = useRenownUrl();
  const base =
    (renown && typeof renown === "object" ? renown.baseUrl : undefined) ??
    configured;
  return base ? `${base.replace(/\/+$/, "")}/profile/edit` : null;
}
