/** Switchboard's side of incoming webhooks, for tests: addresses and deliveries. */
import type {
  IWebhookScope,
  WebhookReply,
} from "@powerhousedao/shared/processors";

type Family = Parameters<IWebhookScope["register"]>[0];

export function standInScope() {
  /** They stay when a server stops, as in Switchboard's own table. */
  const tokens = new Map<string, string>();
  let made = 0;
  let family: Family | undefined;
  const scope = {
    register: (spec: Family) => {
      family = spec;
      return Promise.resolve({
        endpointFor: (key: string) => {
          const token = tokens.get(key) ?? `token-${++made}`;
          tokens.set(key, token);
          const url = `https://chat.example/webhooks/${token}`;
          return Promise.resolve({ url, token, createdAt: "" });
        },
        revoke: (key: string) => Promise.resolve(void tokens.delete(key)),
        list: () => Promise.resolve([]),
      });
    },
  } as unknown as IWebhookScope;
  const send = async (
    url: string,
    body: unknown,
    headers: Record<string, string> = {},
  ): Promise<WebhookReply> => {
    const token = url.split("/").at(-1);
    const key = [...tokens].find(([, one]) => one === token)?.[0];
    const policy = key && (await family?.policyFor?.(key));
    if (!key || !family || !policy) return { status: 404 };
    return family.onRequest({
      ...{ key, method: "POST", headers, queryParams: {}, body: undefined },
      raw: Buffer.from(typeof body === "string" ? body : JSON.stringify(body)),
    } as never);
  };
  return { scope, send };
}

/** An alert as Grafana sends it to a Discord address, which this chat has. */
export const grafana = (title: string, message = "The disk is full.") => ({
  username: "Grafana",
  content: [
    "**Firing**",
    "",
    "Value: B=97, C=1",
    "Labels:",
    ` - alertname = ${title}`,
    " - instance = web-1",
    "Annotations:",
    ` - summary = ${message}`,
    "Source: https://grafana.example/alerting/grafana/a1/view",
  ].join("\n"),
  embeds: [
    {
      title: `[FIRING:1] ${title}`,
      type: "rich",
      url: "https://grafana.example/alerting/list",
      color: 14037554,
      footer: { text: "Grafana v12.1.0" },
    },
  ],
});

/** As GitHub sends it, which gives each delivery an id of its own. */
export const github = (id: string, title: string) =>
  [
    {
      action: "opened",
      issue: { number: 7, title, html_url: "https://github.com/o/r/issues/7" },
      repository: { full_name: "o/r" },
      sender: { login: "cat" },
    },
    { "x-github-event": "issues", "x-github-delivery": id },
  ] as const;
