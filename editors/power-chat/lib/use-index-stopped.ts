/**
 * What a chat says while messages are stored and not listed yet: that they
 * come in a moment, or, once the server finds that they don't, that somebody
 * has to look into it.
 */
import { useEffect, useState } from "react";
import { useChat } from "./chat.js";

/** It takes a quarter of an hour to find out, so nobody misses much. */
const ASK_EVERY_MS = 30_000;

export const MAY_BE_MISSING =
  "Some new messages may not show up right now. Nothing is lost. Ask whoever looks after your workspace.";

/** For what stands on the page only while the server is catching up. */
export function useIndexStopped(): boolean {
  const { api } = useChat();
  const [hasStopped, setHasStopped] = useState(false);
  useEffect(() => {
    let isGone = false;
    const ask = () =>
      api.indexStopped().then(
        (now) => {
          if (!isGone) setHasStopped(now);
        },
        // An older server can't tell. After any other failure it stays as it is.
        () => undefined,
      );
    void ask();
    const timer = setInterval(() => void ask(), ASK_EVERY_MS);
    return () => {
      isGone = true;
      clearInterval(timer);
    };
  }, [api]);
  return hasStopped;
}
