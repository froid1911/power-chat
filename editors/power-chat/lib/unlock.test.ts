import { beforeEach, describe, expect, it, vi } from "vitest";
import { createUnlock } from "./unlock.js";

vi.mock("@powerhousedao/reactor-browser", () => ({
  ambientRenownTokenProvider: vi.fn(),
  useSelectedDriveId: vi.fn(),
  useSync: vi.fn(),
}));

type Sync = Parameters<ReturnType<typeof createUnlock>>[0];

describe("a drive that Connect closed", () => {
  let kept: Map<string, string>;
  let state: {
    state: string;
    requiresAuth: boolean;
    authRefusalCount?: number;
  };
  const mayRead = vi.fn(async () => true);
  const busy = vi.fn(() => false);
  const reload = vi.fn();
  const sync = {
    list: () => [
      {
        meta: {
          collectionId: { driveId: "chat" },
          channelConfig: { parameters: { url: "https://x/graphql/r" } },
        },
        channel: { getConnectionState: () => state },
      },
    ],
  } as unknown as Sync;
  let unlock: ReturnType<typeof createUnlock>;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    kept = new Map();
    state = { state: "error", requiresAuth: true };
    unlock = createUnlock({
      mayRead,
      busy,
      storage: () => ({
        getItem: (key) => kept.get(key) ?? null,
        setItem: (key, value) => void kept.set(key, value),
      }),
      reload,
    });
  });

  it("opens again where the person may read it", async () => {
    await unlock(sync, "chat");
    expect(mayRead).toHaveBeenCalledWith("https://x/graphql/r", "chat");
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("stays closed for someone without access, and while nobody knows", async () => {
    mayRead.mockResolvedValueOnce(false);
    await unlock(sync, "chat");
    mayRead.mockRejectedValueOnce(new Error("offline"));
    await unlock(sync, "chat");
    expect(reload).not.toHaveBeenCalled();
    await unlock(sync, "chat");
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("isn't asked about while it works, is another one, or a call runs", async () => {
    state = { state: "error", requiresAuth: false };
    await unlock(sync, "chat");
    state = { state: "connected", requiresAuth: false };
    await unlock(sync, "chat");
    state = { state: "error", requiresAuth: true };
    await unlock(sync, "another");
    busy.mockReturnValueOnce(true);
    await unlock(sync, "chat");
    expect(mayRead).not.toHaveBeenCalled();
  });

  it("is left to a Connect that tries again by itself", async () => {
    state = { state: "error", requiresAuth: true, authRefusalCount: 1 };
    await unlock(sync, "chat");
    expect(mayRead).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it("doesn't reload the page over and over", async () => {
    for (let i = 0; i < 10; i++) await unlock(sync, "chat");
    expect(reload).toHaveBeenCalledTimes(3);
    vi.advanceTimersByTime(61 * 60_000);
    await unlock(sync, "chat");
    expect(reload).toHaveBeenCalledTimes(4);
  });

  it("isn't reloaded where that can't be counted", async () => {
    unlock = createUnlock({
      mayRead,
      busy,
      storage: () => {
        throw new Error("no storage here");
      },
      reload,
    });
    await unlock(sync, "chat");
    expect(reload).not.toHaveBeenCalled();
  });
});
