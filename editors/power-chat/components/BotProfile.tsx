/** What a bot's card says under its name, and what one can do with it. */
import type { BotFace } from "../lib/api.js";
import { worksOnlyFor } from "../lib/bots.js";
import type { Channel, ServerState } from "../lib/server.js";
import { GhostButton, PrimaryButton } from "./ui.js";

export function BotProfile({
  face,
  state,
  canWrite,
  onMessage,
  onAsk,
  quiet,
}: {
  /** Unknown on an older Switchboard, and until it has answered. */
  face: BotFace | undefined;
  state: ServerState;
  /** Whether the person looking may use direct messages. */
  canWrite: boolean;
  onMessage: (() => void) | null;
  /** Puts a question into the box; null where there is none. */
  onAsk: ((question: string) => void) | null;
  /** In the channel that is open; null where that can't be changed. */
  quiet: { on: boolean; change: (quiet: boolean) => void } | null;
}) {
  if (!face)
    return (
      <p className="mt-3 rounded-xl bg-[var(--pc-chat)] p-3 text-[13.5px] text-[var(--pc-text-2)]">
        A program writes here, and no person.
      </p>
    );
  const channels = state.channels.filter((c) => face.channelIds.includes(c.id));
  const rows: Array<[string, string | null | undefined]> = [
    ["Run by", face.ownerName],
    ["Model", face.modelName],
    ["Texts go to", face.textsGoTo],
    ["Reads", listOf(channels) || "No channel that you see"],
    ["Also reads", face.apps?.join(", ")],
  ];
  const talks = face.directMessages && canWrite && onMessage;
  return (
    <>
      {face.purpose && (
        <p className="mt-0.5 text-[14px] break-words text-[var(--pc-text-2)]">
          {face.purpose}
        </p>
      )}
      <div className="mt-3 space-y-3 rounded-xl bg-[var(--pc-chat)] p-3 text-[13.5px]">
        {!face.awake && (
          <p>{`It can't answer now. ${face.awayWhy ?? ""}`.trim()}</p>
        )}
        {!face.mayAsk && (
          <p>
            {face.directMessages
              ? `${face.name} answers you only in direct messages.`
              : worksOnlyFor(face)}
          </p>
        )}
        <dl className="space-y-1.5">
          {rows.map(
            ([label, value]) =>
              value && (
                <div key={label} className="flex justify-between gap-4">
                  <dt className="shrink-0 text-[var(--pc-text-3)]">{label}</dt>
                  <dd className="min-w-0 text-right break-words">{value}</dd>
                </div>
              ),
          )}
        </dl>
      </div>
      {face.mayAsk && face.examples.length > 0 && (
        <section aria-label="What you can ask" className="mt-3">
          <h3 className="mb-1.5 text-[12.5px] font-semibold text-[var(--pc-text-3)]">
            What you can ask
          </h3>
          <ul className="space-y-1">
            {face.examples.map((question) => (
              <li key={question}>
                {onAsk ? (
                  <button
                    type="button"
                    title="Put it into the box"
                    onClick={() => onAsk(question)}
                    className="w-full rounded-lg border border-[var(--pc-line)] px-3 py-2 text-left text-[13.5px] break-words hover:bg-[var(--pc-hover)]"
                  >
                    {question}
                  </button>
                ) : (
                  <span className="block text-[13.5px] break-words text-[var(--pc-text-2)]">
                    {question}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2 empty:hidden!">
        {talks && (
          <PrimaryButton className="flex-1" onClick={onMessage}>
            Message
          </PrimaryButton>
        )}
        {quiet && (
          <GhostButton
            className="flex-1 bg-[var(--pc-raised)] whitespace-nowrap text-[var(--pc-text)]"
            onClick={() => quiet.change(!quiet.on)}
          >
            {quiet.on ? "Let it answer here again" : "Quiet in this channel"}
          </GhostButton>
        )}
      </div>
      {face.mayAsk && !talks && (
        <p className="mt-3 text-[13px] text-[var(--pc-text-2)]">
          {face.directMessages
            ? "Sign in with Renown to write to it directly."
            : "It takes no direct messages from you. Ask it in a channel."}
        </p>
      )}
    </>
  );
}

function listOf(channels: Channel[]): string {
  return channels.map((c) => `#${c.name}`).join(", ");
}
