/** Checks what an administrator sets for a webhook, and says what is wrong. */
import { GraphQLError } from "graphql";
import {
  nameKey,
  RESERVED_NAME_KEYS,
  sameNameAs,
} from "../../document-models/chat-server/v2/names.js";
import {
  headerProblem,
  MAX_HEADER,
} from "../../editors/power-chat/lib/webhooks.js";
import type { ServerState } from "./permissions.js";
import type { Signature, WebhookRow } from "./webhook-store.js";

const MAX_NAME = 60;
const MAX_PICTURE = 48 * 1024;

export type WebhookInput = {
  name: string;
  color?: string | null;
  picture?: string | null;
  channelId: string;
  signature: Signature;
  signatureHeader?: string | null;
  secret?: string | null;
  mentions: boolean;
};
export type CheckedInput = Pick<
  WebhookRow,
  | "name"
  | "color"
  | "picture"
  | "channel_id"
  | "signature"
  | "signature_header"
  | "secret"
  | "mentions"
>;

const refused = (message: string, code: string) =>
  new GraphQLError(message, { extensions: { code } });

/** Where a webhook may write: never into a voice room. */
export function channelFor(state: ServerState, channelId: string) {
  const channel = state.channels.find((c) => c.id === channelId);
  return channel && channel.kind !== "VOICE" ? channel : undefined;
}

/** A name for a webhook or a bot that no member has or had. */
export function checkedName(
  given: string,
  members: ServerState["members"],
  formerNames: readonly string[],
  whose = "webhook",
  /** What it is called already. */
  own?: string,
): string {
  const name = given.replace(/[\p{C}\s]+/gu, " ").trim();
  if (!name || Array.from(name).length > MAX_NAME) {
    throw refused(
      `Give the ${whose} a name of 1 to ${MAX_NAME} characters.`,
      "INVALID_NAME",
    );
  }
  if (RESERVED_NAME_KEYS.has(nameKey(name))) {
    throw refused(
      `“${name}” is reserved for @mentions. Pick another name.`,
      "NAME_TAKEN",
    );
  }
  const isSame = sameNameAs(name, own);
  if (members.some((member) => isSame(member.name))) {
    throw refused(
      `A member of this chat is called “${name}”. Pick another name.`,
      "NAME_TAKEN",
    );
  }
  if (formerNames.some(isSame)) {
    throw refused(
      `A member of this chat was called “${name}” before. Pick another name.`,
      "NAME_TAKEN",
    );
  }
  return name;
}

export function checkedColor(given: string | null | undefined): string | null {
  const color = given || null;
  if (color !== null && !/^#[0-9a-f]{6}$/i.test(color)) {
    throw refused("The color has to be like #60a5fa.", "INVALID_COLOR");
  }
  return color;
}

/** What each kind of picture begins with. */
const BEGINNINGS: Record<string, (bytes: Buffer) => boolean> = {
  png: (b) => b.subarray(0, 8).toString("hex") === "89504e470d0a1a0a",
  jpeg: (b) => b.subarray(0, 3).toString("hex") === "ffd8ff",
  webp: (b) =>
    b.toString("latin1", 0, 4) === "RIFF" &&
    b.toString("latin1", 8, 12) === "WEBP",
};

export function checkedPicture(
  given: string | null | undefined,
): string | null {
  if (!given) return null;
  const [, type = "", data = ""] =
    /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(
      // Not a long search in what is far too long anyway.
      given.length > MAX_PICTURE * 2 ? "" : given,
    ) ?? [];
  const bytes = Buffer.from(data, "base64");
  if (given.length > MAX_PICTURE * 2 || bytes.byteLength > MAX_PICTURE) {
    throw refused(
      "The picture is too large. It may have 48 KB.",
      "INVALID_PICTURE",
    );
  }
  if (!type || !BEGINNINGS[type](bytes)) {
    throw refused(
      "The picture has to be a PNG, JPEG or WebP.",
      "INVALID_PICTURE",
    );
  }
  return `data:image/${type};base64,${bytes.toString("base64")}`;
}

/** Only these have a header that differs from service to service. */
const WITH_HEADER: readonly string[] = ["TOKEN", "HMAC"];

function checkedSignature(input: WebhookInput, before: WebhookRow | undefined) {
  const { signature } = input;
  if (signature === "NONE") {
    return { signature, signature_header: null, secret: null };
  }
  let header = input.signatureHeader?.trim() || null;
  if (!WITH_HEADER.includes(signature)) header = null;
  if (
    header !== null &&
    (header.length > MAX_HEADER || headerProblem(header))
  ) {
    throw refused(
      `A header's name has at most ${MAX_HEADER} letters, digits and dashes, and no spaces, such as X-Webhook-Token.`,
      "INVALID_HEADER",
    );
  }
  const secret =
    input.secret ?? (before?.signature === signature ? before.secret : null);
  if (secret === null) {
    throw refused(
      "Enter the secret that the service signs with.",
      "SECRET_REQUIRED",
    );
  }
  if (secret.length < 8 || secret.length > 256) {
    throw refused("The secret needs 8 to 256 characters.", "INVALID_SECRET");
  }
  return { signature, signature_header: header, secret };
}

/** The settings as they are stored. `before` is the webhook as it was. */
export function checkedInput(
  input: WebhookInput,
  state: ServerState,
  formerNames: readonly string[],
  before?: WebhookRow,
): CheckedInput {
  const name = checkedName(
    input.name,
    state.members,
    formerNames,
    undefined,
    before?.name,
  );
  const color = checkedColor(input.color);
  if (!channelFor(state, input.channelId)) {
    throw refused(
      "Choose a text or announcement channel of this chat.",
      "INVALID_CHANNEL",
    );
  }
  return {
    name,
    color,
    picture: checkedPicture(input.picture),
    channel_id: input.channelId,
    ...checkedSignature(input, before),
    mentions: input.mentions,
  };
}
