/**
 * The webhooks of a chat: those over which services write into its channels,
 * and those that send messages to a service.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { Webhook } from "../lib/api.js";
import { useClock24h } from "../lib/clock.js";
import { stamp } from "../lib/format.js";
import { pollWhileSeen } from "../lib/poll.js";
import type { ServerState } from "../lib/server.js";
import { MAX_WEBHOOKS, resultText, wentWrong } from "../lib/webhooks.js";
import { OutgoingSettings, type OutgoingView } from "./OutgoingSettings.js";
import { Heading, Note, type PageProps } from "./settings-parts.js";
import { GhostButton, PrimaryButton } from "./ui.js";
import { WebhookDetails } from "./WebhookDetails.js";
import { WebhookForm } from "./WebhookForm.js";
import {
  ChannelName,
  focusIt,
  Standing,
  WebhookAvatar,
} from "./webhook-parts.js";

/** To notice what arrives, and what another administrator changes. */
const AGAIN_MS = 5000;

type View =
  /**
   * `from` is the webhook that was open, or gone since; `vanished` when
   * someone else deleted it meanwhile.
   */
  | { at: "list"; from?: string; vanished?: boolean }
  | { at: "new" }
  | { at: "one"; id: string; made?: "ready" | "secret" }
  | { at: "change"; id: string };

const LIST = { at: "list" } as const;

/** Both parts, or the page of one webhook in their place. */
export function WebhookSettings(props: PageProps) {
  const [incoming, setIncoming] = useState<View>(LIST);
  const [outgoing, setOutgoing] = useState<OutgoingView>(LIST);
  // Opened in one part, the other forgets where the keyboard was.
  const viewIncoming = useCallback((next: View) => {
    setIncoming(next);
    setOutgoing(LIST);
  }, []);
  const viewOutgoing = useCallback((next: OutgoingView) => {
    setOutgoing(next);
    setIncoming(LIST);
  }, []);
  return (
    <>
      <Incoming
        {...props}
        view={incoming}
        aside={outgoing.at !== "list"}
        onView={viewIncoming}
      />
      <OutgoingSettings
        {...props}
        view={outgoing}
        aside={incoming.at !== "list"}
        onView={viewOutgoing}
      />
    </>
  );
}

function Incoming({
  view,
  aside,
  onView: setView,
  ...props
}: PageProps & {
  view: View;
  /** The page of an outgoing one is open instead. */
  aside: boolean;
  onView: (view: View) => void;
}) {
  const { state, me, api, serverId, run, busy } = props;
  const [webhooks, setWebhooks] = useState<Webhook[] | null>(null);
  /** Counts what is changed here: a slower answer can't undo it. */
  const changes = useRef(0);
  const load = useCallback(async () => {
    const before = changes.current;
    const all = await api.webhooks(serverId, me.id);
    if (before === changes.current) setWebhooks(all);
  }, [api, serverId, me.id]);
  // Through `run`, so that the reason shows.
  const loadFirst = useCallback(() => void run(load), [run, load]);
  useEffect(loadFirst, [loadFirst]);
  const loaded = webhooks !== null;
  useEffect(() => {
    if (!loaded) return;
    const timer = pollWhileSeen(
      () => void load().catch(() => undefined),
      AGAIN_MS,
    );
    return () => clearInterval(timer);
  }, [loaded, load]);

  /** Changes one of them; what the server answers is what shows. */
  const change = (
    work: () => Promise<Webhook>,
    then?: (now: Webhook) => void,
  ) =>
    run(async () => {
      changes.current++;
      const now = await work().finally(() => changes.current++);
      setWebhooks((all) =>
        all?.some((w) => w.id === now.id)
          ? all.map((w) => (w.id === now.id ? now : w))
          : [...(all ?? []), now],
      );
      then?.(now);
    });
  const remove = (id: string) =>
    run(async () => {
      changes.current++;
      await api
        .deleteWebhook(serverId, me.id, id)
        .finally(() => changes.current++);
      setWebhooks((all) => all?.filter((w) => w.id !== id) ?? null);
      setView({ at: "list", from: id });
    });

  const open =
    "id" in view ? webhooks?.find((webhook) => webhook.id === view.id) : null;
  const vanished = !!webhooks && "id" in view && !open ? view.id : null;
  useEffect(() => {
    if (vanished) setView({ at: "list", from: vanished, vanished: true });
  }, [vanished, setView]);
  if (aside) return null;
  if (!webhooks) {
    return busy ? (
      <Note>Loading…</Note>
    ) : (
      <GhostButton onClick={loadFirst}>Try again</GhostButton>
    );
  }
  if (view.at === "new" || (view.at === "change" && open)) {
    const id = open?.id ?? null;
    return (
      <WebhookForm
        key={id ?? "new"}
        state={state}
        webhook={open ?? null}
        busy={busy}
        onSave={(input, needsSecret) =>
          void change(
            () => api.saveWebhook(serverId, me.id, id, input),
            (now) =>
              setView({
                at: "one",
                id: now.id,
                made: needsSecret ? "secret" : id ? undefined : "ready",
              }),
          )
        }
        onCancel={() => setView(id ? { at: "one", id } : { at: "list" })}
      />
    );
  }
  if (view.at === "one" && open) {
    return (
      <WebhookDetails
        key={open.id}
        {...props}
        webhook={open}
        made={view.made}
        change={change}
        onEdit={() => setView({ at: "change", id: open.id })}
        onDelete={() => void remove(open.id)}
        onBack={() => setView({ at: "list", from: open.id })}
      />
    );
  }
  if (view.at !== "list") return null;
  return (
    <section className="mb-8">
      <Heading>Coming in</Heading>
      <WebhookList
        state={state}
        webhooks={webhooks}
        busy={busy}
        from={view.from}
        vanished={!!view.vanished}
        onOpen={(id) => setView({ at: "one", id })}
        onNew={() => setView({ at: "new" })}
      />
    </section>
  );
}

