/**
 * Who can see a channel, set the way a drive is shared: a channel is public
 * or private, and a private one lists who may read, post or manage it.
 */
import { useState } from "react";
import type { KnownBot } from "../lib/bot-directory.js";
import { peopleAmong } from "../lib/bots.js";
import { isBot } from "../lib/bots.js";
import {
  can,
  channelLevel,
  type AccessLevel,
  type Channel,
  type Member,
  type ServerState,
} from "../lib/server.js";
import { CloseIcon, LockIcon } from "./icons.js";
import { Listening } from "./Listening.js";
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

function matches(member: Member, query: string): boolean {
  return member.name.toLowerCase().includes(query.trim().toLowerCase());
}

/** A searchable list of members to tick, for choosing who joins a private channel. */
export function MemberChecklist({
  members,
  selected,
  onChange,
}: {
  members: Member[];
  selected: Set<string>;
  onChange: (selected: Set<string>) => void;
}) {
  const [query, setQuery] = useState("");
  const shown = members.filter((m) => matches(m, query));
  return (
    <div>
      <input
        className={inputClass}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search members"
        aria-label="Search members"
      />
      <ul className="pc-scroll mt-2 max-h-44 overflow-y-auto rounded-lg border border-[var(--pc-line)]">
        {shown.length === 0 && (
          <li className="px-3 py-3 text-[13px] text-[var(--pc-text-3)]">
            {members.length === 0
              ? "No one else is on this server yet."
              : "No one by that name."}
          </li>
        )}
        {shown.map((member) => {
          const on = selected.has(member.id);
          return (
            <li key={member.id}>
              <label className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-[var(--pc-hover)] pointer-coarse:min-h-11">
                <input
                  type="checkbox"
                  checked={on}
                  onChange={() => {
                    const next = new Set(selected);
                    if (on) next.delete(member.id);
                    else next.add(member.id);
                    onChange(next);
                  }}
                  className="h-4 w-4 accent-[var(--pc-amber)]"
                />
                <Avatar
                  userId={member.id}
                  name={member.name}
                  color={member.avatarColor}
                  size={26}
                />
                <span className="truncate text-[14px]">{member.name}</span>
                <AuthorBadge authorId={member.id} />
              </label>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function ChannelAccessDialog({
  state,
  channel,
  meId,
  bots,
  onManage,
  onClose,
}: {
  state: ServerState;
  channel: Channel;
  meId: string;
  /** Those of the chat, whoever answers for them. */
  bots: readonly KnownBot[];
  onManage: (actions: Action[]) => Promise<void>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [addLevel, setAddLevel] = useState<AccessLevel>("WRITE");

  const isPrivate = channel.private === true;
  const access = channel.access ?? [];
  const managesAll = can(state, meId, "MANAGE_CHANNELS");
  const listed = new Set(access.map((a) => a.memberId));
  // A private channel has an entry for those that are members.
  const listening = bots.filter(
    ({ id, channelIds }) => channelIds.includes(channel.id) && !listed.has(id),
  );
  const byId = new Map(state.members.map((m) => [m.id, m]));
  const candidates = peopleAmong(state.members)
    .filter((m) => !listed.has(m.id) && matches(m, query))
    .slice(0, 6);
  const name = channel.kind === "VOICE" ? channel.name : `#${channel.name}`;

  const run = async (actions: Action[]) => {
    setBusy(true);
    setError(null);
    try {
      await onManage(actions);
    } catch (err) {
      setError((err as Error).message);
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
              ? "Only the people below can see it and its history."
              : "Everyone on this server can see it. Make it private to choose who can."}
          </p>
        </div>
        <Switch
          label="Private channel"
          checked={isPrivate}
          disabled={busy}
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

      <Listening bots={listening} meId={meId} />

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
