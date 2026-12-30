import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import {
  chosenName,
  readProfiles,
  realNames,
  RenownSource,
  renownUrl,
  shownName,
} from "./renown.js";

const FRANK = `0x${"1".repeat(36)}aaaa`;
const OTHER = `0x${"2".repeat(36)}bbbb`;
const members = (...list: Array<[string, string]>) => ({
  members: list.map(([id, name]) => ({ id, name })),
});

describe("the name someone has at Renown", () => {
  const names = (more: object) => realNames({ ethAddress: FRANK, ...more });
  const name = (more: object, chosen: string | null = null) =>
    chosenName(names(more), chosen);
  it("is the display name, then the handle, then the username", () => {
    const all = { displayName: " Ada L. ", handle: "ada", username: "ada.eth" };
    expect(name(all)).toBe("Ada L.");
    expect(name({ ...all, displayName: "  " })).toBe("ada");
    expect(name({ username: "ada.eth" })).toBe("ada.eth");
  });
  it("is another one of them if they chose so, as long as it is there", () => {
    const all = { displayName: "Ada L.", handle: "ada", username: "ada.eth" };
    expect(name(all, "HANDLE")).toBe("ada");
    expect(name(all, "USERNAME")).toBe("ada.eth");
    expect(name({ ...all, username: "0x2BbE...3aC6" }, "USERNAME")).toBe(
      "Ada L.",
    );
  });
  it("is offered once, and never as an address", () => {
    expect(
      names({ displayName: "ada", handle: "ada", username: "ada.eth" }),
    ).toEqual([
      { kind: "DISPLAY_NAME", name: "ada" },
      { kind: "USERNAME", name: "ada.eth" },
    ]);
    expect(names({ handle: "ada", username: "0x2BbE...3aC6" })).toEqual([
      { kind: "HANDLE", name: "ada" },
    ]);
  });
  it.each([
    {},
    { username: "" },
    { displayName: "\u3164" },
    { username: "0x2BbE...3aC6" },
    { username: "0x2BbE…3aC6" },
    { displayName: FRANK },
    { displayName: "​‮" },
    { displayName: "Everyone" },
    { displayName: "h e r e" },
  ])("is missing: %o", (more) => expect(name(more)).toBeNull());
  it("skips a shortened address for a real name further down", () => {
    expect(name({ displayName: "0x2BbE...3aC6", username: "ada" })).toBe("ada");
  });
  it("holds no invisible or line-turning characters, and at most 64 letters", () => {
    expect(name({ displayName: "A‮d​a\n L" })).toBe("Ada L");
    expect(name({ displayName: "x".repeat(200) })).toHaveLength(64);
  });
  it("can't carry another person's mark", () => {
    expect(name({ displayName: "Frank (bbbb)" })).toBe("Frank");
    expect(name({ displayName: "Frank (Berlin)" })).toBe("Frank (Berlin)");
    expect(name({ displayName: "Frank (bbbb) (cccc)" })).toBe("Frank");
    const long = "x".repeat(57);
    expect(name({ displayName: `${long} (bbbb) y` })).toBe(long);
    expect(name({ displayName: `${long}xxx (bbbb)` })).toBe(`${long}xxx`);
  });
});

describe("the name shown in a server", () => {
  it("is the Renown name while it is free", () => {
    expect(shownName(members([OTHER, "Bob"]), FRANK, "Frank")).toBe("Frank");
    expect(shownName(members([FRANK, "Frank"]), FRANK, "Frank")).toBe("Frank");
  });
  it("stays with the earlier member; the later one gets a piece of the address", () => {
    const state = members([OTHER, "Frank"]);
    expect(shownName(state, FRANK, "Frank")).toBe("Frank (aaaa)");
    state.members.push({ id: FRANK, name: "Frank (aaaa)" });
    expect(shownName(state, FRANK, "Frank")).toBe("Frank (aaaa)");
    expect(shownName(state, OTHER, "Frank")).toBe("Frank");
  });
  it.each(["frank", "F r a n k", "Frаnk", "Ｆｒａｎｋ", "Frank!"])(
    "treats the look-alike %s as taken",
    (name) =>
      expect(shownName(members([OTHER, "Frank"]), FRANK, name)).toBe(
        `${name} (aaaa)`,
      ),
  );
  it("doesn't let case tell two names apart, in any alphabet", () => {
    const state = members([OTHER, "Мария"]);
    expect(shownName(state, FRANK, "мария")).toBe("мария (aaaa)");
    expect(shownName(state, OTHER, "мария")).toBe("мария");
  });
  it("takes a longer piece when that is taken too", () => {
    const state = members([OTHER, "Frank"], ["guest-1", "Frank aaaa"]);
    expect(shownName(state, FRANK, "Frank")).toBe("Frank (11aaaa)");
  });
  it("becomes the plain name once it is free", () => {
    expect(shownName(members([FRANK, "Frank (aaaa)"]), FRANK, "Frank")).toBe(
      "Frank",
    );
  });
  it("doesn't go to someone else while whoever had it is still here", () => {
    const state = members([OTHER, "Robert"], [FRANK, "Frank (aaaa)"]);
    const earlier = [{ id: OTHER, name: "Frank" }];
    expect(shownName(state, FRANK, "Frank", earlier)).toBe("Frank (aaaa)");
    expect(shownName(state, OTHER, "Frank", earlier)).toBe("Frank");
  });
  it("fits 64 letters with the piece", () => {
    const long = "x".repeat(64);
    const name = shownName(members([OTHER, long]), FRANK, long);
    expect(name).toHaveLength(64);
    expect(name.endsWith(" (aaaa)")).toBe(true);
  });
});

