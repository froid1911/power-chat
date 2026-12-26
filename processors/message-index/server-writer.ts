/**
 * Lets the Power Chat API write a document when no request is running: a
 * meeting's text is there minutes after the call, and a service's message
 * comes through a webhook. Only a processor's host
 * module can do that, so the Message Index hands its own on.
 */
import type { IProcessorHostModule } from "@powerhousedao/reactor-browser";

export type ServerWriter = Pick<
  IProcessorHostModule["dispatch"],
  "execute" | "createInDrive" | "deleteDocument"
>;

// Kept on globalThis: the API and the processor may load as separate chunks.
const KEY = Symbol.for("power-chat.server-writer");
const slot = globalThis as unknown as Record<symbol, ServerWriter | undefined>;

export function setServerWriter(writer: ServerWriter): void {
  slot[KEY] = writer;
}

export function serverWriter(): ServerWriter | undefined {
  return slot[KEY];
}
