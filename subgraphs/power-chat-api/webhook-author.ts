/** What the author of a webhook's message is called by: `webhook:<its id>`. */
const AUTHOR = "webhook:";

export const webhookAuthor = (id: string) => `${AUTHOR}${id}`;

/** The webhook's own id in its author's. */
export const webhookIdOf = (author: string) => author.slice(AUTHOR.length);

/** Whether an id is one that only webhooks have, however it is spelled. */
export const isWebhookAuthor = (id: string) =>
  id.trimStart().toLowerCase().startsWith(AUTHOR);

/**
 * Whether a message id is one that only what webhooks write has: the notes and
 * answers of those that go out, and the messages of those that come in.
 */
export const isHookMessageId = (id: string) => /^(?:out|wh)-/.test(id);
