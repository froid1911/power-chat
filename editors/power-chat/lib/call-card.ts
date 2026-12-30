/**
 * The card of a call that rings, above whatever Connect shows. Like the bar
 * of a running call it is plain DOM with its own styles, outside every
 * component. It never takes the focus: nobody answers by typing on.
 */
import { useEffect } from "react";
import { useCallReady } from "./call-ready.js";
import { type CallPlace, calls, type Incoming } from "./calls.js";
import { initials, tintOf } from "./initials.js";
import { useUpToDate } from "./update.js";

const CARD =
  "display:grid;gap:12px;padding:14px;border-radius:20px;background:#1d1829;color:#f3eefc;border:1px solid rgb(255 255 255 / .08);box-shadow:0 18px 60px rgb(0 0 0 / .55)";
const LINE = "overflow:hidden;text-overflow:ellipsis;white-space:nowrap";

function element(tag: string, css: string, text = ""): HTMLElement {
  const made = document.createElement(tag);
  made.style.cssText = css;
  made.textContent = text;
  return made;
}

function button(label: string, css: string, onClick: () => void) {
  const made = element(
    "button",
    `flex:1 1 0;border:0;border-radius:999px;min-height:44px;padding:0 14px;font:600 14px system-ui,sans-serif;white-space:nowrap;cursor:pointer;${css}`,
    label,
  );
  (made as HTMLButtonElement).type = "button";
  made.addEventListener("click", onClick);
  return made;
}

/** Whoever calls: their picture once it is there, else their first letter. */
function face({ call, place }: Incoming): HTMLElement {
  const made = element(
    "span",
    `flex:none;display:flex;align-items:center;justify-content:center;width:48px;height:48px;border-radius:50%;background:${tintOf(call.callerColor)} center/cover;color:#1a1625;font:700 20px system-ui,sans-serif`,
    initials(call.callerName),
  );
  made.setAttribute("aria-hidden", "true");
  const { pictures } = place;
  if (pictures && /^0x[\da-f]{40}$/i.test(call.callerId)) {
    const address = call.callerId.toLowerCase();
    const show = () => {
      const url = pictures.of(address);
      if (!url) return;
      made.textContent = "";
      const image = document.createElement("img");
      image.referrerPolicy = "no-referrer";
      image.alt = "";
      image.src = url;
      image.style.cssText =
        "width:100%;height:100%;border-radius:50%;object-fit:cover";
      made.append(image);
    };
    stops.push(pictures.watch(address, show));
    show();
  }
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
    made.animate(
      [
        { boxShadow: "0 0 0 0 rgb(61 214 196 / .55)" },
        { boxShadow: "0 0 0 14px rgb(61 214 196 / 0)" },
      ],
      { duration: 1300, iterations: Infinity },
    );
  }
  return made;
}

function cardOf(incoming: Incoming): HTMLElement {
  const { call, problem } = incoming;
  const kind = call.video ? "video call" : "call";
  const card = element("div", CARD);
  card.setAttribute("role", "group");
  card.setAttribute("aria-label", `Incoming ${kind} from ${call.callerName}`);
  const who = element("div", "min-width:0");
  who.append(
    element(
      "div",
      `font:700 16px/1.3 system-ui,sans-serif;${LINE}`,
      call.callerName,
    ),
    element(
      "div",
      `font:14px/1.4 system-ui,sans-serif;color:#b9afcd;${LINE}`,
      call.kind === "GROUP"
        ? `Incoming ${kind} in ${call.title}`
        : `Incoming ${kind}`,
    ),
  );
  const top = element("div", "display:flex;align-items:center;gap:14px");
  top.append(face(incoming), who);
  const buttons = element("div", "display:flex;gap:8px");
  const yes = "background:#3dd6c4;color:#06231f";
  buttons.append(
    button(
      "Decline",
      "background:#ff6b81;color:#2a0a10",
      () => void calls.decline(incoming),
    ),
    button("Accept", yes, () => void calls.accept(incoming, false)),
  );
  if (call.video) {
    buttons.append(
      button("With video", yes, () => void calls.accept(incoming, true)),
    );
  }
  card.append(top);
  if (problem) {
    card.append(
      element("div", "font:13px/1.4 system-ui;color:#ff9aa9", problem),
    );
  }
  card.append(buttons);
  return card;
}

let shown: HTMLElement | null = null;
let last = "";
let stops: Array<() => void> = [];

function update(): void {
  const { incoming } = calls.get();
  // Drawn anew only for what it shows, or a click could miss its button.
  const next = JSON.stringify(
    incoming.map(({ call, problem, place }) => [
      call.id,
      call.callerName,
      call.title,
      problem,
      place.open,
    ]),
  );
  if (next === last) return;
  last = next;
  for (const stop of stops) stop();
  stops = [];
  if (incoming.length === 0) {
    shown?.remove();
    shown = null;
    return;
  }
  if (!shown) {
    shown = element(
      "div",
      "position:fixed;z-index:2147483001;top:calc(16px + env(safe-area-inset-top));left:50%;transform:translateX(-50%);width:min(380px,calc(100vw - 24px));display:grid;gap:8px",
    );
    shown.id = "power-chat-ringing";
    shown.setAttribute("role", "region");
    shown.setAttribute("aria-label", "Incoming calls");
    shown.setAttribute("aria-live", "assertive");
    document.body.append(shown);
  }
  shown.replaceChildren(...incoming.map(cardOf));
}
calls.subscribe(update);

/**
 * Rings on this page for the calls of whoever is looking; null for nobody.
 * It is here so that whatever rings also has its card: the build leaves out
 * a file that is only imported and not used.
 */
export function useIncomingCalls(place: CallPlace | null): void {
  useEffect(() => (place ? calls.follow(place) : undefined), [place]);
  // An app from before the server's last update may not show the call at
  // all: wherever calls ring, the page also keeps itself up to date.
  useUpToDate(place?.api ?? null);
  useCallReady(place?.open ? "chat" : null);
}
