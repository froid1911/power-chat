import { describe, expect, it } from "vitest";
import {
  type ArchiveDeps,
  isArchiveDeleted,
  isDeletedError,
  openArchive,
} from "./archive.js";

const SLUG = "power-chat-archive";

/** A Switchboard with drives that can be deleted, as an administrator can. */
function switchboard() {
  const drives = new Map<string, { slug: string; deleted: boolean }>();
  let kept: string | null = null;
  const create = (slug: string) => {
    const id = `drive-${drives.size + 1}`;
    drives.set(id, { slug, deleted: false });
    return id;
  };
  const deps: ArchiveDeps = {
    find: () =>
      Promise.resolve(
        [...drives].find(([, d]) => d.slug === SLUG && !d.deleted)?.[0] ?? null,
      ),
    create: () => Promise.resolve(create(SLUG)),
    kept: () => Promise.resolve(kept),
    keep: (id) => {
      kept = id;
      return Promise.resolve();
    },
    wasThere: (id) => Promise.resolve(drives.has(id)),
  };
  return {
    deps,
    create,
    drives,
    delete: (id: string) => {
      drives.get(id)!.deleted = true;
    },
    open: () => openArchive(deps, SLUG),
  };
}

describe("the archive drive", () => {
  it("is created once, by the first write", async () => {
    const server = switchboard();
    expect(await isArchiveDeleted(server.deps)).toBe(false);
    const id = await server.open();
    expect(await server.open()).toBe(id);
    expect(server.drives.size).toBe(1);
  });

  it("is not replaced by an empty one when it was deleted", async () => {
    const server = switchboard();
    server.delete(await server.open());
    await expect(server.open()).rejects.toMatchObject({
      message: expect.stringContaining(SLUG) as string,
      extensions: { code: "ARCHIVE_DELETED" },
    });
    expect(await isArchiveDeleted(server.deps)).toBe(true);
    expect(server.drives.size).toBe(1);
  });

  it("is the new drive as soon as someone made one", async () => {
    const server = switchboard();
    server.delete(await server.open());
    const next = server.create(SLUG);
    expect(await isArchiveDeleted(server.deps)).toBe(false);
    expect(await server.open()).toBe(next);
    server.delete(next);
    await expect(server.open()).rejects.toThrow("deleted");
  });

  it("starts over on a Switchboard whose documents were all replaced", async () => {
    const server = switchboard();
    await server.open();
    server.drives.clear();
    expect(await isArchiveDeleted(server.deps)).toBe(false);
    expect(await server.open()).toBe("drive-1");
  });
});

it("knows a write to a deleted document", () => {
  const gone = new Error("Document x was deleted at 2026-12-24T16:12:22.871Z");
  expect(isDeletedError(gone)).toBe(true);
  const failed = new Error("The job failed.");
  expect(isDeletedError(failed)).toBe(false);
  Object.assign(failed, { job: { error: { name: "DocumentDeletedError" } } });
  expect(isDeletedError(failed)).toBe(true);
  expect(
    isDeletedError(
      Object.assign(new Error(""), { name: "DocumentDeletedError" }),
    ),
  ).toBe(true);
  expect(isDeletedError(new Error("The message was deleted."))).toBe(false);
});
