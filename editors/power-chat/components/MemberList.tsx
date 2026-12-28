import { memo, type ReactNode } from "react";
import { isBot } from "../lib/bots.js";
import type { PresenceUser } from "../lib/api.js";
import {
  type KnownBot,
  placeOf,
  readsAlongIn,
  type ServiceBot,
} from "../lib/bot-directory.js";
import {
  channelLevel,
  topRole,
  type Channel,
  type Member,
  type ServerState,
} from "../lib/server.js";
import { shortWallet } from "../lib/names.js";
import { ChannelIcon } from "./ChannelIcon.js";
import { ShareIcon, SpeakerIcon } from "./icons.js";
import { PersonButton } from "./ProfileCard.js";
import { AuthorBadge, Avatar } from "./ui.js";

const READS = "Reads along here";

type Group = { label: string; color?: string; rows: Row[] };
type Row =
  | { is: "MEMBER"; id: string; name: string; member: Member }
  | { is: "SERVICE"; id: string; name: string; bot: ServiceBot };

/** Kept while nothing in it changes: it is long, and what is around it changes often. */
export const MemberList = memo(function MemberList({
  state,
  presence,
  channel,
  bots,
}: {
  state: ServerState;
  presence: PresenceUser[];
  /** A private channel lists only the members who can see it. */
  channel?: Channel;
  /** The bots of the chat, whoever answers for them. */
  bots: readonly KnownBot[];
}) {
  const online = new Map(presence.map((p) => [p.userId, p]));
  const known = new Map(bots.map((bot) => [bot.id, bot]));
  const groups = new Map<string, Group>();
  const hoisted = state.roles.filter((r) => r.hoist && r.id !== "everyone");
  for (const role of hoisted)
    groups.set(role.id, { label: role.name, color: role.color, rows: [] });
  groups.set("online", { label: "Online", rows: [] });
  groups.set("bots", { label: "Bots", rows: [] });
  groups.set("offline", { label: "Offline", rows: [] });

  const members = channel?.private
    ? state.members.filter((m) => channelLevel(state, m.id, channel) !== "NONE")
    : state.members;
  for (const member of members) {
    const role = hoisted.find((r) => member.roleIds.includes(r.id));
    const group = isBot(member.id)
      ? "bots"
      : !online.has(member.id)
        ? "offline"
        : (role?.id ?? "online");
    const { id, name } = member;
    groups.get(group)!.rows.push({ is: "MEMBER", id, name, member });
  }
  // The bots that a service answers for are no members in the document.
  for (const bot of bots)
    if (
      bot.kind === "SERVICE" &&
      (!channel?.private || bot.channelIds.includes(channel.id))
    )
      groups
        .get("bots")!
        .rows.push({ is: "SERVICE", id: bot.id, name: bot.name, bot });

  return (
    <aside
      aria-label="Members"
      className="pc-scroll w-[248px] shrink-0 overflow-y-auto bg-[var(--pc-side)] px-2 pb-4 pt-5"
    >
      {[...groups.entries()].map(([id, group]) => {
        if (group.rows.length === 0) return null;
        return (
          <section key={id} className="mb-5">
            <h3 className="mb-1 px-2 text-[12.5px] font-semibold text-[var(--pc-text-3)]">
              {group.label}, {group.rows.length}
            </h3>
            <ul>
              {group.rows
                .slice()
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((row) => (
                  <li key={row.id}>
                    {row.is === "SERVICE" ? (
                      <ServiceRow
                        bot={row.bot}
                        isReading={
                          !!channel && readsAlongIn(row.bot, channel.id)
                        }
                      />
                    ) : (
                      <MemberRow
                        member={row.member}
                        isHere={online.has(row.id)}
                        talksIn={online.get(row.id)?.voiceChannelId ?? null}
                        bot={known.get(row.id)}
                        state={state}
                      />
                    )}
                  </li>
                ))}
            </ul>
          </section>
        );
      })}
    </aside>
  );
});

