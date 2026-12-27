import type { PHAppConfig } from "@powerhousedao/reactor-browser";

export const editorConfig: PHAppConfig = {
  // Files go into the message field (lib/file-drag.ts), not into the drive.
  isDragAndDropEnabled: false,
  allowedDocumentTypes: ["powerchat/chat-server"],
};
