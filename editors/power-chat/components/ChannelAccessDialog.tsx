/**
 * Who can see a channel, set the way a drive is shared: a channel is public
 * or private, and a private one lists who may read, post or manage it.
 */
import { useState } from "react";
import type { KnownBot } from "../lib/bot-directory.js";
import { peopleAmong } from "../lib/bots.js";
import { isBot } from "../lib/bots.js";
import { plainError } from "../lib/plain-error.js";
import {
  can,
  channelLevel,
  type AccessLevel,
  type Channel,
  type ServerState,
} from "../lib/server.js";
import { BellIcon, CloseIcon, LockIcon } from "./icons.js";
import { Listening } from "./Listening.js";
import { matches } from "./MemberChecklist.js";
import { listed as inWords } from "./settings-parts.js";
import {
  AuthorBadge,
  Avatar,
  GhostButton,
  IconButton,
  inputClass,
  Modal,
  Switch,
} from "./ui.js";

export const LEVELS: Array<{ value: AccessLevel; label: string }> = [
  { value: "READ", label: "Can read" },
  { value: "WRITE", label: "Can post" },
  { value: "ADMIN", label: "Can manage" },
];

const selectClass =
  "rounded-md border border-[var(--pc-line)] bg-[var(--pc-rail)] px-2 py-1.5 text-[13px] text-[var(--pc-text)] outline-none focus:border-[var(--pc-amber)] disabled:opacity-50";

type Action = { type: string; input: Record<string, unknown> };

