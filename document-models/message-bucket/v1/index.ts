/**
 * Version 1 of the Message Bucket model. To add version 2, copy this
 * directory to `v2`, set `version: 2` in its `definition.ts`, and list the
 * new version in `../index.ts` and in `../upgrades/index.ts`.
 */
import { messageBucketModel } from "./definition.js";
import { messageBucketMessages } from "./modules/messages.js";

export const messageBucketV1 = messageBucketModel.version({
  modules: [messageBucketMessages],
});
