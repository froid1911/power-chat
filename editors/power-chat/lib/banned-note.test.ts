import { afterEach, describe, expect, it, vi } from "vitest";
import { createBannedNote } from "./banned-note.js";

vi.mock("@powerhousedao/reactor-browser", async (real) => ({
  ...(await real<object>()),
  ambientRenownTokenProvider: async () => "a-token",
}));

const setUp = (closed: string | null, answer: boolean | null) => {
  const world = { closed, answer, time: 0 };
  const show = vi.fn();
  const reload = vi.fn();
  const banned = vi.fn(async () => world.answer);
  const look = createBannedNote({
    now: () => world.time,
    closedDrive: () => world.closed,
    banned,
    show,
    reload,
  });
  const later = async () => {
    world.time += 15_000;
    await look();
  };
  return { world, look, later, show, reload, banned };
};

describe("the note over what Connect says of a closed drive", () => {
  it("shows for someone who is banned, and asks no more than now and then", async () => {
    const { look, show, banned } = setUp("chat", true);
    await look();
    await look();
    expect(banned).toHaveBeenCalledTimes(1);
    expect(banned).toHaveBeenCalledWith("chat");
    expect(show.mock.calls).toEqual([[true]]);
  });
  it("asks nothing while Connect opens the drive", async () => {
    const { later, show, banned } = setUp(null, true);
    await later();
    expect(banned).not.toHaveBeenCalled();
    expect(show).not.toHaveBeenCalled();
  });
  it("says nothing to a stranger, and doesn't reload for them", async () => {
    const { later, show, reload } = setUp("chat", false);
    await later();
    await later();
    expect(show).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });
  it("goes with the drive it is about", async () => {
    const { world, look, show } = setUp("chat", true);
    await look();
    world.closed = null;
    await look();
    expect(show.mock.calls).toEqual([[true], [false]]);
  });
  it("reloads once they are let in again, but not when nobody answers", async () => {
    const { world, look, later, reload } = setUp("chat", true);
    await look();
    world.answer = null;
    await later();
    expect(reload).not.toHaveBeenCalled();
    world.answer = false;
    await later();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe("in Connect", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  /** Connect with a drive that it doesn't know, for somebody who is banned. */
  const connect = async (ph: object = { drives: [] }) => {
    vi.useFakeTimers();
    const shown: string[] = [];
    const element = () => ({
      style: {},
      setAttribute: () => undefined,
      append: () => undefined,
      set textContent(text: string) {
        shown.push(text);
      },
    });
    const page = {
      hidden: false,
      addEventListener: () => undefined,
      querySelector: () => null,
      getElementById: () => null,
      createElement: element,
      body: { append: () => undefined },
    };
    vi.stubGlobal("document", page);
    const reload = vi.fn();
    vi.stubGlobal("location", { pathname: "/d/team", reload });
    vi.stubGlobal("window", {
      ph: { ...ph, switchboardUrl: "http://note/graphql" },
      addEventListener: () => undefined,
    });
    vi.stubGlobal("localStorage", undefined);
    const asked: string[] = [];
    const ban = { on: true };
    vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
      asked.push(init.body);
      return Response.json(
        ban.on
          ? { errors: [{ message: "Banned.", extensions: { code: "BANNED" } }] }
          : { data: {} },
      );
    });
    vi.doMock("./unread.js", () => ({ useChatDriveBadge: () => null }));
    // As Connect loads it.
    await import("../module.js");
    await vi.advanceTimersByTimeAsync(2_000);
    return { shown, asked, page, ban, reload };
  };

  it("starts with the package, before any drive is open, and shows the note where the drive is closed", async () => {
    const { asked, shown } = await connect();
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatch(/powerChatBanned.*"driveId":"team"/);
    expect(shown[0]).toBe("You're banned from this chat");
  });

  it("shows it over a drive that Connect knows, also where Connect goes on trying", async () => {
    for (const authRefusalCount of [undefined, 3]) {
      const remote = {
        meta: {
          collectionId: { driveId: "d1" },
          channelConfig: { parameters: { url: "http://note/graphql/r" } },
        },
        channel: {
          getConnectionState: () => ({
            ...{ state: "error", requiresAuth: true, authRefusalCount },
          }),
        },
      };
      const syncModule = { syncManager: { list: () => [remote] } };
      const { asked, shown } = await connect({
        drives: [{ header: { id: "d1", slug: "team" } }],
        reactorClientModule: { reactorModule: { syncModule } },
      });
      expect(asked[0]).toMatch(/powerChatBanned.*"driveId":"d1"/);
      expect(shown[0]).toBe("You're banned from this chat");
      vi.resetModules();
    }
  });

  it("reloads for someone who was let in again while the tab was hidden", async () => {
    const { asked, page, ban, reload } = await connect();
    page.hidden = true;
    ban.on = false;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(asked).toHaveLength(1);
    expect(reload).not.toHaveBeenCalled();
    page.hidden = false;
    await vi.advanceTimersByTimeAsync(2_000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("waits for a call to end, then reloads for someone who was let in again", async () => {
    const { ban, reload } = await connect();
    const { voice } = await import("./voice.js");
    const idle = voice.get();
    const now = vi.spyOn(voice, "get");
    now.mockReturnValue({ ...idle, phase: "connected" });
    ban.on = false;
    await vi.advanceTimersByTimeAsync(40_000);
    expect(reload).not.toHaveBeenCalled();
    now.mockReturnValue(idle);
    await vi.advanceTimersByTimeAsync(16_000);
    expect(reload).toHaveBeenCalled();
  });
});
