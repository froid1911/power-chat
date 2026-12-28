import { voice, type VoiceState } from "../lib/voice.js";
import { callWarnings } from "../lib/call-watch.js";

export function CallWarnings({ call }: { call: VoiceState }) {
  return callWarnings(call).map(({ kind, text }) => (
    <div
      key={kind ?? "notice"}
      role="status"
      className="flex w-full shrink-0 items-center gap-2 rounded-xl bg-[#573918] px-3 py-2 text-sm text-white"
    >
      <span className="flex-1">{text}</span>
      {kind && (
        <button
          type="button"
          className="rounded-full bg-white px-3 py-2 font-semibold text-black"
          onClick={() => voice.retry(kind)}
        >
          Try again
        </button>
      )}
    </div>
  ));
}
