/** State that this browser keeps, for what someone set once. */
import { useCallback, useState } from "react";
import { keep } from "./where.js";

export function useStored<T>(key: string, initial: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? initial : (JSON.parse(raw) as T);
    } catch {
      return initial;
    }
  });
  const set = useCallback(
    (next: T) => {
      setValue(next);
      // Full, or refused: it lasts as long as the page then.
      keep(() => localStorage, key, next);
    },
    [key],
  );
  return [value, set];
}
