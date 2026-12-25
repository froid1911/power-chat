/**
 * The frame in which a web page from a message runs, once a reader has said
 * so. It is the same for everyone and holds nothing: the chat around it hands
 * it the page.
 *
 * What keeps the page in is its policy, which counts wherever the address is
 * opened. The page has an origin of its own, without storage and cookies; it
 * can't move its frame or the window to another address, nor bring frames of
 * others into it; and it gets no downloads and no `alert`. It may open no
 * windows either: in Firefox one that it opened could send the chat away. The
 * chat opens the page's links. A `<base>` is left to it: that only says what
 * its own paths start from.
 */
const SANDBOX = "allow-scripts allow-forms";

/** What a browser would ask the person for, in the name of this address. */
const NEVER = [
  ...["camera", "microphone", "geolocation", "display-capture", "midi"],
  ...["fullscreen", "clipboard-read", "clipboard-write", "payment", "usb"],
  ...["serial", "hid", "bluetooth", "screen-wake-lock", "web-share"],
  ...["publickey-credentials-get", "publickey-credentials-create"],
  ...["identity-credentials-get", "local-network-access", "idle-detection"],
];

const HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "content-security-policy": `sandbox ${SANDBOX}; frame-src 'none'; form-action 'none'; object-src 'none'`,
  "permissions-policy": NEVER.map((name) => `${name}=()`).join(", "),
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-robots-tag": "noindex",
  "cache-control": "no-store",
};

/**
 * Only the window around it is listened to, and only once. After that the
 * page in the inner frame is asked at each load whether it is still there: a
 * browser puts its own words in the place of one that wanted to go elsewhere.
 */
const PAGE = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>A page from a message</title>
<style>:root{color-scheme:light}html,body,iframe{display:block;width:100%;height:100%;margin:0;border:0;background:#fff}</style>
<body>
<script>
if (parent !== self) {
  const tell = (powerChatRun, more) => parent.postMessage({ powerChatRun, ...more }, "*");
  addEventListener("message", function take(e) {
    if (e.source !== parent || typeof e.data?.html !== "string") return;
    removeEventListener("message", take);
    const frame = document.createElement("iframe");
    frame.title = "The page";
    frame.srcdoc = e.data.html;
    let waiting;
    frame.onload = () => {
      clearTimeout(waiting);
      waiting = setTimeout(tell, 1500, "gone");
      frame.contentWindow.postMessage("power-chat: there?", "*");
    };
    addEventListener("message", (e) => {
      if (e.source !== frame.contentWindow) return;
      const { powerChatLink: link, powerChatHeight } = e.data ?? {};
      if (typeof link === "string") tell("link", { link });
      if (typeof powerChatHeight === "number") tell("height", { powerChatHeight });
      if (e.data !== "power-chat: here") return;
      clearTimeout(waiting);
      tell("runs");
    });
    document.body.append(frame);
  });
  tell("ready");
}
</script>
`;

export const runPage = (): Response => new Response(PAGE, { headers: HEADERS });
