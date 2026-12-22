/**
 * The Conversation document model. Each version is a named export, and
 * `Conversation` is the latest one.
 */
import { defineDocumentModelFamily, materialize } from "document-model";
import { conversationUpgradeManifest as declaredUpgradeManifest } from "./upgrades/index.js";
import { conversationV1 } from "./v1/index.js";

const family = materialize(
  defineDocumentModelFamily({
    versions: [conversationV1],
    upgradeManifest: declaredUpgradeManifest,
  }),
);

export const ConversationV1 = family.at(1);

export const Conversation = ConversationV1;

export const conversationUpgradeManifest = family.upgradeManifest;
