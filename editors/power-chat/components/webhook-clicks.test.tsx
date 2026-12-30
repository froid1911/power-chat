/** What becomes of a webhook that was open, without a browser. */
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import type { ChatApi, Webhook } from "../lib/api.js";
import { type Drawn, hold } from "../lib/held-hooks.js";
import type { ServerState } from "../lib/server.js";

/** The effects that run, counted from the next one: the first asks for all. */
const effects = vi.hoisted(() => ({ left: 0 }));
vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/held-hooks.js")).heldHooks,
  useEffect: (work: () => void) => {
    if (effects.left > 0) {
      effects.left--;
      work();
    }
  },
}));
vi.mock("@powerhousedao/reactor-browser", async (real) => ({
  ...(await real<object>()),
  useRenown: () => null,
  useRenownUrl: () => undefined,
}));
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });

const { WebhookSettings } = await import("./WebhookSettings.js");

const named = (name: string) => (element: Drawn) =>
  typeof element.type === "function" && element.type.name === name;

/** The settings with one webhook, which is open. */
async function opened() {
  let there = [{ id: "w1", name: "GitHub" } as Webhook];
  const deleteWebhook = vi.fn(async () => undefined);
  const api = { webhooks: async () => there, deleteWebhook };
  const page = hold(() =>
    WebhookSettings({
      ...{ state: {} as ServerState, api: api as unknown as ChatApi },
      ...{ me: { id: "0x2", name: "Ada", color: "#fff", signedIn: true } },
      ...{ serverId: "s1", driveId: null, busy: false },
      run: (work: () => Promise<unknown>) => work().then(() => true),
      manage: () => Promise.resolve(),
    }),
  );
  const ask = async () => {
    effects.left = 1;
    page.elements();
    await new Promise((done) => setTimeout(done));
  };
  const press = async (on: string, what: string) => {
    const act = page.find(named(on)).props[what] as (id: string) => void;
    act("w1");
    await new Promise((done) => setTimeout(done));
  };
  await ask();
  await press("WebhookList", "onOpen");
  return {
    press,
    goneElsewhere: () => {
      there = [];
      return ask();
    },
    /** What the list says of it. Ends what is held. */
    said: () => {
      const { type, props } = page.find(named("WebhookList"));
      return hold(() => (type as (of: typeof props) => ReactNode)(props))
        .elements()
        .find((element) => element.props.role === "status")?.props.children;
    },
  };
}

it("says that a webhook is deleted to whoever did it", async () => {
  const { press, said } = await opened();
  await press("WebhookDetails", "onDelete");
  expect(said()).toBe("Deleted. Its address no longer works.");
});

it("says so when someone else deleted the one that is open", async () => {
  const { goneElsewhere, said } = await opened();
  await goneElsewhere();
  expect(said()).toBe("Someone else deleted this webhook.");
});

it("says nothing when someone else deleted it after it was left", async () => {
  const { press, goneElsewhere, said } = await opened();
  await press("WebhookDetails", "onBack");
  await goneElsewhere();
  expect(said()).toBeUndefined();
});
