/**
 * Puts words into the box where someone writes, from elsewhere in the app: a
 * bot's card has questions one can ask it. Nothing is sent by that.
 */
type Take = (words: string) => void;

export function createPrompts() {
  let take: Take | null = null;
  /** For the box of one chat, which will show in a moment. */
  let next: { chat: string; words: string } | null = null;
  return {
    /** The box that shows takes them, until the returned call. */
    listen(listener: Take, chat?: string): () => void {
      take = listener;
      if (next && next.chat === chat) {
        const { words } = next;
        next = null;
        listener(words);
      }
      return () => {
        if (take === listener) take = null;
      };
    },
    /** The box of that chat takes them once it shows. */
    putIn(chat: string, words: string): void {
      next = { chat, words };
    },
    /** Whether there is a box now. */
    ready: (): boolean => take !== null,
    /** False where nobody can write now. */
    put(words: string): boolean {
      take?.(words);
      return take !== null;
    },
  };
}

export const prompts = createPrompts();

/** What someone wrote already stays, with the new words after it. */
export const after = (text: string, words: string): string =>
  text.trim() ? `${text.trimEnd()} ${words}` : words;
