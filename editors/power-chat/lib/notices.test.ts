import { expect, it, vi } from "vitest";
import { askTidily, type Notice } from "./notices.js";

const up = (...tags: string[]) =>
  tags.map((tag) => ({ tag, close: vi.fn() }) satisfies Notice);
const closed = (notices: ReturnType<typeof up>) =>
  notices.filter((n) => n.close.mock.calls.length > 0).map((n) => n.tag);

it("takes down the notifications of what was read, and no others", async () => {
  const notices = up("s:read", "s:unread", "call:x", "");
  const answer = await askTidily(
    () => Promise.resolve(["s:read"]),
    (read, tag) => read.includes(tag),
    () => Promise.resolve(notices),
  );
  expect(answer).toEqual(["s:read"]);
  expect(closed(notices)).toEqual(["s:read"]);
});

it("leaves one that came while it asked", async () => {
  const notices = up("s:a");
  const later = up("s:a")[0];
  await askTidily(
    () => {
      notices.push(later);
      return Promise.resolve(null);
    },
    () => true,
    () => Promise.resolve([...notices]),
  );
  expect(later.close).not.toHaveBeenCalled();
  expect(notices[0].close).toHaveBeenCalled();
});

it("asks all the same where notifications can't be told", async () => {
  const failing = () => Promise.reject(new Error("no worker"));
  const answer = askTidily(
    () => Promise.resolve(1),
    () => true,
    failing,
  );
  expect(await answer).toBe(1);
  // As here, where there is no browser.
  expect(
    await askTidily(
      () => Promise.resolve(2),
      () => true,
    ),
  ).toBe(2);
});

it("takes nothing down when the question fails", async () => {
  const notices = up("s:a");
  await expect(
    askTidily(
      () => Promise.reject(new Error("offline")),
      () => true,
      () => Promise.resolve(notices),
    ),
  ).rejects.toThrow("offline");
  expect(closed(notices)).toEqual([]);
});
