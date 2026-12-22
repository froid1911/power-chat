/** A recording's course. */
import { ph } from "document-model";
import { meetingModel, MeetingStatus } from "../definition.js";
import { AlreadyStarted, NotStarted } from "../errors.js";

export const meetingTranscript = meetingModel.module("transcript", {
  operations: ({ global }) => ({
    startMeeting: global({
      input: ph.input({
        fields: {
          title: ph.String({ required: true }),
          serverId: ph.String({ required: true }),
          channelId: ph.String({ required: true }),
          channelName: ph.String({ required: true }),
          private: ph.Boolean({ required: true }),
          startedBy: ph.String({ required: true }),
          startedAt: ph.DateTime({ required: true }),
        },
      }),
      errors: [AlreadyStarted],
      reduce(state, input, { errors }) {
        if (state.status) {
          throw new errors.AlreadyStarted("The recording has started.");
        }
        Object.assign(state, {
          status: "RECORDING",
          title: input.title.trim().slice(0, 200) || input.channelName,
          serverId: input.serverId,
          channelId: input.channelId,
          channelName: input.channelName,
          private: input.private,
          startedBy: input.startedBy,
          startedAt: input.startedAt,
        });
      },
    }),

    setMeetingStatus: global({
      input: ph.input({
        fields: {
          status: ph.ref(MeetingStatus, { required: true }),
          endedAt: ph.DateTime(),
        },
      }),
      errors: [NotStarted],
      reduce(state, input, { errors }) {
        if (!state.status) throw new errors.NotStarted("It hasn't started.");
        state.status = input.status;
        if (input.endedAt) state.endedAt = input.endedAt;
      },
    }),
  }),
});
