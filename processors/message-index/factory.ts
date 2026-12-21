import type {
  IProcessorHostModule,
  ProcessorFactoryBuilder,
  ProcessorFilter,
} from "@powerhousedao/reactor-browser";
import type { PHDocumentHeader } from "document-model";
import {
  ARCHIVE_DRIVE_SLUG,
  BUCKET_TYPE,
  DRIVE_TYPE,
  SERVER_TYPE,
} from "./config.js";
import { MessageIndex } from "./processor.js";

/**
 * The host calls the factory once per drive, and every drive's processor
 * receives the buckets of every drive. The index is shared, so one instance
 * is enough: the one for the archive drive, where the buckets live.
 */
export const messageIndexFactoryBuilder: ProcessorFactoryBuilder =
  (module: IProcessorHostModule) => async (driveHeader: PHDocumentHeader) => {
    if (driveHeader.slug !== ARCHIVE_DRIVE_SLUG) return [];

    const namespace = MessageIndex.getNamespace(driveHeader.id);
    const store =
      await module.relationalDb.createNamespace<MessageIndex>(namespace);

    const filter: ProcessorFilter = {
      branch: ["main"],
      documentId: ["*"],
      // Buckets to index; drives and chat servers to clean up after deletion.
      documentType: [BUCKET_TYPE, SERVER_TYPE, DRIVE_TYPE],
      scope: ["global", "document"],
    };

    const processor = new MessageIndex(
      namespace,
      filter,
      store,
      driveHeader.id,
    );
    processor.deleteDocument = (documentId) =>
      module.dispatch.deleteDocument(documentId, "none");
    await processor.initAndUpgrade();

    return [
      {
        processor,
        filter,
        // The index reads action inputs only, so a replay needs no state.
        replayState: "operations",
      },
    ];
  };
