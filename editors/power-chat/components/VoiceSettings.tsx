/** What this device does with the microphone before anyone hears it. */
import { useVoiceOptions, voiceOptions } from "../lib/voice-options.js";
import { useVoice, type MicReport } from "../lib/voice.js";
import { Modal, Switch } from "./ui.js";

const said = (value: boolean | string | undefined) =>
  value === undefined ? "unknown" : value === true ? "on" : value || "off";

function Report({ mic, phone }: { mic: MicReport; phone: boolean }) {
  return (
    <>
      Echo cancellation: {said(mic.echoCancellation)}. Browser's noise
      suppression: {said(mic.noiseSuppression)}. Volume control:{" "}
      {said(mic.autoGainControl)}.{" "}
      {phone
        ? `Echo guard: ${said(mic.guard)}.`
        : `Background noise: ${mic.denoise ? "suppressed" : "not suppressed"}.`}
    </>
  );
}

export function VoiceSettings({ onClose }: { onClose: () => void }) {
  const { guard, denoise } = useVoiceOptions();
  const { mic, phase } = useVoice();
  const { phone } = voiceOptions;
  return (
    <Modal title="Voice settings" onClose={onClose}>
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-[15px] font-medium">
            {phone ? "Echo guard" : "Suppress background noise"}
          </p>
          <p className="mt-1 text-[14px] leading-5 text-[var(--pc-text-2)]">
            {phone
              ? "Turns your microphone down while others speak, so that they don't hear themselves. Speak up to be heard over them."
              : "Takes out typing, fans and the like, more than your browser does. All on this device."}
          </p>
        </div>
        {phone ? (
          <Switch
            label="Echo guard"
            checked={guard}
            onChange={(on) => voiceOptions.set({ guard: on })}
          />
        ) : (
          <Switch
            label="Suppress background noise"
            checked={denoise}
            onChange={(on) => voiceOptions.set({ denoise: on })}
          />
        )}
      </div>
      {phone && (
        <p className="mt-4 text-[14px] leading-5 text-[var(--pc-text-2)]">
          Others still hear an echo? Use headphones, or turn the volume down.
        </p>
      )}
      <p
        data-mic-report
        className="mt-4 border-t border-[var(--pc-line)] pt-3 text-[13px] leading-5 text-[var(--pc-text-3)]"
      >
        {mic ? (
          <Report mic={mic} phone={phone} />
        ) : phase === "connected" ? (
          "Unmute to see what your microphone goes through."
        ) : (
          "Join a voice room and unmute to see what your microphone goes through."
        )}
      </p>
    </Modal>
  );
}
