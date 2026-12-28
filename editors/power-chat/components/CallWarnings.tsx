import { voice, type VoiceState } from "../lib/voice.js";
import { callWarnings } from "../lib/call-watch.js";

export function CallWarnings({
  call,
  stacked = false,
}: {
  call: VoiceState;
  /** Beside the channels it's narrow: the words, and the button under them. */
  stacked?: boolean;
}) {
  return callWarnings(call).map(({ kind, title, text }) => (
    <div
      key={kind ?? "notice"}
      role="status"
      className={`flex shrink-0 gap-2 rounded-xl bg-[#573918] text-sm text-white ${stacked ? "mx-2 mb-2 flex-col p-3" : "w-full items-center px-3 py-2"}`}
    >
      <div className={stacked ? "" : "min-w-0 flex-1"}>
        {title && <strong className="block font-semibold">{title}</strong>}
        <span className={title ? "text-[13px] text-white/85" : ""}>{text}</span>
      </div>
      {kind && (
        <button
          type="button"
          className={`rounded-full bg-white px-3 py-2 font-semibold text-black ${stacked ? "w-full pointer-coarse:min-h-11!" : ""}`}
          onClick={() => voice.retry(kind)}
        >
          Try again
        </button>
      )}
    </div>
  ));
}
