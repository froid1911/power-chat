/**
 * The small bar for a call whose chat isn't on the page, so that an open
 * microphone always has a visible switch. Connect may show any other app
 * then, so this is plain DOM with its own styles, outside every component.
 */
import { setSelectedDrive } from "@powerhousedao/reactor-browser";
import { audioSettings } from "./audio-settings.js";
import { calls, isIn } from "./calls.js";
import { inCall } from "./lazy-app.js";
import { playRoomSound } from "./use-sound.js";
import { callWarnings } from "./call-watch.js";
import { voice } from "./voice.js";

const open = new Map<string, number>();
let bar: HTMLElement | null = null;
/** The places to play the call are on show. */
let choosing = false;

/** `name` stays the same when the label changes. */
function button(name: string, label: string, css: string, onClick: () => void) {
  const element = document.createElement("button");
  element.type = "button";
  element.dataset.button = name;
  element.textContent = label;
  element.style.cssText = `border:0;border-radius:999px;min-height:36px;padding:0 14px;font:600 13px system-ui,sans-serif;cursor:pointer;${css}`;
  element.addEventListener("click", onClick);
  return element;
}

function render(): void {
  const { phase, target, canTalk, camera, screen, ...sound } = voice.get();
  const live = phase === "connected" || phase === "reconnecting";
  const old = bar;
  bar = null;
  if (!live || !target || open.has(target.serverId)) {
    old?.remove();
    choosing = false;
    return;
  }

  const { muted, deafened } = audioSettings.get();
  const off = muted || deafened;
  bar = document.createElement("div");
  bar.id = "power-chat-call";
  bar.setAttribute("role", "region");
  bar.setAttribute("aria-label", "Voice call");
  // Above where apps have their message field or buttons.
  bar.style.cssText =
    "position:fixed;z-index:2147483000;right:16px;bottom:calc(92px + env(safe-area-inset-bottom));max-width:calc(100vw - 32px);display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:8px;border-radius:26px;background:#1d1829;color:#f3eefc;box-shadow:0 8px 30px rgb(0 0 0 / .45);font:13px system-ui,sans-serif";
  const name = button(
    "back",
    `${phase === "reconnecting" ? "Reconnecting…" : target.channelName} · ${target.serverName}`,
    "background:transparent;color:#3dd6c4;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0",
    () => {
      if (isIn(voice.get(), target.serverId)) calls.want(target.serverId);
      if (target.driveId) setSelectedDrive(target.driveId);
    },
  );
  name.title = "Back to the chat";
  bar.append(name);
  if (canTalk) {
    const mic = button(
      "mic",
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
    );
    if (!off) mic.dataset.callMic = "true";
    bar.append(mic);
  }
  const plain = "background:#352e47;color:#f3eefc";
  const { routes, route, routeProblem } = sound;
  if (route && routes.length > 0) {
    const other = routes.find((r) => r.id !== route.id);
    const toggle = button(
      "sound",
      route.name,
      `min-height:44px;${route.kind === "speaker" ? "background:#3dd6c4;color:#06231f" : plain}`,
      () => {
        if (routes.length === 2 && other) void voice.setRoute(other);
        else {
          choosing = !choosing;
          render();
        }
      },
    );
    toggle.setAttribute("aria-label", `Sound: ${route.name}`);
    bar.append(toggle);
    for (const r of choosing && routes.length > 2 ? routes : []) {
      if (r.id !== route.id) {
        const pick = () => {
          choosing = false;
          void voice.setRoute(r);
        };
        // Once picked it is gone, and the sound's own button is next.
        bar.append(button("sound", r.name, `min-height:44px;${plain}`, pick));
      }
    }
  }
  if (camera) {
    bar.append(
      button("camera", "Stop video", plain, () => void voice.setCamera(false)),
    );
  }
  if (screen) {
    bar.append(
      button(
        "screen",
        "Stop sharing",
        plain,
        () => void voice.setScreen(false),
      ),
    );
  }
  bar.append(button("leave", "Leave", plain, () => voice.leave()));
  for (const { kind, title, text, action } of warnings()) {
    const line = document.createElement("div");
    line.setAttribute("role", "status");
    line.style.cssText =
      "flex-basis:100%;padding:12px;background:#573918;color:white;border-radius:12px";
    if (title) {
      const head = document.createElement("strong");
      head.style.cssText = "display:block;font-weight:600";
      head.textContent = title;
      line.append(head);
    }
    line.append(text);
    if (kind && action)
      line.append(
        button(
          `retry-${kind}`,
          action,
          "display:block;width:100%;margin-top:8px;min-height:44px;background:white;color:black",
          () => voice.retry(kind),
        ),
      );
    bar.append(line);
  }
  if (routeProblem) {
    const line = document.createElement("span");
    line.setAttribute("role", "status");
    line.style.cssText = "flex-basis:100%;padding:0 10px 4px";
    line.textContent = routeProblem;
    bar.append(line);
  }
  document.body.append(bar);
  // Whoever uses the keyboard stays where they are. After a click nothing has
  // it, so that holding Space talks.
  const at = old?.querySelector<HTMLElement>(":focus-visible")?.dataset.button;
  if (at) {
    bar
      .querySelector<HTMLElement>(`[data-button="${at}"]`)
      ?.focus({ preventScroll: true });
  }
  old?.remove();
}

/** What went wrong. That the microphone is off is said in the call only. */
function warnings() {
  const { muted, deafened } = audioSettings.get();
  return callWarnings(voice.get(), muted || deafened).filter((w) => !w.hint);
}

let last = "";
/** With a call the page would lose it: style.css lets nobody pull it anew. */
let marked = false;
function mark(): void {
  if (inCall() === marked) return;
  marked = !marked;
  document.documentElement.toggleAttribute("data-power-chat-call", marked);
}

/** Draws again only for what the bar shows, not each time someone speaks. */
function update(): void {
  const { phase, target, canTalk, camera, screen, ...sound } = voice.get();
  const { muted, deafened } = audioSettings.get();
  const next = JSON.stringify([
    phase,
    target?.serverId,
    target?.channelId,
    canTalk,
    camera,
    screen,
    muted || deafened,
    sound.routes,
    sound.route,
    sound.routeProblem,
    warnings(),
    !!target && open.has(target.serverId),
  ]);
  if (next === last) return;
  last = next;
  mark();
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
