/**
 * For tests: one component whose hooks work, without a browser. What it draws
 * is only looked at, and parts of its own in there stay as they are. With
 * `vi.mock("react", …)` its hooks take the place of React's.
 */
import type { ReactElement, ReactNode } from "react";

type Work = () => (() => void) | void;
type Slot = { value?: unknown; deps?: readonly unknown[]; stop?: () => void };
type Props = Record<string, unknown>;
export type Drawn = ReactElement<Props>;

let slots: Slot[] = [];
let at = 0;
let changed = false;
let isDrawing = false;
let settle: () => unknown;
let effects: { slot: Slot; work: Work }[][] = [[], []];

const next = (): Slot => (slots[at++] ??= {});
const isSame = (a?: readonly unknown[], b?: readonly unknown[]) =>
  !!a && !!b && a.every((each, i) => Object.is(each, b[i]));
const effectIn = (order: 0 | 1) => (work: Work, deps?: readonly unknown[]) => {
  const slot = next();
  if (isSame(slot.deps, deps)) return;
  slot.deps = deps;
  effects[order].push({ slot, work });
};
const useMemo = (make: () => unknown, deps: readonly unknown[]) => {
  const slot = next();
  if (!isSame(slot.deps, deps)) Object.assign(slot, { deps, value: make() });
  return slot.value;
};

export const hooks = {
  useState: (first?: unknown) => {
    const slot = next();
    if (!("value" in slot)) {
      const again = settle;
      slot.value =
        typeof first === "function" ? (first as () => unknown)() : first;
      slot.deps = [
        (to: unknown) => {
          const value =
            typeof to === "function"
              ? (to as (was: unknown) => unknown)(slot.value)
              : to;
          if (Object.is(value, slot.value)) return;
          slot.value = value;
          changed = true;
          if (!isDrawing) again();
        },
      ];
    }
    return [slot.value, slot.deps![0]];
  },
  useRef: (current: unknown) => (next().value ??= { current }),
  useMemo,
  useCallback: (call: unknown, deps: readonly unknown[]) =>
    useMemo(() => call, deps),
  useLayoutEffect: effectIn(0),
  useEffect: effectIn(1),
  useId: () => "id",
  useContext: (context: { _currentValue: unknown }) => context._currentValue,
  useSyncExternalStore: (_watch: unknown, now: () => unknown) => now(),
};

function elementsIn(node: ReactNode): Drawn[] {
  if (Array.isArray(node)) return node.flatMap(elementsIn);
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  const element = node as Drawn;
  return [element, ...elementsIn(element.props.children as ReactNode)];
}

type Ref = ((node: unknown) => void) | { current: unknown };
const give = (ref: Ref, node: unknown) => {
  if (typeof ref === "function") ref(node);
  else ref.current = node;
};

/** Draws it, and `nodeOf` makes what stands for an element that has a ref. */
export function draw(
  component: unknown,
  props: object,
  nodeOf: (element: Drawn) => unknown = () => ({}),
) {
  const own: Slot[] = [];
  let given = props;
  let shown: Drawn[] = [];
  let refs: { ref: Ref; type: unknown }[] = [];
  const once = () => {
    [slots, at, changed, effects] = [own, 0, false, [[], []]];
    shown = elementsIn((component as (props: object) => ReactNode)(given));
    const last = refs;
    const found = shown.filter(
      ({ type, props }) => typeof type === "string" && props.ref,
    );
    refs = found.map(({ type, props }) => ({ ref: props.ref as Ref, type }));
    const has = (all: typeof refs, one: (typeof refs)[number]) =>
      all.some(({ ref, type }) => ref === one.ref && type === one.type);
    for (const each of last) if (!has(refs, each)) give(each.ref, null);
    refs.forEach((each, i) => {
      if (!has(last, each)) give(each.ref, nodeOf(found[i]));
    });
    for (const some of effects) {
      for (const { slot } of some) slot.stop?.();
      for (const { slot, work } of some) slot.stop = work() ?? undefined;
    }
  };
  /** All that it shows, once nothing changes any more. */
  const now = (): Drawn[] => {
    let left = 50;
    settle = now;
    isDrawing = true;
    try {
      do once();
      while (changed && --left);
    } finally {
      isDrawing = false;
    }
    if (!left) throw new Error("It never comes to rest");
    return shown;
  };
  now();
  return {
    now,
    /** What it shows right now, also while its effects run. */
    shown: () => shown,
    find: (test: (element: Drawn) => boolean): Drawn | undefined =>
      now().find(test),
    change: (to: object) => {
      given = { ...given, ...to };
      return now();
    },
    end: () => own.forEach(({ stop }) => stop?.()),
  };
}

/** What a component is called. */
export const nameOf = ({ type }: Drawn): string =>
  typeof type === "function" ? type.name : typeof type === "string" ? type : "";
