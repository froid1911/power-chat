/**
 * WARNING: DO NOT EDIT
 * This file is auto-generated and updated by codegen
 */
import type { UpgradeManifest } from "document-model";
import * as modelSource0 from "./chat-server/index.js";
import * as modelSource1 from "./conversation/index.js";
import * as modelSource2 from "./meeting/index.js";
import * as modelSource3 from "./message-bucket/index.js";

export const upgradeManifests: UpgradeManifest<readonly number[]>[] = [
  modelSource0.chatServerUpgradeManifest,
  modelSource1.conversationUpgradeManifest,
  modelSource2.meetingUpgradeManifest,
  modelSource3.messageBucketUpgradeManifest,
];