export function ChannelAccessDialog({
  state,
  channel,
  meId,
  bots,
  onManage,
  onOpenRoles,
  onClose,
}: {
  state: ServerState;
  channel: Channel;
  meId: string;
  /** Those of the chat, whoever answers for them. */
  bots: readonly KnownBot[];
  onManage: (actions: Action[]) => Promise<void>;
  /** Opens what each role may do. */
  onOpenRoles: () => void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [addLevel, setAddLevel] = useState<AccessLevel>("WRITE");

  const isPrivate = channel.private === true;
  const access = channel.access ?? [];
  const managesAll = can(state, meId, "MANAGE_CHANNELS");
  // Whoever manages it by its list alone can make it public, but not private
  // again: a public channel has no list.
  const mayChange = channelLevel(state, meId, channel) === "ADMIN";
  const listed = new Set(access.map((a) => a.memberId));
  // A private channel has an entry for those that are members.
  const listening = bots.filter(
    ({ id, channelIds }) => channelIds.includes(channel.id) && !listed.has(id),
  );
  const byId = new Map(state.members.map((m) => [m.id, m]));
  const candidates = peopleAmong(state.members)
    .filter((m) => !listed.has(m.id) && matches(m, query))
    .slice(0, 6);
  const callers = state.roles.filter(({ permissions }) =>
    permissions.some((p) => p === "ADMINISTRATOR" || p === "MENTION_EVERYONE"),
  );
  const whoCalls = callers.some(({ id }) => id === "everyone")
    ? "Everyone who can post here."
    : callers.length > 0
      ? `Only people with these roles: ${inWords(callers.map((role) => role.name))}.`
      : "Nobody.";
  const name = channel.kind === "VOICE" ? channel.name : `#${channel.name}`;

  const run = async (actions: Action[]) => {
    setBusy(true);
    setError(null);
    try {
      await onManage(actions);
    } catch (err) {
      setError(plainError(err, "change who can see this channel"));
    } finally {
      setBusy(false);
    }
  };

  const setPrivate = (next: boolean) => {
    const actions: Action[] = [
      {
        type: "SET_CHANNEL_PRIVACY",
        input: { channelId: channel.id, private: next },
      },
    ];
    // Whoever makes a channel private keeps managing it.
    if (next && !listed.has(meId)) {
      actions.push({
        type: "SET_CHANNEL_ACCESS",
        input: { channelId: channel.id, memberId: meId, level: "ADMIN" },
      });
    }
    void run(actions);
  };

  return (
    <Modal title={`Who can see ${name}`} onClose={onClose} width={500}>
      <div className="mb-5 flex items-start gap-3 rounded-xl border border-[var(--pc-line)] p-3.5">
        <span className="mt-0.5 text-[var(--pc-text-2)]">
          <LockIcon size={18} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[14.5px] font-semibold">Private channel</p>
          <p className="text-[13px] text-[var(--pc-text-2)]">
            {isPrivate
              ? `Only the people below can see it and its history.${managesAll ? "" : " If you make it public, you can't make it private again."}`
              : `Everyone on this server can see it. ${mayChange ? "Make it private to choose who can." : "Only people whose role lets them manage channels can make it private."}`}
          </p>
        </div>
        <Switch
          label="Private channel"
          checked={isPrivate}
          disabled={busy || !mayChange}
          onChange={setPrivate}
        />
      </div>

      {isPrivate && (
        <>
          <div className="mb-2 flex gap-2">
            <input
              className={inputClass}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Add people by name"
              aria-label="Add people by name"
            />
            <select
              className={selectClass}
              value={addLevel}
              onChange={(e) => setAddLevel(e.target.value as AccessLevel)}
              aria-label="Access for people you add"
            >
              {LEVELS.map((l) => (
                <option key={l.value} value={l.value}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>
          {query.trim() && (
            <ul className="mb-4 overflow-hidden rounded-lg border border-[var(--pc-line)]">
              {candidates.length === 0 && (
                <li className="px-3 py-2.5 text-[13px] text-[var(--pc-text-3)]">
                  No one else by that name.
                </li>
              )}
              {candidates.map((member) => (
                <li
                  key={member.id}
                  className="flex items-center gap-3 px-3 py-2"
                >
                  <Avatar
                    userId={member.id}
                    name={member.name}
                    color={member.avatarColor}
                    size={26}
                  />
                  <span className="min-w-0 flex-1 truncate text-[14px]">
                    {member.name}
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setQuery("");
                      void run([
                        {
                          type: "SET_CHANNEL_ACCESS",
                          input: {
                            channelId: channel.id,
                            memberId: member.id,
                            level: addLevel,
                          },
                        },
                      ]);
                    }}
                    className="rounded-md px-2.5 py-1 text-[13px] font-semibold text-[var(--pc-amber)] hover:bg-[var(--pc-hover)] disabled:opacity-50"
                  >
                    Add
                  </button>
                </li>
              ))}
            </ul>
          )}

          <p className="mt-4 mb-1.5 text-[13px] font-medium text-[var(--pc-text-2)]">
            People with access
          </p>
          <ul className="pc-scroll max-h-64 overflow-y-auto">
            {access.length === 0 && (
              <li className="py-2 text-[13px] text-[var(--pc-text-3)]">
                No one yet. Add people above.
              </li>
            )}
            {access.map((entry) => {
              const member = byId.get(entry.memberId);
              const self = entry.memberId === meId;
              if (isBot(entry.memberId))
                return (
                  <li
                    key={entry.memberId}
                    className="flex items-center gap-3 py-1.5"
                  >
                    <Avatar
                      userId={entry.memberId}
                      name={member?.name ?? "?"}
                      color={member?.avatarColor}
                      size={30}
                    />
                    <span className="min-w-0 truncate text-[14px]">
                      {member?.name ?? "A bot that left"}
                    </span>
                    <AuthorBadge authorId={entry.memberId} />
                    <span className="ml-auto text-right text-[12.5px] text-[var(--pc-text-3)]">
                      Set under Bots & webhooks
                    </span>
                  </li>
                );
              // Changing your own access could lock you out, unless you
              // manage every channel anyway.
              const locked = busy || (self && !managesAll);
              return (
                <li
                  key={entry.memberId}
                  className="flex items-center gap-3 py-1.5"
                >
                  <Avatar
                    userId={entry.memberId}
                    name={member?.name ?? "?"}
                    color={member?.avatarColor}
                    size={30}
                  />
                  <span className="min-w-0 flex-1 truncate text-[14px]">
                    {member?.name ?? entry.memberId}
                    {self && (
                      <span className="text-[var(--pc-text-3)]"> (you)</span>
                    )}
                  </span>
                  <select
                    className={selectClass}
                    value={entry.level}
                    disabled={locked}
                    aria-label={`Access for ${member?.name ?? entry.memberId}`}
                    onChange={(e) =>
                      void run([
                        {
                          type: "SET_CHANNEL_ACCESS",
                          input: {
                            channelId: channel.id,
                            memberId: entry.memberId,
                            level: e.target.value,
                          },
                        },
                      ])
                    }
                  >
                    {LEVELS.map((l) => (
                      <option key={l.value} value={l.value}>
                        {l.label}
                      </option>
                    ))}
                  </select>
                  <IconButton
                    label={`Remove ${member?.name ?? entry.memberId}`}
                    disabled={locked}
                    onClick={() =>
                      void run([
                        {
                          type: "REMOVE_CHANNEL_ACCESS",
                          input: {
                            channelId: channel.id,
                            memberId: entry.memberId,
                          },
                        },
                      ])
                    }
                  >
                    <CloseIcon size={16} />
                  </IconButton>
                </li>
              );
            })}
          </ul>
          <p className="mt-4 text-[12.5px] text-[var(--pc-text-3)]">
            People whose role lets them manage channels can always see private
            channels.
          </p>
        </>
      )}

      {channel.kind !== "VOICE" && (
        <div className="mt-4 flex items-start gap-3 rounded-xl border border-[var(--pc-line)] p-3.5">
          <span className="mt-0.5 text-[var(--pc-text-2)]">
            <BellIcon size={18} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[14.5px] font-semibold">
              Who can notify everyone with @here
            </p>
            <p className="text-[13px] text-[var(--pc-text-2)] [overflow-wrap:anywhere]">
              {`${whoCalls} It is the same in every channel: a role has “Mention everyone” or not.`}
            </p>
            {can(state, meId, "MANAGE_ROLES") && (
              <button
                type="button"
                onClick={onOpenRoles}
                className="-ml-2.5 mt-1 rounded-md px-2.5 py-1 text-[13px] font-semibold text-[var(--pc-amber)] hover:bg-[var(--pc-hover)]! pointer-coarse:min-h-11!"
              >
                Open Roles
              </button>
            )}
          </div>
        </div>
      )}

      <Listening bots={listening} channelId={channel.id} meId={meId} />

      {error && (
        <p className="mt-3 text-[13px] text-[var(--pc-danger)]">{error}</p>
      )}
      <div className="mt-5 flex items-center justify-between gap-2">
        <span className="text-[12.5px] text-[var(--pc-text-3)]">
          {busy
            ? "Saving…"
            : `You ${describe(channelLevel(state, meId, channel))}.`}
        </span>
        <GhostButton onClick={onClose}>Done</GhostButton>
      </div>
    </Modal>
  );
}

function describe(level: ReturnType<typeof channelLevel>): string {
  switch (level) {
    case "ADMIN":
      return "can manage this channel";
    case "WRITE":
      return "can post here";
    case "READ":
      return "can read this channel";
    default:
      return "can't see this channel";
  }
}
