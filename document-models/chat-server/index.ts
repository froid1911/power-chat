/**
 * The Chat Server document model. Each version is a named export, and
 * `ChatServer` is the latest one.
 */
import { defineDocumentModelFamily, materialize } from "document-model";
import { chatServerUpgradeManifest as declaredUpgradeManifest } from "./upgrades/index.js";
import { chatServerV1 } from "./v1/index.js";
import { chatServerV2 } from "./v2/index.js";

const family = materialize(
  defineDocumentModelFamily({
    versions: [chatServerV1, chatServerV2],
    upgradeManifest: declaredUpgradeManifest,
  }),
);

export const ChatServerV1 = family.at(1);

export const ChatServerV2 = family.at(2);

export const ChatServer = ChatServerV2;

export const chatServerUpgradeManifest = family.upgradeManifest;
