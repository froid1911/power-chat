/**
 * The files in messages: whoever may read the message gets them, once they
 * were looked at for viruses.
 */
import { serverAttachments } from "../../../processors/message-index/server-attachments.js";
import type { Access } from "../access/access.js";
import {
  type AttachmentDto,
  fileHeaders,
  maxFileBytes,
} from "../attachments.js";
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

type Stored = Pick<AttachmentDto, "ref" | "sizeBytes">;

/** Over the limit, unless it was sent under a higher one: it was said how large it is. */
const isTooLarge = (file: Stored, size: number): boolean =>
  size > file.sizeBytes && size > maxFileBytes();

/** A file's bytes. One that is too large as it is stored is never read. */
export async function storedBytes(
  client: NonNullable<ReturnType<typeof serverAttachments>>,
  documentId: string,
  file: Stored,
  most = Infinity,
): Promise<Uint8Array<ArrayBuffer>> {
  const { header, body } = await client.download({
    documentId,
    ref: file.ref as `attachment://v${number}:${string}`,
  });
  if (header.sizeBytes > most || isTooLarge(file, header.sizeBytes)) {
    await body.cancel();
    throw Object.assign(new Error("The file is too large"), {
      name: "FileTooLarge",
    });
  }
  return new Uint8Array(await new Response(body).arrayBuffer());
}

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
    range?: string | null,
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
      const { header, body } = await client.download({
        documentId,
        ref: file.ref as `attachment://v${number}:${string}`,
      });
      // As it is stored: the size in the message is only what its sender said.
      const size = header.sizeBytes;
      if (isTooLarge(file, size)) {
        await body.cancel();
        return missing();
      }
      const part =
        range && /^bytes=/i.test(range) ? byteRange(range, size) : undefined;
      if (part === null) {
        await body.cancel();
        return new Response(null, {
          status: 416,
          headers: {
            "accept-ranges": "bytes",
            "content-range": `bytes */${size}`,
          },
        });
      }
      const headers = fileHeaders({ ...file, sizeBytes: size });
      if (part) {
        const { start, end } = part;
        return new Response(sliceStream(body, start, end + 1), {
          status: 206,
          headers: {
            ...headers,
            "accept-ranges": "bytes",
            "content-range": `bytes ${start}-${end}/${size}`,
            "content-length": String(end - start + 1),
            "access-control-expose-headers": "Content-Range, Accept-Ranges",
          },
        });
      }
      return new Response(body, { headers });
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
      if (
        ["AttachmentNotFound", "FileTooLarge"].includes((error as Error).name)
      ) {
        return missing();
      }
      throw error;
    }
  }

  /**
   * Whether a browser's player may have a film's address: for whoever may see
   * the message, and for films only. Anything else is loaded with a sign-in.
   */
  async mayWatch(
    messageId: string,
    fileId: string,
    address: string | undefined,
    claimed: string,
  ): Promise<boolean> {
    const found = await this.fileAt(messageId, fileId);
    return (
      !!found &&
      found.file.mimeType.startsWith("video/") &&
      (await this.deps.access.readerOf(address, claimed)(found.at))
    );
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
        const bytes = await storedBytes(client, documentId, file);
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

/** A single inclusive range, including open ends and suffixes. */
function byteRange(range: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(range);
  if (!match || !size) return null;
  const [, first, last] = match;
  const start = first ? Number(first) : Math.max(0, size - Number(last));
  const end = first && last ? Math.min(Number(last), size - 1) : size - 1;
  return start <= end ? { start, end } : null;
}

/** Switchboard's attachment client only offers a forward stream. */
function sliceStream(
  body: ReadableStream<Uint8Array>,
  start: number,
  stop: number,
) {
  const reader = body.getReader();
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      while (offset < stop) {
        const { value, done } = await reader.read();
        if (done) return controller.close();
        const before = offset;
        offset += value.length;
        if (offset <= start) continue;
        controller.enqueue(
          value.subarray(Math.max(0, start - before), stop - before),
        );
        if (offset >= stop) {
          controller.close();
          await reader.cancel();
        }
        return;
      }
    },
    cancel: (reason) => reader.cancel(reason),
  });
}
