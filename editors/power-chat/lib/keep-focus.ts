import { type FocusEvent, type RefObject, useEffect, useRef } from "react";

/**
 * A button may be gone once it was pressed, such as an answer or Stop. The
 * keyboard then goes on from `next`, and not from the top of the page.
 */
export function useKeepsFocus(
  ref: RefObject<HTMLElement | null>,
  next: (within: HTMLElement) => HTMLElement | null,
) {
  const inHere = useRef(false);
  // After every change, as any of them may take it away.
  useEffect(() => {
    const within = ref.current;
    if (inHere.current && within && document.activeElement === document.body)
      next(within)?.focus({ preventScroll: true });
  });
  return {
    onFocus: () => {
      inHere.current = true;
    },
    onBlur: ({ target }: FocusEvent<HTMLElement>) => {
      // Someone went elsewhere, unless the button only waits for its answer,
      // or the window itself is left for a while.
      const waits = target instanceof HTMLButtonElement && target.disabled;
      if (!waits && document.hasFocus()) inHere.current = false;
    },
  };
}
