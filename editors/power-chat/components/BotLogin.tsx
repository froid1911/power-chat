/** Back from signing in with OpenRouter for a bot: the end of it, in words. */
import { type ReactNode, useEffect, useState } from "react";
import type { ChatApiError } from "../lib/api.js";
import type { Answer, BotReturn } from "../lib/bot-login.js";
import { plainError } from "../lib/plain-error.js";
import { Notice } from "./bot-parts.js";
import { GhostButton } from "./ui.js";

/** How it went: under way, or why it came to nothing. */
type Login = { text: string; again?: Answer } | "BUSY" | null;

/**
 * What became of each code, which is good for one time: the page may be left
 * and opened again meanwhile.
 */
const ends = new Map<string, { now: Login; over: Promise<Login> }>();

/**
 * Finishes the sign-in that this page was opened by, once. Gives back what to
 * say about it, or null.
 */
export function useBotLoginEnd(
  back: BotReturn | null,
  finish: (answer: Answer) => Promise<void>,
): ReactNode {
  const answer = back?.answer;
  const before = answer && ends.get(answer.code);
  const [login, setLogin] = useState<Login>(
    before
      ? before.now
      : answer
        ? "BUSY"
        : back
          ? {
              text: "The sign-in with OpenRouter wasn't finished, and nothing has changed. Begin again, or choose “Paste the code instead”.",
            }
          : null,
  );
  const end = (answer: Answer) => {
    setLogin("BUSY");
    const over = finish(answer).then(
      (): Login => null,
      (error: ChatApiError): Login => ({
        text: plainError(error, "finish the sign-in with OpenRouter"),
        // Not asked at all, the code is still good.
        again: error.code === "UNREACHABLE" ? answer : undefined,
      }),
    );
    ends.set(answer.code, { now: "BUSY", over });
    void over.then((now) => {
      ends.set(answer.code, { now, over });
      setLogin(now);
    });
  };
  useEffect(() => {
    if (!answer) return;
    const known = ends.get(answer.code);
    if (known) void known.over.then(setLogin);
    else end(answer);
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
              onClick={() => end(login.again!)}
            >
              Try again
            </GhostButton>
          )}
          <GhostButton
            className="px-2! py-1! pointer-coarse:min-h-11"
            onClick={() => {
              const over = Promise.resolve(null);
              if (answer) ends.set(answer.code, { now: null, over });
              setLogin(null);
            }}
          >
            Close
          </GhostButton>
        </div>
      )}
    </Notice>
  );
}
