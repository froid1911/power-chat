/** The caller's own computers, asked for again and again while they show. */
import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatApi, Computer } from "./api.js";
import { pollWhileSeen } from "./poll.js";

const SOON_MS = 2000;
export const COMPUTERS_MS = 15_000;

export function useComputers(
  api: ChatApi,
  serverId: string,
  userId: string,
  { on, soon }: { on: boolean; /** A link is under way. */ soon: boolean },
) {
  const [computers, setComputers] = useState<Computer[] | null>(null);
  const asked = useRef(0);
  /** The newest question that was answered: a slower one is out of date. */
  const heard = useRef(0);
  const look = useCallback(async (): Promise<Computer[]> => {
    const mine = ++asked.current;
    const all = await api.computers(serverId, userId);
    if (mine > heard.current) {
      heard.current = mine;
      setComputers(all);
    }
    return all;
  }, [api, serverId, userId]);
  /** Changes something, and then asks what there is. */
  const change = useCallback(
    async <T>(work: () => Promise<T>): Promise<T> => {
      const now = await work();
      heard.current = asked.current;
      await look().catch(() => undefined);
      return now;
    },
    [look],
  );
  useEffect(() => {
    if (!on) return;
    const ask = () => void look().catch(() => undefined);
    ask();
    const timer = pollWhileSeen(ask, soon ? SOON_MS : COMPUTERS_MS);
    // Back from the terminal, something will have changed.
    const back = () => document.hidden || ask();
    window.addEventListener("focus", ask);
    document.addEventListener("visibilitychange", back);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", ask);
      document.removeEventListener("visibilitychange", back);
    };
  }, [on, soon, look]);
  return { computers, look, change };
}
