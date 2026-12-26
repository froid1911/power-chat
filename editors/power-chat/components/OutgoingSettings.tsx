/** The outgoing webhooks of a chat, which send messages to a service. */
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  OutgoingSettings as Settings,
  OutgoingWebhook,
} from "../lib/api.js";
import { useClock24h } from "../lib/clock.js";
import { stamp } from "../lib/format.js";
import {
  changedIn,
  MAX_OUTGOING,
  OUTGOING_RESULTS,
  OUTGOING_STANDINGS,
  whoText,
} from "../lib/outgoing.js";
import { pollWhileSeen } from "../lib/poll.js";
import type { ServerState } from "../lib/server.js";
import { Notice } from "./bot-parts.js";
import { OutgoingDetails } from "./OutgoingDetails.js";
import { OutgoingForm } from "./OutgoingForm.js";
import { Heading, Note, type PageProps } from "./settings-parts.js";
import { GhostButton, PrimaryButton } from "./ui.js";
import { ChannelName, Doing, focusIt, WebhookAvatar } from "./webhook-parts.js";

/** To notice what is sent, and what another administrator changes. */
const AGAIN_MS = 5000;

export type OutgoingView =
  /**
   * `from` is the webhook that was open, or gone since; `vanished` when
   * someone else deleted it meanwhile.
   */
  | { at: "list"; from?: string; vanished?: boolean }
  | { at: "new" }
  | { at: "one"; id: string; made?: boolean }
  | { at: "change"; id: string };

export function OutgoingSettings({
  view,
  aside,
  onView: setView,
  ...props
}: PageProps & {
  view: OutgoingView;
  /** The page of an incoming one is open instead. */
  aside: boolean;
  onView: (view: OutgoingView) => void;
}) {
  const { state, me, api, serverId, run, busy } = props;
  /** Null from a server that has none of them. */
  const [settings, setSettings] = useState<Settings | null>();
  const [failed, setFailed] = useState<string | null>(null);
  /** Counts what is changed here: a slower answer can't undo it. */
  const changes = useRef(0);
  const load = useCallback(async () => {
    const before = changes.current;
    const now = await api.outgoingWebhooks(serverId, me.id);
    if (before === changes.current) setSettings(now);
  }, [api, serverId, me.id]);
  const loadFirst = useCallback(() => {
    load().then(
      () => setFailed(null),
      (e: Error) => setFailed(e.message),
    );
  }, [load]);
  useEffect(loadFirst, [loadFirst]);
  const there = !!settings;
  useEffect(() => {
    if (!there) return;
    const timer = pollWhileSeen(
      () => void load().catch(() => undefined),
      AGAIN_MS,
    );
    return () => clearInterval(timer);
  }, [there, load]);

  const put = (among: (all: OutgoingWebhook[]) => OutgoingWebhook[]) =>
    setSettings((now) => now && { ...now, webhooks: among(now.webhooks) });
  /** Changes one of them; what the server answers is what shows. */
  const change = (
    work: () => Promise<OutgoingWebhook>,
    then?: (now: OutgoingWebhook) => void,
  ) =>
    run(async () => {
      changes.current++;
      const now = await work().finally(() => changes.current++);
      put((all) =>
        all.some((w) => w.id === now.id)
          ? all.map((w) => (w.id === now.id ? now : w))
          : [...all, now],
      );
      then?.(now);
    });
  const remove = (id: string) =>
    run(async () => {
      changes.current++;
      await api
        .deleteOutgoingWebhook(serverId, me.id, id)
        .finally(() => changes.current++);
      put((all) => all.filter((w) => w.id !== id));
      setView({ at: "list", from: id });
    });

  const open =
    "id" in view ? settings?.webhooks.find((w) => w.id === view.id) : undefined;
  const vanished = settings && "id" in view && !open ? view.id : null;
  useEffect(() => {
    if (vanished) setView({ at: "list", from: vanished, vanished: true });
  }, [vanished, setView]);

  if (aside || settings === null) return null;
  if (settings && (view.at === "new" || (view.at === "change" && open))) {
    const id = open?.id ?? null;
    return (
      <OutgoingForm
        key={id ?? "new"}
        state={state}
        meId={me.id}
        settings={settings}
        webhook={open ?? null}
        busy={busy}
        onSave={(input) =>
          void change(
            () =>
              api.saveOutgoingWebhook(
                serverId,
                me.id,
                id,
                open ? changedIn(open, input) : input,
              ),
            (now) => setView({ at: "one", id: now.id, made: id === null }),
          )
        }
        onCancel={() => setView(id ? { at: "one", id } : LIST)}
      />
    );
  }
  if (view.at === "one" && open) {
    return (
      <OutgoingDetails
        key={open.id}
        {...props}
        webhook={open}
        hasPublicAddress={settings?.hasPublicAddress ?? true}
        made={!!view.made}
        change={change}
        onEdit={() => setView({ at: "change", id: open.id })}
        onDelete={() => void remove(open.id)}
        onBack={() => setView({ at: "list", from: open.id })}
      />
    );
  }
  if (view.at !== "list") return null;
  return (
    <section>
      <Heading>Going out</Heading>
      <Note>
        A message that starts with its word, such as @fleet, is sent to a
        service, such as t3code, and its answers come back as replies.
      </Note>
      {settings ? (
        <OutgoingList
          state={state}
          settings={settings}
          busy={busy}
          from={view.from}
          vanished={!!view.vanished}
          onOpen={(id) => setView({ at: "one", id })}
          onNew={() => setView({ at: "new" })}
        />
      ) : failed === null ? (
        <Note>Loading…</Note>
      ) : (
        <>
          <p role="alert" className="mb-2 text-[13.5px]">
            {failed}
          </p>
          <GhostButton className="pointer-coarse:min-h-11" onClick={loadFirst}>
            Try again
          </GhostButton>
        </>
      )}
    </section>
  );
}

