/** The bots of a chat that an AI answers for, as its administrators see them. */
import { useCallback, useEffect, useRef, useState } from "react";
import type { Bot, ChatApi } from "./api.js";
import { endedIn } from "./bot-tasks.js";
import { useChat, useChatEvents } from "./chat.js";
import type { Me } from "./identity.js";
import { pollWhileSeen } from "./poll.js";
import { COMPUTERS_MS } from "./use-computers.js";

/** What an administrator changes elsewhere, and what is spent meanwhile. */
const GATHER_MS = 400;

export function useAiBots({
  api,
  serverId,
  me,
  run,
  isOn = true,
}: {
  api: ChatApi;
  serverId: string;
  me: Me;
  /** Does something, and shows why it was refused; false then. */
  run: (work: () => Promise<void>, what?: string) => Promise<boolean>;
  /** Without them on this Switchboard there are none, and nothing is asked. */
  isOn?: boolean;
}) {
  const { connected } = useChat();
  const [bots, setBots] = useState<Bot[] | null>(null);
  const [failed, setFailed] = useState(false);
  /** Counts what is changed here: a slower answer can't undo it. */
  const changes = useRef(0);
  const load = useCallback(async () => {
    const before = changes.current;
    const all = isOn ? await api.bots(serverId, me.id) : [];
    // Without any yet, those from a moment ago are better than none.
    setBots((now) => (before === changes.current || !now ? all : now));
  }, [api, serverId, me.id, isOn]);
  // Through `run`, so that the reason shows.
  const loadFirst = useCallback(() => {
    void run(load, "load the bots").then((ok) => setFailed(!ok));
  }, [run, load]);
  useEffect(loadFirst, [loadFirst]);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const loadSoon = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(
      () => void load().catch(() => undefined),
      GATHER_MS,
    );
  }, [load]);
  useEffect(() => () => clearTimeout(timer.current), []);
  useChatEvents((event) => {
    if (event.kind === "SERVER_UPDATED" || endedIn(event)) loadSoon();
  });
  // A computer goes on and off without a word.
  const hasComputer = !!bots?.some((bot) => bot.ai?.computer);
  useEffect(() => {
    if (!hasComputer) return;
    const timer = pollWhileSeen(
      () => void load().catch(() => undefined),
      COMPUTERS_MS,
    );
    return () => clearInterval(timer);
  }, [hasComputer, load]);
  const broke = useRef(false);
  useEffect(() => {
    // Something may have changed while nothing was heard.
    if (!connected) broke.current = true;
    else if (broke.current) {
      broke.current = false;
      loadSoon();
    }
  }, [connected, loadSoon]);

  /** Asks the server to change something: no older answer counts after it. */
  const ask = async <T>(work: () => Promise<T>): Promise<T> => {
    changes.current++;
    return work().finally(() => changes.current++);
  };
  /** Changes one of them; what the server answers is what shows. */
  const change = (work: () => Promise<Bot>, then?: (now: Bot) => void) =>
    run(async () => {
      const now = await ask(work);
      setBots((all) =>
        all?.some((b) => b.id === now.id)
          ? all.map((b) => (b.id === now.id ? now : b))
          : [...(all ?? []), now],
      );
      then?.(now);
    });
  const remove = (id: string, then: () => void) =>
    run(async () => {
      await ask(() => api.deleteBot(serverId, me.id, id));
      setBots((all) => all?.filter((b) => b.id !== id) ?? null);
      then();
    });
  const pauseAll = async (paused: boolean) => {
    // Those that couldn't be loaded may be at work, too.
    if (!bots || bots.length > 0)
      setBots(await ask(() => api.pauseAllBots(serverId, me.id, paused)));
  };
  /** The end of a sign-in with OpenRouter. Fails as the call does. */
  const finishLogin = async (state: string, code: string) => {
    const now = await ask(() =>
      api.finishBotLogin(serverId, me.id, state, code),
    );
    // The list may be on its way still, and has it then.
    setBots((all) => all?.map((b) => (b.id === now.id ? now : b)) ?? null);
    return now;
  };
  return {
    /** Null until they are known. */
    bots,
    /** Whether they couldn't be read the first time. */
    failed,
    loadFirst,
    loadSoon,
    change,
    remove,
    pauseAll,
    finishLogin,
  };
}
