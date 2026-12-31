/** What someone sees of a ban, drawn without a browser. */
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ListedBan } from "../lib/bans.js";
import { BANNED_TITLE } from "../lib/bans.js";
import { BanLeftOpen } from "./BanDialog.js";

// Drawn once, as on a server: a store is what it is now.
vi.mock("react", async (real) => ({
  ...(await real<object>()),
  useSyncExternalStore: (_watch: unknown, now: () => unknown) => now(),
}));
vi.mock("../lib/use-banned.js", () => ({
  useBanned: () => ({
    banned: true,
    onRefused: () => undefined,
    ask: () => undefined,
  }),
}));

const ban = (more: Partial<ListedBan>): ListedBan => ({
  userId: "0x1",
  userName: "Cat",
  reason: null,
  bannedBy: "0x2",
  bannedAt: "2026-12-22T10:00:00.000Z",
  ...more,
});
const nothing = () => undefined;
const drawn = (left: ListedBan | null) =>
  renderToStaticMarkup(
    <BanLeftOpen
      banned={{ name: "Cat", ban: left }}
      busy={false}
      onTakeAway={nothing}
      onLookAgain={nothing}
      onClose={nothing}
    />,
  );

describe("right after a ban", () => {
  it("says nothing when all is closed", () => {
    expect(drawn(ban({ givesBack: "READ" }))).toBe("");
  });
  it("says that the drive is still open to them, with another try", () => {
    const html = drawn(ban({ driveAccess: "WRITE" }));
    expect(html).toContain('role="alert"');
    expect(html).toContain("Can still edit the chat&#x27;s drive");
    expect(html).toContain("Take the access away");
  });
  it("offers nothing where nothing can be done here", () => {
    const html = drawn(ban({ otherWay: true }));
    expect(html).toContain("Can still open what is stored of this chat");
    expect(html).not.toContain("Take the access away");
  });
  it("says that it couldn't look, and looks again", () => {
    const html = drawn(null);
    expect(html).toContain("looked up");
    expect(html).toContain("Look again");
  });
});

describe("the app of someone who is banned", () => {
  beforeEach(() => {
    const kept = new Map<string, string>();
    const store = {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
      removeItem: (key: string) => void kept.delete(key),
    };
    vi.stubGlobal("localStorage", store);
    vi.stubGlobal("sessionStorage", store);
    const location = new URL("http://connect/d/team");
    vi.stubGlobal("location", location);
    vi.stubGlobal("window", Object.assign(new EventTarget(), { location }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("shows that they are, instead of the chat", async () => {
    const { PowerChatApp } = await import("./App.js");
    const title = BANNED_TITLE.replace("'", "&#x27;");
    expect(renderToStaticMarkup(<PowerChatApp />)).toContain(title);
  });
});
