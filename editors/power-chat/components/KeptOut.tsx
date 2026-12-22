/** Shown instead of the chat to someone the server doesn't let in. */
import { PowerChatMark } from "./icons.js";
import { GhostButton, PrimaryButton } from "./ui.js";

export type Refused = "BANNED" | "MEMBERS_ONLY";

export function KeptOut({
  why,
  onSignIn,
  onRetry,
}: {
  why: Refused;
  onSignIn: () => void;
  onRetry: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-1 flex-col items-center justify-center gap-4 bg-[var(--pc-chat)] p-8 text-center"
    >
      <PowerChatMark size={56} />
      <h1 className="pc-display text-lg font-semibold">
        {why === "BANNED"
          ? "You're banned from this chat"
          : "This chat is for signed-in people"}
      </h1>
      <p className="max-w-md text-[15px] leading-6 text-[var(--pc-text-2)]">
        {why === "BANNED"
          ? "Someone who manages it removed you. Only they can let you in again."
          : "It doesn't take guests. Sign in with Renown to join."}
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        {why === "MEMBERS_ONLY" && (
          <PrimaryButton onClick={onSignIn}>Sign in</PrimaryButton>
        )}
        <GhostButton onClick={onRetry}>Try again</GhostButton>
      </div>
    </div>
  );
}
