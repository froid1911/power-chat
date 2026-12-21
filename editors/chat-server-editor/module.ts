/**
 * WARNING: DO NOT EDIT
 * This file is auto-generated and updated by codegen
 */
import type * as documentModelTypes from "document-model";
import { lazy } from "react";
import type { ChatServer as documentModel } from "../../document-models/chat-server/index.js";

/** Document editor module for the "powerchat/chat-server" document type */
export const ChatServerEditor: documentModelTypes.EditorModule<
  documentModelTypes.DocumentOf<typeof documentModel>,
  documentModelTypes.ActionOf<typeof documentModel>
> = {
  Component: lazy(() => import("./editor.js")),
  documentTypes: ["powerchat/chat-server"],
  config: {
    id: "chat-server-editor",
    name: "Chat Server Editor",
  },
};
