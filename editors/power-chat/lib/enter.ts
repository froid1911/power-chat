import type { KeyboardEvent } from "react";
import { isHandheld } from "./active.js";

/**
 * Whether this key belongs to a keyboard that puts words together, as for
 * Japanese. Safari ends the word before it tells of the key that confirmed it:
 * only the number 229 still says so.
 */
export const isForWord = ({
  nativeEvent,
}: KeyboardEvent<HTMLTextAreaElement>): boolean =>
  nativeEvent.isComposing || nativeEvent.keyCode === 229;

/**
 * Whether this key sends what was written. A phone's keyboard has no
 * Shift+Enter: there, Enter makes a new line, and the button beside the field
 * sends. With a keyboard attached to it, Ctrl or Cmd and Enter does as well.
 */
export const isSendKey = (e: KeyboardEvent<HTMLTextAreaElement>): boolean =>
  e.key === "Enter" &&
  !e.shiftKey &&
  !isForWord(e) &&
  (!isHandheld() || e.ctrlKey || e.metaKey);
