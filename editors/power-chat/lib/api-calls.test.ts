import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatApi } from "./api.js";
import { REACH_AGAIN_MS } from "./call-reach.js";

vi.mock("@powerhousedao/reactor-browser", () => ({
  ambientRenownTokenProvider: async () => undefined,
}));

/** What a server answers that doesn't know a field. */
const unknown = (field: string, type: string) =>
  new Error(`Cannot query field "${field}" on type "${type}".`);

describe("asking a server for one's calls", () => {
  let api: ChatApi;
  let queries: string[];
  let given: unknown;
  /** What the server knows: nothing of calls, calls, or whom they reach. */
  let server: "1.15" | "1.16" | "1.17";
  beforeEach(() => {
    vi.useFakeTimers();
    queries = [];
    server = "1.17";
    api = new ChatApi("http://switchboard", "me");
    vi.spyOn(api, "call").mockImplementation(
      async (query: string, variables?: unknown) => {
        queries.push(query);
        given = variables;
        if (server === "1.15") throw unknown("powerChatCalls", "Query");
        if (server === "1.16" && query.includes("windowId")) {
          throw new Error(
            'Unknown argument "windowId" on field "Query.powerChatCalls".',
          );
        }
        if (server === "1.16" && query.includes("reach")) {
          throw unknown("reach", "PowerChatConversationCall");
        }
        return { powerChatCalls: [] } as never;
      },
    );
  });
  afterEach(() => vi.useRealTimers());

  it("asks whom they reached", async () => {
    expect(await api.calls()).toEqual([]);
    expect(queries).toHaveLength(1);
    expect(queries[0]).toContain("reach { userId state unheard }");
  });

  it("says which window asks: each has time to take a call", async () => {
    await api.calls("w1");
    expect(queries[0]).toContain("windowId:$windowId");
    expect(given).toEqual({
      viewerId: "me",
      windowId: "w1",
    });
  });

  it("does without that on a server from before it knew", async () => {
    server = "1.16";
    expect(await api.calls()).toEqual([]);
    expect(queries.map((q) => q.includes("reach"))).toEqual([true, false]);
    // And doesn't ask in vain with every look,
    await api.calls();
    expect(queries.map((q) => q.includes("reach"))).toEqual([
      true,
      false,
      false,
    ]);
    // but again later: the server may have been updated.
    vi.advanceTimersByTime(REACH_AGAIN_MS + 1);
    server = "1.17";
    await api.calls();
    expect(queries.at(-1)).toContain("reach");
    expect(queries).toHaveLength(4);
  });

  it("says that a server has no calls at all", async () => {
    server = "1.15";
    expect(await api.calls()).toBeNull();
    expect(queries).toHaveLength(1);
  });

  it("passes on what else goes wrong", async () => {
    vi.mocked(api.call).mockRejectedValueOnce(new Error("No connection."));
    await expect(api.calls()).rejects.toThrow("No connection.");
  });
});
