import type { Action } from "document-model";
import type { ToSign } from "../../../subgraphs/power-chat-api/bots/assistants.js";
import { areActions } from "../../../subgraphs/power-chat-api/bots/change-actions.js";
import type { BotChange } from "./api.js";

type Renown = {
  user?: { address: string; networkId: string; chainId: number };
  did: string;
  signer: {
    app?: { name: string };
    sign(message: Uint8Array): Promise<Uint8Array>;
  };
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** Only these actions have a meaning we can check against the card. */
function shown(
  { type, input, timestampUtcMs }: Action,
  address: string,
  texts: Set<string>,
) {
  if (
    !isObject(input) ||
    !isObject(input.by) ||
    Object.keys(input.by).length !== 1 ||
    input.by.id !== address ||
    input.at !== timestampUtcMs
  )
    return false;
  const { by, at, ...fields } = input;
  let allowed: string[];
  switch (type) {
    case "EDIT_CONTENT":
      if ("aiAssisted" in fields && fields.aiAssisted !== true) return false;
      delete fields.aiAssisted;
      allowed = ["title", "excerpt", "body"];
      break;
    case "EDIT_BRIEF":
      allowed = ["brief"];
      break;
    case "ADD_COMMENT":
      if (typeof fields.id !== "string" || !fields.id) return false;
      delete fields.id;
      allowed = ["text"];
      break;
    default:
      return false;
  }
  const entries = Object.entries(fields);
  return (
    entries.length > 0 &&
    entries.every(
      ([name, text]) =>
        allowed.includes(name) && typeof text === "string" && texts.has(text),
    )
  );
}

export async function signChange(
  renown: Renown | undefined,
  viewer: string,
  lines: BotChange["lines"],
  prepare: () => Promise<unknown>,
): Promise<ToSign[]> {
  const address = viewer.toLowerCase();
  const signIn = () => new Error("Sign in with Renown as yourself to do this.");
  if (!renown?.user || renown.user.address.toLowerCase() !== address)
    throw signIn();
  const { networkId, chainId } = renown.user;
  const signer = {
    user: { address, networkId, chainId },
    app: { name: renown.signer.app?.name ?? "", key: renown.did },
  };
  const check = () => {
    const user = renown.user;
    if (
      user?.address.toLowerCase() !== address ||
      user.networkId !== networkId ||
      user.chainId !== chainId ||
      renown.did !== signer.app.key
    )
      throw signIn();
  };
  const documents = await prepare();
  const texts = new Set(lines.map(({ after }) => after));
  // Check the whole batch before the first signature.
  if (
    !areActions(documents, false) ||
    !documents.every(({ actions }) =>
      actions.every((action) => shown(action, address, texts)),
    )
  ) {
    throw new Error("This isn't what the card shows, so nothing was signed.");
  }
  const { signActionV2 } = await import("document-model");
  const signed: ToSign[] = [];
  for (const { documentId, actions } of documents) {
    const target = { documentId, branch: "main" };
    const result: Action[] = [];
    for (const action of actions) {
      const signature = await signActionV2({
        action,
        target,
        signer,
        sign: async (message) => {
          check();
          const bytes = await renown.signer.sign(message);
          check();
          return bytes;
        },
      });
      result.push({
        ...action,
        context: { signer: { ...signer, signatures: [signature] } },
      });
    }
    signed.push({ documentId, actions: result });
  }
  check();
  return signed;
}
