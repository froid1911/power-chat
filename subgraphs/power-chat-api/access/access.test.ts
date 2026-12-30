import { BaseSubgraph, type Context } from "@powerhousedao/reactor-api";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CACHE_KEY } from "../core/cache.js";
import { Servers } from "../places/servers.js";
import { Access, type AccessDeps } from "./access.js";

const [ADMIN, MEMBER, STRANGER] = ["a", "b", "c"].map(
  (digit) => "0x" + digit.repeat(40),
);
const GUEST = undefined;
const EVERYONE = [ADMIN, MEMBER, STRANGER, GUEST];

const holder = globalThis as { [CACHE_KEY]?: unknown };
beforeEach(() => {
  delete holder[CACHE_KEY];
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  delete holder[CACHE_KEY];
  vi.useRealTimers();
});
const pass = (ms: number) => vi.setSystemTime(Date.now() + ms);

/**
 * The chat "team" in the drive "drive", behind the check of the real host.
 * Only the reactor and the host's access lists are stand-ins.
 */
function setUp({ policy = "DOCUMENT_PERMISSIONS", guarded = true } = {}) {
  const documents = new Set(["team", "drive"]);
  const slugs = new Map<string, string>();
  const grants = new Set([MEMBER]);
  let inDrive = true;
  const read = {
    get: vi.fn(async () => ({ header: { documentType: "chat" } })),
    getIncomingRelationships: vi.fn(async () => ({
      results: inDrive
        ? [{ header: { id: "drive", documentType: "x/chat-drive" } }]
        : [],
    })),
    resolveIdOrSlug: vi.fn(async (id: string) => {
      const found = documents.has(id) ? id : slugs.get(id);
      if (!found) throw new Error(`Document not found: ${id}`);
      return found;
    }),
  };
  const isSupremeAdmin = (address?: string) =>
    policy === "OPEN" || address === ADMIN;
  const authorizationService = {
    config: { policy, admins: [ADMIN] },
    isSupremeAdmin,
    // Like the host's, it goes by the rows that are left of a deleted document.
    canRead: vi.fn(
      async (id: string, address?: string) =>
        isSupremeAdmin(address) ||
        (policy === "DOCUMENT_PERMISSIONS" &&
          (id === "other" ||
            !guarded ||
            (address !== undefined && grants.has(address)))),
    ),
  };
  const host = new BaseSubgraph({
    readClient: read,
    authorizationService,
  } as unknown as ConstructorParameters<typeof BaseSubgraph>[0]);
  const assertCanRead = vi.fn((id: string, request: Context) =>
    host.assertCanRead(id, request),
  );
  const access = new Access({
    assertCanRead,
    authorizationService,
    callers: { actor: () => "", checksIdentity: () => true },
    servers: new Servers({} as ConstructorParameters<typeof Servers>[0]),
    door: { rules: async () => ({ banned: new Set(), guests: true }) },
    cameIn: async () => undefined,
  } as unknown as AccessDeps);
  /** Each call is a request of its own. */
  const enter = (address?: string) =>
    access.assertCanUseServer("team", {
      user: address ? { address } : undefined,
      clients: { read },
    } as unknown as Context);
  const lets = (address?: string) =>
    enter(address).then(
      () => true,
      (error: { extensions?: { code?: string } }) => {
        expect(error.extensions?.code).toBe("FORBIDDEN");
        return false;
      },
    );
  return {
    documents,
    slugs,
    grants,
    read,
    assertCanRead,
    authorizationService,
    enter,
    lets,
    leaveDrive: () => (inDrive = false),
  };
}

it("looks the drive up once for many requests, and asks for the rights in each", async () => {
  const { enter, read, authorizationService } = setUp();
  await Promise.all(Array.from({ length: 10 }, () => enter(MEMBER)));
  await enter(MEMBER);
  // It was 11 lookups, one for each request.
  expect(read.resolveIdOrSlug).toHaveBeenCalledTimes(1);
  expect(authorizationService.canRead).toHaveBeenCalledTimes(11);
  pass(30_000);
  await enter(MEMBER);
  expect(read.resolveIdOrSlug).toHaveBeenCalledTimes(2);
});

it("refuses someone on the very next request after their grant is gone", async () => {
  const { lets, grants } = setUp();
  expect(await lets(MEMBER)).toBe(true);
  grants.delete(MEMBER);
  expect(await lets(MEMBER)).toBe(false);
});

it.each([true, false])(
  "lets nobody into the chat of a deleted drive after 30 seconds, guarded: %s",
  async (guarded) => {
    const { lets, documents } = setUp({ guarded });
    expect(await lets(MEMBER)).toBe(true);
    documents.delete("drive");
    // Asking in between doesn't make it last longer.
    pass(29_999);
    expect(await lets(MEMBER)).toBe(true);
    expect(await lets(STRANGER)).toBe(!guarded);
    expect(await lets(GUEST)).toBe(!guarded);
    pass(1);
    for (const who of [MEMBER, STRANGER, GUEST, MEMBER]) {
      expect(await lets(who)).toBe(false);
    }
  },
);

it("doesn't take a document whose slug is the id of a deleted drive for the drive", async () => {
  const { enter, documents, slugs, assertCanRead } = setUp();
  documents.delete("drive");
  slugs.set("drive", "other");
  await enter(STRANGER);
  await enter(STRANGER);
  // The host's own check decides, as before.
  expect(assertCanRead).toHaveBeenCalledTimes(2);
});

it("leaves a chat without a drive to the host's check of the chat", async () => {
  const { lets, leaveDrive, assertCanRead } = setUp();
  leaveDrive();
  expect(await lets(MEMBER)).toBe(true);
  expect(await lets(STRANGER)).toBe(false);
  expect(assertCanRead.mock.calls.map(([id]) => id)).toEqual(["team", "team"]);
});

it.each([
  ["OPEN", [true, true, true, true]],
  ["ADMIN_ONLY", [true, false, false, false]],
  ["DOCUMENT_PERMISSIONS", [true, true, false, false]],
])("lets the same people in as the host does: %s", async (policy, expected) => {
  const { lets } = setUp({ policy });
  const twice = [];
  for (const who of [...EVERYONE, ...EVERYONE]) twice.push(await lets(who));
  expect(twice).toEqual([...expected, ...expected]);
});
