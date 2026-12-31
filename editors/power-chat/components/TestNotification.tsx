/** Sends this device a notification, and says whether it arrived. */
import { useState } from "react";
import type { ChatApi } from "../lib/api.js";
import { plainError } from "../lib/plain-error.js";
import { testPushHere } from "../lib/push-browser.js";
import { explain } from "../lib/push-test.js";
import { GhostButton } from "./ui.js";

export function TestNotification({
  api,
  serverId,
  address,
}: {
  api: ChatApi;
  serverId: string;
  /** The signed-in wallet. */
  address: string;
}) {
  const [sending, setSending] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const send = () => {
    setSending(true);
    setSaid(null);
    void testPushHere(api, { serverId, address }, (service) =>
      setSaid(explain("sent", service)),
    )
      .then(
        ({ outcome, service }) => explain(outcome, service),
        (error: Error) => plainError(error, "send a test notification"),
      )
      .then(setSaid)
      .finally(() => setSending(false));
  };
  return (
    <div className="flex flex-col items-start gap-1.5">
      <GhostButton
        onClick={send}
        disabled={sending}
        className="border border-white/15 px-3! py-1.5! text-[var(--pc-text)]!"
      >
        {sending ? "Sending…" : "Send a test notification"}
      </GhostButton>
      <p
        role="status"
        className="text-[13.5px] leading-5 text-[var(--pc-text-2)] empty:hidden!"
      >
        {said}
      </p>
    </div>
  );
}
