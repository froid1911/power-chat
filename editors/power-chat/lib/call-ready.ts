/**
 * Has what a call needs loaded before there is one. A release takes the files
 * of the version before away from the address this page loads them from: a page
 * that was open during one couldn't call any more, or only without its echo
 * guard, had it waited for the first call.
 *
 * It is 1.26 MB, and 0.21 MB more with the noise suppression, which is on by
 * itself on computers; compressed 0.28 and 0.13, but the registry sends it as
 * it is. So not at the start, and on a phone that saves data not before a
 * conversation is opened, where one may call.
 */
import { useEffect } from "react";
import { voice } from "./voice.js";

/** How long the page has for itself first. */
export const SETTLED_MS = 4_000;
/** A page that is never idle does it all the same after this. */
const AT_LAST_MS = 20_000;

/** "Save data" is on; browsers that don't know it say nothing. */
const savesData = (): boolean =>
  (navigator as { connection?: { saveData?: boolean } }).connection
    ?.saveData === true;

/** Until the returned call, unless it began. */
export function prepareCalls(inConversation: boolean): () => void {
  if (savesData() && !inConversation) return () => undefined;
  let idle: number | undefined;
  const load = () => void voice.prepare();
  const timer = setTimeout(() => {
    // Safari has no word for idle.
    if (typeof requestIdleCallback === "undefined") load();
    else idle = requestIdleCallback(load, { timeout: AT_LAST_MS });
  }, SETTLED_MS);
  return () => {
    clearTimeout(timer);
    if (idle !== undefined) cancelIdleCallback(idle);
  };
}

/** `where`: in the chat, or in a conversation of it; null where nobody calls. */
export function useCallReady(where: "chat" | "conversation" | null): void {
  useEffect(
    () => (where ? prepareCalls(where === "conversation") : undefined),
    [where],
  );
}
