/** Shown instead of the chat when the session is gone, which would look empty. */
import { pushDevice } from "../lib/push-browser.js";
import { PowerChatMark } from "./icons.js";
import { GhostButton, PrimaryButton } from "./ui.js";

export function SignedOut({
  problem,
  onSignIn,
  onGuest,
}: {
  problem: "ended" | "rejected";
  onSignIn: () => void;
  onGuest: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-1 flex-col items-center justify-center gap-4 bg-[var(--pc-chat)] p-8 text-center"
    >
      <PowerChatMark size={56} />
      <h1 className="pc-display text-lg font-semibold">
        {problem === "ended"
          ? "You're signed out"
          : "Your login isn't accepted right now"}
      </h1>
      <p className="max-w-md text-[15px] leading-6 text-[var(--pc-text-2)]">
        {problem === "ended"
          ? `Your messages are safe. Sign in again to see them and to write${
              pushDevice.isUsed() ? ", and to be notified on this device" : ""
            }.`
          : "This often passes by itself, and then the chat comes back here. If it doesn't, sign in again. Your messages are safe."}
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        <PrimaryButton onClick={onSignIn}>Sign in</PrimaryButton>
        {problem === "ended" && (
          <GhostButton onClick={onGuest}>Go on as a guest</GhostButton>
        )}
      </div>
    </div>
  );
}