/** Kept too: with every sign of life of one member, the others stay as they are. */
const MemberRow = memo(function MemberRow({
  member,
  isHere,
  talksIn,
  bot,
  state,
}: {
  member: Member;
  isHere: boolean;
  /** The voice channel they are in. */
  talksIn: string | null;
  /** What is known of it, if it is a bot. */
  bot: KnownBot | undefined;
  state: ServerState;
}) {
  const voice = talksIn
    ? state.channels.find((c) => c.id === talksIn)
    : undefined;
  const about = isBot(member.id)
    ? (bot?.purpose ?? "")
    : (shortWallet(member.id) ?? "guest");
  return (
    <Someone
      person={{ ...member, color: member.avatarColor }}
      // Who a name belongs to: their wallet, or a guest.
      title={`${member.name}${about && ` · ${about}`}`}
      // One of an older server says nothing, and isn't asleep.
      awake={isBot(member.id) ? (bot?.awake ?? true) : isHere}
      isOn={isHere || !!bot?.awake}
      nameColor={topRole(state, member)?.color}
    >
      <span
        className={`block truncate text-[var(--pc-text-3)] empty:hidden! ${isBot(member.id) ? "text-[12px]" : "font-mono text-[11px]"}`}
      >
        {about}
      </span>
      {voice && (
        <span className="flex items-center gap-1 text-[12px] text-[var(--pc-teal)]">
          <ChannelIcon channel={voice} size={12} fallback={SpeakerIcon} />{" "}
          {voice.name}
        </span>
      )}
    </Someone>
  );
});

function ServiceRow({
  bot,
  isReading,
}: {
  bot: ServiceBot;
  /** It gets all that people write in the channel that is open. */
  isReading: boolean;
}) {
  const goes = bot.isPulled
    ? `Goes to ${placeOf(bot, "")}`
    : bot.textsGoTo && `Goes to ${bot.textsGoTo}`;
  return (
    <Someone
      person={bot}
      picture={bot.picture}
      title={[bot.name, isReading && READS, bot.purpose, goes]
        .filter(Boolean)
        .join(" · ")}
      awake={bot.awake}
      isOn={bot.awake}
    >
      {isReading && (
        <span className="block truncate text-[12px] font-medium text-[var(--pc-amber)]">
          {READS}
        </span>
      )}
      <span className="block truncate text-[12px] text-[var(--pc-text-3)] empty:hidden!">
        {bot.purpose}
      </span>
      {goes && (
        <span className="flex items-center gap-1 text-[12px] text-[var(--pc-text-3)]">
          <span className="shrink-0">
            <ShareIcon size={12} />
          </span>
          <span className="min-w-0 truncate">{goes}</span>
        </span>
      )}
    </Someone>
  );
}

/** Anyone in the list: a click shows their card. */
function Someone({
  person,
  picture,
  title,
  awake,
  isOn,
  nameColor,
  children,
}: {
  person: { id: string; name: string; color?: string | null };
  picture?: string | null;
  title: string;
  awake: boolean;
  /** Whether they get the dot of somebody who is here. */
  isOn: boolean;
  nameColor?: string;
  children: ReactNode;
}) {
  return (
    <PersonButton
      person={person}
      title={title}
      className={`flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-left hover:bg-[var(--pc-hover)] ${awake ? "" : "opacity-45"}`}
    >
      <Avatar
        userId={person.id}
        name={person.name}
        color={person.color}
        picture={picture}
        size={32}
        status={isOn ? "online" : null}
      />
      <span className="min-w-0">
        <span className="flex items-center gap-1.5">
          <span
            className="min-w-0 truncate text-[14.5px] font-medium"
            style={{ color: nameColor }}
          >
            {person.name}
          </span>
          <AuthorBadge authorId={person.id} />
        </span>
        {children}
      </span>
    </PersonButton>
  );
}
