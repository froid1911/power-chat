/** Says which page or slide is on the screen, while one goes through them. */
import { type RefObject, useEffect, useState } from "react";

export function PageNumber({
  pages,
  area,
  of,
}: {
  /** Holds the pages, one below the other. */
  pages: RefObject<HTMLElement | null>;
  area: RefObject<HTMLElement | null>;
  of: number;
}) {
  const [page, setPage] = useState(1);
  const [moves, setMoves] = useState(true);
  useEffect(() => {
    const { current: el } = area;
    if (!el) return;
    let frame = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const rest = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setMoves(false), 1800);
    };
    const look = () => {
      frame = 0;
      const all = pages.current?.children ?? [];
      const middle = el.getBoundingClientRect().top + el.clientHeight / 2;
      // The last one that begins above the middle.
      let [first, after] = [0, all.length];
      while (after - first > 1) {
        const at = (first + after) >> 1;
        if (all[at].getBoundingClientRect().top <= middle) first = at;
        else after = at;
      }
      setPage(first + 1);
    };
    const later = () => {
      setMoves(true);
      rest();
      frame ||= requestAnimationFrame(look);
    };
    look();
    rest();
    el.addEventListener("scroll", later, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      el.removeEventListener("scroll", later);
    };
  }, [area, pages]);
  return (
    // As wide as the area, wherever that has been scrolled to.
    <div className="pointer-events-none sticky bottom-3 left-0 flex justify-center">
      <p
        className={`rounded-full bg-black/75 px-3 py-1 text-[13px] text-white tabular-nums transition-opacity duration-300 ${moves ? "" : "opacity-0"}`}
      >
        {page} of {of}
      </p>
    </div>
  );
}
