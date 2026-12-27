/** The calls about recorded meetings, and the vault they go to. */
import { ph } from "document-model";
import type { Entries, Schema } from "../chat-api.js";
import {
  answersOf,
  deleteRecording,
  linesOf,
  stopRecording,
  tryAgain,
} from "../recording.js";
import {
  PowerChatMeetingForVault,
  PowerChatMeetingLine,
  PowerChatMeetingText,
  PowerChatMeetingVault,
  PowerChatRecording,
  PowerChatRecordings,
} from "../schema.js";

export const meetingEntries = (schema: Schema): Entries => [
  schema.query("powerChatRecordings", {
    description:
      "The recorded calls of a voice channel, the one that runs among them, for whoever can see the channel.",
    args: {
      serverId: ph.String({ required: true }),
      channelId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
    },
    type: ph.ref(PowerChatRecordings, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      await subgraph.access.assertCanUseServer(
        args.serverId,
        request,
        subgraph.callers.actor(request, args.userId),
      );
      return subgraph.meetings.listRecordings(
        request.clients.read,
        args.serverId,
        args.channelId,
        subgraph.callers.actor(request, args.userId),
      );
    },
  }),

  schema.query("powerChatMeeting", {
    description: "What was said in a recorded call, in order.",
    args: {
      serverId: ph.String({ required: true }),
      recordingId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
    },
    type: ph.list(ph.ref(PowerChatMeetingLine, { required: true }), {
      required: true,
    }),
    resolve: async ({ args, request, subgraph }) => {
      await subgraph.access.assertCanUseServer(
        args.serverId,
        request,
        subgraph.callers.actor(request, args.userId),
      );
      const read = request.clients.read;
      const { row } = await subgraph.meetings.recordingFor(
        read,
        args.serverId,
        args.recordingId,
        subgraph.callers.actor(request, args.userId),
      );
      if (row.state !== "READY" && row.state !== "INCOMPLETE") return [];
      const db = await subgraph.tables.recordings();
      const [lines, people, nameNow] = await Promise.all([
        linesOf(db, row.id),
        answersOf(db, row.id),
        subgraph.names.namesNow(row.server_id),
      ]);
      return lines.map((line) => ({
        ...line,
        speakerName: nameNow(
          line.speakerId,
          people.get(line.speakerId)?.name ?? line.speakerId,
        ),
      }));
    },
  }),

  schema.mutation("powerChatStartRecording", {
    description:
      "Starts recording the call the caller is in, for whoever manages the channel. Nobody is recorded until they agree. Gives the recording that runs when there is one.",
    args: {
      serverId: ph.String({ required: true }),
      channelId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      windowId: ph.String({
        required: true,
        description: "The window the caller's call runs in.",
      }),
    },
    type: ph.ref(PowerChatRecording, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      await subgraph.access.assertCanUseServer(
        args.serverId,
        request,
        subgraph.callers.actor(request, args.userId),
      );
      return subgraph.meetings.record(
        request.clients,
        args.serverId,
        args.channelId,
        subgraph.voice.voiceUser(request, args.userId),
        args.windowId,
      );
    },
  }),

  schema.mutation("powerChatAgreeToRecording", {
    description:
      "Says whether the caller agrees to be recorded. A no counts at any time, also after the meeting and without access to the room: their sound and their words are deleted. False when they agree to a recording that has ended.",
    args: {
      serverId: ph.String({ required: true }),
      recordingId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      windowId: ph.String({
        required: true,
        description: "The window the caller's call runs in.",
      }),
      agreed: ph.Boolean({ required: true }),
    },
    type: ph.Boolean({ required: true }),
    resolve: ({ args, request, subgraph }) =>
      subgraph.meetings.answerRecording(request, args),
  }),

  schema.mutation("powerChatStopRecording", {
    description:
      "Ends a recording and has it transcribed. For who started it and who manages the channel.",
    args: {
      serverId: ph.String({ required: true }),
      recordingId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
    },
    type: ph.Boolean({ required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const row = await subgraph.meetings.ownRecording(request, args);
      const db = await subgraph.tables.recordings();
      await stopRecording(db, row.id, Date.now());
      subgraph.tending.recordingChanged(row);
      subgraph.tending.tendRecordings();
      return true;
    },
  }),

  schema.mutation("powerChatDeleteRecording", {
    description:
      "Deletes a recording for good, its sound and its text. For who started it and who manages the channel.",
    args: {
      serverId: ph.String({ required: true }),
      recordingId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
    },
    type: ph.Boolean({ required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const row = await subgraph.meetings.ownRecording(request, args);
      const db = await subgraph.tables.recordings();
      await deleteRecording(db, row.id);
      subgraph.tending.recordingChanged(row);
      subgraph.tending.tendRecordings();
      return true;
    },
  }),

  schema.mutation("powerChatRetryRecording", {
    description:
      "Tries to get the missing text of a recording again. False when there is nothing to try.",
    args: {
      serverId: ph.String({ required: true }),
      recordingId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
    },
    type: ph.Boolean({ required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const row = await subgraph.meetings.ownRecording(request, args);
      const db = await subgraph.tables.recordings();
      if (!(await tryAgain(db, row.id, Date.now()))) return false;
      subgraph.tending.recordingChanged(row);
      subgraph.tending.tendRecordings();
      return true;
    },
  }),

  schema.query("powerChatMeetingVault", {
    description:
      "The knowledge vault this server's recorded meetings go to, and those the caller could choose. For who manages the server.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
    },
    type: ph.ref(PowerChatMeetingVault, { required: true }),
    resolve: ({ args, request, subgraph }) =>
      subgraph.vaults.meetingVault(request, args.serverId, args.userId),
  }),

  schema.mutation("powerChatSetMeetingVault", {
    description:
      "Chooses the knowledge vault this server's meetings go to from now on, or none. For who manages both the server and that drive. Meetings recorded before stay where they are.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      driveId: ph.String({ description: "None turns it off." }),
      workflowId: ph.String({
        description: "The caller's workflow that brings them there.",
      }),
    },
    type: ph.ref(PowerChatMeetingVault, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      await subgraph.vaults.chooseVault(
        request,
        args.serverId,
        args.userId,
        args.driveId ?? null,
        args.workflowId ?? null,
      );
      return subgraph.vaults.meetingVault(request, args.serverId, args.userId);
    },
  }),

  schema.mutation("powerChatSendMeeting", {
    description:
      "Has a meeting brought to the knowledge vault that doesn't go there by itself: from a private room, or with a part missing. For who started it and who manages the channel. Refused when its people weren't told of the vault.",
    args: {
      serverId: ph.String({ required: true }),
      recordingId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
    },
    type: ph.Boolean({ required: true }),
    resolve: async ({ args, request, subgraph }) => {
      await subgraph.vaults.sendMeeting(request, args);
      return true;
    },
  }),

  schema.query("powerChatMeetingsForVault", {
    description:
      "For the workflow that brings meetings to a knowledge vault: which ones to bring now, for the caller who chose the vault. One that doesn't arrive is given out again after a while.",
    args: { userId: ph.String({ required: true }) },
    type: ph.list(ph.ref(PowerChatMeetingForVault, { required: true }), {
      required: true,
    }),
    resolve: ({ args, request, subgraph }) =>
      subgraph.vaults.meetingsForVault(request, args.userId),
  }),

  schema.query("powerChatMeetingForVault", {
    description:
      "For the same workflow: a meeting as the vault gets it. Null when it no longer goes there.",
    args: {
      recordingId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
    },
    type: ph.ref(PowerChatMeetingText),
    resolve: ({ args, request, subgraph }) =>
      subgraph.vaults.meetingForVault(request, args.recordingId, args.userId),
  }),
];
