/** The list of channels, drawn without a browser. */
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { ServerState } from "../lib/server.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  useSyncExternalStore: (_watch: unknown, now: () => unknown) => now(),
}));
vi.mock("@powerhousedao/reactor-browser", async (real) => ({
  ...(await real<object>()),
  useRenown: () => null,
  useRenownUrl: () => undefined,
}));
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });

const { ChannelSidebar } = await import("./ChannelSidebar.js");

const nothing = () => undefined;
const drawn = (categories: object[]) =>
  renderToStaticMarkup(
    <ChannelSidebar
      serverName="Team"
      state={
        {
          name: "Team",
          categories,
          channels: [],
          roles: [{ id: "everyone", permissions: ["MANAGE_CHANNELS"] }],
          members: [{ id: "0xann", name: "Ann", roleIds: [] }],
        } as unknown as ServerState
      }
      channelId={null}
      me={{ id: "0xann", name: "Ann", color: "#a1a8b8", signedIn: true }}
      presence={[]}
      hasVoice={false}
      talks={null}
      call={null}
      callOpen={false}
      talkInCall={null}
      unread={new Set()}
      mentionCounts={new Map()}
      muted={false}
      deafened={false}
      onSelect={nothing}
      onAddChannel={nothing}
      onOpenSettings={nothing}
      onOpenNotifications={nothing}
      onEditProfile={nothing}
      onToggleMute={nothing}
      onToggleDeafen={nothing}
    />,
  );

it("shows the button for a new channel where nothing can hover", () => {
  const html = drawn([{ id: "work", name: "Work" }]);
  const button = /<button[^>]*Create a channel in Work[^>]*>/.exec(html)?.[0];
  expect(button).toContain("opacity-0 ");
  expect(button).toContain("pointer-coarse:opacity-100!");
});

it("names the + for a first channel only where there is one", () => {
  const plus = "Add one with the + next to a category.";
  expect(drawn([{ id: "work", name: "Work" }])).toContain(plus);
  const bare = drawn([]);
  expect(bare).not.toContain(plus);
  expect(bare).toContain("No channels yet. Add one in the server settings.");
});