const LIST = { at: "list" } as const;

export function OutgoingList({
  state,
  settings: { webhooks, available, whyNot },
  busy,
  from,
  vanished,
  onOpen,
  onNew,
}: {
  state: ServerState;
  settings: Settings;
  busy: boolean;
  from?: string;
  vanished: boolean;
  onOpen: (id: string) => void;
  onNew: () => void;
}) {
  const full = webhooks.length >= MAX_OUTGOING;
  const gone =
    from !== undefined && !webhooks.some((webhook) => webhook.id === from);
  const make = (
    <PrimaryButton
      className="pointer-coarse:min-h-11"
      disabled={busy || full}
      onClick={onNew}
    >
      Make an outgoing webhook
    </PrimaryButton>
  );
  return (
    <>
      {gone && (
        <p
          ref={focusIt}
          tabIndex={-1}
          role="status"
          className="mb-3 text-[13.5px] outline-none!"
        >
          {vanished
            ? "Someone else deleted this webhook."
            : "Deleted. Nothing is sent there any more."}
        </p>
      )}
      {!available && (
        <Notice>
          {whyNot ?? "This Switchboard can't send messages to a service."}
        </Notice>
      )}
      {available && webhooks.length === 0 && (
        <div className="rounded-xl border border-[var(--pc-line)] px-4 py-8 text-center">
          <p className="mb-4 text-[14.5px] text-[var(--pc-text-2)]">
            No service gets messages from here yet.
          </p>
          {make}
        </div>
      )}
      {available && webhooks.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-3">
          {make}
          {full && (
            <span className="text-[13px] text-[var(--pc-text-2)]">
              There are {MAX_OUTGOING}, and no more fit in one chat.
            </span>
          )}
        </div>
      )}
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
                <span className="flex flex-wrap items-baseline gap-x-2">
                  <span className="max-w-full truncate text-[14.5px] font-semibold">
                    {webhook.name}
                  </span>
                  <span className="text-[13.5px] [overflow-wrap:anywhere] text-[#ffd08a]">
                    @{webhook.word}
                  </span>
                </span>
                <span className="block text-[13px] [overflow-wrap:anywhere] text-[var(--pc-text-2)]">
                  To {webhook.host}
                </span>
                <span className="flex flex-wrap items-center gap-x-3 text-[13px] text-[var(--pc-text-2)]">
                  {webhook.channelIds.length === 0 && <span>No channel</span>}
                  {webhook.channelIds.map((id) => (
                    <ChannelName key={id} state={state} id={id} />
                  ))}
                </span>
                <span className="flex flex-wrap items-center gap-x-3 text-[13px] text-[var(--pc-text-2)]">
                  <span>{whoText(webhook)}</span>
                  <Doing {...OUTGOING_STANDINGS[webhook.standing]} />
                </span>
                <LastSent webhook={webhook} />
              </span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

function LastSent({
  webhook: { lastAt, lastResult },
}: {
  webhook: OutgoingWebhook;
}) {
  const is24h = useClock24h();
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
                  lastResult === "FAILED" ? "text-[var(--pc-danger)]" : ""
                }
              >
                {OUTGOING_RESULTS[lastResult].toLowerCase()}
              </span>
            </>
          )}
        </>
      ) : (
        "Nothing was sent yet"
      )}
    </span>
  );
}
