import type { KeyboardEvent } from "react";
import { isHandheld } from "./active.js";

/**
 * Whether this key sends what was written. A phone's keyboard has no
 * Shift+Enter: there, Enter makes a new line, and the button beside the field
 * sends. With a keyboard attached to it, Ctrl or Cmd and Enter does as well.
 */
export const isSendKey = (e: KeyboardEvent<HTMLTextAreaElement>): boolean =>
  e.key === "Enter" &&
  !e.shiftKey &&
  !e.nativeEvent.isComposing &&
  (!isHandheld() || e.ctrlKey || e.metaKey);
