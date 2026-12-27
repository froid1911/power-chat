/**
 * Writing without a request: what bots, webhooks and calls write, and names
 * that changed at Renown, goes into the documents as the server itself.
 */
import type { Subgraph } from "@powerhousedao/reactor-api";
import { GraphQLError } from "graphql";
import { serverWriter } from "../../../processors/message-index/server-writer.js";
import type { Storing } from "./types.js";

/** What {@link OwnWriter} needs of the rest of the chat. */
export type OwnWriterDeps = {
  readonly clientsOf: Subgraph["clientsOf"];
};

/** Lends the server's own access to the documents. */
export class OwnWriter {
  constructor(private readonly deps: OwnWriterDeps) {}

  /**
   * Changes documents when no mutation is running, through the Message
   * Index's host; null until that runs, which it does from the first visit.
   */
  unasked(): Storing | null {
    const writer = serverWriter();
    if (!writer) return null;
    const read = this.deps.clientsOf(undefined).read;
    /** The writer answers before a change is in, so that is waited for here. */
    const stagesOf = (jobId: string) => {
      const readable = read
        .waitForJob(jobId, AbortSignal.timeout(20_000))
        .then((job) => {
          if (String(job.status) !== "FAILED") return { job };
          // With its record, as the write of a request fails.
          const why = job.error?.message ?? "a document couldn't be changed";
          throw Object.assign(new Error(why), { job });
        });
      // Switchboard stops, for every app, at an error nobody caught. Not
      // all wait for a change, so one that takes too long is caught here.
      readable.catch(() => undefined);
      return { written: readable, readable };
    };
    return {
      read,
      write: {
        execute: async (id, branch, actions) => {
          const { id: jobId } = await writer.execute(id, branch, actions);
          return { jobId, ...stagesOf(jobId) };
        },
        create: async (document, driveId) => {
          // Only a drive is in no other, and making one takes a caller.
          if (!driveId) throw new Error("There is no drive to put it in.");
          const made = await writer.createInDrive(driveId, document);
          return { documentId: made.documentId, ...stagesOf(made.id) };
        },
        // Asked only of an archive that isn't there. The writer comes from
        // one that was, so it was deleted.
        isDocumentIdTaken: () => Promise.resolve(true),
      },
    };
  }

  /** What this server changes by itself. */
  ready(): Storing {
    const clients = this.unasked();
    if (clients) return clients;
    throw new GraphQLError("The chat isn't ready yet. Try again in a moment.", {
      extensions: { code: "NOT_READY" },
    });
  }
}
