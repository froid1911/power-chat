/**
 * Whether a chat refuses the person looking because they are banned. Kept in
 * the browser, so that a reload doesn't show the chat for a moment, and asked
 * for again now and then: a ban can be lifted.
 */
import { useCallback, useEffect, useState } from "react";
import type { ChatApi } from "./api.js";
import { isBanned, refusals } from "./bans.js";
import { pollWhileSeen } from "./poll.js";

const KEY = "power-chat:banned";
const ASK_MS = 15_000;
/** A lifted ban gives the access to the drive back a moment later. */
const ENTER_TRIES = 4;
const ENTER_MS = 1_000;

/** The chats of this browser that refuse someone, as `chat|person`. */
function remembered(): string[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(kept) ? (kept as string[]) : [];
  } catch {
    return [];
  }
}

function remember(key: string, banned: boolean): void {
  const others = remembered().filter((k) => k !== key);
  try {
    if (banned) localStorage.setItem(KEY, JSON.stringify([...others, key]));
    else if (others.length) localStorage.setItem(KEY, JSON.stringify(others));
    else localStorage.removeItem(KEY);
  } catch {
    // Without storage the first request says it again.
  }
}

export function useBanned(
  api: Pick<ChatApi, "forViewer">,
  serverId: string | null,
  person: string | null,
  /** Asks for the chat of a drive, while only the drive's id is known. */
  askDrive: (() => Promise<unknown>) | null,
  /** Reads the chat anew, and resolves to whether they may. */
  enter: () => Promise<boolean>,
): { banned: boolean; onRefused: () => void; ask: () => void } {
  const key = serverId && person ? `${serverId}|${person}` : null;
  const [changed, setChanged] = useState<{ key: string; to: boolean } | null>(
    null,
  );
  const banned =
    key !== null &&
    (changed?.key === key ? changed.to : remembered().includes(key));
  const note = useCallback(
    (to: boolean) => {
      if (key === null) return;
      remember(key, to);
      setChanged({ key, to });
    },
    [key],
  );
  const onRefused = useCallback(() => note(true), [note]);

  useEffect(
    () =>
      refusals.subscribe((refusedBy) => {
        if (refusedBy === serverId) note(true);
      }),
    [serverId, note],
  );

  /** Any request about the chat will do: a refusal says itself. */
  const ask = useCallback(() => {
    if (!serverId || !person) return;
    // Of a drive's id, `unread` can't tell which chat it means.
    const asked = askDrive
      ? askDrive()
      : api.forViewer(person).unread(serverId);
    void asked
      .then(
        () => true,
        // Someone let in again isn't a member yet, which is no ban.
        (error: { code?: string }) =>
          !isBanned(error) &&
          error.code !== "UNREACHABLE" &&
          error.code !== "UNAVAILABLE" &&
          error.code !== "SIGNED_OUT",
      )
      .then(async (free) => {
        if (!free) return;
        // What is still refused would show as an error.
        for (let left = ENTER_TRIES; !(await enter()) && --left;)
          await new Promise((done) => setTimeout(done, ENTER_MS));
        note(false);
      });
  }, [api, serverId, person, askDrive, enter, note]);

  useEffect(() => {
    if (!banned) return;
    ask();
    const timer = pollWhileSeen(ask, ASK_MS);
    return () => clearInterval(timer);
  }, [banned, ask]);

  return { banned, onRefused, ask };
}
