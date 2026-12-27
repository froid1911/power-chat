/** In the form of a bot that a service answers for: how its messages get there. */
import { useId } from "react";
import type { OutgoingVia, OutgoingWebhook } from "../lib/services-api.js";
import { Notice } from "./bot-parts.js";
import { Hint } from "./WebhookForm.js";

const WAYS: Record<OutgoingVia, { title: string; hint: string }> = {
  PUSH: {
    title: "At its address",
    hint: "The chat sends it each message at once. For a service on the internet.",
  },
  PULL: {
    title: "It fetches them itself, with a key",
    hint: "A program of yours asks for them, and needs no address. Right for a laptop.",
  },
};

export function ServiceWay({
  value,
  webhook,
  onChange,
}: {
  value: OutgoingVia;
  /** Null for a new one. */
  webhook: OutgoingWebhook | null;
  onChange: (way: OutgoingVia) => void;
}) {
  const name = useId();
  const isOther = !!webhook && webhook.via !== value;
  return (
    <fieldset className="mb-4 text-[14px]">
      <legend className="mb-1.5 text-[13px] font-medium text-[var(--pc-text-2)]">
        How it gets its messages
      </legend>
      {(Object.keys(WAYS) as OutgoingVia[]).map((way) => (
        <label
          key={way}
          className="flex items-baseline gap-2.5 py-1 pointer-coarse:min-h-11"
        >
          <input
            type="radio"
            name={name}
            className="shrink-0 accent-[var(--pc-amber)]"
            checked={value === way}
            onChange={() => onChange(way)}
          />
          <span className="min-w-0">
            {WAYS[way].title}
            <span className="block text-[12.5px] leading-[1.45] text-[var(--pc-text-2)]">
              {WAYS[way].hint}
            </span>
          </span>
        </label>
      ))}
      <div className="pt-2">
        {isOther ? (
          <Notice warns>
            {value === "PULL"
              ? "When you save, the chat forgets the address and the secret. "
              : "When you save, its program gets nothing more to fetch. "}
            Messages that still wait end then, and the chat says so under them.
          </Notice>
        ) : (
          value === "PULL" &&
          !webhook && (
            <Hint>
              Add the bot first. Its page then has the key, and a program to
              copy.
            </Hint>
          )
        )}
      </div>
    </fieldset>
  );
}
