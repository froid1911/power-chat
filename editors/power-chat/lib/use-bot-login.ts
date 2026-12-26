/**
 * Notices that someone is back from signing in with OpenRouter for a bot, and
 * takes what OpenRouter sent along out of the address. See bot-login.ts.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { ChatFeatures } from "./api.js";
import {
  answerIn,
  type BotReturn,
  leavings,
  withoutAnswer,
} from "./bot-login.js";

/** Until then it may just not be known yet who is here. */
const WAIT_MS = 6000;

export function useBotLogin({
  serverId,
  features,
  isAdmin,
  signedIn,
  search,
  replace,
  toast,
}: {
  serverId: string;
  features: ChatFeatures | null;
  isAdmin: boolean;
  signedIn: boolean;
  search: string;
  /** Changes the address, without a step in the history. */
  replace: (change: (href: string) => string) => void;
  toast: (text: string) => void;
}): { back: BotReturn | null; seen: () => void } {
  const [back, setBack] = useState<BotReturn | null>(null);
  const answer = useMemo(() => answerIn(search), [search]);
  const hasBots = !!features?.bots;
  const now = useRef({ replace, toast });
  useEffect(() => {
    now.current = { replace, toast };
  });
  useEffect(() => {
    // Not known yet, or none here: then it isn't for this chat.
    if (!hasBots) return;
    if (isAdmin) {
      const left = leavings.take(serverId);
      if (answer) now.current.replace(withoutAnswer);
      if (answer || left)
        // Once for each time someone comes back, as nothing is left to take.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setBack({
          botId: left?.botId ?? null,
          settingUp: left?.settingUp ?? false,
          answer,
        });
      return;
    }
    if (!answer) return;
    const timer = setTimeout(() => {
      if (!signedIn) {
        // It stays in the address, and goes on once they are.
        now.current.toast(
          "Sign in with Renown to finish connecting the bot's AI.",
        );
        return;
      }
      now.current.replace(withoutAnswer);
      now.current.toast("Only administrators can connect an AI to a bot.");
    }, WAIT_MS);
    return () => clearTimeout(timer);
  }, [serverId, hasBots, isAdmin, signedIn, answer]);
  return { back, seen: () => setBack(null) };
}
