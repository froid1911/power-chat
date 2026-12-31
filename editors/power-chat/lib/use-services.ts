/** The bots of a chat that somebody's own service answers for, for settings. */
import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatApi } from "./api.js";
import type { OutgoingSettings, OutgoingWebhook } from "./services-api.js";
import type { Me } from "./identity.js";
import { plainError } from "./plain-error.js";
import { pollWhileSeen } from "./poll.js";

/** To notice what is sent, and what another administrator changes. */
const AGAIN_MS = 5000;

export function useServices({
  api,
  serverId,
  me,
  run,
}: {
  api: ChatApi;
  serverId: string;
  me: Me;
  /** Does something, and shows why it was refused; false then. */
  run: (work: () => Promise<void>) => Promise<boolean>;
}) {
  /** Null from a server that has none of them. */
  const [settings, setSettings] = useState<OutgoingSettings | null>();
  const [failed, setFailed] = useState<string | null>(null);
  /** Counts what is changed here: a slower answer can't undo it. */
  const changes = useRef(0);
  const load = useCallback(async () => {
    const before = changes.current;
    const now = await api.services.settings(serverId, me.id);
    if (before === changes.current) setSettings(now);
  }, [api, serverId, me.id]);
  const loadFirst = useCallback(() => {
    load().then(
      () => setFailed(null),
      (e: Error) => setFailed(plainError(e, "load them")),
    );
  }, [load]);
  useEffect(loadFirst, [loadFirst]);
  const there = !!settings;
  useEffect(() => {
    if (!there) return;
    const timer = pollWhileSeen(
      () => void load().catch(() => undefined),
      AGAIN_MS,
    );
    return () => clearInterval(timer);
  }, [there, load]);

  /** Asks the server to change something: no older answer counts after it. */
  const ask = async <T>(work: () => Promise<T>): Promise<T> => {
    changes.current++;
    return work().finally(() => changes.current++);
  };
  const put = (among: (all: OutgoingWebhook[]) => OutgoingWebhook[]) =>
    setSettings((now) => now && { ...now, webhooks: among(now.webhooks) });
  const take = (now: OutgoingWebhook) =>
    put((all) =>
      all.some((w) => w.id === now.id)
        ? all.map((w) => (w.id === now.id ? now : w))
        : [...all, now],
    );
  /** Changes one of them; what the server answers is what shows. */
  const change = (
    work: () => Promise<OutgoingWebhook>,
    then?: (now: OutgoingWebhook) => void,
  ) =>
    run(async () => {
      const now = await ask(work).catch((error: unknown) => {
        // Often it is refused because somebody else changed it meanwhile.
        void load().catch(() => undefined);
        throw error;
      });
      take(now);
      then?.(now);
    });
  const remove = (id: string, then: () => void) =>
    run(async () => {
      await ask(() => api.services.remove(serverId, me.id, id));
      put((all) => all.filter((w) => w.id !== id));
      then();
    });
  /** Pauses all that work. Says which weren't, and why. */
  const pauseAll = async (): Promise<string[]> => {
    // Only their owners can resume them, so none is paused unseen.
    if (settings === undefined)
      return ["Bots that a service answers for. They couldn't be loaded."];
    const working =
      settings?.webhooks.filter(({ standing }) => standing === "ON") ?? [];
    const each = await Promise.all(
      working.map(({ id, name }) =>
        ask(() =>
          api.services.save(serverId, me.id, id, { paused: true }),
        ).then(
          (now) => {
            take(now);
            return [];
          },
          (e: Error) => [`${name}. ${plainError(e, "pause it")}`],
        ),
      ),
    );
    return each.flat();
  };
  return {
    /** Undefined until it is known, null where there can't be any. */
    settings,
    /** Why they couldn't be read the first time. */
    failed,
    loadFirst,
    change,
    remove,
    pauseAll,
  };
}
