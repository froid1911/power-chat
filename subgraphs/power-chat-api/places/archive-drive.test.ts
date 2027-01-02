import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { afterEach, expect, it, vi } from "vitest";
import { isArchiveDeleted } from "../archive.js";
import { keepValue, type PersonalDB, setUpPersonal } from "../conversations.js";
import { CACHE_KEY } from "../core/cache.js";
import { ArchiveDrive } from "./archive-drive.js";

const holder = globalThis as unknown as Record<symbol, unknown>;
afterEach(() => {
  delete holder[CACHE_KEY];
  vi.restoreAllMocks();
});

it("protects the archive until that worked, and then no more", async () => {
  delete holder[CACHE_KEY];
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const setDocumentProtection = vi
    .fn<(id: string, on: boolean) => Promise<void>>()
    .mockRejectedValueOnce(new Error("no database"))
    .mockResolvedValue();
  const archive = new ArchiveDrive({
    documentPermissionService: { setDocumentProtection },
  } as never);
  vi.spyOn(
    archive as unknown as { resolveArchive(): Promise<string> },
    "resolveArchive",
  ).mockResolvedValue("archive");
  const clients = { read: { get: () => Promise.reject(new Error("none")) } };
  for (let i = 0; i < 4; i++) await archive.archiveDriveId(clients as never);
  expect(setDocumentProtection.mock.calls).toEqual([
    ["archive", true],
    ["archive", true],
  ]);
});

it("sees in a query that the archive was deleted, and doesn't take its write client", async () => {
  delete holder[CACHE_KEY];
  const taken = vi.fn((id: string) => Promise.resolve(id === "gone"));
  const personal =
    await createTestRelationalDb().createNamespace<PersonalDB>("personal");
  await setUpPersonal(personal);
  const archive = new ArchiveDrive({
    tables: { personal: () => Promise.resolve(personal) },
    servers: { documentOrNull: () => Promise.resolve(null) },
    reactorClient: { write: { isDocumentIdTaken: taken } },
  } as never);
  // As Powerhouse gives it to a query: its write client refuses.
  const clients = {
    read: { resolveIdOrSlug: () => Promise.resolve("archive") },
    get write(): never {
      throw new Error("ctx.clients.write is only available to Mutation fields");
    },
  } as never;
  expect(await isArchiveDeleted(archive.archiveReads(clients))).toBe(false);
  await keepValue(personal, "archive", "never-here");
  expect(await isArchiveDeleted(archive.archiveReads(clients))).toBe(false);
  await keepValue(personal, "archive", "gone");
  expect(await isArchiveDeleted(archive.archiveReads(clients))).toBe(true);
});
