/** What stays in sight of a category that is folded up. */
import { expect, it, vi } from "vitest";
import { hold } from "../lib/held-hooks.js";
import type { ServerState } from "../lib/server.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/held-hooks.js")).heldHooks,
}));
vi.mock("@powerhousedao/reactor-browser", async (real) => ({
  ...(await real<object>()),
  useRenown: () => null,
  useRenownUrl: () => undefined,
}));
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });

const { ChannelSidebar } = await import("./ChannelSidebar.js");

it("keeps a muted channel with a mention in sight, as ☰ counts it", () => {
  const nothing = () => undefined;
  const channel = (id: string) => ({
    ...{ id, name: id, kind: "TEXT", categoryId: "work" },
  });
  const list = hold(() =>
    ChannelSidebar({
      ...{ serverName: "Team", channelId: null, presence: [], talks: null },
      state: {
        ...{ name: "Team", members: [], roles: [] },
        categories: [{ id: "work", name: "Work" }],
        channels: [channel("muted"), channel("read")],
      } as unknown as ServerState,
      me: { id: "0xann", name: "Ann", color: "#a1a8b8", signedIn: true },
      ...{ hasVoice: false, call: null, callOpen: false, talkInCall: null },
      ...{ unread: new Set(), mentionCounts: new Map([["muted", 1]]) },
      ...{ muted: false, deafened: false, onSelect: nothing },
      ...{ onAddChannel: nothing, onOpenSettings: nothing },
      ...{ onOpenNotifications: nothing, onEditProfile: nothing },
      ...{ onToggleMute: nothing, onToggleDeafen: nothing },
    }),
  );
  const names = () =>
    list
      .elements()
      .flatMap(({ props }) => props.children)
      .filter((child) => child === "muted" || child === "read");
  expect(names()).toEqual(["muted", "read"]);
  list.find(({ props }) => props["aria-expanded"] === true).props.onClick();
  expect(names()).toEqual(["muted"]);
});
