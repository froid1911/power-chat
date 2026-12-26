import { describe, expect, it } from "vitest";
import { linkTo, placeIn, readLink, withoutPlace } from "./links.js";

const HERE = "https://workos.example";

describe("links into the chat", () => {
  it("lead back to what they were made for", () => {
    for (const kind of ["channel", "dm"] as const) {
      const link = {
        drivePath: "/d/power-chat",
        kind,
        id: "a_b-c&d",
        messageId: "m=1",
      };
      expect(readLink(HERE + linkTo(link), HERE)).toEqual(link);
    }
  });

  it("can lead to a channel alone, as a notification does", () => {
    expect(placeIn("?channel=general")).toEqual({
      kind: "channel",
      id: "general",
      messageId: null,
    });
    expect(placeIn("?dm=t1")).toMatchObject({ kind: "dm", id: "t1" });
    expect(placeIn("?message=m1")).toBeNull();
    expect(placeIn("?channel=")).toBeNull();
  });

  it("are only those of a chat in this Connect", () => {
    const at = (url: string) => readLink(url, HERE);
    expect(at("https://elsewhere.example/d/x?channel=c&message=m")).toBeNull();
    expect(at("https://workos.example.evil/d/x?channel=c")).toBeNull();
    expect(at(`${HERE}/d/power-chat`)).toBeNull();
    expect(at(`${HERE}/settings?channel=c`)).toBeNull();
    expect(at(`${HERE}/connect/d/x/doc?channel=c&message=m`)).toMatchObject({
      drivePath: "/connect/d/x",
    });
  });

  it("leave the rest of an address alone once followed", () => {
    expect(
      withoutPlace("/d/power-chat?theme=dark&channel=c&message=m#top"),
    ).toBe("/d/power-chat?theme=dark#top");
    expect(withoutPlace("/d/power-chat?dm=t")).toBe("/d/power-chat");
  });
});

describe("a link without a site", () => {
  const url = "?channel=general&message=m1";
  it("leads to a message of the chat that is open", () => {
    expect(readLink(url, "https://c.example", "/d/team")).toEqual({
      drivePath: "/d/team",
      kind: "channel",
      id: "general",
      messageId: "m1",
    });
  });
  it("leads nowhere without one", () => {
    expect(readLink(url, "https://c.example", "/")).toBeNull();
    expect(readLink(url, "https://c.example")).toBeNull();
  });
});
