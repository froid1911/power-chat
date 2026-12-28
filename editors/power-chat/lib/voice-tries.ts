/**
 * Getting into a call. A voice server that restarts is back within seconds,
 * and one whose relay doesn't take every connection takes the next one. So the
 * first failure isn't the end, and what is said at the end is what went wrong.
 */

/**
 * The tries: how long each waits for the way of the sound, and how long after
 * it the next one comes when the server didn't answer. A good way is open
 * within a second or two, so the first tries don't wait long for it; the last
 * ones do, for a slow phone.
 */
export const JOIN_TRIES = [
  { open: 4000, pause: 1000 },
  { open: 4000, pause: 2000 },
  { open: 6000, pause: 3000 },
  { open: 8000, pause: 4000 },
  { open: 10_000, pause: 5000 },
  { open: 15_000, pause: 0 },
];

type JoinProblem = {
  text: string;
  /** What is said while it is tried again, or null when that can't help. */
  meanwhile: string | null;
  /** The server answers. Only the way for the sound is closed. */
  answers: boolean;
};

/** What went wrong on LiveKit's side, in words. */
export function joinProblem(error: unknown, online = true): JoinProblem {
  const {
    reasonName,
    status,
    message = "",
  } = (error ?? {}) as {
    reasonName?: string;
    status?: number;
    message?: string;
  };
  // A short code to pass on: a phone has no console to look into.
  const code = reasonName
    ? ` (${[reasonName, status].filter(Boolean).join(" ")})`
    : "";
  if (reasonName === "NotAllowed") {
    return {
      text: `The voice server refused to let you in.${code}`,
      meanwhile: null,
      answers: true,
    };
  }
  if (!online) {
    return {
      text: "You're offline. Check your connection and try again.",
      meanwhile: "You're offline. Trying again…",
      answers: false,
    };
  }
  if (/pc connection|peer ?connection/i.test(message)) {
    return {
      text: `The voice server answers, but sound can't get through. Try again. If it stays like this, a VPN, a firewall or a browser extension may be blocking calls.${code}`,
      meanwhile: "Sound doesn't get through yet. Trying again…",
      answers: true,
    };
  }
  return {
    text: `The voice server can't be reached. Try again in a moment.${code}`,
    meanwhile: "The voice server doesn't answer yet. Trying again…",
    answers: false,
  };
}
