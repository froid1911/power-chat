import { afterEach, expect, it, vi } from "vitest";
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
