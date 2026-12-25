import { expect, it } from "vitest";
import { createThisWindow } from "./this-window.js";

it("is another window once the browser's Back shows it again", () => {
  let n = 0;
  const page = createThisWindow(() => `w${++n}`);
  // Every page says that it is shown, also when it opens.
  expect(page.reopen()).toBe(false);
  expect(page.id()).toBe("w1");
  page.close();
  expect(page.isClosed()).toBe(true);
  // What it says while it closes is still about this one.
  expect(page.id()).toBe("w1");
  expect(page.reopen()).toBe(true);
  expect(page.isClosed()).toBe(false);
  expect(page.id()).toBe("w2");
});
