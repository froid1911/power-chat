/** Banning someone: what it does, in plain words, before it is done. */
import { useEffect, useState } from "react";
import type { ChatApi } from "../lib/api.js";
import {
  backAsGuest,
  type BanEffect,
  banLines,
  leftOpen,
  type ListedBan,
} from "../lib/bans.js";
import { plainError } from "../lib/plain-error.js";
import type { Member } from "../lib/server.js";
import { Confirm } from "./settings-parts.js";
import { GhostButton, inputClass } from "./ui.js";

type Asked = { effect: BanEffect | null } | { problem: string } | null;

export function BanConfirm({
  api,
  serverId,
  meId,
  member,
  busy,
  onBan,
}: {
  api: ChatApi;
  serverId: string;
  meId: string;
  member: Member;
  busy: boolean;
  onBan: (reason: string, keepGuestsOut: boolean) => void;
}) {
  const [reason, setReason] = useState("");
  const [keepOut, setKeepOut] = useState(false);
  const [asked, setAsked] = useState<Asked>(null);
  const effect = asked && "effect" in asked ? asked.effect : null;
  const offersToKeepOut = !!effect && backAsGuest(effect);
  return (
    <Confirm
      label="Ban from the chat"
      confirm="Ban"
      busy={busy}
      // Not before it is known what it does.
      ready={!!asked && "effect" in asked && !effect?.refused}
      question={
        <>
          <Effect
            api={api}
            serverId={serverId}
            meId={meId}
            member={member}
            asked={asked}
            onAsked={setAsked}
          />
          {offersToKeepOut && !effect.refused && (
            <label className="mb-2 flex cursor-pointer items-center gap-3">
              <input
                type="checkbox"
                checked={keepOut}
                onChange={(e) => setKeepOut(e.target.checked)}
                className="h-4 w-4 accent-[var(--pc-amber)]"
              />
              Keep all guests out from now on, too
            </label>
          )}
          {!effect?.refused && (
            <input
              className={inputClass}
              value={reason}
              maxLength={500}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Reason, for other moderators (optional)"
              aria-label="Reason for the ban"
            />
          )}
        </>
      }
      onConfirm={() => onBan(reason, offersToKeepOut && keepOut)}
    />
  );
}

/** Someone just banned: as the list of bans has them, or null if it couldn't be asked. */
export type JustBanned = { name: string; ban: ListedBan | null };

/** It stands above the list, whose far end may be what one looks at. */
const intoView = (element: HTMLElement | null) =>
  element?.scrollIntoView({ block: "nearest" });

/** Says at once what a ban didn't close, with another try where one helps. */
export function BanLeftOpen({
  banned: { name, ban },
  busy,
  onTakeAway,
  onLookAgain,
  onClose,
}: {
  banned: JustBanned;
  busy: boolean;
  onTakeAway: () => void;
  onLookAgain: () => void;
  onClose: () => void;
}) {
  const left = ban ? leftOpen(ban) : [];
  if (ban && left.length === 0) return null;
  return (
    <section
      ref={intoView}
      role="alert"
      aria-label={`What ${name} can still do`}
      className="mb-3 rounded-xl border border-[var(--pc-danger)]/50 p-3 text-[13.5px]"
    >
      <p className="mb-2">
        {name} is banned from the chat
        {ban
          ? ", but not from everything:"
          : ". Whether they can still open its drive couldn't be looked up."}
      </p>
      {left.length > 0 && (
        <ul className="mb-3 list-disc space-y-1 pl-5">
          {left.map(({ text }) => (
            <li key={text}>{text}</li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        {!ban && (
          <GhostButton type="button" disabled={busy} onClick={onLookAgain}>
            Look again
          </GhostButton>
        )}
        {left.some((note) => note.open) && (
          <GhostButton type="button" disabled={busy} onClick={onTakeAway}>
            Take the access away
          </GhostButton>
        )}
        <GhostButton type="button" onClick={onClose}>
          Close
        </GhostButton>
      </div>
    </section>
  );
}

/** Asks each time it opens: access may have changed since. */
function Effect({
  api,
  serverId,
  meId,
  member,
  asked,
  onAsked,
}: {
  api: ChatApi;
  serverId: string;
  meId: string;
  member: Member;
  asked: Asked;
  onAsked: (asked: Asked) => void;
}) {
  useEffect(() => {
    let open = true;
    onAsked(null);
    api.banEffect(serverId, meId, member.id).then(
      (effect) => open && onAsked({ effect }),
      (e: Error) =>
        open &&
        onAsked({ problem: plainError(e, "look up what a ban would do") }),
    );
    return () => {
      open = false;
    };
  }, [api, serverId, meId, member.id, onAsked]);
  if (!asked) return <p className="mb-2">Looking up what this does…</p>;
  if ("problem" in asked) {
    return (
      <p role="alert" className="mb-2 text-[var(--pc-danger)]">
        {asked.problem}
      </p>
    );
  }
  if (asked.effect?.refused) {
    return (
      <p role="alert" className="mb-2">
        {asked.effect.refused}
      </p>
    );
  }
  return (
    <ul className="mb-3 list-disc space-y-1 pl-5">
      {banLines(member.name, asked.effect).map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}
