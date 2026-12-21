/**
 * Switchboard's own attachment client. A processor's host module carries it,
 * and in Switchboard it reads the stored files without checking a caller.
 * The Power Chat API serves files through it, after its own checks: who may
 * read a chat, and who may see a private channel.
 */
import type { IProcessorHostModule } from "@powerhousedao/reactor-browser";

export type ServerAttachments = IProcessorHostModule["attachments"];

// Kept on globalThis: the API and the processor may load as separate chunks.
const KEY = Symbol.for("power-chat.server-attachments");
const slot = globalThis as unknown as Record<
  symbol,
  ServerAttachments | undefined
>;

export function setServerAttachments(
  client: ServerAttachments | undefined,
): void {
  slot[KEY] = client;
}

export function serverAttachments(): ServerAttachments | undefined {
  return slot[KEY];
}
