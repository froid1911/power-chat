import { expect, it, vi } from "vitest";
import { emptyOnceGone } from "./let-go.js";

it("empties a list that has left the page, and only then", async () => {
  const box = { isConnected: true, replaceChildren: vi.fn() };
  emptyOnceGone(box);
  // React takes it out just after it says that it will.
  box.isConnected = false;
  expect(box.replaceChildren).not.toHaveBeenCalled();
  await Promise.resolve();
  expect(box.replaceChildren).toHaveBeenCalledOnce();
});

it("leaves a list alone that is still in the page", async () => {
  const box = { isConnected: true, replaceChildren: vi.fn() };
  emptyOnceGone(box);
  await Promise.resolve();
  expect(box.replaceChildren).not.toHaveBeenCalled();
});
