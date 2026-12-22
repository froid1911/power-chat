/**
 * Version 1 of the Meeting model. To add version 2, copy this directory to
 * `v2`, set `version: 2` in its `definition.ts`, and list the new version in
 * `../index.ts` and in `../upgrades/index.ts`.
 */
import { meetingModel } from "./definition.js";
import { meetingTranscript } from "./modules/transcript.js";

export const meetingV1 = meetingModel.version({
  modules: [meetingTranscript],
});
