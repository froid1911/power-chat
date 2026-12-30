/** What a click does around bots, now and later, without a browser. */
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BotChange } from "../lib/api.js";
import { type Drawn, hold } from "../lib/held-hooks.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/held-hooks.js")).heldHooks,
  useId: () => "id",
}));
vi.mock("@powerhousedao/reactor-browser", async (real) => ({
  ...(await real<object>()),
  useRenown: () => null,
  useRenownUrl: () => undefined,
}));
vi.mock("../lib/back.js", () => ({
  useBack: () => undefined,
  useBackInHand: () => undefined,
}));
const now = vi.hoisted(() => ({
  change: null as unknown,
  api: { decideBotChange: vi.fn(async () => ({})) },
}));
vi.mock("../lib/chat.js", async (real) => ({
  ...(await real<object>()),
  useChat: () => ({
    ...{ api: now.api, me: { id: "0x1" }, writer: "w", features: {} },
    changes: { take: () => undefined, look: async () => undefined },
  }),
  useBotChange: () => now.change,
}));
vi.stubGlobal("document", { activeElement: null });
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });

const { ChangeCard } = await import("./ChangeCard.js");

/** The part of that name in what `draw` draws, held by itself. */
const partOf = (draw: () => ReactNode, name: string) => {
  const { type, props } = hold(draw).find(
    ({ type }) => typeof type === "function" && type.name === name,
  );
  return () => (type as (props: Drawn["props"]) => ReactNode)(props);
};
const says = (label: string) => (element: Drawn) =>
  element.props["aria-label"] === label || element.props.children === label;

describe("a change that can't be undone", () => {
  const clock = vi.spyOn(performance, "now");
  const buttons = () => {
    now.change = {
      ...{ id: "c1", title: "Delete it", appName: "Vault", label: "Delete" },
      ...{ lines: [], documents: [], careful: true, state: "PROPOSED" },
      ...{ askerId: "0x1", askerName: "Tom", mayDecide: true, whyNot: null },
      endsAt: "2099-01-02T10:00:00.000Z",
    } as unknown as BotChange;
    const card = () => ChangeCard({ id: "c1", title: "", words: null });
    const decide = hold(partOf(partOf(card, "Foot"), "Decide"));
    return (label: string, at: number) => {
      clock.mockReturnValue(at);
      decide.find(says(label)).props.onClick?.();
    };
  };
  beforeEach(() => void now.api.decideBotChange.mockClear());

  it("isn't declined by a double click on Cancel, or a key held down", () => {
    const click = buttons();
    click("Do it", 10_000);
    click("Cancel", 12_000);
    click("Not now", 12_200);
    click("Not now", 12_800);
    expect(now.api.decideBotChange).not.toHaveBeenCalled();
    click("Not now", 14_000);
    expect(now.api.decideBotChange).toHaveBeenCalledWith(
      ...["c1", false, undefined],
    );
  });
  it("is declined at once by whoever never pressed Cancel", () => {
    buttons()("Not now", 100);
    expect(now.api.decideBotChange).toHaveBeenCalledOnce();
  });
});
