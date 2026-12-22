/** A recording's course, and the words said in it. */
import { ph } from "document-model";
import {
  MAX_LINES_AT_ONCE,
  meetingModel,
  MeetingStatus,
} from "../definition.js";
import { AlreadyStarted, NotStarted, WrongLines } from "../errors.js";

export const MeetingLineInput = ph.input("MeetingLineInput", {
  fields: {
    id: ph.String({ required: true }),
    speakerId: ph.String({ required: true }),
    startMs: ph.Int({ required: true }),
    endMs: ph.Int({ required: true }),
    text: ph.String({ required: true }),
  },
});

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

    addSpeaker: global({
      input: ph.input({
        fields: {
          id: ph.String({ required: true }),
          name: ph.String({ required: true }),
        },
      }),
      errors: [NotStarted],
      reduce(state, input, { errors }) {
        if (!state.status) throw new errors.NotStarted("It hasn't started.");
        const known = state.speakers.find((s) => s.id === input.id);
        if (known) known.name = input.name;
        else state.speakers.push({ id: input.id, name: input.name });
      },
    }),

    /** Adding a line again changes nothing, so a retry does no harm. */
    addLines: global({
      input: ph.input({
        fields: {
          lines: ph.list(ph.ref(MeetingLineInput, { required: true }), {
            required: true,
          }),
        },
      }),
      errors: [NotStarted, WrongLines],
      reduce(state, input, { errors }) {
        if (!state.status) throw new errors.NotStarted("It hasn't started.");
        if (input.lines.length > MAX_LINES_AT_ONCE) {
          throw new errors.WrongLines(
            `At most ${MAX_LINES_AT_ONCE} lines at once.`,
          );
        }
        const speakers = new Set(state.speakers.map((s) => s.id));
        // All are checked before any is added: an error doesn't undo changes.
        for (const line of input.lines) {
          if (!speakers.has(line.speakerId)) {
            throw new errors.WrongLines(
              "A line's speaker isn't in the meeting.",
            );
          }
          if (line.startMs < 0 || line.endMs < line.startMs) {
            throw new errors.WrongLines("A line ends before it starts.");
          }
        }
        const known = new Set(state.lines.map((line) => line.id));
        for (const line of input.lines) {
          if (known.has(line.id)) continue;
          known.add(line.id);
          state.lines.push({ ...line });
        }
        state.lines.sort(
          (a, b) => a.startMs - b.startMs || (a.id < b.id ? -1 : 1),
        );
      },
    }),

    /** Someone took back that they agreed: their words go too. */
    removeSpeaker: global({
      input: ph.input({ fields: { id: ph.String({ required: true }) } }),
      errors: [NotStarted],
      reduce(state, input, { errors }) {
        if (!state.status) throw new errors.NotStarted("It hasn't started.");
        state.speakers = state.speakers.filter((s) => s.id !== input.id);
        state.lines = state.lines.filter((l) => l.speakerId !== input.id);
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
