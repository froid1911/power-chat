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

it("shows the button for a new channel where nothing can hover", () => {
  const nothing = () => undefined;
  const html = renderToStaticMarkup(
    <ChannelSidebar
      serverName="Team"
      state={
        {
          name: "Team",
          categories: [{ id: "work", name: "Work" }],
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
  const button = /<button[^>]*Create a channel in Work[^>]*>/.exec(html)?.[0];
  expect(button).toContain("opacity-0 ");
  expect(button).toContain("pointer-coarse:opacity-100!");
});
