/** One webhook: its address, a test, what came lately, and ending it. */
import { useCallback, useEffect, useRef, useState } from "react";
import type { Webhook, WebhookDelivery } from "../lib/api.js";
import { useClock24h } from "../lib/clock.js";
import { stamp } from "../lib/format.js";
import { pollWhileSeen } from "../lib/poll.js";
import { resultText, testText, wentWrong } from "../lib/webhooks.js";
import { CopyButton } from "./CopyButton.js";
import { ChevronIcon } from "./icons.js";
import { Confirm, Heading, Note, type PageProps } from "./settings-parts.js";
import { GhostButton, PrimaryButton } from "./ui.js";
import { WebhookGuide } from "./WebhookGuide.js";
import { ChannelName, Standing, WebhookAvatar } from "./webhook-parts.js";

const AGAIN_MS = 5000;

export function WebhookDetails({
  state,
  me,
  api,
  serverId,
  run,
  busy,
  webhook,
  made,
  change,
  onEdit,
  onDelete,
  onBack,
}: PageProps & {
  webhook: Webhook;
  /** Just now; `secret` when its service still has to say its own. */
  made?: "ready" | "secret";
  change: (work: () => Promise<Webhook>) => Promise<boolean>;
  onEdit: () => void;
  onDelete: () => void;
  onBack: () => void;
}) {
  const { id, standing } = webhook;
  const [deliveries, setDeliveries] = useState<WebhookDelivery[] | null>(null);
  const [shown, setShown] = useState(false);
  const [said, setSaid] = useState<{ text: string; wrong: boolean } | null>(
    null,
  );
  const load = useCallback(
    () => api.webhookDeliveries(serverId, me.id, id).then(setDeliveries),
    [api, serverId, me.id, id],
  );
  useEffect(() => {
    // Through `run`, so that the reason shows.
    load().catch((e: Error) => run(() => Promise.reject(e)));
    const timer = pollWhileSeen(
      () => void load().catch(() => undefined),
      AGAIN_MS,
    );
    return () => clearInterval(timer);
  }, [run, load]);

  const address = api.webhookUrl(webhook);
  const channel = state.channels.find((c) => c.id === webhook.channelId);
  const mine = webhook.madeBy === me.id;
  const keeper = mine
    ? "you"
    : (state.members.find((m) => m.id === webhook.madeBy)?.name ??
      webhook.madeByName);
  const pause = (paused: boolean) => {
    setSaid(null);
    void change(() => api.pauseWebhook(serverId, me.id, id, paused));
  };
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const takeOver = () => {
    setSaid(null);
    void change(() => api.pauseWebhook(serverId, me.id, id, false)).then(
      (ok) => {
        if (!ok) return;
        // The button that was pressed is gone.
        heading.current?.focus();
        setSaid({ text: "It is yours now, and writes again.", wrong: false });
      },
    );
  };
  const test = () => {
    setSaid(null);
    void run(async () => {
      const delivery = await api.testWebhook(serverId, me.id, id);
      setSaid({
        text: testText(delivery, channel?.name ?? "the channel"),
        wrong: delivery.result !== "TAKEN",
      });
      await load().catch(() => undefined);
    });
  };
  const renew = () => {
    setSaid(null);
    void change(() => api.renewWebhook(serverId, me.id, id)).then(
      (ok) =>
        ok &&
        setSaid({
          text: "It has a new address. The old one no longer works.",
          wrong: false,
        }),
    );
  };
  return (
    <div className="space-y-5">
      <section>
        <GhostButton
          className="mb-2 -ml-2 flex items-center gap-1 px-2! py-1!"
          onClick={onBack}
        >
          <ChevronIcon size={16} className="rotate-90" /> All webhooks
        </GhostButton>
        <div className="flex items-start gap-3">
          <WebhookAvatar webhook={webhook} size={48} />
          <div className="min-w-0 flex-1">
            <h3
              ref={heading}
              tabIndex={-1}
              className="text-[16px] leading-tight font-semibold break-words outline-none!"
            >
              {webhook.name}
            </h3>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[13px] text-[var(--pc-text-2)]">
              <ChannelName state={state} id={webhook.channelId} />
              <Standing webhook={webhook} />
            </div>
          </div>
          <GhostButton
            className="px-3! py-1.5!"
            aria-label={`Change ${webhook.name}`}
            disabled={busy}
            onClick={onEdit}
          >
            Change
          </GhostButton>
        </div>
        <p className="mt-2 text-[12.5px] leading-[1.45] text-[var(--pc-text-2)]">
          {standing !== "MAKER_GONE" &&
            (mine
              ? "It writes in your name, and stops when you are no longer an administrator. "
              : `It writes in the name of ${keeper}, and stops when they are no longer an administrator. `)}
          {webhook.mentions
            ? "@names in its messages notify people."
            : "Its messages notify nobody by @name."}
        </p>
        {made === "secret" && (
          <p className="mt-3 rounded-lg bg-[var(--pc-amber-glow)] px-3 py-2 text-[13.5px]">
            Nobody can write yet. Give the service the address below, then put
            the secret that it shows you in here, under Change.
          </p>
        )}
        {standing === "MAKER_GONE" && (
          <Stopped
            text={`It wrote in the name of ${keeper}, who is no longer an administrator. Take it over, and it writes again in yours.`}
            action="Take over"
            busy={busy}
            onAct={takeOver}
          />
        )}
        {standing === "CHANNEL_GONE" && (
          <Stopped
            text="The channel it wrote into was deleted. Choose another one, and it writes again."
            action="Choose a channel"
            busy={busy}
            onAct={onEdit}
          />
        )}
      </section>

      <section>
        <Heading>Address</Heading>
        <Note>
          {made === "ready"
            ? "The webhook is ready. Give this address to the service, and to nobody else."
            : webhook.signature === "NONE"
              ? "For the service, and for nobody else: whoever has it can write into the channel."
              : "For the service, and for nobody else."}
        </Note>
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
              onClick={() => setShown(!shown)}
            >
              {shown ? "Hide" : "Show"}
            </GhostButton>
            <CopyButton text={address} describe="Copy the address" />
          </span>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <PrimaryButton disabled={busy} onClick={test}>
            Send a test
          </PrimaryButton>
          {(standing === "ON" || standing === "PAUSED") && (
            <GhostButton
              disabled={busy}
              onClick={() => pause(standing === "ON")}
            >
              {standing === "ON" ? "Pause" : "Resume"}
            </GhostButton>
          )}
        </div>
        <p
          role="status"
          className={`mt-2 text-[13.5px] empty:hidden ${said?.wrong ? "text-[var(--pc-danger)]" : ""}`}
        >
          {said?.text}
        </p>
      </section>

      <WebhookGuide
        webhook={webhook}
        address={address}
        shown={shown}
        first={made !== undefined}
      />

      <section>
        <Heading>Last deliveries</Heading>
        {deliveries === null ? (
          <Note>Loading…</Note>
        ) : deliveries.length === 0 ? (
          <Note>Nothing came yet.</Note>
        ) : (
          <Deliveries deliveries={deliveries} />
        )}
      </section>

      <section className="flex flex-wrap gap-2">
        <Confirm
          label="New address"
          confirm="Make a new address"
          busy={busy}
          question="The old address stops working at once. Its service writes again when it has the new one."
          onConfirm={renew}
        />
        <Confirm
          label="Delete"
          describe={`Delete ${webhook.name}`}
          confirm="Delete the webhook"
          busy={busy}
          question="Its address stops working at once, and this can't be undone. The messages it wrote stay."
          onConfirm={onDelete}
        />
      </section>
    </div>
  );
}

/** Why it writes nothing, and what helps. */
function Stopped({
  text,
  action,
  busy,
  onAct,
}: {
  text: string;
  action: string;
  busy: boolean;
  onAct: () => void;
}) {
  return (
    <div className="mt-3 rounded-xl border border-[var(--pc-danger)]/50 p-3">
      <p className="mb-2 text-[13.5px]">{text}</p>
      <PrimaryButton disabled={busy} onClick={onAct}>
        {action}
      </PrimaryButton>
    </div>
  );
}

function Deliveries({ deliveries }: { deliveries: WebhookDelivery[] }) {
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
