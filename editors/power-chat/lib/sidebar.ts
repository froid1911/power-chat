/**
 * The sidebar with the channels, which one can close on a computer to be in
 * the chat or the call alone. This browser keeps it so. On a phone the list is
 * a drawer, which opens over the chat and closes by itself.
 */
import { createContext, useState } from "react";

const KEY = "power-chat:sidebar";

function wasClosed(): boolean {
  try {
    return globalThis.localStorage?.getItem(KEY) === "closed";
  } catch {
    return false;
  }
}

export function useSidebar(): [closed: boolean, toggle: () => void] {
  const [closed, setClosed] = useState(wasClosed);
  const toggle = () => {
    setClosed(!closed);
    try {
      if (closed) globalThis.localStorage?.removeItem(KEY);
      else globalThis.localStorage?.setItem(KEY, "closed");
    } catch {
      // Then it holds for this visit.
    }
  };
  return [closed, toggle];
}

/** Whether it is closed; null on a phone, where the button opens the drawer. */
export const SidebarClosed = createContext<boolean | null>(null);