describe("Renown's address", () => {
  it("is the one the Switchboard is set up with", () => {
    expect(renownUrl({ RENOWN_URL: "https://renown.staging.example/" })).toBe(
      "https://renown.staging.example",
    );
    expect(renownUrl({ RENOWN_URL: " " })).toBe(renownUrl({}));
  });
});

describe("reading profiles", () => {
  let server: Server | undefined;
  afterEach(
    () =>
      new Promise<void>((done) => {
        if (!server) return done();
        server.closeAllConnections();
        server.close(() => done());
        server = undefined;
      }),
  );
  /** A stand-in for Renown: `answer` gives status and body for each path. */
  async function fake(
    answer: (path: string, body: string) => [number, unknown] | null,
  ): Promise<string> {
    server = createServer((request, response) => {
      let body = "";
      request.on("data", (part: Buffer) => (body += part.toString()));
      request.on("end", () => {
        const said = answer(request.url ?? "", body);
        if (!said) return; // never answers
        response.writeHead(said[0], { "content-type": "application/json" });
        response.end(JSON.stringify(said[1]));
      });
    });
    await new Promise<void>((ok) => server!.listen(0, "127.0.0.1", ok));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  it("asks for everyone at once, and says who has none", async () => {
    let asked = 0;
    let base = "";
    base = await fake((path) => {
      if (path === "/api/switchboard")
        return [200, { endpoint: `${base}/graphql` }];
      asked++;
      return [
        200,
        {
          data: {
            renownUsers: [
              {
                ethAddress: FRANK.toUpperCase().replace("0X", "0x"),
                displayName: "Frank",
                handle: "frank",
              },
              {
                ethAddress: `0x${"9".repeat(40)}`,
                displayName: "Not asked for",
              },
            ],
          },
        },
      ];
    });
    const got = await readProfiles([FRANK, OTHER], new RenownSource(base));
    expect(asked).toBe(1);
    expect([...got]).toEqual([
      [
        FRANK,
        [
          { kind: "DISPLAY_NAME", name: "Frank" },
          { kind: "HANDLE", name: "frank" },
        ],
      ],
      [OTHER, []],
    ]);
  });

  it("doesn't make do with the older call when the newer one fails", async () => {
    for (const failure of [
      [503, {}],
      [200, { data: null, errors: [{ message: "Try again" }] }],
    ] satisfies [number, unknown][]) {
      const base: string = await fake((path) => {
        if (path === "/api/switchboard") {
          return [200, { endpoint: `${base}/graphql` }];
        }
        return path === "/api/profile"
          ? [200, { profile: { username: "frank.eth", ethAddress: FRANK } }]
          : failure;
      });
      await expect(
        readProfiles([FRANK], new RenownSource(base)),
      ).rejects.toThrow();
      server!.closeAllConnections();
      server!.close();
    }
  });

  it("falls back to the older call at a Renown without the newer one", async () => {
    const base = await fake((path, body) =>
      path === "/api/profile"
        ? [
            200,
            {
              profile: body.includes(FRANK)
                ? { username: "frank.eth", ethAddress: FRANK }
                : null,
            },
          ]
        : [404, {}],
    );
    const got = await readProfiles([FRANK, OTHER], new RenownSource(base));
    expect(got.get(FRANK)).toEqual([{ kind: "USERNAME", name: "frank.eth" }]);
    expect(got.get(OTHER)).toEqual([]);
  });

  it("still has the others' names when the older call fails for one", async () => {
    const base = await fake((path, body) => {
      if (path !== "/api/profile") return [404, {}];
      return body.includes(OTHER)
        ? [500, {}]
        : [200, { profile: { username: "frank.eth", ethAddress: FRANK } }];
    });
    const source = new RenownSource(base);
    expect([...(await readProfiles([OTHER, FRANK], source))]).toEqual([
      [FRANK, [{ kind: "USERNAME", name: "frank.eth" }]],
    ]);
    // Nothing is known of them, which isn't the same as having no name.
    await expect(readProfiles([OTHER], source)).rejects.toThrow("500");
  });

  it("fails, rather than saying nobody has a name, when Renown is down or slow", async () => {
    const broken = await fake(() => [500, {}]);
    await expect(
      readProfiles([FRANK], new RenownSource(broken)),
    ).rejects.toThrow();
    server!.close();
    const silent = await fake(() => null);
    const start = Date.now();
    await expect(
      readProfiles([FRANK], new RenownSource(silent, 200)),
    ).rejects.toThrow();
    expect(Date.now() - start).toBeLessThan(1500);
  });
});
