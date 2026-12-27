/** Back from signing in with OpenRouter for a bot: the end of it, in words. */
import { type ReactNode, useEffect, useState } from "react";
import type { ChatApiError } from "../lib/api.js";
import { type Answer, type BotReturn, firstTime } from "../lib/bot-login.js";
import { Notice } from "./bot-parts.js";
import { GhostButton } from "./ui.js";

/**
 * Finishes the sign-in that this page was opened by, once. Gives back what to
 * say about it, or null.
 */
export function useBotLoginEnd(
  back: BotReturn | null,
  finish: (answer: Answer) => Promise<void>,
): ReactNode {
  /** How it went: under way, or why it came to nothing. */
  const [login, setLogin] = useState<
    { text: string; again?: Answer } | "BUSY" | null
  >(
    back?.answer
      ? "BUSY"
      : back
        ? {
            text: "The sign-in with OpenRouter wasn't finished, and nothing has changed. Begin again, or choose “Paste the code instead”.",
          }
        : null,
  );
  const end = async (answer: Answer) => {
    setLogin("BUSY");
    try {
      await finish(answer);
      setLogin(null);
    } catch (e) {
      const { code, message } = e as ChatApiError;
      // Not asked at all, the code is still good.
      setLogin({
        text: message,
        again: code === "UNREACHABLE" ? answer : undefined,
      });
    }
  };
  const answer = back?.answer;
  useEffect(() => {
    if (answer && firstTime(answer)) void end(answer);
    // Once for each answer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answer]);

  if (!login) return null;
  return (
    <Notice warns={login !== "BUSY"}>
      <p role={login === "BUSY" ? "status" : "alert"}>
        {login === "BUSY"
          ? "Finishing the sign-in with OpenRouter…"
          : login.text}
      </p>
      {login !== "BUSY" && (
        <div className="mt-1 -ml-2">
          {login.again && (
            <GhostButton
              className="px-2! py-1! pointer-coarse:min-h-11"
              onClick={() => void end(login.again!)}
            >
              Try again
            </GhostButton>
          )}
          <GhostButton
            className="px-2! py-1! pointer-coarse:min-h-11"
            onClick={() => setLogin(null)}
          >
            Close
          </GhostButton>
        </div>
      )}
    </Notice>
  );
}
