/** An address that others write to, and what arrived there lately. */
import type { WebhookDelivery } from "../lib/api.js";
import { useClock24h } from "../lib/clock.js";
import { stamp } from "../lib/format.js";
import { resultText, wentWrong } from "../lib/webhooks.js";
import { CopyButton } from "./CopyButton.js";
import { GhostButton } from "./ui.js";

/** Hidden to begin with: whoever has it can write into the channel. */
export function AddressBox({
  address,
  shown,
  onShow,
}: {
  address: string;
  shown: boolean;
  onShow: (shown: boolean) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1 rounded-lg border border-[var(--pc-line)] bg-[var(--pc-rail)] py-1.5 pr-1.5 pl-3">
      <code
        className={`min-w-0 flex-1 basis-48 font-[family-name:var(--pc-mono)] text-[13px] [font-variant-ligatures:none] ${shown ? "break-all" : "truncate text-[var(--pc-text-2)]"}`}
      >
        {shown ? (
          address
        ) : (
          <>
            <span aria-hidden="true">{new URL(address).host}/••••••••</span>
            <span className="sr-only">Hidden</span>
          </>
        )}
      </code>
      <span className="ml-auto flex items-center">
        <GhostButton
          className="px-3! py-1.5!"
          aria-label={shown ? "Hide the address" : "Show the address"}
          onClick={() => onShow(!shown)}
        >
          {shown ? "Hide" : "Show"}
        </GhostButton>
        <CopyButton text={address} describe="Copy the address" />
      </span>
    </div>
  );
}

export function Arrivals({ deliveries }: { deliveries: WebhookDelivery[] }) {
  const is24h = useClock24h();
  return (
    <ul className="divide-y divide-[var(--pc-line)] rounded-xl border border-[var(--pc-line)]">
      {deliveries.map((delivery) => (
        <li key={delivery.id} className="px-3 py-2 text-[13.5px]">
          <span className="flex items-baseline gap-x-3 max-md:flex-wrap!">
            <span
              className={`shrink-0 font-medium ${wentWrong(delivery.result) ? "text-[var(--pc-danger)]" : ""}`}
            >
              {resultText(delivery.result)}
            </span>
            {delivery.kind && (
              <span
                title={delivery.kind}
                className="min-w-0 truncate text-[var(--pc-text-2)] max-md:order-last! max-md:basis-full!"
              >
                {delivery.kind}
              </span>
            )}
            <time
              dateTime={delivery.at}
              className="ml-auto shrink-0 text-[12.5px] text-[var(--pc-text-3)]"
            >
              {stamp(delivery.at, is24h)}
            </time>
          </span>
          {(delivery.reason || delivery.count > 1) && (
            <span className="block text-[12.5px] break-words text-[var(--pc-text-2)]">
              {delivery.reason}
              {delivery.count > 1 && ` It came ${delivery.count} times.`}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}
