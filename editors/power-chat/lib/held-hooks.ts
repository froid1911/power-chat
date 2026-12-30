/** For tests: a component with its hooks, but no page. Its handlers can be called. */
// Only types: `react` itself waits for this file in those tests.
import type { ReactElement, ReactNode } from "react";

type Handler = (event?: unknown) => void;
type Props = {
  children?: ReactNode;
  className?: string;
  title?: string;
  ref: { current: unknown };
  onClick: Handler;
  onChange: Handler;
  onKeyDown: Handler;
  onFocus: Handler;
  onBlur: Handler;
  onMouseEnter: Handler;
  onMouseLeave: Handler;
  onScroll: Handler;
  onPick: (emoji: string) => void;
  [name: string]: unknown;
};
export type Drawn = ReactElement<Props>;

let kept: unknown[] = [];
let at = 0;
let laidOut: Array<() => unknown> = [];

const keep = <T>(first: () => T): [T, number] => {
  const mine = at++;
  if (mine >= kept.length) kept[mine] = first();
  return [kept[mine] as T, mine];
};

/** What `react` has instead of its own. */
export const heldHooks = {
  useState: (first: unknown) => {
    const [value, mine] = keep(() =>
      typeof first === "function" ? (first as () => unknown)() : first,
    );
    const set = (next: unknown) => {
      kept[mine] =
        typeof next === "function"
          ? (next as (was: unknown) => unknown)(kept[mine])
          : next;
    };
    return [value, set];
  },
  useRef: (first: unknown) => keep(() => ({ current: first }))[0],
  useMemo: (make: () => unknown) => make(),
  useCallback: (call: unknown) => call,
  useContext: (context: { _currentValue: unknown }) => context._currentValue,
  useSyncExternalStore: (_watch: unknown, now: () => unknown) => now(),
  useEffect: () => undefined,
  useLayoutEffect: (effect: () => unknown) => void laidOut.push(effect),
};

const all = (node: ReactNode): Drawn[] => {
  if (Array.isArray(node)) return node.flatMap(all);
  if (typeof node !== "object" || !node || !("props" in node)) return [];
  const element = node as Drawn;
  return [element, ...all(element.props.children)];
};

/** Draws it, and again for each look at it. */
export function hold(draw: () => ReactNode) {
  kept = [];
  const elements = () => {
    at = 0;
    laidOut = [];
    return all(draw());
  };
  return {
    elements,
    find(is: (element: Drawn) => boolean): Drawn {
      const found = elements().find(is);
      if (!found) throw new Error("It isn't drawn.");
      return found;
    },
    /** Runs what waits for the page to be laid out. */
    layOut() {
      elements();
      for (const effect of laidOut) effect();
    },
  };
}
