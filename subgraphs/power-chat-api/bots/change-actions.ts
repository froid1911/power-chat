import type { ToSign } from "./assistants.js";

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const isText = (value: unknown) => typeof value === "string" && value !== "";

/** The same envelope on both sides of the browser's signature. */
export function areActions(given: unknown, signed: boolean): given is ToSign[] {
  if (!Array.isArray(given) || !given.length || given.length > 10) return false;
  let count = 0;
  for (const document of given) {
    if (!isObject(document) || Object.keys(document).length !== 2) return false;
    const { documentId, actions } = document;
    if (!isText(documentId) || !Array.isArray(actions) || !actions.length)
      return false;
    count += actions.length;
    if (count > 20) return false;
    for (const action of actions) {
      if (
        !isObject(action) ||
        !isText(action.id) ||
        !isText(action.type) ||
        !isText(action.timestampUtcMs) ||
        action.scope !== "global" ||
        action.input === undefined ||
        Object.keys(action).length !== (signed ? 6 : 5) ||
        "context" in action !== signed
      )
        return false;
      if (
        signed &&
        (!isObject(action.context) ||
          Object.keys(action.context).length !== 1 ||
          !isObject(action.context.signer))
      )
        return false;
    }
  }
  return true;
}
