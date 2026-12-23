import type { PresenceUser } from "../lib/api.js";
import {
  channelLevel,
  topRole,
  type Channel,
  type Member,
  type ServerState,
} from "../lib/server.js";
import { shortWallet } from "../lib/names.js";
import { SpeakerIcon } from "./icons.js";
import { Avatar } from "./ui.js";

export function MemberList({
  state,
  presence,
  channel,
  onPick,
}: {
  state: ServerState;
  presence: PresenceUser[];
  /** A private channel lists only the members who can see it. */
  channel?: Channel;
  /** Opens a member's card. */
  onPick: (member: Member) => void;
}) {
  const online = new Map(presence.map((p) => [p.userId, p]));
  const groups = new Map<
    string,
    { label: string; color?: string; members: Member[] }
  >();
  const hoisted = state.roles.filter((r) => r.hoist && r.id !== "everyone");
  for (const role of hoisted)
    groups.set(role.id, { label: role.name, color: role.color, members: [] });
  groups.set("online", { label: "Online", members: [] });
  groups.set("offline", { label: "Offline", members: [] });

  const members = channel?.private
    ? state.members.filter((m) => channelLevel(state, m.id, channel) !== "NONE")
    : state.members;
  for (const member of members) {
    const role = hoisted.find((r) => member.roleIds.includes(r.id));
    if (!online.has(member.id)) groups.get("offline")!.members.push(member);
    else if (role) groups.get(role.id)!.members.push(member);
    else groups.get("online")!.members.push(member);
  }

  return (
    <aside
      aria-label="Members"
      className="pc-scroll w-[248px] shrink-0 overflow-y-auto bg-[var(--pc-side)] px-2 pb-4 pt-5"
    >
      {[...groups.entries()].map(([id, group]) => {
        if (group.members.length === 0) return null;
        return (
          <section key={id} className="mb-5">
            <h3 className="mb-1 px-2 text-[12.5px] font-semibold text-[var(--pc-text-3)]">
              {group.label}, {group.members.length}
            </h3>
            <ul>
              {group.members
                .slice()
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((member) => {
                  const live = online.get(member.id);
                  const role = topRole(state, member);
                  const voice = live?.voiceChannelId
                    ? state.channels.find((c) => c.id === live.voiceChannelId)
                    : undefined;
                  return (
                    <li key={member.id}>
                      <button
                        type="button"
                        onClick={() => onPick(member)}
                        // Who a name belongs to: their wallet, or a guest.
                        title={`${member.name} · ${shortWallet(member.id) ?? "guest"}`}
                        className={`flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-left hover:bg-[var(--pc-hover)] ${live ? "" : "opacity-45"}`}
                      >
                        <Avatar
                          userId={member.id}
                          name={member.name}
                          color={member.avatarColor}
                          size={32}
                          status={live ? "online" : null}
                        />
                        <span className="min-w-0">
                          <span
                            className="block truncate text-[14.5px] font-medium"
                            style={{ color: role?.color }}
                          >
                            {member.name}
                          </span>
                          <span className="block truncate font-mono text-[11px] text-[var(--pc-text-3)]">
                            {shortWallet(member.id) ?? "guest"}
                          </span>
                          {voice && (
                            <span className="flex items-center gap-1 text-[12px] text-[var(--pc-teal)]">
                              <SpeakerIcon size={12} /> {voice.name}
                            </span>
                          )}
                        </span>
                      </button>
                    </li>
                  );
                })}
            </ul>
          </section>
        );
      })}
    </aside>
  );
}
