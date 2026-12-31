/**
 * An address of its own for a bot: what others send there appears as its
 * message, and goes to its service where its owner switched that on. Strangers
 * may have written it, and whoever switches it on is told so first.
 */
import { useCallback, useEffect, useState } from "react";
import type { WebhookDelivery } from "../lib/api.js";
import { EXAMPLE_ARRIVED } from "../lib/connect-guide.js";
import { closedSince, isFetched } from "../lib/outgoing.js";
import { pollWhileSeen } from "../lib/poll.js";
import type { ServerState } from "../lib/server.js";
import type {
  OutgoingWebhook,
  OwnAddress as Own,
} from "../lib/services-api.js";
import { AddressBox, Arrivals } from "./AddressBox.js";
import { Notice } from "./bot-parts.js";
import { Confirm, Heading, Note, type PageProps } from "./settings-parts.js";
import { Field, GhostButton, inputClass, PrimaryButton } from "./ui.js";
import { WebhookGuide } from "./WebhookGuide.js";
import { ChannelName, Doing } from "./webhook-parts.js";

const ACT = "shrink-0 pointer-coarse:min-h-11";
const AGAIN_MS = 5000;
/** As the server counts them. */
const AN_HOUR = 6;

type Props = Pick<PageProps, "me" | "api" | "serverId" | "busy" | "run"> & {
  webhook: OutgoingWebhook;
  /** Null for none yet. */
  address: Own | null;
  state: ServerState;
  /** The name of whoever runs it. */
  owner: string;
  change: (work: () => Promise<OutgoingWebhook>) => Promise<boolean>;
  /** Whether the server makes sure who writes: without that, none has one. */
  provesPeople: boolean;
};

export function OwnAddress(props: Props) {
  const { webhook, address, provesPeople } = props;
  const { name, isMine } = webhook;
  return (
    <section>
      <Heading>An address of its own</Heading>
      <Note>
        Other services, such as GitHub or Grafana, can send something to it.
        What arrives appears in one channel, as a message of {name}.
        {isMine && " Its service only gets it if you switch that on."}
      </Note>
      {!provesPeople ? (
        <Notice>
          Your workspace doesn't check who is writing, so no bot can have an
          address of its own here.
        </Notice>
      ) : !address ? (
        <Make {...props} />
      ) : (
        <There {...props} address={address} />
      )}
    </section>
  );
}

/** The channels it may be told to write in: none that is closed to it. */
function placesOf({ webhook, state }: Pick<Props, "webhook" | "state">) {
  const closed = [...(webhook.quietChannelIds ?? []), ...closedSince(webhook)];
  return state.channels.filter(
    ({ id }) => webhook.channelIds.includes(id) && !closed.includes(id),
  );
}

function ChannelChoice({
  label,
  places,
  value,
  busy,
  onChange,
}: {
  label: string;
  places: ServerState["channels"];
  value: string;
  busy: boolean;
  onChange: (id: string) => void;
}) {
  return (
    <Field label={label}>
      <select
        className={inputClass}
        value={value}
        disabled={busy}
        onChange={(e) => onChange(e.target.value)}
      >
        {places.map((one) => (
          <option key={one.id} value={one.id}>
            {one.private ? "🔒" : "#"} {one.name}
          </option>
        ))}
      </select>
    </Field>
  );
}

function usePut({ api, serverId, me, webhook, state, change }: Props) {
  return (channelId: string) => {
    const isPrivate =
      state.channels.find((one) => one.id === channelId)?.private ?? false;
    void change(() =>
      api.services.putAddress(
        ...([serverId, me.id, webhook.id, channelId, isPrivate] as const),
      ),
    );
  };
}

