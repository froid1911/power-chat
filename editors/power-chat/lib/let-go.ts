/**
 * Connect's router remembers everything that was scrolled until one goes to
 * another page, to put it back where it was. In the chat one goes from channel
 * to channel without leaving the page, so each list of messages stayed in
 * memory with all that was in it. The router may keep the box; what is in it
 * goes once React has taken the box out of the page.
 */
export function emptyOnceGone(
  box: Pick<Element, "isConnected" | "replaceChildren">,
): void {
  queueMicrotask(() => {
    if (!box.isConnected) box.replaceChildren();
  });
}
