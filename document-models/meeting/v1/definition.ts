/**
 * Version 1 of the Meeting document model.
 *
 * That a call was recorded, and whether its text is there: a workflow can
 * start from it. What was said, and by whom, is not in here but with the Power
 * Chat API: a document keeps in its history what was deleted from it, and
 * people may have their words deleted. Only the API writes one, in the archive
 * drive.
 */
import { defineDocumentModel, ph } from "document-model";

export const MeetingStatus = ph.enum("MeetingStatus", {
  values: ["RECORDING", "READY", "INCOMPLETE"],
});

export const meetingModel = defineDocumentModel({
  id: "powerchat/meeting",
  name: "Meeting",
  description:
    "A recorded call in a voice room, and whether its transcript is ready. The Power Chat API has the text.",
  extension: ".pcmeeting",
  version: 1,
  author: {
    name: "Powerhouse",
    website: "https://powerhouse.inc",
  },
  scopes: {
    global: {
      schema: ph.object("MeetingState", {
        fields: {
          /** Null until the recording starts. */
          status: ph.ref(MeetingStatus),
          title: ph.String(),
          serverId: ph.String(),
          channelId: ph.String(),
          channelName: ph.String(),
          /** Whether the room was private when the recording started. */
          private: ph.Boolean({ required: true }),
          startedBy: ph.String(),
          startedAt: ph.DateTime(),
          endedAt: ph.DateTime(),
        },
      }),
      initialValue: {
        status: null,
        title: null,
        serverId: null,
        channelId: null,
        channelName: null,
        private: false,
        startedBy: null,
        startedAt: null,
        endedAt: null,
      },
    },
  },
});
