/** What the pages about webhooks share. */
import type { Webhook } from "../lib/api.js";
import { can, type ServerState } from "../lib/server.js";
import { OUTGOING_STANDINGS } from "../lib/outgoing.js";
import type { OutgoingWebhook } from "../lib/services-api.js";
import { authorIdOf, STANDINGS } from "../lib/webhooks.js";
import { ChannelIcon } from "./ChannelIcon.js";
import { Avatar } from "./ui.js";

/** Takes the keyboard along when a page takes another one's place. */
export const focusIt = (element: HTMLElement | null) => element?.focus();

export function WebhookAvatar({
  webhook,
  size,
}: {
  webhook: Pick<Webhook, "id" | "name" | "color" | "picture">;
  size: number;
}) {
  return (
    <Avatar
      userId={authorIdOf(webhook.id)}
      picture={webhook.picture}
      name={webhook.name}
      color={webhook.color}
      size={size}
    />
  );
}

/** The channel it writes into, with a lock where not everyone reads. */
export function ChannelName({ state, id }: { state: ServerState; id: string }) {
  const channel = state.channels.find((c) => c.id === id);
  if (!channel) return <span>No channel</span>;
  return (
    <span className="flex max-w-full min-w-0 items-center gap-1">
      <ChannelIcon channel={channel} size={14} />
      <span className="truncate">{channel.name}</span>
      {channel.private && <span className="sr-only">, a private channel</span>}
    </span>
  );
}

const DOTS = {
  good: "bg-[var(--pc-teal)]",
  still: "bg-[var(--pc-text-3)]",
  bad: "bg-[var(--pc-danger)]",
};

/** Whether its maker still has the role, and only can't open the chat any more. */
export const makerIsOut = (
  { standing, madeBy }: Pick<Webhook, "standing" | "madeBy">,
  state: ServerState,
): boolean => standing === "MAKER_GONE" && can(state, madeBy, "ADMINISTRATOR");

export function Standing({
  webhook,
  state,
}: {
  webhook: Webhook;
  state: ServerState;
}) {
  return makerIsOut(webhook, state) ? (
    <Doing text="Stopped: its maker can't open this chat any more" look="bad" />
  ) : (
    <Doing {...STANDINGS[webhook.standing]} />
  );
}

/** The same for one that goes out. */
export function OutgoingStanding({
  webhook,
  state,
}: {
  webhook: OutgoingWebhook;
  state: ServerState;
}) {
  return makerIsOut(webhook, state) ? (
    <Doing
      text="Stopped: whoever made it can't open this chat any more"
      look="bad"
    />
  ) : (
    <Doing {...OUTGOING_STANDINGS[webhook.standing]} />
  );
}

/** In words, with a dot. */
export function Doing({
  text,
  look,
}: {
  text: string;
  look: keyof typeof DOTS;
}) {
  return (
    <span
      className={`flex items-baseline gap-1.5 ${look === "bad" ? "text-[var(--pc-danger)]" : ""}`}
    >
      <span
        aria-hidden="true"
        className={`h-2 w-2 shrink-0 rounded-full ${DOTS[look]}`}
      />
      {text}
    </span>
  );
}
