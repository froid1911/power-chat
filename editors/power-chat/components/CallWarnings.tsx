import { useAudioSettings } from "../lib/audio-settings.js";
import { voice, type VoiceState } from "../lib/voice.js";
import { callWarnings } from "../lib/call-watch.js";
import { CloseIcon } from "./icons.js";

export function CallWarnings({
  call,
  hint: hints = false,
  stacked = false,
}: {
  call: VoiceState;
  /** Also says that the microphone is off, until it was on once. */
  hint?: boolean;
  /** Beside the channels it's narrow: the words, and the button under them. */
  stacked?: boolean;
}) {
  const { muted, deafened } = useAudioSettings();
  return callWarnings(call, muted || deafened)
    .filter((line) => hints || !line.hint)
    .map(({ kind, hint, title, text, action }) => (
      <div
        key={kind ?? "notice"}
        role="status"
        className={`flex shrink-0 gap-2 rounded-xl text-sm text-white ${hint ? "bg-white/10" : "bg-[#573918]"} ${stacked ? "mx-2 mb-2 flex-col p-3" : "w-full items-center px-3 py-2"}`}
      >
        <div className={stacked ? "" : "min-w-0 flex-1"}>
          {title && <strong className="block font-semibold">{title}</strong>}
          <span className={title ? "text-[13px] text-white/85" : ""}>
            {text}
          </span>
        </div>
        {kind && (
          <button
            type="button"
            className={`shrink-0 rounded-full bg-white px-4 py-2 font-semibold text-black pointer-coarse:min-h-11! ${stacked ? "w-full" : ""}`}
            onClick={() => voice.retry(kind)}
          >
            {action}
          </button>
        )}
        {hint && (
          <button
            type="button"
            aria-label="Hide"
            className="grid size-9 shrink-0 place-items-center rounded-full text-white/70 hover:bg-white/10 pointer-coarse:size-11!"
            onClick={() => voice.hideMicHint()}
          >
            <CloseIcon size={18} />
          </button>
        )}
      </div>
    ));
}
