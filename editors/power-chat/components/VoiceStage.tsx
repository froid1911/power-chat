import type { PresenceUser } from "../lib/api.js";
import type { Me } from "../lib/identity.js";
import type { Channel } from "../lib/server.js";
import type { VoiceState } from "../lib/voice.js";
import {
  MenuIcon,
  MicIcon,
  MicOffIcon,
  PhoneOffIcon,
  SpeakerIcon,
} from "./icons.js";
import { Avatar } from "./ui.js";

export function VoiceStage({
  channel,
  me,
  presence,
  available,
  call,
  muted,
  onJoin,
  onLeave,
  onHear,
  onToggleMute,
  onOpenNav,
}: {
  channel: Channel;
  me: Me;
  presence: PresenceUser[];
  /** Whether this Switchboard has a voice server; null until it answered. */
  available: boolean | null;
  /** The page's call, when it is in this channel. */
  call: VoiceState | null;
  muted: boolean;
  onJoin: () => void;
  onLeave: () => void;
  /** Lets the browser play the sound it held back. */
  onHear: () => void;
  onToggleMute: () => void;
  /** Opens the channel list, which is a drawer on a phone. */
  onOpenNav?: () => void;
}) {
  const people = presence.filter((p) => p.voiceChannelId === channel.id);
  const phase = call?.phase ?? "idle";
  const joined = phase === "connected" || phase === "reconnecting";
  const note =
    available === false
      ? "Voice isn't set up on this Switchboard. Whoever runs it can add a voice server."
      : phase === "failed"
        ? call?.problem
        : phase === "reconnecting"
          ? "Reconnecting…"
          : joined && !call?.canTalk
            ? "You can listen here. Talking takes write access to this channel."
            : joined && call?.micProblem
              ? call.micProblem
              : joined && muted
                ? "Your mic is off."
                : phase === "idle" && available
                  ? "You join with your mic off."
                  : null;

  return (
    <section
      className="flex min-w-0 flex-1 flex-col bg-[#15121e]"
      aria-label={`Voice channel ${channel.name}`}
    >
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-black/30 px-4 max-md:px-2!">
        {onOpenNav && (
          <button
            type="button"
            aria-label="Channels"
            title="Channels"
            onClick={onOpenNav}
            className="rounded-md p-1.5 text-[var(--pc-text-2)] hover:bg-[var(--pc-hover)] hover:text-[var(--pc-text)] md:hidden!"
          >
            <MenuIcon size={22} />
          </button>
        )}
        <SpeakerIcon size={22} className="text-[var(--pc-text-3)]" />
        <h1 className="text-[16px] font-semibold">{channel.name}</h1>
        <span className="text-[13px] text-[var(--pc-text-3)]">
          {people.length === 0
            ? "Nobody here yet"
            : `${people.length} here now`}
        </span>
      </header>
      <div className="flex flex-1 flex-col items-center justify-center gap-8 p-8">
        {people.length === 0 ? (
          <div className="text-center">
            <p className="pc-display text-[22px] font-semibold">
              It's quiet in {channel.name}
            </p>
            <p className="mt-2 text-[15px] text-[var(--pc-text-2)]">
              {available === false
                ? "It has no sound yet."
                : "Join and others will see you here right away."}
            </p>
          </div>
        ) : (
          <div className="grid w-full max-w-4xl grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-4">
            {people.map((person) => {
              const isMe = person.userId === me.id;
              const talking = joined && !!call?.speaking.has(person.userId);
              return (
                <div
                  key={person.userId}
                  className="relative flex aspect-video flex-col items-center justify-center gap-3 rounded-2xl bg-[var(--pc-side)]"
                  style={{
                    background: `radial-gradient(80% 90% at 50% 30%, color-mix(in oklab, ${person.avatarColor ?? "#7a7290"} 24%, #211c2e), #1d1829)`,
                  }}
                >
                  <Avatar
                    name={person.userName}
                    color={person.avatarColor}
                    size={80}
                    speaking={talking}
                  />
                  <span className="flex items-center gap-1.5 rounded-md bg-black/35 px-2 py-0.5 text-[13.5px] font-medium">
                    {person.muted && (
                      <MicOffIcon
                        size={14}
                        className="text-[var(--pc-danger)]"
                      />
                    )}
                    {person.userName}
                    {isMe && (
                      <span className="text-[var(--pc-text-3)]">(you)</span>
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        )}
        <div className="flex items-center gap-3">
          {joined ? (
            <>
              {call?.canTalk && (
                <button
                  type="button"
                  onClick={onToggleMute}
                  aria-label={muted ? "Unmute" : "Mute"}
                  className={`flex h-12 w-12 items-center justify-center rounded-full ${muted ? "bg-[var(--pc-danger)] text-[#2a0a10]" : "bg-[var(--pc-raised)] text-[var(--pc-text)]"}`}
                >
                  {muted ? <MicOffIcon size={22} /> : <MicIcon size={22} />}
                </button>
              )}
              {call?.silenced && (
                <button
                  type="button"
                  onClick={onHear}
                  className="flex h-12 items-center gap-2 rounded-full bg-[var(--pc-amber)] px-5 font-semibold text-[var(--pc-amber-ink)]"
                >
                  <SpeakerIcon size={20} /> Turn on sound
                </button>
              )}
              <button
                type="button"
                onClick={onLeave}
                className="flex h-12 items-center gap-2 rounded-full bg-[var(--pc-danger)] px-5 font-semibold text-[#2a0a10]"
              >
                <PhoneOffIcon size={20} /> Leave
              </button>
            </>
          ) : phase === "connecting" ? (
            <button
              type="button"
              onClick={onLeave}
              className="h-12 rounded-full bg-[var(--pc-raised)] px-6 font-semibold text-[var(--pc-text)]"
            >
              Connecting… Cancel
            </button>
          ) : available ? (
            <button
              type="button"
              onClick={onJoin}
              className="h-12 rounded-full bg-[var(--pc-teal)] px-6 font-semibold text-[#06231f] hover:brightness-110"
            >
              {phase === "failed" ? "Join again" : `Join ${channel.name}`}
            </button>
          ) : null}
        </div>
        <p
          role="status"
          className="min-h-10 max-w-md text-center text-[13px] text-[var(--pc-text-3)]"
        >
          {note}
        </p>
      </div>
    </section>
  );
}
