import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatApiError, type ChatMessage, TooMuchAtOnce } from "./api.js";
import { catchUp, keepTrying, whenThereIsRoom } from "./retry.js";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const offline = () => Promise.reject(new TypeError("Failed to fetch"));

it("tries until the Switchboard answers again, less and less often", async () => {
  const job = vi.fn<() => Promise<string>>(offline);
  const onFailure = vi.fn();
  const attempt = keepTrying(job, onFailure);
  await vi.advanceTimersByTimeAsync(0);
  expect(job).toHaveBeenCalledTimes(1);
  expect(onFailure).toHaveBeenLastCalledWith(1);
  await vi.advanceTimersByTimeAsync(1_000 + 2_000 + 4_000);
  expect(job).toHaveBeenCalledTimes(4);
  // Never slower than every 15 seconds.
  await vi.advanceTimersByTimeAsync(60_000);
  expect(job.mock.calls.length).toBeGreaterThanOrEqual(7);
  job.mockResolvedValue("history");
  await vi.advanceTimersByTimeAsync(15_000);
  await expect(attempt.done).resolves.toBe("history");
});

it("tries at once when told the connection is back", async () => {
  const job = vi.fn<() => Promise<string>>(offline);
  const attempt = keepTrying(job, () => {});
  await vi.advanceTimersByTimeAsync(20_000);
  const before = job.mock.calls.length;
  job.mockResolvedValue("history");
  attempt.wake();
  await vi.advanceTimersByTimeAsync(0);
  expect(job).toHaveBeenCalledTimes(before + 1);
  await expect(attempt.done).resolves.toBe("history");
});

it("tries at once as well when the connection came back during a try", async () => {
  const job = vi.fn<() => Promise<string>>(offline);
  const attempt = keepTrying(job, () => {});
  await vi.advanceTimersByTimeAsync(20_000);
  let fail = () => {};
  job.mockReturnValueOnce(
    new Promise((_, reject) => {
      fail = () => reject(new TypeError("Failed to fetch"));
    }),
  );
  attempt.wake();
  await vi.advanceTimersByTimeAsync(0);
  const before = job.mock.calls.length;
  attempt.wake();
  fail();
  await vi.advanceTimersByTimeAsync(0);
  expect(job).toHaveBeenCalledTimes(before + 1);
  // It counts once: after that the pauses are as long as before.
  await vi.advanceTimersByTimeAsync(10_000);
  expect(job).toHaveBeenCalledTimes(before + 1);
  attempt.stop();
});

it("waits as long as the server says where it was a lot at once", async () => {
  const job = vi.fn<() => Promise<string>>(() =>
    Promise.reject(new TooMuchAtOnce("Later", "ANY", 7_000)),
  );
  const onFailure = vi.fn();
  const onHeld = vi.fn();
  const attempt = keepTrying(job, onFailure, onHeld);
  // Not a refusal, however often it says so.
  await vi.advanceTimersByTimeAsync(7_000 * 5);
  expect(job).toHaveBeenCalledTimes(6);
  expect(onHeld).toHaveBeenCalledTimes(6);
  expect(onFailure).not.toHaveBeenCalled();
  job.mockResolvedValue("sent");
  await vi.advanceTimersByTimeAsync(6_999);
  expect(job).toHaveBeenCalledTimes(6);
  await vi.advanceTimersByTimeAsync(1);
  await expect(attempt.done).resolves.toBe("sent");
});

it("does what someone waits for once there is room, and nothing else twice", async () => {
  const job = vi.fn<() => Promise<string>>();
  job.mockRejectedValueOnce(new TooMuchAtOnce("Later", "ANY", 500));
  job.mockResolvedValue("sent");
  const done = whenThereIsRoom(job);
  await vi.advanceTimersByTimeAsync(500);
  await expect(done).resolves.toBe("sent");
  expect(job).toHaveBeenCalledTimes(2);
  job.mockRejectedValue(new ChatApiError("No", "FORBIDDEN"));
  await expect(whenThereIsRoom(job)).rejects.toThrow("No");
  expect(job).toHaveBeenCalledTimes(3);
});

it("gives up on a refusal, but not on the first: sign-in may still be starting", async () => {
  const refusal = new ChatApiError("You don't have permission", "FORBIDDEN");
  const job = vi.fn(() => Promise.reject(refusal));
  const attempt = keepTrying(job, () => {});
  const result = expect(attempt.done).rejects.toBe(refusal);
  await vi.advanceTimersByTimeAsync(60_000);
  await result;
  expect(job).toHaveBeenCalledTimes(3);
});

it("stops when nobody waits any more", async () => {
  const job = vi.fn<() => Promise<string>>(offline);
  const attempt = keepTrying(job, () => {});
  await vi.advanceTimersByTimeAsync(0);
  attempt.stop();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(job).toHaveBeenCalledTimes(1);
});

it("stops as well when a try is under way", async () => {
  let fail = () => {};
  const job = vi.fn(
    () =>
      new Promise<string>((_, reject) => {
        fail = () => reject(new TypeError("Failed to fetch"));
      }),
  );
  const onFailure = vi.fn();
  const attempt = keepTrying(job, onFailure);
  attempt.stop();
  fail();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(job).toHaveBeenCalledTimes(1);
  expect(onFailure).not.toHaveBeenCalled();
});

const message = (n: number, more: Partial<ChatMessage> = {}) =>
  ({
    id: `m${n}`,
    createdAt: `2026-12-22T10:00:${String(n).padStart(2, "0")}.000Z`,
    content: `text ${n}`,
    ...more,
  }) as ChatMessage;
const ids = (list: ChatMessage[]) => list.map((m) => m.id);

it("leaves alone what didn't change", () => {
  const shown = [message(1), message(2)];
  expect(catchUp(shown, [message(1), message(2)]).messages).toBe(shown);
  const { messages } = catchUp(shown, [message(2), message(3)]);
  expect(messages[1]).toBe(shown[1]);
});

it("adds what was missed, and takes over edits and deletions", () => {
  const shown = [message(1), message(2), message(3)];
  const latest = [message(2, { content: "edited" }), message(3), message(4)];
  const { messages, gap } = catchUp(shown, latest);
  expect(ids(messages)).toEqual(["m1", "m2", "m3", "m4"]);
  expect(messages[1].content).toBe("edited");
  expect(gap).toBe(false);
});

it("keeps messages still being sent at the end", () => {
  const shown = [message(1), message(9, { pending: true })];
  const { messages } = catchUp(shown, [message(1), message(2)]);
  expect(ids(messages)).toEqual(["m1", "m2", "m9"]);
});

it("starts over from the latest page when too much was missed to join up", () => {
  const { messages, gap } = catchUp(
    [message(1), message(2)],
    [message(8), message(9)],
  );
  expect(ids(messages)).toEqual(["m8", "m9"]);
  expect(gap).toBe(true);
});

it("sees what was missed before a message that came live after the break", () => {
  // 3 to 7 were missed, and 9 was heard before the page was asked for.
  const { messages, gap } = catchUp(
    [message(1), message(2), message(9)],
    [message(8), message(9)],
  );
  expect(ids(messages)).toEqual(["m8", "m9"]);
  expect(gap).toBe(true);
  // A page that reaches further back than what shows leaves nothing out.
  const joined = catchUp([message(2), message(3)], [message(1), message(3)]);
  expect(ids(joined.messages)).toEqual(["m1", "m2", "m3"]);
  expect(joined.gap).toBe(false);
});
