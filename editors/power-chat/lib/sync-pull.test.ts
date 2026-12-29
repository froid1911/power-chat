import { afterEach, expect, it, vi } from "vitest";
import { PULL_EVENT, pullDrive } from "./sync-pull.js";

afterEach(() => vi.unstubAllGlobals());

it("tells the page which drive to fetch, or all of them", () => {
  const page = new EventTarget();
  vi.stubGlobal("window", page);
  const asked: unknown[] = [];
  page.addEventListener(PULL_EVENT, (event) =>
    asked.push((event as CustomEvent<{ driveId?: string }>).detail.driveId),
  );
  pullDrive("issues");
  pullDrive();
  expect(asked).toEqual(["issues", undefined]);
});

it("does nothing where there is no page", () => {
  vi.stubGlobal("window", undefined);
  expect(() => pullDrive("issues")).not.toThrow();
});
