/**
 * The Message Bucket document model. Each version is a named export, and
 * `MessageBucket` is the latest one.
 */
import { defineDocumentModelFamily, materialize } from "document-model";
import { messageBucketUpgradeManifest as declaredUpgradeManifest } from "./upgrades/index.js";
import { messageBucketV1 } from "./v1/index.js";

const family = materialize(
  defineDocumentModelFamily({
    versions: [messageBucketV1],
    upgradeManifest: declaredUpgradeManifest,
  }),
);

export const MessageBucketV1 = family.at(1);

export const MessageBucket = MessageBucketV1;

export const messageBucketUpgradeManifest = family.upgradeManifest;
