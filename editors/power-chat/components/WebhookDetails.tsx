/** One webhook: its address, a test, what came lately, and ending it. */
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { Webhook, WebhookDelivery } from "../lib/api.js";
import { pollWhileSeen } from "../lib/poll.js";
import { testText } from "../lib/webhooks.js";
import { AddressBox, Arrivals } from "./AddressBox.js";
import { ChevronIcon } from "./icons.js";
import {
  Confirm,
  Heading,
  Note,
  type PageProps,
  Stopped,
} from "./settings-parts.js";
import { GhostButton, PrimaryButton } from "./ui.js";
import { WebhookGuide } from "./WebhookGuide.js";
import { WebhookHead } from "./WebhookHead.js";
import { ChannelName, makerIsOut, Standing } from "./webhook-parts.js";

const AGAIN_MS = 5000;
/** What another owner means for a bot's job. */
const JOB_WAITS =
  "If a bot answers its messages, that job stands still until an administrator lets it go on.";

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
    load().catch((e: Error) => run(() => Promise.reject(e), "load this page"));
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
  const becomesMine = standing === "PAUSED" && !mine;
  const resuming = useId();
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
        <WebhookHead
          webhook={webhook}
          heading={heading}
          busy={busy}
          // With its channel gone, nothing of it is saved before it has another.
          onPicture={
            channel &&
            ((picture) => {
              const {
                name,
                color,
                channelId,
                signature,
                signatureHeader,
                mentions,
              } = webhook;
              setSaid(null);
              void change(() =>
                api.saveWebhook(serverId, me.id, id, {
                  ...{ name, color, picture, channelId, mentions },
                  ...{ signature, signatureHeader, secret: null },
                }),
              );
            })
          }
          onEdit={onEdit}
        >
          <ChannelName state={state} id={webhook.channelId} />
          <Standing webhook={webhook} state={state} />
        </WebhookHead>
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
            text={`It wrote in the name of ${keeper}, who ${makerIsOut(webhook, state) ? "can't open this chat any more" : "is no longer an administrator"}. Take it over, and it writes again in yours. ${JOB_WAITS}`}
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
        <AddressBox address={address} shown={shown} onShow={setShown} />
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <PrimaryButton disabled={busy} onClick={test}>
            Send a test
          </PrimaryButton>
          {(standing === "ON" || standing === "PAUSED") && (
            <GhostButton
              disabled={busy}
              aria-describedby={becomesMine ? resuming : undefined}
              onClick={() => pause(standing === "ON")}
            >
              {standing === "ON" ? "Pause" : "Resume"}
            </GhostButton>
          )}
        </div>
        {becomesMine && (
          <p
            id={resuming}
            className="mt-2 text-[12.5px] leading-[1.45] text-[var(--pc-text-2)]"
          >
            If you resume it, it writes in your name from then on. {JOB_WAITS}
          </p>
        )}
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
          <Arrivals deliveries={deliveries} />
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
