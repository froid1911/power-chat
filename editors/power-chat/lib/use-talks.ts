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

/** The calls in them that ring or run; null where there can be none. */
export function useTalkCalls(source: TalkSource | null) {
  const subscribe = useCallback(
    (listener: () => void) =>
      source ? talkStore.watch(source, listener) : () => {},
    [source],
  );
  return useSyncExternalStore(subscribe, () =>
    source ? talkStore.calls(source) : null,
  );
}

/** Whether the server has conversations or messages it can't list yet. */
export function useTalksCatchingUp(source: TalkSource | null): boolean {
  const subscribe = useCallback(
    (listener: () => void) =>
      source ? talkStore.watch(source, listener) : () => {},
    [source],
  );
  return useSyncExternalStore(subscribe, () =>
    source ? talkStore.catchingUp(source) : false,
  );
}

/** Whether the stream of what happens in them is up. */
export function useTalksConnected(source: TalkSource | null): boolean {
  const subscribe = useCallback(
    (listener: () => void) =>
      source ? talkStore.watch(source, listener) : () => {},
    [source],
  );
  return useSyncExternalStore(subscribe, () =>
    source ? talkStore.connected(source) : false,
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
