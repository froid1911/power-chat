import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useChat, useChatEvents } from "./chat.js";
import { isRefusal } from "./retry.js";
import { visibleChannels, type ServerState } from "./server.js";

type Pictures = {
  byId: Map<string, string>;
  save: (channelId: string, picture: string | null) => Promise<void>;
};

/** A login or a look at who may read can fail for a moment. */
const mayPass = (error: unknown) =>
  ["SIGNED_OUT", "UNAVAILABLE"].includes(
    (error as { code?: string }).code ?? "",
  );

export const ChannelPictures = createContext<Pictures | null>(null);

export function useChannelPictures(state: ServerState): Pictures | null {
  const { api, serverId, me, connected } = useChat();
  const scope = useMemo(() => ({ api, serverId }), [api, serverId]);
  const [loaded, setLoaded] = useState<{
    scope: typeof scope;
    byId: Map<string, string>;
  } | null>(null);
  const visible = useMemo(
    () => new Set(visibleChannels(state, me.id, true).map((c) => c.id)),
    [state, me.id],
  );
  const channelIds = JSON.stringify([...visible]);
  const [revision, refresh] = useState(0);
  const wasConnected = useRef(false);
  useEffect(() => {
    if (!connected) return;
    if (wasConnected.current) refresh((n) => n + 1);
    wasConnected.current = true;
  }, [connected]);
  useChatEvents((event) => {
    if (event.kind === "CHANNEL_PICTURE") refresh((n) => n + 1);
  });
  useEffect(() => {
    let alive = true;
    void scope.api
      .channelPictures(scope.serverId)
      .then((byId) => {
        if (alive) setLoaded(byId ? { scope, byId } : null);
      })
      .catch((error: unknown) => {
        // Whoever is refused keeps none; after any other failure, what was
        // loaded still holds.
        if (alive && isRefusal(error) && !mayPass(error)) setLoaded(null);
      });
    return () => {
      alive = false;
    };
  }, [scope, channelIds, revision]);
  return useMemo<Pictures | null>(() => {
    if (loaded?.scope !== scope) return null;
    return {
      // Stop showing a private picture immediately when access changes.
      byId: new Map([...loaded.byId].filter(([id]) => visible.has(id))),
      save: async (channelId, picture) => {
        await scope.api.setChannelPicture(scope.serverId, channelId, picture);
        setLoaded((previous) => {
          if (previous?.scope !== scope) return previous;
          const byId = new Map(previous.byId);
          if (picture) byId.set(channelId, picture);
          else byId.delete(channelId);
          return { scope, byId };
        });
      },
    };
  }, [loaded, scope, visible]);
}

export function usePictureDraft(channelId?: string) {
  const pictures = useContext(ChannelPictures);
  const current = (channelId && pictures?.byId.get(channelId)) || null;
  const [draft, setDraft] = useState<string | null>();
  const [reading, setReading] = useState(false);
  const picture = draft === undefined ? current : draft;
  return {
    pictures,
    picture,
    reading,
    setReading,
    setDraft,
    changed: !!pictures && picture !== current,
  };
}
