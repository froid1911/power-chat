/**
 * The archive drive holds every message, conversation and meeting. A project
 * that installs this package doesn't declare it, so the first write creates
 * it.
 *
 * Its id is kept. An archive that someone deleted is never replaced by a new,
 * empty one: the chat would look as if nobody had ever written in it, people
 * would go on in there, and what was lost would be harder to bring back.
 */
import { GraphQLError } from "graphql";

export type ArchiveReads = {
  /** The archive's id, by its slug; null when there is none. */
  find: () => Promise<string | null>;
  /** The id of the archive this server used before. */
  kept: () => Promise<string | null>;
  /** Whether a document with this id exists, or did. */
  wasThere: (id: string) => Promise<boolean>;
};

export type ArchiveDeps = ArchiveReads & {
  create: () => Promise<string>;
  keep: (id: string) => Promise<void>;
};

export class ArchiveDeletedError extends GraphQLError {
  constructor(slug: string) {
    super(
      `This chat's messages were deleted along with the drive that holds them (${slug}). Nothing can be written until whoever looks after your workspace restores it, or makes a new drive with the same address.`,
      { extensions: { code: "ARCHIVE_DELETED" } },
    );
  }
}

/** Whether there was an archive, and nothing took its place. */
export async function isArchiveDeleted(reads: ArchiveReads): Promise<boolean> {
  const kept = await reads.kept();
  if (kept === null || (await reads.find()) !== null) return false;
  // As in openArchive: the first write makes a new one.
  return reads.wasThere(kept);
}

/** The archive to write to, made now if there never was one. */
export async function openArchive(
  deps: ArchiveDeps,
  slug: string,
): Promise<string> {
  const kept = await deps.kept();
  let id = await deps.find();
  if (id === null) {
    // One that was never here belongs to documents since replaced altogether.
    if (kept !== null && (await deps.wasThere(kept))) {
      throw new ArchiveDeletedError(slug);
    }
    id = await deps.create();
  }
  if (id !== kept) await deps.keep(id);
  return id;
}

/** Whether a write failed because its document was deleted. */
export function isDeletedError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  // A failed job carries the reason in its record.
  const { job } = error as { job?: { error?: { name?: string } } };
  return (
    error.name === "DocumentDeletedError" ||
    job?.error?.name === "DocumentDeletedError" ||
    /\bDocument \S+ (was deleted at|has been deleted)/.test(error.message)
  );
}
