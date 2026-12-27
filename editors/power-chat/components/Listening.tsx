/** The outgoing webhooks of a channel, for the people in it: who listens. */
import type { OutgoingHere } from "../lib/services-api.js";
import { listensText } from "../lib/outgoing.js";
import { authorIdOf } from "../lib/webhooks.js";
import { AuthorBadge } from "./ui.js";
import { WebhookAvatar } from "./webhook-parts.js";

export function Listening({
  webhooks,
  className,
  heading,
}: {
  webhooks: readonly OutgoingHere[];
  className: string;
  /** How the headings beside it look. */
  heading: string;
}) {
  if (webhooks.length === 0) return null;
  return (
    <section className={className}>
      <h3 className={heading}>Webhooks, {webhooks.length}</h3>
      <ul>
        {webhooks.map((webhook) => (
          <li key={webhook.id} className="flex items-start gap-3 py-1.5">
            <WebhookAvatar webhook={webhook} size={32} />
            <div className="min-w-0">
              <p className="flex items-center gap-1.5">
                <span className="min-w-0 truncate text-[14.5px] font-medium">
                  {webhook.name}
                </span>
                <AuthorBadge authorId={authorIdOf(webhook.id)} />
              </p>
              <p className="text-[12.5px] leading-[1.45] [overflow-wrap:anywhere] text-[var(--pc-text-2)]">
                {listensText(webhook)}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
