import type { CSSProperties } from "react";
import { clock } from "../lib/recordings.js";
import { PauseIcon, PlayIcon, SpeakerIcon, SpeakerOffIcon } from "./icons.js";

export function VideoControls({
  paused,
  muted,
  time,
  duration,
  loaded,
  toggle,
  mute,
  seek,
}: {
  paused: boolean;
  muted: boolean;
  time: number;
  duration: number;
  /** How far it has loaded from here, in seconds. */
  loaded: number;
  toggle: () => void;
  mute: () => void;
  seek: (seconds: number) => void;
}) {
  const at = clock(time * 1000);
  const end = clock(duration * 1000);
  const share = (seconds: number) =>
    `${duration ? Math.min(100, (100 * seconds) / duration) : 0}%`;
  return (
    <div
      className="pc-video-controls"
      onTouchStart={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        aria-label={paused ? "Play" : "Pause"}
        onClick={toggle}
      >
        {paused ? <PlayIcon size={19} /> : <PauseIcon size={18} />}
      </button>
      <span className="pc-video-time">
        {at} / {end}
      </span>
      <input
        type="range"
        min={0}
        max={duration}
        step={0.1}
        value={time}
        className="cursor-pointer"
        style={
          { "--at": share(time), "--loaded": share(loaded) } as CSSProperties
        }
        aria-label="Seek"
        aria-valuetext={`${at} of ${end}`}
        onKeyDown={(e) => e.stopPropagation()}
        onChange={(e) => seek(e.currentTarget.valueAsNumber)}
      />
      <button
        type="button"
        aria-label={muted ? "Unmute" : "Mute"}
        onClick={mute}
      >
        {muted ? <SpeakerOffIcon size={18} /> : <SpeakerIcon size={18} />}
      </button>
    </div>
  );
}
