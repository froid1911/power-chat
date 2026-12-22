/**
 * The small bar for a call whose chat isn't on the page, so that an open
 * microphone always has a visible switch. Connect may show any other app
 * then, so this is plain DOM with its own styles, outside every component.
 */
import { setSelectedDrive } from "@powerhousedao/reactor-browser";
import { audioSettings } from "./audio-settings.js";
import { playRoomSound } from "./use-sound.js";
import { voice } from "./voice.js";

const open = new Map<string, number>();
let bar: HTMLElement | null = null;

function button(label: string, css: string, onClick: () => void) {
  const element = document.createElement("button");
  element.type = "button";
  element.textContent = label;
  element.style.cssText = `border:0;border-radius:999px;min-height:36px;padding:0 14px;font:600 13px system-ui,sans-serif;cursor:pointer;${css}`;
  element.addEventListener("click", onClick);
  return element;
}

function render(): void {
  const { phase, target, canTalk } = voice.get();
  const live = phase === "connected" || phase === "reconnecting";
  bar?.remove();
  bar = null;
  if (!live || !target || open.has(target.serverId)) return;

  const { muted, deafened } = audioSettings.get();
  const off = muted || deafened;
  bar = document.createElement("div");
  bar.id = "power-chat-call";
  bar.setAttribute("role", "region");
  bar.setAttribute("aria-label", "Voice call");
  // Above where apps have their message field or buttons.
  bar.style.cssText =
    "position:fixed;z-index:2147483000;right:16px;bottom:calc(92px + env(safe-area-inset-bottom));max-width:calc(100vw - 32px);display:flex;align-items:center;gap:8px;padding:8px;border-radius:999px;background:#1d1829;color:#f3eefc;box-shadow:0 8px 30px rgb(0 0 0 / .45);font:13px system-ui,sans-serif";
  const name = button(
    `${phase === "reconnecting" ? "Reconnecting…" : target.channelName} · ${target.serverName}`,
    "background:transparent;color:#3dd6c4;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0",
    () => target.driveId && setSelectedDrive(target.driveId),
  );
  name.title = "Back to the chat";
  bar.append(name);
  if (canTalk) {
    bar.append(
      button(
        off ? "Unmute" : "Mute",
        off
          ? "background:#ff6b81;color:#2a0a10"
          : "background:#352e47;color:#f3eefc",
        () => {
          playRoomSound(off ? "unmute" : "mute");
          audioSettings.set(
            off ? { muted: false, deafened: false } : { muted: true },
          );
        },
      ),
    );
  }
  bar.append(
    button("Leave", "background:#352e47;color:#f3eefc", () => voice.leave()),
  );
  document.body.append(bar);
}

let last = "";
/** Draws again only for what the bar shows, not each time someone speaks. */
function update(): void {
  const { phase, target, canTalk } = voice.get();
  const { muted, deafened } = audioSettings.get();
  const next = JSON.stringify([
    phase,
    target?.serverId,
    target?.channelId,
    canTalk,
    muted || deafened,
    !!target && open.has(target.serverId),
  ]);
  if (next === last) return;
  last = next;
  render();
}
voice.subscribe(update);
audioSettings.subscribe(update);

/** Says that a server's chat is on the page, until the returned call. */
export function chatShown(serverId: string): () => void {
  open.set(serverId, (open.get(serverId) ?? 0) + 1);
  update();
  return () => {
    const left = (open.get(serverId) ?? 1) - 1;
    if (left > 0) open.set(serverId, left);
    else open.delete(serverId);
    // A chat that is only drawn anew is back at once.
    setTimeout(update, 50);
  };
}
