/**
 * Text someone began to write and didn't send, by chat: it is still there
 * when they come back to it, also after a reload. Kept for this tab only.
 */
const STORAGE_KEY = "power-chat:drafts";

export function createDrafts(
  storage: () => Pick<Storage, "getItem" | "setItem">,
) {
  let drafts = new Map<string, string>();
  try {
    drafts = new Map(
      Object.entries(
        JSON.parse(storage().getItem(STORAGE_KEY) ?? "{}") as Record<
          string,
          string
        >,
      ),
    );
  } catch {
    // Unreadable, or no storage: start empty.
  }
  return {
    get: (chat: string): string => drafts.get(chat) ?? "",
    set(chat: string, text: string): void {
      if (text === (drafts.get(chat) ?? "")) return;
      if (text) drafts.set(chat, text);
      else drafts.delete(chat);
      try {
        storage().setItem(
          STORAGE_KEY,
          JSON.stringify(Object.fromEntries(drafts)),
        );
      } catch {
        // They last as long as the page then.
      }
    },
  };
}

export const drafts = createDrafts(() => sessionStorage);
