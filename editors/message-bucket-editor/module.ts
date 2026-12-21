/**
 * WARNING: DO NOT EDIT
 * This file is auto-generated and updated by codegen
 */
import type * as documentModelTypes from "document-model";
import { lazy } from "react";
import type { MessageBucket as documentModel } from "../../document-models/message-bucket/index.js";

/** Document editor module for the "powerchat/message-bucket" document type */
export const MessageBucketEditor: documentModelTypes.EditorModule<
  documentModelTypes.DocumentOf<typeof documentModel>,
  documentModelTypes.ActionOf<typeof documentModel>
> = {
  Component: lazy(() => import("./editor.js")),
  documentTypes: ["powerchat/message-bucket"],
  config: {
    id: "message-bucket-editor",
    name: "Message Bucket Editor",
  },
};
