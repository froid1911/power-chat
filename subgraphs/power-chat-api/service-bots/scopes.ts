/** What a service may do with a key, beside pulling and answering. */
import { listIn, refused } from "../bots/input.js";
import type { OutgoingRow } from "../outgoing-store.js";

export const SCOPES = ["messages:write", "messages:mention"] as const;
export type Scope = (typeof SCOPES)[number];

export const scopesOf = ({ scopes }: Pick<OutgoingRow, "scopes">): Scope[] => {
  const given = listIn(scopes);
  return SCOPES.filter((scope) => given.includes(scope));
};

/** Whether its texts may mention somebody, whichever way they come. */
export const mayMention = (row: Pick<OutgoingRow, "scopes">) =>
  scopesOf(row).includes("messages:mention");

export function checkedScopes(given: readonly string[]): Scope[] {
  const unknown = given.find((one) => !SCOPES.some((scope) => scope === one));
  if (unknown === undefined) {
    return SCOPES.filter((scope) => given.includes(scope));
  }
  throw refused(`A bot can be allowed: ${SCOPES.join(", ")}.`, "INVALID_SCOPE");
}
