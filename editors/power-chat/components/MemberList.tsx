import { isBot } from "../lib/bots.js";
import type { PresenceUser } from "../lib/api.js";
import type { OutgoingHere } from "../lib/services-api.js";
import {
  channelLevel,
  topRole,
  type Channel,
  type Member,
  type ServerState,
} from "../lib/server.js";
import { shortWallet } from "../lib/names.js";
import { useBotFaces } from "../lib/profiles.js";
import { SpeakerIcon } from "./icons.js";
import { Listening } from "./Listening.js";
import { PersonButton } from "./ProfileCard.js";
import { AuthorBadge, Avatar } from "./ui.js";

export function MemberList({
  state,
  presence,
  channel,
  outgoing = [],
}: {
  state: ServerState;
  presence: PresenceUser[];
  /** A private channel lists only the members who can see it. */
  channel?: Channel;
  /** The webhooks that listen in it. */
  outgoing?: readonly OutgoingHere[];
}) {
  const faces = useBotFaces();
  const online = new Map(presence.map((p) => [p.userId, p]));
  const groups = new Map<
    string,
    { label: string; color?: string; members: Member[] }
  >();
  const hoisted = state.roles.filter((r) => r.hoist && r.id !== "everyone");
  for (const role of hoisted)
    groups.set(role.id, { label: role.name, color: role.color, members: [] });
  groups.set("online", { label: "Online", members: [] });
  groups.set("bots", { label: "Bots", members: [] });
  groups.set("offline", { label: "Offline", members: [] });

  const members = channel?.private
    ? state.members.filter((m) => channelLevel(state, m.id, channel) !== "NONE")
    : state.members;
  for (const member of members) {
    if (isBot(member.id)) {
      groups.get("bots")!.members.push(member);
      continue;
    }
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
                  const bot = isBot(member.id);
                  const face = faces.get(member.id);
                  // One of an older server says nothing, and isn't asleep.
                  const awake = bot ? (face?.awake ?? true) : !!live;
                  const about = bot
                    ? (face?.purpose ?? "")
                    : (shortWallet(member.id) ?? "guest");
                  const role = topRole(state, member);
                  const voice = live?.voiceChannelId
                    ? state.channels.find((c) => c.id === live.voiceChannelId)
                    : undefined;
                  return (
                    <li key={member.id}>
                      <PersonButton
                        person={{ ...member, color: member.avatarColor }}
                        // Who a name belongs to: their wallet, or a guest.
                        title={`${member.name}${about && ` · ${about}`}`}
                        className={`flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-left hover:bg-[var(--pc-hover)] ${awake ? "" : "opacity-45"}`}
                      >
                        <Avatar
                          userId={member.id}
                          name={member.name}
                          color={member.avatarColor}
                          size={32}
                          status={live || face?.awake ? "online" : null}
                        />
                        <span className="min-w-0">
                          <span className="flex items-center gap-1.5">
                            <span
                              className="min-w-0 truncate text-[14.5px] font-medium"
                              style={{ color: role?.color }}
                            >
                              {member.name}
                            </span>
                            <AuthorBadge authorId={member.id} />
                          </span>
                          <span
                            className={`block truncate text-[var(--pc-text-3)] empty:hidden! ${bot ? "text-[12px]" : "font-mono text-[11px]"}`}
                          >
                            {about}
                          </span>
                          {voice && (
                            <span className="flex items-center gap-1 text-[12px] text-[var(--pc-teal)]">
                              <SpeakerIcon size={12} /> {voice.name}
                            </span>
                          )}
                        </span>
                      </PersonButton>
                    </li>
                  );
                })}
            </ul>
          </section>
        );
      })}
      <Listening
        webhooks={outgoing}
        className="px-2"
        heading="mb-1 text-[12.5px] font-semibold text-[var(--pc-text-3)]"
      />
    </aside>
  );
}
