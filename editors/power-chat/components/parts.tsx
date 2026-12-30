/** What the chat shows only when someone opens it, each loaded with its first use. */
import type { ReactNode } from "react";
import { loadAgain } from "../lib/load-part.js";
import { useRoomy } from "../lib/narrow.js";
import { loadEmoji } from "./EmojiPicker.js";
import { later } from "./later.js";
import { Modal } from "./ui.js";

const TRY_AGAIN =
  "This couldn't be loaded. Look at your connection, and open it again. If that doesn't help, reload the page: there may be a new version.";

const NotLoaded = () => (
  <p role="alert" className="p-6 text-[14.5px] text-[var(--pc-text-2)]">
    {TRY_AGAIN}
  </p>
);

/** The page grows dark at once, as behind every dialog; the dialog follows. */
function dialog({ onClose }: { onClose?: () => void }, failed: boolean) {
  return failed ? (
    <Modal title="Not loaded" onClose={onClose}>
      <p className="text-[14.5px] text-[var(--pc-text-2)]">{TRY_AGAIN}</p>
    </Modal>
  ) : (
    <div
      className="absolute inset-0 z-50 bg-[#0d0a14]/70 backdrop-blur-[2px]"
      onClick={onClose}
    />
  );
}

export const ServerSettings = later(
  () =>
    loadAgain(() => import("./ServerSettings.js")).then(
      (m) => m.ServerSettings,
    ),
  dialog,
);
export const NotificationSettings = later(
  () =>
    loadAgain(() => import("./NotificationSettings.js")).then(
      (m) => m.NotificationSettings,
    ),
  dialog,
);
export const ChannelAccessDialog = later(
  () =>
    loadAgain(() => import("./ChannelAccessDialog.js")).then(
      (m) => m.ChannelAccessDialog,
    ),
  dialog,
);
export const CreateChannelDialog = later(
  () =>
    loadAgain(() => import("./Dialogs.js")).then((m) => m.CreateChannelDialog),
  dialog,
);
export const ProfileDialog = later(
  () => loadAgain(() => import("./Dialogs.js")).then((m) => m.ProfileDialog),
  dialog,
);
export const RenownProfileDialog = later(
  () =>
    loadAgain(() => import("./Dialogs.js")).then((m) => m.RenownProfileDialog),
  dialog,
);

export const PictureViewer = later(
  () =>
    loadAgain(() => import("./PictureViewer.js")).then((m) => m.PictureViewer),
  ({ onClose }, failed) =>
    failed ? (
      <Modal fixed title="Not loaded" onClose={onClose}>
        <p className="text-[14.5px] text-[var(--pc-text-2)]">{TRY_AGAIN}</p>
      </Modal>
    ) : (
      <div className="fixed inset-0 z-[60]" onClick={onClose} />
    ),
);

/** A panel beside the chat, as wide as it will be. */
const Beside = ({
  width,
  children,
}: {
  width: string;
  children: ReactNode;
}) => (
  <aside className={`${width} shrink-0 border-l border-black/25`}>
    {children}
  </aside>
);

export const ScaleLab = later(
  () => loadAgain(() => import("./ScaleLab.js")).then((m) => m.ScaleLab),
  (_, failed) => (
    <Beside width="w-[460px] bg-[#1d1829]">{failed && <NotLoaded />}</Beside>
  ),
);

function RoomToCome() {
  // On a phone the room covers the chat: that stays until the room is there.
  if (!useRoomy()) return null;
  return (
    <Beside width="w-[400px] max-w-full bg-[var(--pc-side)]">{null}</Beside>
  );
}
export const BotTaskRoom = later(
  () => loadAgain(() => import("./BotTaskRoom.js")).then((m) => m.BotTaskRoom),
  // The chat takes no keys while a room is open: this has to be closed.
  (props, failed) => (failed ? dialog(props, true) : <RoomToCome />),
);

export const VoiceStage = later(
  () => loadAgain(() => import("./VoiceStage.js")).then((m) => m.VoiceStage),
  ({ inTalk }, failed) => (
    <section
      className={`min-w-0 bg-[#15121e] ${
        !inTalk
          ? "flex-1"
          : inTalk.large
            ? "absolute inset-x-0 bottom-0 top-14 z-30"
            : "relative h-[clamp(280px,46%,520px)] shrink-0 border-b border-black/30"
      }`}
    >
      {failed && <NotLoaded />}
    </section>
  ),
);

/**
 * What nearly everybody opens sooner or later, fetched while nothing else goes
 * on, so that a picture and the emoji open at a touch.
 */
export function warmParts(): () => void {
  const timer = setTimeout(() => {
    PictureViewer.warm();
    void loadEmoji().catch(() => undefined);
  }, WARM_AFTER_MS);
  return () => clearTimeout(timer);
}
const WARM_AFTER_MS = 5_000;
