/** Giving a bot that a service answers for to another administrator. */
import { type ReactNode, useState } from "react";
import type { OutgoingWebhook } from "../lib/services-api.js";
import { peopleAmong } from "../lib/bots.js";
import { shortWallet } from "../lib/names.js";
import { isFetched } from "../lib/outgoing.js";
import { can, type ServerState } from "../lib/server.js";
import { Notice } from "./bot-parts.js";
import {
  Confirm,
  Heading,
  Note,
  type PageProps,
  smallSelect,
} from "./settings-parts.js";
import { GhostButton, PrimaryButton } from "./ui.js";

type Props = Pick<PageProps, "me" | "api" | "serverId" | "busy"> & {
  webhook: OutgoingWebhook;
  change: (work: () => Promise<OutgoingWebhook>) => Promise<boolean>;
};

/** What becomes of what the old owner has. `whose` is who accepts. */
function what(webhook: OutgoingWebhook, isForMe: boolean): string {
  const makes = isForMe ? "you make" : "they make";
  const reads = webhook.readsAlongIn?.length
    ? ` It no longer reads along anywhere, until ${isForMe ? "you let" : "they let"} it.`
    : "";
  const address = webhook.ownAddress
    ? ` The address of its own that others send to ends, and ${makes} a new one.`
    : "";
  return whatElse(webhook, isForMe, makes) + reads + address;
}

function whatElse(
  webhook: OutgoingWebhook,
  isForMe: boolean,
  makes: string,
): string {
  return isFetched(webhook)
    ? `Its keys end, and so do the addresses for answers. Messages that still wait end with a note in the chat. It works again once ${makes} a key for a program of ${isForMe ? "your" : "their"} own.`
    : `Its messages go on to the same address, ${webhook.host || "which it doesn't have yet"}, ${webhook.hasSecret ? "with the same secret, " : ""}and what waits is still sent there. Answers to earlier messages still come in. Its keys end, so ${makes} new ones where they are needed.`;
}

/** For the administrator to whom it is offered. */
export function Offered({
  webhook,
  owner,
  me,
  api,
  serverId,
  busy,
  change,
}: Props & { owner: string }) {
  return (
    <Notice warns>
      <p>
        <b className="font-semibold">{owner} offers you this bot.</b> If you
        accept, you run it: only you can change it then, and it stops when you
        are no longer an administrator.
      </p>
      <p className="mt-1.5">{what(webhook, true)}</p>
      <div className="mt-2.5 flex flex-wrap gap-2">
        <PrimaryButton
          className="pointer-coarse:min-h-11"
          disabled={busy}
          onClick={() =>
            void change(() =>
              api.services.take(serverId, me.id, webhook.id, {
                // If it is another by now, the server says so.
                seen: webhook.mark ?? "",
              }),
            )
          }
        >
          Accept
        </PrimaryButton>
        <GhostButton
          className="pointer-coarse:min-h-11"
          disabled={busy}
          onClick={() =>
            void change(() =>
              api.services.offer(serverId, me.id, webhook.id, null),
            )
          }
        >
          Decline
        </GhostButton>
      </div>
    </Notice>
  );
}

/** For any administrator, once whoever ran it is none, or can't open the chat. */
export function TakeOver({
  webhook,
  owner,
  me,
  api,
  serverId,
  busy,
  change,
  state,
}: Props & { owner: string; state: ServerState }) {
  return (
    <Notice warns>
      <p className="mb-2">
        {owner} runs it, and{" "}
        {can(state, webhook.madeBy, "ADMINISTRATOR")
          ? "can't open this chat any more"
          : "is no longer an administrator"}
        . You can take it over.
      </p>
      <Confirm
        label="Take it over"
        className="bg-[var(--pc-raised)] text-[var(--pc-text)]! pointer-coarse:min-h-11"
        confirm="Take the bot over"
        busy={busy}
        question="Its address, secret, keys and rights are wiped, and the addresses for answers end. Messages that still wait end with a note in the chat. Its name, its channels and what it wrote stay. It no longer reads along anywhere, and it is paused until you have set it up."
        onConfirm={() =>
          void change(() =>
            api.services.take(serverId, me.id, webhook.id, "OWNER_GONE"),
          )
        }
      />
    </Notice>
  );
}

/** For its owner. */
export function HandOver({
  webhook,
  state,
  me,
  api,
  serverId,
  busy,
  change,
}: Props & { state: ServerState }) {
  const [toId, setToId] = useState("");
  const { offeredTo } = webhook;
  const offer = (to: string | null) =>
    void change(() => api.services.offer(serverId, me.id, webhook.id, to)).then(
      (ok) => ok && setToId(""),
    );
  const others = peopleAmong(state.members).filter(
    ({ id }) =>
      id !== me.id &&
      shortWallet(id) !== null &&
      can(state, id, "ADMINISTRATOR"),
  );
  const nameOf = (id: string) => others.find((one) => one.id === id)?.name;
  let body: ReactNode;
  if (offeredTo) {
    const name = nameOf(offeredTo) ?? webhook.offeredToName ?? "someone";
    body = (
      <>
        <Note>
          Offered to {name}, who sees it here in the settings. Until they
          accept, it is yours. If you change its settings, the offer ends.
        </Note>
        <GhostButton
          className="bg-[var(--pc-raised)] text-[var(--pc-text)]! pointer-coarse:min-h-11"
          disabled={busy}
          onClick={() => offer(null)}
        >
          Take the offer back
        </GhostButton>
      </>
    );
  } else if (others.length === 0) {
    body = (
      <Note>
        Only another administrator can run it, and there is none in this chat.
      </Note>
    );
  } else {
    const chosen = nameOf(toId);
    body = (
      <>
        <Note>
          Another administrator can run it in your place, once they accept.
        </Note>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="To whom"
            className={`${smallSelect} min-w-0 max-md:flex-1! pointer-coarse:min-h-11`}
            value={chosen ? toId : ""}
            disabled={busy}
            onChange={(e) => setToId(e.target.value)}
          >
            <option value="">Choose an administrator</option>
            {others.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </div>
        {chosen && (
          <div className="mt-3">
            <Notice>
              When {chosen} accepts, only they can change it.{" "}
              {what(webhook, false)}
            </Notice>
            <PrimaryButton
              className="pointer-coarse:min-h-11"
              disabled={busy}
              onClick={() => offer(toId)}
            >
              Offer it to {chosen}
            </PrimaryButton>
          </div>
        )}
      </>
    );
  }
  return (
    <section>
      <Heading>Hand it over</Heading>
      {body}
    </section>
  );
}
