/** The pictures of a chat's channels, while the connection comes and goes. */
import { beforeEach, expect, it, vi } from "vitest";
import { ChatApiError } from "./api.js";
import type { ServerState } from "./server.js";
import { draw } from "./test-draw.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("./test-draw.js")).hooks,
}));
const chat = vi.hoisted(() => ({
  api: { channelPictures: vi.fn() },
  tell: (_event: { kind: string }) => {},
}));
vi.mock("./chat.js", () => ({
  useChat: () => ({
    ...{ api: chat.api, serverId: "s" },
    ...{ me: { id: "0x1" }, connected: true },
  }),
  useChatEvents: (hear: typeof chat.tell) => void (chat.tell = hear),
}));
const { useChannelPictures } = await import("./channel-pictures.js");

const state = {
  channels: [{ id: "general", kind: "TEXT", private: false }],
} as unknown as ServerState;
const settle = () => new Promise((done) => setTimeout(done));
beforeEach(() => chat.api.channelPictures.mockReset());

/** Loads them, and then again with this answer. */
const after = async (error: Error) => {
  chat.api.channelPictures
    .mockResolvedValueOnce(new Map([["general", "data:one"]]))
    .mockRejectedValueOnce(error);
  let now!: ReturnType<typeof useChannelPictures>;
  const hook = draw(() => {
    now = useChannelPictures(state);
    return null;
  }, {});
  await settle();
  expect(now?.byId.get("general")).toBe("data:one");
  chat.tell({ kind: "CHANNEL_PICTURE" });
  await settle();
  expect(chat.api.channelPictures).toHaveBeenCalledTimes(2);
  hook.end();
  return now;
};

it.each(["UNREACHABLE", "UNAVAILABLE", "SIGNED_OUT"])(
  "stay when loading them again fails: %s",
  async (code) => {
    const now = await after(new ChatApiError("Try again.", code));
    expect(now?.byId.get("general")).toBe("data:one");
  },
);

it.each(["FORBIDDEN", "BANNED"])(
  "go when the server refuses them: %s",
  async (code) => {
    expect(await after(new ChatApiError("No.", code))).toBeNull();
  },
);
