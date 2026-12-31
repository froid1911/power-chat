/** Reading documents, and what the reactor says of them and of a change. */
import { rejectionGraphQLError } from "@powerhousedao/reactor-api";
import type { PHDocument } from "document-model";
import { GraphQLError } from "graphql";
import { isDeletedError } from "../archive.js";
import type { Reads } from "./types.js";

export const driveName = ({ header }: PHDocument) =>
  (header.name || header.slug || header.id).slice(0, 255);

/** What the reactor refused, as an error for the caller. */
export function rejection(outcome: unknown): Error {
  return rejectionGraphQLError(
    outcome as Parameters<typeof rejectionGraphQLError>[0],
  );
}

/** `index`: where the operation is in its document. */
export type Outcome = { kind: string; message?: string; index?: number };

/** What became of each action of a job. */
export function outcomesOf(job: unknown): Outcome[] {
  const result = (job as { result?: { actions?: Outcome[] } }).result;
  return result?.actions ?? [];
}

/** Some Switchboards still give out a document that was deleted. */
export function isMarkedDeleted(document: PHDocument | null): boolean {
  const { document: about } = (document?.state ?? {}) as {
    document?: { isDeleted?: boolean };
  };
  return about?.isDeleted === true;
}

/** The database's or the reactor's own trouble, in the words for a missing document. */
const NO_ANSWER =
  /\b(?:relation|table|column|schema|database) "[^"]*"(?: of relation "[^"]*")? does not exist|document model (?:module )?not found/i;

/** Whether a read failed because there is no such document. */
export function isNotThere(error: unknown): boolean {
  const said = String(error);
  return (
    /not found|does not exist|no document/i.test(said) && !NO_ANSWER.test(said)
  );
}

/** The same, and also when it was there and was deleted. */
export const isGone = (error: unknown): boolean =>
  isDeletedError(error) || isNotThere(error);

/** The index's tables come with the archive drive, on the first message. */
export function isMissingTable(error: unknown): boolean {
  return /does not exist|no such table/i.test((error as Error).message);
}

/** Reads each document once, for the checks of one request. */
export function once(read: Reads): Reads {
  const seen = new Map<string, ReturnType<Reads["get"]>>();
  const get = (id: string) => {
    const document = seen.get(id) ?? read.get(id);
    seen.set(id, document);
    return document;
  };
  return { get: get as Reads["get"] };
}

export const chatDeleted = () =>
  new GraphQLError("This chat was deleted.", {
    extensions: { code: "CHAT_DELETED" },
  });

export const notAChatServer = () =>
  new GraphQLError("This is a conversation, not a chat server.", {
    extensions: { code: "NOT_A_CHAT_SERVER" },
  });
