/** How sources in other apps are opened from this chat. */
import type { RouterHistory } from "@tanstack/react-router";
import { useEffect, useMemo, useRef } from "react";
import type { ChatApi } from "./api.js";
import { backOf } from "./back.js";
import type { Source } from "./citations.js";
import { bringSource, driveUrlOf, openSource } from "./open-source.js";
import { placeWatch, rememberPlace } from "./return-place.js";
import type { Way } from "./where.js";

export function useDoor(
  history: RouterHistory,
  api: ChatApi,
  way: Way,
  toast: (text: string, good?: boolean) => void,
) {
  /** Counts the clicks: only the last one opens something. */
  const clicks = useRef(0);
  useEffect(
    () => () => {
      clicks.current++;
    },
    [],
  );
  return useMemo(() => {
    const driveUrl = (driveId: string) => driveUrlOf(api.graphqlBase, driveId);
    return {
      driveUrl,
      open: async (source: Source, app: string | null) => {
        const nth = ++clicks.current;
        const from = way.get();
        const name = app ?? "This app";
        const refused = await bringSource(
          source,
          driveUrl(source.driveId),
          name,
          (text) => toast(text, true),
        );
        if (refused?.problem) toast(refused.problem);
        // They may have gone somewhere else meanwhile.
        if (refused || nth !== clicks.current || way.get() !== from) return;
        const place = placeWatch.now();
        backOf(history).clear(() => {
          rememberPlace(history, place);
          openSource(source);
        });
      },
    };
  }, [history, api, way, toast]);
}
