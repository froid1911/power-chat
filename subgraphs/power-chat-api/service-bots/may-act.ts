/** What stands in front of everything that a service does with its key. */
import type { OutgoingDeps } from "../outgoing.js";
import { offIn } from "../outgoing-standing.js";
import type { OutgoingRow } from "../outgoing-store.js";
import type { ServerState } from "../permissions.js";
import { scopesOf } from "./scopes.js";

export type Action = "LOOK" | "PULL" | "ANSWER" | "WRITE";

/** Why something isn't done, for programs and for whoever reads their log. */
export type No = { status: number; code: string; message: string };

export const isNo = (it: object): it is No => "code" in it && "status" in it;

export const no = (status: number, code: string, message: string): No => ({
  ...{ status, code, message },
});

/**
 * Whether a service may do something as things are now, in a channel or, with
 * null, at all. Asked at every call, and once more when it is its turn. Its
 * owner is an administrator, so whatever is allowed here they may do as well.
 */
export async function mayAct(
  deps: Pick<OutgoingDeps, "chat" | "isShutOut" | "provesPeople">,
  row: OutgoingRow,
  channelId: string | null,
  action: Action,
): Promise<{ state: ServerState } | No> {
  if (!deps.provesPeople()) {
    const why = "This server doesn't check who is writing, so no key works.";
    return no(403, "NO_SIGN_IN", why);
  }
  const state = await deps.chat(row.server_id);
  if (!state) return no(403, "CHAT_GONE", "This chat was deleted.");
  const off = await offIn(deps, row, state, channelId ?? undefined, true);
  // In public there is one noun for all of them.
  if (off) return no(403, off.code, off.why.replaceAll("webhook", "bot"));
  if (action === "ANSWER" && !row.answers) {
    const why = "Answers are switched off for this bot.";
    return no(403, "ANSWERS_OFF", why);
  }
  if (action === "WRITE" && !scopesOf(row).includes("messages:write")) {
    const why =
      "This bot only answers. Whoever runs it can let it write by itself: messages:write.";
    return no(403, "NO_SCOPE", why);
  }
  return { state };
}
