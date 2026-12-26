/** What the pages about webhooks share. */
import type { Webhook } from "../lib/api.js";
import type { ServerState } from "../lib/server.js";
import { authorIdOf, STANDINGS } from "../lib/webhooks.js";
import { HashIcon, LockIcon, MegaphoneIcon } from "./icons.js";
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
  const Icon = channel.private
    ? LockIcon
    : channel.kind === "ANNOUNCEMENT"
      ? MegaphoneIcon
      : HashIcon;
  return (
    <span className="flex max-w-full min-w-0 items-center gap-1">
      <Icon size={14} className="shrink-0 text-[var(--pc-text-3)]" />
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

export function Standing({ webhook }: { webhook: Webhook }) {
  return <Doing {...STANDINGS[webhook.standing]} />;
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