function Make(props: Props) {
  const { busy } = props;
  const places = placesOf(props);
  const [chosen, setChosen] = useState("");
  const put = usePut(props);
  const channel = places.find(({ id }) => id === chosen) ?? places.at(0);
  if (!channel) {
    return <Notice>It needs a channel first where it can write.</Notice>;
  }
  return (
    <>
      <ChannelChoice
        {...{ places, busy }}
        label="What arrives appears in"
        value={channel.id}
        onChange={setChosen}
      />
      <PrimaryButton
        className="pointer-coarse:min-h-11"
        disabled={busy}
        onClick={() => put(channel.id)}
      >
        Make an address
      </PrimaryButton>
    </>
  );
}

function There(props: Props & { address: Own }) {
  const { webhook, address, state, owner, busy, change } = props;
  const { api, serverId, me, run } = props;
  const { id, name, paused, isMine } = webhook;
  const [shown, setShown] = useState(false);
  const [arrivals, setArrivals] = useState<WebhookDelivery[] | null>(null);
  const load = useCallback(
    () => api.services.arrivals(serverId, me.id, id).then(setArrivals),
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
  const url =
    address.url === null ? null : api.webhookUrl({ url: address.url });
  const isOpen = placesOf(props).some(({ id }) => id === address.channelId);
  return (
    <div className="space-y-3">
      {url !== null && (
        <div>
          <AddressBox address={url} shown={shown} onShow={setShown} />
          <p className="mt-1.5 text-[12.5px] leading-[1.45] text-[var(--pc-text-2)]">
            Give it to the service that is to send something, and to nobody
            else: whoever has it can write into the channel.
          </p>
        </div>
      )}
      <ul className="divide-y divide-[var(--pc-line)] rounded-xl border border-[var(--pc-line)] text-[13.5px]">
        <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
          <span className="text-[var(--pc-text-2)]">Appears in</span>
          <ChannelName state={state} id={address.channelId} />
          {(!isOpen || paused) && (
            <Doing
              text={paused ? "Takes nothing while paused" : "Closed to it now"}
              look="still"
            />
          )}
          <span className="flex-1" />
          {isMine && <Move {...props} />}
        </li>
        <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
          <Doing
            text={
              !address.passesOn
                ? "Doesn't go to its service"
                : paused
                  ? "Goes to its service once it isn't paused"
                  : "Goes to its service, too"
            }
            look={address.passesOn && !paused ? "good" : "still"}
          />
          <span className="flex-1" />
          {isMine && <PassOn {...props} isOpen={isOpen} />}
        </li>
      </ul>
      {isMine && url === null && (
        <Note>Sign in with Renown to see the address, or to change it.</Note>
      )}
      {!isMine && (
        <Note>Only {owner} sees the address, and can change this.</Note>
      )}
      {url !== null && (
        <>
          <WebhookGuide
            webhook={{ signature: "NONE", signatureHeader: null }}
            address={url}
            shown={shown}
            mayBeSigned={false}
          />
          <Example />
        </>
      )}
      <div>
        <h4 className="mb-1 text-[13.5px] font-semibold">
          What arrived lately
        </h4>
        {arrivals === null ? (
          <Note>Loading…</Note>
        ) : arrivals.length === 0 ? (
          <Note>Nothing came yet.</Note>
        ) : (
          <Arrivals deliveries={arrivals} />
        )}
      </div>
      {isMine && (
        <div className="flex flex-wrap gap-2">
          <Confirm
            label="New address"
            describe={`New address for ${name}`}
            className={ACT}
            confirm="Make a new address"
            busy={busy}
            question="The old address stops working at once, and what arrived there and still waits doesn't go to the service any more. Whoever sends here needs the new one."
            onConfirm={() => {
              setShown(false);
              void change(() => api.services.renewAddress(serverId, me.id, id));
            }}
          />
          <Confirm
            label="Take it away"
            describe={`Take the address of ${name} away`}
            className={ACT}
            confirm="Take the address away"
            busy={busy}
            question="The address stops working at once, and can't be had again. The messages that arrived there stay."
            onConfirm={() =>
              void change(() => api.services.removeAddress(serverId, me.id, id))
            }
          />
        </div>
      )}
    </div>
  );
}

/** In another channel, nobody was told that it goes on to the service. */
function Move(props: Props & { address: Own }) {
  const { address, busy } = props;
  const places = placesOf(props).filter(({ id }) => id !== address.channelId);
  const [chosen, setChosen] = useState("");
  const [isOpen, setOpen] = useState(false);
  const put = usePut(props);
  const channel = places.find(({ id }) => id === chosen) ?? places.at(0);
  if (!channel) return null;
  if (!isOpen) {
    return (
      <GhostButton
        className={ACT}
        aria-label="Choose another channel for what arrives"
        disabled={busy}
        onClick={() => setOpen(true)}
      >
        Change
      </GhostButton>
    );
  }
  return (
    <div className="basis-full pt-1">
      <ChannelChoice
        {...{ places, busy }}
        label="From now on in"
        value={channel.id}
        onChange={setChosen}
      />
      {address.passesOn && (
        <Note>
          There, it doesn't go to the service until you switch that on again:
          the people in that channel weren't told of it.
        </Note>
      )}
      <div className="flex flex-wrap gap-2">
        <PrimaryButton
          className="pointer-coarse:min-h-11"
          disabled={busy}
          onClick={() => {
            setOpen(false);
            put(channel.id);
          }}
        >
          Save channel
        </PrimaryButton>
        <GhostButton className={ACT} onClick={() => setOpen(false)}>
          Cancel
        </GhostButton>
      </div>
    </div>
  );
}

function PassOn({
  webhook,
  address,
  state,
  isOpen,
  busy,
  api,
  serverId,
  me,
  change,
}: Props & { address: Own; isOpen: boolean }) {
  const { id, host } = webhook;
  const channel = state.channels.find((one) => one.id === address.channelId);
  const goesTo = isFetched(webhook) ? "your program" : host;
  const switchTo = (on: boolean) => {
    const isPrivate = channel?.private ?? false;
    void change(() =>
      api.services.passOn(serverId, me.id, id, { on, isPrivate }),
    );
  };
  if (address.passesOn) {
    return (
      <GhostButton
        className={ACT}
        aria-label="Stop sending what arrives to the service"
        disabled={busy}
        onClick={() => switchTo(false)}
      >
        Stop
      </GhostButton>
    );
  }
  if (!channel || !isOpen) return null;
  return (
    <Confirm
      label="Let it go to the service"
      className={ACT}
      confirm="Let it go to the service"
      busy={busy}
      ready={!!goesTo}
      question={
        goesTo ? (
          <>
            From now on, what arrives at this address also goes to{" "}
            <b className="font-semibold">{goesTo}</b>: after half a minute, up
            to ten messages together, and at most {AN_HOUR} times an hour. Not
            what arrived before. A note in{" "}
            <b className="font-semibold">{channel.name}</b> tells everyone.
            <span className="mt-1.5 block">
              <b className="font-semibold">
                Strangers may have written it:
              </b>{" "}
              anybody who gets hold of the address, or who writes something that
              the sender passes on, such as the title of an issue. Don't switch
              this on for an agent that has full access to a computer.
            </span>
          </>
        ) : (
          "It has no address to send to yet. Enter one under Change first."
        )
      }
      onConfirm={() => switchTo(true)}
    />
  );
}

function Example() {
  return (
    <details>
      <summary className="cursor-pointer text-[15px] font-semibold">
        What the service gets
      </summary>
      <div className="mt-2">
        <Note>
          Only if what arrives goes to it. It is no order: there is nothing to
          answer to, and <b>saidBy</b> says that a stranger may have written it.
        </Note>
        <pre className="pc-scroll max-h-72 overflow-auto rounded-lg border border-[var(--pc-line)] bg-[var(--pc-rail)] p-3 font-[family-name:var(--pc-mono)] text-[12.5px] leading-5 [font-variant-ligatures:none]">
          {JSON.stringify(EXAMPLE_ARRIVED, null, 2)}
        </pre>
      </div>
    </details>
  );
}
