/**
 * Tells this window apart from the person's other ones, for as long as its
 * page is open. The browser's Back may show a closed page again. The server
 * takes that for a new window: for some seconds it believes no report of the
 * closed one, which may have been on its way when it closed.
 */
export function createThisWindow(newId = () => crypto.randomUUID() as string) {
  let id = newId();
  let closed = false;
  return {
    id: () => id,
    /** The browser hides a page that closes, after the page was told. */
    isClosed: () => closed,
    close(): void {
      closed = true;
    },
    /** Shown again; false where it had never closed. */
    reopen(): boolean {
      if (!closed) return false;
      closed = false;
      id = newId();
      return true;
    },
  };
}
export const thisWindow = createThisWindow();
