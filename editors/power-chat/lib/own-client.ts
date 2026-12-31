/**
 * A client for files that signs in as the rest of the chat does. Connect's own
 * gives each request a pass of ten seconds: on a device whose clock is slow, or
 * in a page that stood still, it is over before it arrives, and the Switchboard
 * refuses to take the file.
 */
import type { IAttachmentClient } from "@powerhousedao/reactor-attachments/client";
import { ambientRenownTokenProvider } from "@powerhousedao/reactor-browser";

export async function ownClient(origin: string): Promise<IAttachmentClient> {
  const {
    createAttachmentClient,
    createRemoteAttachmentService,
    createXhrUploadTransport,
  } = await import("@powerhousedao/reactor-attachments/client");
  return createAttachmentClient(
    createRemoteAttachmentService({
      remoteUrl: origin,
      jwtHandler: ambientRenownTokenProvider,
      uploadTransport: createXhrUploadTransport(),
    }),
  );
}
