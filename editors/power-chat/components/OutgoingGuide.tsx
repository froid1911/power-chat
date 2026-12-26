/** How to have t3code take the messages of an outgoing webhook. */
import type { ReactNode } from "react";
import { T3_DUPLICATE_KEY, T3_FILTER, t3Prompt } from "../lib/outgoing.js";
import { CopyButton } from "./CopyButton.js";

function Copied({ text, describe }: { text: string; describe: string }) {
  return (
    <div className="my-1.5 flex flex-wrap items-center gap-1 rounded-lg border border-[var(--pc-line)] bg-[var(--pc-rail)] py-1.5 pr-1.5 pl-3">
      <code className="min-w-0 flex-1 basis-48 font-[family-name:var(--pc-mono)] text-[12.5px] whitespace-pre-wrap text-[var(--pc-text)] [font-variant-ligatures:none] [overflow-wrap:anywhere]">
        {text}
      </code>
      <CopyButton text={text} describe={describe} />
    </div>
  );
}

const Named = ({ children }: { children: ReactNode }) => (
  <b className="font-semibold text-[var(--pc-text)]">{children}</b>
);

export function OutgoingGuide({
  word,
  hasSecret,
  answers,
  first = false,
  then,
}: {
  word: string;
  hasSecret: boolean;
  /** Whether answers can come back. */
  answers: boolean;
  /** Open to begin with: the webhook was just made. */
  first?: boolean;
  /** What to do with the URL that t3code shows. */
  then: string;
}) {
  return (
    <details open={first || undefined}>
      <summary className="cursor-pointer text-[15px] font-semibold pointer-coarse:py-3">
        How to connect t3code
      </summary>
      <ol className="mt-2 list-decimal space-y-2 pl-5 text-[13.5px] leading-5 text-[var(--pc-text-2)]">
        <li>
          In t3code, open <Named>Settings</Named>, then{" "}
          <Named>Scheduled tasks</Named>, and make a new task. As its schedule
          choose <Named>On webhook</Named>.
        </li>
        <li>
          Paste this as the prompt:
          <Copied text={t3Prompt(answers)} describe="Copy the prompt" />
          {!answers &&
            "It asks for no answer, because answers are off or don't work here yet."}
        </li>
        <li>
          Choose where it works: <Named>New thread each run</Named> gives each
          message a thread of its own. <Named>One thread</Named>, continuing the
          conversation, is for one agent that directs the others.
        </li>
        <li>
          As <Named>Duplicate request key</Named> enter this, so that nothing
          runs twice:
          <Copied
            text={T3_DUPLICATE_KEY}
            describe="Copy the duplicate request key"
          />
        </li>
        <li>
          {hasSecret ? (
            <>
              Switch on <Named>Require signature</Named> and enter the same
              secret as here. The header stays{" "}
              <Named>x-hub-signature-256</Named>.
            </>
          ) : (
            <>
              Better with a secret: set one here, then switch on{" "}
              <Named>Require signature</Named> there and enter the same one. The
              header stays <Named>x-hub-signature-256</Named>.
            </>
          )}
        </li>
        <li>
          Under <Named>Filters</Named> add one: <Named>{T3_FILTER.path}</Named>{" "}
          equals <Named>{T3_FILTER.value}</Named>. Without it, a test from here
          starts an agent, too.
        </li>
        <li>
          Save the task. Only then t3code shows its URL: copy it, and {then}.
        </li>
        <li>
          Send a test from here to see that it arrives. Then write{" "}
          <Named>@{word}</Named> and what you want in one of its channels.
        </li>
      </ol>
      <p className="mt-2 text-[12.5px] leading-[1.45] text-[var(--pc-text-2)]">
        The URL has to be reachable from this Switchboard over https. For a
        t3code on the same machine or network, whoever runs the Switchboard
        names its host in POWER_CHAT_WEBHOOK_HOSTS.
      </p>
    </details>
  );
}
