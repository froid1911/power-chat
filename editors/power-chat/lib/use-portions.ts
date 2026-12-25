/** Draws what is long in portions, so that the page can answer in between. */
import { useEffect, useState } from "react";

/** How many of `total` parts to draw now: `each` at once, and soon all of them. */
export function usePortions(total: number, each: number): number {
  const [drawn, setDrawn] = useState(each);
  useEffect(() => {
    if (drawn >= total) return;
    // Once the last portion is on the screen, and after what waited meanwhile.
    const timer = setTimeout(() => setDrawn(drawn + each), 0);
    return () => clearTimeout(timer);
  }, [drawn, total, each]);
  return Math.min(drawn, total);
}
