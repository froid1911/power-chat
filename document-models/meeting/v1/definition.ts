/**
 * Version 1 of the Meeting document model.
 *
 * What was said in a recorded call: who was in the recording, and their words
 * with the time. The sound itself is kept elsewhere, and not for long. Only
 * the Power Chat API writes one, in the archive drive.
 */
import { defineDocumentModel, ph } from "document-model";

/** Lines one operation may add. */
export const MAX_LINES_AT_ONCE = 200;

export const MeetingStatus = ph.enum("MeetingStatus", {
  values: ["RECORDING", "TRANSCRIBING", "READY", "INCOMPLETE"],
});

export const MeetingSpeaker = ph.object("MeetingSpeaker", {
  fields: {
    id: ph.String({ required: true }),
    /** As they were called in the meeting. */
    name: ph.String({ required: true }),
  },
});

export const MeetingLine = ph.object("MeetingLine", {
  fields: {
    id: ph.String({ required: true }),
    speakerId: ph.String({ required: true }),
    /** Milliseconds since the recording started. */
    startMs: ph.Int({ required: true }),
    endMs: ph.Int({ required: true }),
    text: ph.String({ required: true }),
  },
});

export const meetingModel = defineDocumentModel({
  id: "powerchat/meeting",
  name: "Meeting",
  description:
    "The transcript of a recorded call in a voice room: who spoke, when, and what they said.",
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
          speakers: ph.list(ph.ref(MeetingSpeaker, { required: true }), {
            required: true,
          }),
          /** In the order of their time. */
          lines: ph.list(ph.ref(MeetingLine, { required: true }), {
            required: true,
          }),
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
        speakers: [],
        lines: [],
      },
    },
  },
});
