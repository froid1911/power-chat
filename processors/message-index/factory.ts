import type {
  IProcessorHostModule,
  ProcessorFactoryBuilder,
  ProcessorFilter,
} from "@powerhousedao/reactor-browser";
import type { PHDocumentHeader } from "document-model";
import {
  ARCHIVE_DRIVE_SLUG,
  BUCKET_TYPE,
  CONVERSATION_TYPE,
  DRIVE_TYPE,
  SERVER_TYPE,
} from "./config.js";
import { patiently } from "./patience.js";
import type { MessageIndex } from "./processor.js";
import { RecoveringMessageIndex } from "./recovery.js";
import { setServerAttachments } from "./server-attachments.js";
import { setServerWriter } from "./server-writer.js";

/**
 * The host calls the factory once per drive, and every drive's processor
 * receives the buckets of every drive. The index is shared, so one instance
 * is enough: the one for the archive drive, where the buckets live.
 */
export const messageIndexFactoryBuilder: ProcessorFactoryBuilder =
  (module: IProcessorHostModule) => async (driveHeader: PHDocumentHeader) => {
    if (driveHeader.slug !== ARCHIVE_DRIVE_SLUG) return [];

    const namespace = RecoveringMessageIndex.getNamespace(driveHeader.id);
    const store = await patiently(() =>
      module.relationalDb.createNamespace<MessageIndex>(namespace),
    );

    const filter: ProcessorFilter = {
      branch: ["main"],
      documentId: ["*"],
      // Buckets to index; drives and chat servers to clean up after deletion.
      documentType: [BUCKET_TYPE, SERVER_TYPE, CONVERSATION_TYPE, DRIVE_TYPE],
      scope: ["global", "document"],
    };

    const processor = new RecoveringMessageIndex(
      namespace,
      filter,
      store,
      driveHeader.id,
    );
    processor.deleteDocument = (documentId) =>
      module.dispatch.deleteDocument(documentId, "none");
    const relations = module.getReadModel<{
      hasRelationship(
        sourceId: string,
        targetId: string,
        types?: string[],
      ): Promise<boolean>;
      getIncoming(
        targetId: string,
        types: string[],
        paging: { cursor: string; limit: number },
      ): Promise<{ results: Array<{ sourceId: string }> }>;
    }>("document-indexer");
    const view = module.getReadModel<{
      exists(ids: string[], mode: "LiveOnly"): Promise<boolean[]>;
    }>("document-view");
    processor.isArchived = (documentId) =>
      relations.hasRelationship(driveHeader.id, documentId, ["child"]);
    processor.holdersOf = async (documentId) => {
      const { results } = await relations.getIncoming(documentId, ["child"], {
        cursor: "",
        limit: 500,
      });
      const ids = results.map((edge) => edge.sourceId);
      const live = await view.exists(ids, "LiveOnly");
      return ids.map((id, i) => ({ id, isLive: live[i] }));
    };
    // In Switchboard (it has an HTTP scope; Connect hasn't), let the API
    // serve message files, and write the text of recorded meetings.
    if (module.http) {
      setServerAttachments(module.attachments);
      setServerWriter(module.dispatch);
    }
    await patiently(() => processor.initAndUpgrade());
    processor.start(module);

    return [
      {
        processor,
        filter,
        // The index reads action inputs only, so a replay needs no state.
        startFrom: "current",
        replayState: "operations",
      },
    ];
  };
