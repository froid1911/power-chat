import { clock } from "../lib/recordings.js";
import { PauseIcon, PlayIcon, SpeakerIcon, SpeakerOffIcon } from "./icons.js";

export function VideoControls({
  paused,
  muted,
  time,
  duration,
  toggle,
  mute,
  seek,
}: {
  paused: boolean;
  muted: boolean;
  time: number;
  duration: number;
  toggle: () => void;
  mute: () => void;
  seek: (seconds: number) => void;
}) {
  const at = clock(time * 1000);
  const end = clock(duration * 1000);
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
