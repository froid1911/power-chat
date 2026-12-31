/** Short words that show for a moment, at the edge of the chat. */
import { useCallback, useState } from "react";

export type Toast = { id: number; text: string; good: boolean };

export function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toast = useCallback((text: string, good = false) => {
    const id = Date.now() + Math.random();
    // The same words again, as for each of ten taps, stand there once.
    setToasts((prev) => [
      ...prev.filter((t) => t.text !== text).slice(-2),
      { id, text, good },
    ]);
    setTimeout(
      () => setToasts((prev) => prev.filter((t) => t.id !== id)),
      4500,
    );
  }, []);
  return { toasts, toast };
}
