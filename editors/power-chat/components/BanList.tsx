/** Who is banned, what stays open to them, and letting them in again. */
import type { ChatApi, Moderation } from "../lib/api.js";
import { banNotes, closesAll } from "../lib/bans.js";
import { shortId } from "../lib/server.js";
import { Heading, Note } from "./settings-parts.js";
import { GhostButton } from "./ui.js";

export function BanList({
  api,
  serverId,
  meId,
  bans,
  nameOf,
  busy,
  onChange,
}: {
  api: ChatApi;
  serverId: string;
  meId: string;
  bans: Moderation["bans"];
  nameOf: (id: string) => string;
  busy: boolean;
  /** Does the work, then loads the list anew. */
  onChange: (work: () => Promise<void>) => void;
}) {
  if (bans.length === 0) {
    return (
      <section>
        <Heading>Banned</Heading>
        <Note>Nobody. You can ban someone under People.</Note>
      </section>
    );
  }
  return (
    <section>
      <Heading>Banned</Heading>
      <Note>
        {closesAll(bans)
          ? "They can't use this chat on any device, also not after signing in again. Unbanning gives them back what the ban took."
          : "They can't use this chat. Unbanned, they can join it again."}
      </Note>
      <ul className="space-y-1">
        {bans.map((ban) => {
          const who = ban.userName || "Unknown";
          return (
            <li
              key={ban.userId}
              className="flex items-start gap-3 rounded-xl border border-[var(--pc-line)] px-3 py-2"
            >
              <span className="min-w-0 flex-1 text-[14px]">
                <span className="font-semibold">{who}</span>{" "}
                <span className="font-mono text-[12px] text-[var(--pc-text-3)]">
                  {shortId(ban.userId)}
                </span>
                <span className="block text-[12.5px] text-[var(--pc-text-2)]">
                  {new Date(ban.bannedAt).toLocaleDateString()} by{" "}
                  {nameOf(ban.bannedBy)}
                  {ban.reason && `: ${ban.reason}`}
                </span>
                {banNotes(ban).map(({ text, open, warns }) => (
                  <span
                    key={text}
                    className={`mt-1 block text-[12.5px] ${
                      open || warns
                        ? "text-[var(--pc-danger)]"
                        : "text-[var(--pc-text-2)]"
                    }`}
                  >
                    {text}
                    {open && (
                      <button
                        type="button"
                        disabled={busy}
                        aria-label={`Take away drive access of ${who}`}
                        onClick={() =>
                          onChange(() =>
                            api.closeDrive(serverId, meId, ban.userId),
                          )
                        }
                        className="ml-1 font-semibold underline"
                      >
                        Take it away
                      </button>
                    )}
                  </span>
                ))}
              </span>
              <GhostButton
                disabled={busy}
                aria-label={`Unban ${who}`}
                onClick={() =>
                  onChange(() => api.unban(serverId, meId, ban.userId))
                }
              >
                Unban
              </GhostButton>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
