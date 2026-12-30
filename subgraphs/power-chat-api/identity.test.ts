import type { Context } from "@powerhousedao/reactor-api";
import { describe, expect, it } from "vitest";
import { CAST } from "./seed-content.js";
import { PowerChatApiSubgraph } from "./stand-in-api.js";

const ADDRESS = "0x" + "Ab".repeat(20);
// A stand-in subgraph with only what `actor` reads: the host's policy.
const actor =
  (policy: string, user?: { address: string }) => (claimed: string) => {
    const host = Object.create(
      PowerChatApiSubgraph.prototype,
    ) as PowerChatApiSubgraph;
    Object.defineProperty(host, "authorizationService", {
      value: { config: { policy } },
    });
    return host.actor({ user } as unknown as Context, claimed);
  };

describe("who the API acts for", () => {
  it("takes a signed-in caller from the token, whatever the app claims", () => {
    expect(actor("DOCUMENT_PERMISSIONS", { address: ADDRESS })("guest-1")).toBe(
      ADDRESS.toLowerCase(),
    );
  });

  it("lets an anonymous caller be a guest, but never claim an address, where identity is checked", () => {
    const anonymous = actor("DOCUMENT_PERMISSIONS");
    expect(anonymous("guest-1")).toBe("guest-1");
    expect(anonymous(ADDRESS)).toBe("");
    expect(anonymous(ADDRESS.toLowerCase())).toBe("");
  });

  it("acts for no made-up member, whoever claims to be one", () => {
    for (const policy of ["DOCUMENT_PERMISSIONS", "OPEN"]) {
      for (const { id } of CAST) expect(actor(policy)(id)).toBe("");
    }
  });

  it("trusts the claimed id on an open Switchboard, in the usual spelling", () => {
    expect(actor("OPEN")(ADDRESS)).toBe(ADDRESS.toLowerCase());
  });
});
