/** How to have a service write over a webhook, for the one who sends here. */
import type { ReactNode } from "react";
import type { Webhook } from "../lib/api.js";
import { curlLine } from "../lib/webhooks.js";
import { CopyButton } from "./CopyButton.js";

function Steps({ children }: { children: ReactNode }) {
  return (
    <ol className="list-decimal space-y-1 pl-5 text-[13.5px] leading-5 text-[var(--pc-text-2)]">
      {children}
    </ol>
  );
}

function Way({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h4 className="mb-1 text-[13.5px] font-semibold">{title}</h4>
      <div className="text-[13.5px] leading-5 text-[var(--pc-text-2)]">
        {children}
      </div>
    </div>
  );
}

function GitHub({
  signed,
  mayBeSigned,
}: {
  signed: boolean;
  mayBeSigned: boolean;
}) {
  return (
    <Way title="GitHub">
      <Steps>
        <li>
          In the repository or organization, open Settings, then Webhooks, and
          press Add webhook.
        </li>
        <li>
          Payload URL is the address above. As content type choose{" "}
          <b>application/json</b>.
        </li>
        <li>
          {signed
            ? "Secret is the same one as here."
            : !mayBeSigned
              ? "Leave the secret empty."
              : "Leave the secret empty. Better, choose GitHub here under Change: then nobody else can write, even with the address."}
        </li>
        <li>
          Choose the events one by one, such as pushes, issues, pull requests
          and releases. Everything at once is a lot to read.
        </li>
      </Steps>
    </Way>
  );
}

export function WebhookGuide({
  webhook,
  address,
  shown,
  first = false,
  mayBeSigned = true,
}: {
  webhook: Pick<Webhook, "signature" | "signatureHeader">;
  address: string;
  /** Whether the address may be seen on the screen. */
  shown: boolean;
  /** Open to begin with: the webhook was just made. */
  first?: boolean;
  /** Whether one that is signed can be chosen instead. */
  mayBeSigned?: boolean;
}) {
  const { signature, signatureHeader } = webhook;
  const curl = curlLine(webhook, address);
  const header = signatureHeader ? (
    <>
      the header <b>{signatureHeader}</b>
    </>
  ) : (
    "the usual header"
  );
  return (
    <details open={first || undefined}>
      <summary className="cursor-pointer text-[15px] font-semibold">
        How to connect
      </summary>
      <div className="mt-2 space-y-4">
        {(signature === "GITHUB" || signature === "NONE") && (
          <GitHub signed={signature === "GITHUB"} mayBeSigned={mayBeSigned} />
        )}
        {signature === "NONE" && (
          <Way title="Grafana and others that know Discord or Slack">
            Choose Discord or Slack there, and paste this address where the
            webhook's address goes.
          </Way>
        )}
        {signature === "STRIPE" && (
          <Way title="Stripe">
            <Steps>
              <li>
                Add an endpoint for webhooks at Stripe, with this address.
              </li>
              <li>Choose the events it sends.</li>
              <li>
                Copy the signing secret that Stripe shows then, and put it in
                here under Change.
              </li>
            </Steps>
          </Way>
        )}
        {signature === "TOKEN" && (
          <Way title="A service with a token">
            Give it the address, and have it send the token in {header}.
          </Way>
        )}
        {signature === "HMAC" && (
          <Way title="A service that signs">
            Give it the address, and use the same secret at both ends. It has to
            put the signature in {header}.
          </Way>
        )}
        <Way title="A card">
          Send a line in plain words. Facts and quotes open under{" "}
          <b>See more</b>. Keep <code>text</code> for chats that only read
          Markdown.
          <code className="mt-1 block break-words">
            {
              '{"text":"Backup done","card":{"line":["Backup done"],"facts":[{"name":"Files","value":["42"]}]}}'
            }
          </code>
        </Way>
        <Way title="A script">
          {curl ? (
            <>
              {signature === "TOKEN" && (
                <p className="mb-1.5">
                  Put the token in the place of <b>TOKEN</b>.
                </p>
              )}
              <div className="flex flex-wrap items-center gap-1 rounded-lg border border-[var(--pc-line)] bg-[var(--pc-rail)] py-1.5 pr-1.5 pl-3">
                <code className="min-w-0 flex-1 basis-48 font-[family-name:var(--pc-mono)] text-[12.5px] break-all [font-variant-ligatures:none]">
                  {shown ? curl : curlLine(webhook, "ADDRESS")}
                </code>
                <CopyButton
                  text={curl}
                  describe="Copy the line, with the address"
                />
              </div>
            </>
          ) : (
            "It has to sign each message, which a plain curl can't. To write from a script, make another webhook where the address is enough."
          )}
        </Way>
      </div>
    </details>
  );
}
