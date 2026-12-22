import { useCallback, useMemo, useSyncExternalStore } from "react";
import type { ChatEvent } from "./api.js";
import { type TalkSource, talkStore } from "./talks.js";

/** The viewer's conversations; pass null where there are none to have. */
export function useTalks(source: TalkSource | null) {
  const subscribe = useCallback(
    (listener: () => void) =>
      source ? talkStore.watch(source, listener) : () => {},
    [source],
  );
  return useSyncExternalStore(subscribe, () =>
    source ? talkStore.get(source) : null,
  );
}

/** The live events of one conversation, from the stream of all of them. */
export function useTalkEvents(source: TalkSource, id: string) {
  return useMemo(
    () =>
      (
        onEvent: (event: ChatEvent) => void,
        onStatus: (connected: boolean) => void,
      ) => {
        const stopEvents = talkStore.onEvent(source, (event) => {
          if (event.serverId === id) onEvent(event);
        });
        const tell = () => onStatus(talkStore.connected(source));
        const stopStatus = talkStore.watch(source, tell);
        tell();
        return () => {
          stopEvents();
          stopStatus();
        };
      },
    [source, id],
  );
}
