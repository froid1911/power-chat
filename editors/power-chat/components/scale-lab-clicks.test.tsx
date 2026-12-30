/** Filling a server with messages at a click, without a page. */
import { expect, it, vi } from "vitest";
import { hold } from "../lib/held-hooks.js";
import type { ServerState } from "../lib/server.js";

const seed = vi.hoisted(() => vi.fn());
vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/held-hooks.js")).heldHooks,
}));
vi.mock("../lib/chat.js", () => ({
  useChat: () => ({ api: { seed }, serverId: "s1", me: { id: "p1" } }),
}));
vi.mock("../lib/server.js", async (real) => ({
  ...(await real<object>()),
  can: () => true,
}));
const { ScaleLab } = await import("./ScaleLab.js");

function lab() {
  const page = hold(() =>
    ScaleLab({
      state: { channels: [] } as unknown as ServerState,
      ...{ stats: null, lastPageMs: null },
      ...{ onRefresh: () => undefined, onClose: () => undefined },
    }),
  );
  const says = (text: string) =>
    page.elements().some((e) => e.props.children === text);
  return {
    says,
    fill: async () => {
      page.find((e) => e.props.children === "Add 50,000").props.onClick();
      await vi.waitFor(() => expect(says("Add 50,000")).toBe(true));
    },
  };
}

it("stops where there is no text channel to write to, and says so", async () => {
  seed
    .mockReset()
    .mockResolvedValueOnce({ written: 5000 })
    .mockResolvedValueOnce({ written: 0 })
    // Would it go on, it ends here.
    .mockRejectedValue(new Error("It went on."));
  const { fill, says } = lab();
  await fill();
  expect(seed).toHaveBeenCalledTimes(2);
  expect(says("This server has no text channel to write to.")).toBe(true);
});

it("goes on until all of it is written", async () => {
  seed.mockReset().mockResolvedValue({ written: 5000 });
  await lab().fill();
  expect(seed).toHaveBeenCalledTimes(10);
});
