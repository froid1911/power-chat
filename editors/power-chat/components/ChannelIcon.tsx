import { memo, useContext } from "react";
import { ChannelPictures } from "../lib/channel-pictures.js";
import type { Channel } from "../lib/server.js";
import { isPicture } from "../lib/webhooks.js";
import { HashIcon, LockIcon, MegaphoneIcon, SpeakerIcon } from "./icons.js";

export const ChannelIcon = memo(function ChannelIcon({
  channel,
  size = 20,
  fallback: Fallback,
}: {
  channel: Channel;
  size?: number;
  fallback?: typeof HashIcon;
}) {
  const picture = useContext(ChannelPictures)?.byId.get(channel.id);
  if (!isPicture(picture)) {
    if (Fallback) return <Fallback size={size} />;
    if (channel.private) return <LockIcon size={size} />;
    if (channel.kind === "VOICE") return <SpeakerIcon size={size} />;
    if (channel.kind === "ANNOUNCEMENT") return <MegaphoneIcon size={size} />;
    return <HashIcon size={size} />;
  }
  const voice = channel.kind === "VOICE";
  const badge =
    "absolute -bottom-0.5 rounded-full bg-[var(--pc-chat)] text-[var(--pc-text)]";
  const small = Math.max(10, Math.round(size * 0.6));
  return (
    <span
      className="relative flex shrink-0"
      style={{ width: size, height: size }}
    >
      <img
        alt=""
        src={picture}
        width={size}
        height={size}
        className="rounded-[25%] object-cover"
      />
      {channel.private && (
        <>
          <LockIcon
            size={small}
            strokeWidth={2.5}
            className={`${badge} -right-0.5`}
          />
          <span className="sr-only">Private </span>
        </>
      )}
      {voice && (
        <>
          <SpeakerIcon
            size={small}
            strokeWidth={2.5}
            className={`${badge} ${channel.private ? "-left-0.5" : "-right-0.5"}`}
          />
          <span className="sr-only">Voice channel </span>
        </>
      )}
    </span>
  );
});
