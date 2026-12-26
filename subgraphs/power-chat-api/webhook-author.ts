/** What the author of a webhook's message is called by: `webhook:<its id>`. */
const AUTHOR = "webhook:";

export const webhookAuthor = (id: string) => `${AUTHOR}${id}`;

/** Whether an id is one that only webhooks have, however it is spelled. */
export const isWebhookAuthor = (id: string) =>
  id.trimStart().toLowerCase().startsWith(AUTHOR);
