import { CallWarnings } from "./CallWarnings.js";
import { type ReactNode, useState } from "react";
import type { PresenceUser } from "../lib/api.js";
import { type VoiceState, voice } from "../lib/voice.js";
import type { Me } from "../lib/identity.js";
import {
  can,
  visibleCategories,
  visibleChannels,
  type Channel,
  type ServerState,
} from "../lib/server.js";
import { ChannelIcon } from "./ChannelIcon.js";
import {
  BellIcon,
  ChevronIcon,
  HeadphonesIcon,
  MicIcon,
  MicOffIcon,
  HandIcon,
  PhoneOffIcon,
  ScreenIcon,
  VideoIcon,
  PlusIcon,
  SettingsIcon,
} from "./icons.js";
import { PersonButton } from "./ProfileCard.js";
import { RouteButton } from "./RouteButton.js";
import { Avatar, IconButton } from "./ui.js";

export function ChannelSidebar({
  serverName,
  state,
  channelId,
  me,
  presence,
  hasVoice,
  talks,
  call,
  callOpen,
  talkInCall,
  unread,
  mentionCounts,
  muted,
  deafened,
  onSelect,
  onAddChannel,
  onOpenSettings,
  onOpenNotifications,
  onEditProfile,
  onToggleMute,
  onToggleDeafen,
}: {
  serverName: string;
  state: ServerState;
  channelId: string | null;
  me: Me;
  presence: PresenceUser[];
  /** Whether voice channels, the mic and the headphones are of any use here. */
  hasVoice: boolean;
  /** The direct messages, above the channels. */
  talks: ReactNode;
  /** The page's call, while it is in this server or in a conversation. */
  call: VoiceState | null;
  /** The conversation it is in, if it is in one. */
  /** The call itself is on the screen, with its warnings. */
  callOpen: boolean;
  talkInCall: { name: string; onOpen: () => void } | null;
  unread: Set<string>;
  mentionCounts: Map<string, number>;
  muted: boolean;
  deafened: boolean;
  onSelect: (channel: Channel) => void;
  onAddChannel: (categoryId: string | null) => void;
  onOpenSettings: () => void;
  onOpenNotifications: () => void;
  onEditProfile: () => void;
  onToggleMute: () => void;
  onToggleDeafen: () => void;
}) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const manage = can(state, me.id, "MANAGE_CHANNELS");
  // Private channels show only to the people on them, and to admins.
  const shown = visibleChannels(state, me.id, hasVoice);
  const groups: Array<{
    id: string | null;
    name: string | null;
    channels: Channel[];
  }> = [
    {
      id: null,
      name: null,
      channels: shown.filter((c) => !c.categoryId),
    },
    ...visibleCategories(state, hasVoice).map((category) => ({
      id: category.id,
      name: category.name,
      channels: shown.filter((c) => c.categoryId === category.id),
    })),
  ];
  const inCall =
    call?.phase === "connected" ||
    call?.phase === "reconnecting" ||
    call?.phase === "connecting";
  const voiceChannel = inCall
    ? state.channels.find((c) => c.id === call.target?.channelId)
    : undefined;
  const callPlace =
    (inCall && talkInCall) ||
    (voiceChannel && {
      name: voiceChannel.name,
      onOpen: () => onSelect(voiceChannel),
    });

  const toggle = (id: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <aside className="flex w-[248px] shrink-0 flex-col bg-[var(--pc-side)]">
      <button
        type="button"
        onClick={onOpenSettings}
        className="flex h-14 items-center justify-between gap-2 border-b border-black/25 px-4 text-left transition hover:bg-[var(--pc-hover)]"
        title="Server settings"
      >
        <span className="flex min-w-0 items-center gap-2">
          {state.iconEmoji && (
            <span className="text-[18px] leading-none">{state.iconEmoji}</span>
          )}
          <span className="pc-display truncate text-[15px] font-semibold">
            {serverName}
          </span>
        </span>
        <ChevronIcon size={18} className="shrink-0 text-[var(--pc-text-2)]" />
      </button>

      <div className="pc-scroll flex-1 overflow-y-auto px-2 pb-4 pt-3">
        {talks}
        {groups.map((group) => {
          if (group.id === null && group.channels.length === 0) return null;
          const isCollapsed = group.id !== null && collapsed.has(group.id);
          return (
            <section key={group.id ?? "none"} className="mb-3">
              {group.name && group.id && (
                <div className="group mb-0.5 flex items-center justify-between pr-1">
                  <button
                    type="button"
                    onClick={() => toggle(group.id as string)}
                    className="flex items-center gap-0.5 px-1 py-1 text-[12.5px] font-semibold text-[var(--pc-text-3)] hover:text-[var(--pc-text-2)]"
                    aria-expanded={!isCollapsed}
                  >
                    <ChevronIcon
                      size={12}
                      className="transition-transform"
                      style={{
                        transform: isCollapsed ? "rotate(-90deg)" : undefined,
                      }}
                    />
                    {group.name}
                  </button>
                  {manage && (
                    <IconButton
                      label={`Create a channel in ${group.name}`}
                      className="opacity-0 group-hover:opacity-100! focus:opacity-100! pointer-coarse:opacity-100!"
                      onClick={() => onAddChannel(group.id)}
                    >
                      <PlusIcon size={15} />
                    </IconButton>
                  )}
                </div>
              )}
              {group.channels.map((channel) => {
                const active = channel.id === channelId;
                const isUnread = unread.has(channel.id);
                const mentionsHere = mentionCounts.get(channel.id) ?? 0;
                // A muted one with a mention stays too: ☰ counts it.
                if (isCollapsed && !active && !isUnread && !mentionsHere)
                  return null;
                const occupants =
                  channel.kind === "VOICE"
                    ? presence.filter((p) => p.voiceChannelId === channel.id)
                    : [];
                return (
                  <div key={channel.id}>
                    <button
                      type="button"
                      onClick={() => onSelect(channel)}
                      aria-current={active ? "page" : undefined}
                      className={`group relative mb-px flex w-full items-center gap-1.5 rounded-md px-2 py-[6px] text-left text-[15px] transition-colors ${
                        active
                          ? "bg-[var(--pc-raised)] text-[var(--pc-text)]"
                          : isUnread
                            ? "font-semibold text-[var(--pc-text)] hover:bg-[var(--pc-hover)]"
                            : "text-[var(--pc-text-3)] hover:bg-[var(--pc-hover)] hover:text-[var(--pc-text-2)]"
                      }`}
                    >
                      {isUnread && !active && (
                        <span className="absolute -left-2 top-1/2 h-2 w-1 -translate-y-1/2 rounded-r-full bg-[var(--pc-text)]" />
                      )}
                      <span className="shrink-0 opacity-80">
                        <ChannelIcon channel={channel} size={18} />
                      </span>
                      <span className="truncate">{channel.name}</span>
                      {mentionsHere > 0 && !active && (
                        <span className="ml-auto rounded-full bg-[var(--pc-amber)] px-1.5 text-[11px] font-bold leading-[18px] text-[var(--pc-amber-ink)]">
                          {mentionsHere}
                        </span>
                      )}
                    </button>
                    {occupants.length > 0 && (
                      <ul className="mb-1 ml-7 mt-0.5 space-y-0.5">
                        {occupants.map((user) => (
                          <li key={user.userId}>
                            <PersonButton
                              person={{
                                id: user.userId,
                                name: user.userName,
                                color: user.avatarColor,
                              }}
                              className="flex w-full items-center gap-2 rounded px-1.5 py-0.5 text-left text-[13.5px] text-[var(--pc-text-2)] hover:bg-[var(--pc-hover)]"
                            >
                              <Avatar
                                userId={user.userId}
                                name={user.userName}
                                color={user.avatarColor}
                                size={22}
                                speaking={
                                  voiceChannel?.id === channel.id &&
                                  call?.speaking.has(user.userId)
                                }
                              />
                              <span className="truncate">{user.userName}</span>
                              {user.handSince && (
                                <span
                                  role="img"
                                  aria-label="Hand raised"
                                  className="ml-auto text-[var(--pc-amber)]"
                                >
                                  <HandIcon size={15} />
                                </span>
                              )}
                              {user.muted && (
                                <MicOffIcon
                                  size={14}
                                  className={`text-[var(--pc-danger)] ${user.handSince ? "" : "ml-auto"}`}
                                />
                              )}
                            </PersonButton>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                );
              })}
            </section>
          );
        })}
        {state.channels.length === 0 && (
          <p className="px-2 text-sm text-[var(--pc-text-3)]">
            No channels yet.
            {manage &&
              (state.categories.length > 0
                ? " Add one with the + next to a category."
                : " Add one in the server settings.")}
          </p>
        )}
      </div>

      {callPlace && call && !callOpen && <CallWarnings call={call} stacked />}
      {callPlace && (
        <div className="flex items-center gap-2 border-t border-black/25 bg-[#1d1829] px-3 py-2">
          <div className="min-w-0 flex-1">
            <div
              className={`text-[13px] font-semibold ${call?.phase === "connected" ? "text-[var(--pc-teal)]" : "text-[var(--pc-amber)]"}`}
            >
              {call?.phase === "connected"
                ? talkInCall
                  ? "In a call"
                  : "Voice connected"
                : call?.phase === "reconnecting"
                  ? "Reconnecting…"
                  : "Connecting…"}
            </div>
            <button
              type="button"
              onClick={callPlace.onOpen}
              className="block max-w-full truncate text-[12.5px] text-[var(--pc-text-2)] hover:underline"
            >
              {callPlace.name}
            </button>
            {call?.routeProblem && (
              <p role="status" className="text-[12px] text-[var(--pc-text-2)]">
                {call.routeProblem}
              </p>
            )}
          </div>
          <RouteButton small />
          {call?.camera && (
            <IconButton
              label="Turn off the camera"
              onClick={() => void voice.setCamera(false)}
            >
              <VideoIcon size={19} className="text-[var(--pc-teal)]" />
            </IconButton>
          )}
          {call?.screen && (
            <IconButton
              label="Stop sharing the screen"
              onClick={() => void voice.setScreen(false)}
            >
              <ScreenIcon size={19} className="text-[var(--pc-teal)]" />
            </IconButton>
          )}
          <IconButton
            label={talkInCall ? "Hang up" : "Leave the voice room"}
            onClick={voice.leave}
          >
            <PhoneOffIcon size={19} className="text-[var(--pc-danger)]" />
          </IconButton>
        </div>
      )}

      <div className="flex items-center gap-2 bg-[#1d1829] px-2 py-2">
        <PersonButton
          person={me}
          side="above"
          className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1 py-1 text-left hover:bg-[var(--pc-hover)]"
          title="Your profile"
        >
          <Avatar
            userId={me.id}
            name={me.name}
            color={me.color}
            size={34}
            status="online"
          />
          <span className="min-w-0">
            <span className="block truncate text-[14px] font-semibold leading-tight">
              {me.name}
            </span>
            <span className="block truncate text-[12px] leading-tight text-[var(--pc-text-3)]">
              {me.signedIn
                ? `${me.id.slice(0, 6)}…${me.id.slice(-4)}`
                : "Guest on this browser"}
            </span>
          </span>
        </PersonButton>
        {hasVoice && (
          <>
            <IconButton
              data-call-mic={call && !muted ? true : undefined}
              label={muted ? "Unmute" : "Mute"}
              onClick={onToggleMute}
              active={muted}
            >
              {muted ? (
                <MicOffIcon size={19} className="text-[var(--pc-danger)]" />
              ) : (
                <MicIcon size={19} />
              )}
            </IconButton>
            <IconButton
              label={deafened ? "Undeafen" : "Deafen"}
              onClick={onToggleDeafen}
              active={deafened}
            >
              <HeadphonesIcon
                size={19}
                className={deafened ? "text-[var(--pc-danger)]" : ""}
              />
            </IconButton>
          </>
        )}
        {/* On a phone, where a conversation's header has no bell. */}
        <IconButton
          label="Notifications"
          onClick={onOpenNotifications}
          className="md:hidden!"
        >
          <BellIcon size={19} />
        </IconButton>
        <IconButton label="Edit your profile" onClick={onEditProfile}>
          <SettingsIcon size={19} />
        </IconButton>
      </div>
    </aside>
  );
}
