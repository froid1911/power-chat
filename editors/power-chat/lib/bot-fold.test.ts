import { expect, it, vi } from "vitest";
import {
  PREVIEW,
  foldFor,
  createBotFolds,
  startsOpen,
  worthFolding,
} from "./bot-fold.js";

it("counts the whole answer but only the space that can be saved", () => {
  expect(worthFolding(320, 176, false)).toBe(false);
  expect(worthFolding(321, 177, false)).toBe(true);
  expect(worthFolding(260, 116, true)).toBe(false);
  expect(worthFolding(261, 117, true)).toBe(true);
  expect(worthFolding(600, 79, true)).toBe(false);
  expect(worthFolding(600, 80, false)).toBe(true);
});

it("opens the newest by default and always opens a jump, even after See less", () => {
  expect(startsOpen(undefined, false, false)).toBe(false);
  expect(startsOpen(undefined, true, false)).toBe(true);
  expect(startsOpen(false, true, false)).toBe(false);
  expect(startsOpen(true, false, false)).toBe(true);
  expect(startsOpen(false, false, true)).toBe(true);
});

it("remembers the switch and the last 200 choices across reloads", () => {
  let kept: string | null = null;
  const reload = () =>
    createBotFolds(() => ({
      getItem: () => kept,
      setItem: (_, value) => {
        kept = value;
      },
    }));
  const store = reload();
  expect(store.enabled()).toBe(true);
  const notify = vi.fn();
  store.subscribe(notify);
  store.setEnabled(false);
  expect(notify).toHaveBeenCalledOnce();
  for (let i = 0; i < 200; i++) store.remember(String(i), true);
  store.remember("0", false);
  store.remember("200", true);
  const again = reload();
  expect(again.enabled()).toBe(false);
  expect(again.open("0")).toBe(false);
  expect(again.open("1")).toBeUndefined();
  expect(again.open("200")).toBe(true);
});

it("keeps what another tab chose meanwhile", () => {
  let kept: string | null = null;
  const tab = () =>
    createBotFolds(() => ({
      getItem: () => kept,
      setItem: (_, value) => {
        kept = value;
      },
    }));
  const [one, other] = [tab(), tab()];
  one.remember("a", false);
  one.setEnabled(false);
  other.remember("b", true);
  expect(tab().enabled()).toBe(false);
  expect(tab().open("a")).toBe(false);
  expect(tab().open("b")).toBe(true);
  // Nothing in the tab itself jumps.
  expect(other.enabled()).toBe(true);
  other.setEnabled(true);
  expect(tab().enabled()).toBe(true);
  expect(tab().open("a")).toBe(false);
});

it("measures text and completed fields together, before and after folding", () => {
  const box = (height: number) => ({
    getBoundingClientRect: () => ({ height }),
  });
  const part = (full: number, limit: number, folded: boolean) => ({
    ...box(folded ? Math.min(full, limit) : full),
    dataset: { foldLimit: String(limit) },
    firstElementChild: box(full),
  });
  const answer = (text: number, fields: number, folded: boolean) => {
    const parts = [part(text, PREVIEW, folded), part(fields, 0, folded)];
    const height =
      180 + parts.reduce((sum, p) => sum + p.getBoundingClientRect().height, 0);
    return {
      ...box(height),
      querySelectorAll: () => parts,
    } as unknown as HTMLElement;
  };
  for (const folded of [true, false]) {
    expect(foldFor(answer(240, 0, folded), false)).toBe("preview");
    expect(foldFor(answer(100, 300, folded), false)).toBe("details");
    expect(foldFor(answer(130, 30, folded), false)).toBe(false);
  }
});
