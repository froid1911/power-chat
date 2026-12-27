/** What the hook does, without React: each hook is what it is on the first draw. */
import { expect, it, vi } from "vitest";
import type { ChatApi } from "./api.js";
import type { OutgoingSettings, OutgoingWebhook } from "./services-api.js";

const service = (id: string, standing: OutgoingWebhook["standing"]) =>
  ({ id, name: id.toUpperCase(), standing }) as OutgoingWebhook;
const settings = {
  webhooks: [
    service("a", "ON"),
    service("b", "PAUSED"),
    service("c", "ON"),
    service("d", "ON"),
  ],
} as OutgoingSettings;

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  useCallback: (call: unknown) => call,
  useEffect: () => undefined,
  useRef: (current: unknown) => ({ current }),
  // The first state of the hook is its settings.
  useState: (first: unknown) => [
    first === undefined ? settings : first,
    vi.fn(),
  ],
}));
const { useServices } = await import("./use-services.js");

it("pauses all that work, and says which it couldn't and why", async () => {
  const save = vi.fn((_server: string, _me: string, id: string) =>
    id === "c"
      ? Promise.reject(new Error("Not now."))
      : Promise.resolve(service(id, "PAUSED")),
  );
  const { pauseAll } = useServices({
    api: { services: { save } } as unknown as ChatApi,
    serverId: "s",
    me: { id: "0x1", name: "Tom", color: "", signedIn: true },
    run: () => Promise.resolve(true),
  });
  // One that says no leaves the others paused all the same.
  expect(await pauseAll()).toEqual(["C. Not now."]);
  expect(save.mock.calls).toEqual(
    ["a", "c", "d"].map((id) => ["s", "0x1", id, { paused: true }]),
  );
});
