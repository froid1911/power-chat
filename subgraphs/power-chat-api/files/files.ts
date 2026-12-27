/**
 * The files in messages: whoever may read the message gets them, once they
 * were looked at for viruses.
 */
import { serverAttachments } from "../../../processors/message-index/server-attachments.js";
import type { Access } from "../access/access.js";
import { type AttachmentDto, fileHeaders } from "../attachments.js";
import type { Bots } from "../bots/index.js";
import { cache } from "../core/cache.js";
import type { Finding } from "../messages/finding.js";
import {
  clamavConfig,
  type ClamavConfig,
  scanBytes,
  type ScanResult,
} from "../scan.js";

/** What {@link Files} needs of the rest of the chat. */
export type FilesDeps = {
  readonly finding: Pick<Finding, "findMessage">;
  readonly access: Pick<Access, "readerOf">;
  readonly bots: () => Pick<Bots, "fileOfCard">;
};

/** Hands out the files in messages. */
export class Files {
  constructor(private readonly deps: FilesDeps) {}

  /**
   * Streams one file of a message to whoever may read it: a reader of the
   * chat's drive who can see the message's channel. Every refusal looks like
   * a missing file, so none reveals that a file exists.
   */
  async serveFile(
    messageId: string,
    fileId: string,
    address: string | undefined,
    claimed: string,
  ): Promise<Response> {
    const missing = () =>
      Response.json({ error: "No such file." }, { status: 404 });
    const found = await this.fileAt(messageId, fileId);
    if (!found) return missing();
    const { at, file, documentId } = found;
    if (!(await this.deps.access.readerOf(address, claimed)(at)))
      return missing();
    const client = serverAttachments();
    if (!client) {
      return Response.json(
        { error: "This Switchboard doesn't serve files." },
        { status: 503 },
      );
    }
    try {
      const scanner = clamavConfig();
      if (scanner) {
        const verdict = await this.verdictFor(
          client,
          documentId,
          file,
          scanner,
        );
        if (!verdict.clean) {
          console.warn(
            `[power-chat] blocked ${file.ref} in message ${messageId}: ${verdict.signature}`,
          );
          return Response.json(
            {
              error: "This file was blocked: it looks infected.",
              blocked: true,
            },
            { status: 451 },
          );
        }
      }
      const { body } = await client.download({
        documentId,
        ref: file.ref as `attachment://v${number}:${string}`,
      });
      return new Response(body, { headers: fileHeaders(file) });
    } catch (error) {
      if ((error as Error).name === "ScanUnavailable") {
        // Set up to scan but can't: hold the file back rather than serve it unchecked.
        console.warn(
          `[power-chat] couldn't scan ${file.ref}: ${(error as Error).message}`,
        );
        return Response.json(
          {
            error:
              "The file couldn't be checked for viruses right now. Try again later.",
          },
          { status: 503 },
        );
      }
      if ((error as Error).name === "AttachmentPending") {
        // Still uploading: the app tries again shortly.
        return Response.json(
          { error: "The file is still uploading.", pending: true },
          { status: 409, headers: { "retry-after": "2" } },
        );
      }
      if ((error as Error).name === "AttachmentNotFound") return missing();
      throw error;
    }
  }

  /**
   * A file of a message, or of a bot's task that is still in its room alone:
   * that one goes by the task's card.
   */
  private async fileAt(messageId: string, fileId: string) {
    const message = await this.deps.finding.findMessage(messageId);
    if (!message || message.deleted) return null;
    const file = message.attachments.find((a) => a.id === fileId);
    if (file) return { at: message, file, documentId: message.bucketId };
    const made = await this.deps.bots().fileOfCard(messageId, fileId);
    return (
      made && { at: message, file: made.file, documentId: made.task.place_id }
    );
  }

  /**
   * ClamAV's verdict on a file, asked once per content: the same bytes in
   * any message share it. A scan that fails is forgotten, to be tried again.
   */
  async verdictFor(
    client: NonNullable<ReturnType<typeof serverAttachments>>,
    documentId: string,
    file: AttachmentDto,
    config: ClamavConfig,
  ): Promise<ScanResult> {
    const scans = (cache().scans ??= new Map<string, Promise<ScanResult>>());
    let verdict = scans.get(file.ref);
    if (!verdict) {
      verdict = (async () => {
        const { blob } = await client.downloadBlob({
          documentId,
          ref: file.ref as `attachment://v${number}:${string}`,
        });
        const bytes = new Uint8Array(await blob.arrayBuffer());
        try {
          return await scanBytes(config, bytes);
        } catch (error) {
          throw Object.assign(new Error((error as Error).message), {
            name: "ScanUnavailable",
          });
        }
      })();
      scans.set(file.ref, verdict);
      verdict.catch(() => scans.delete(file.ref));
      if (scans.size > 5000) {
        const oldest = scans.keys().next().value;
        if (oldest !== undefined) scans.delete(oldest);
      }
    }
    return verdict;
  }
}