function WebhookList({
  state,
  webhooks,
  busy,
  from,
  vanished,
  onOpen,
  onNew,
}: {
  state: ServerState;
  webhooks: Webhook[];
  busy: boolean;
  from?: string;
  vanished: boolean;
  onOpen: (id: string) => void;
  onNew: () => void;
}) {
  const is24h = useClock24h();
  const full = webhooks.length >= MAX_WEBHOOKS;
  const gone =
    from !== undefined && !webhooks.some((webhook) => webhook.id === from);
  return (
    <>
      <Note>
        With a webhook, a service such as GitHub or Grafana writes into one
        channel. Whoever has its address can write there, so keep the address
        like a password.
      </Note>
      {gone && (
        <p
          ref={focusIt}
          tabIndex={-1}
          role="status"
          className="mb-3 text-[13.5px] outline-none!"
        >
          {vanished
            ? "Someone else deleted this webhook."
            : "Deleted. Its address no longer works."}
        </p>
      )}
      {webhooks.length === 0 ? (
        <div className="rounded-xl border border-[var(--pc-line)] px-4 py-8 text-center">
          <p className="mb-4 text-[14.5px] text-[var(--pc-text-2)]">
            No service writes here yet.
          </p>
          <PrimaryButton
            className="pointer-coarse:min-h-11"
            disabled={busy}
            onClick={onNew}
          >
            Make a webhook
          </PrimaryButton>
        </div>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <PrimaryButton
              className="pointer-coarse:min-h-11"
              disabled={busy || full}
              onClick={onNew}
            >
              Make a webhook
            </PrimaryButton>
            {full && (
              <span className="text-[13px] text-[var(--pc-text-2)]">
                There are {MAX_WEBHOOKS}, and no more fit in one chat.
              </span>
            )}
          </div>
          <ul className="space-y-1">
            {webhooks.map((webhook) => (
              <li key={webhook.id}>
                <button
                  type="button"
                  ref={webhook.id === from ? focusIt : undefined}
                  onClick={() => onOpen(webhook.id)}
                  className="flex w-full items-start gap-3 rounded-xl border border-[var(--pc-line)] px-3 py-2.5 text-left hover:bg-[var(--pc-hover)]"
                >
                  <WebhookAvatar webhook={webhook} size={36} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14.5px] font-semibold">
                      {webhook.name}
                    </span>
                    <span className="flex flex-wrap items-center gap-x-3 text-[13px] text-[var(--pc-text-2)]">
                      <ChannelName state={state} id={webhook.channelId} />
                      <Standing webhook={webhook} />
                    </span>
                    <LastDelivery webhook={webhook} is24h={is24h} />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

function LastDelivery({
  webhook: { lastAt, lastResult },
  is24h,
}: {
  webhook: Webhook;
  is24h: boolean;
}) {
  return (
    <span className="block text-[12.5px] text-[var(--pc-text-3)]">
      {lastAt ? (
        <>
          Last delivery: {stamp(lastAt, is24h)}
          {lastResult && (
            <>
              ,{" "}
              <span
                className={
                  wentWrong(lastResult) ? "text-[var(--pc-danger)]" : ""
                }
              >
                {resultText(lastResult).toLowerCase()}
              </span>
            </>
          )}
        </>
      ) : (
        "Nothing came yet"
      )}
    </span>
  );
}
