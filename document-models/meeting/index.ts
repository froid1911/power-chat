/**
 * The Meeting document model. Each version is a named export, and
 * `Meeting` is the latest one.
 */
import { defineDocumentModelFamily, materialize } from "document-model";
import { meetingUpgradeManifest as declaredUpgradeManifest } from "./upgrades/index.js";
import { meetingV1 } from "./v1/index.js";

const family = materialize(
  defineDocumentModelFamily({
    versions: [meetingV1],
    upgradeManifest: declaredUpgradeManifest,
  }),
);

export const MeetingV1 = family.at(1);

export const Meeting = MeetingV1;

export const meetingUpgradeManifest = family.upgradeManifest;
