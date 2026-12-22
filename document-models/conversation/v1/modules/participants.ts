/** Starting a conversation, and who is in it. */
import { ph } from "document-model";
import {
  ConversationKind,
  conversationModel,
  MAX_PARTICIPANTS,
} from "../definition.js";
import {
  AlreadyStarted,
  DirectIsFixed,
  DuplicateParticipant,
  InvalidName,
  MissingParticipant,
  NotStarted,
  WrongSize,
} from "../errors.js";

const participantInput = () => ({
  id: ph.String({ required: true }),
  name: ph.String({ required: true }),
  avatarColor: ph.String(),
  joinedAt: ph.DateTime({ required: true }),
});

export const ConversationParticipantInput = ph.input(
  "ConversationParticipantInput",
  { fields: participantInput() },
);

const cleaned = (name: string | null | undefined): string | null =>
  name?.trim().slice(0, 100) || null;

export const conversationParticipants = conversationModel.module(
  "participants",
  {
    operations: ({ global }) => ({
      startConversation: global({
        input: ph.input({
          fields: {
            kind: ph.ref(ConversationKind, { required: true }),
            name: ph.String(),
            createdBy: ph.String({ required: true }),
            participants: ph.list(
              ph.ref(ConversationParticipantInput, { required: true }),
              { required: true },
            ),
          },
        }),
        errors: [AlreadyStarted, WrongSize, DuplicateParticipant],
        reduce(state, input, { errors }) {
          if (state.kind) {
            throw new errors.AlreadyStarted("The conversation has started.");
          }
          const ids = new Set(input.participants.map((p) => p.id));
          if (ids.size !== input.participants.length) {
            throw new errors.DuplicateParticipant("Someone is listed twice.");
          }
          const size = ids.size;
          if (
            input.kind === "DIRECT"
              ? size !== 2
              : size < 1 || size > MAX_PARTICIPANTS
          ) {
            throw new errors.WrongSize(
              `A ${input.kind === "DIRECT" ? "direct conversation is between 2 people" : `group has at most ${MAX_PARTICIPANTS}`}.`,
            );
          }
          state.kind = input.kind;
          state.name = input.kind === "GROUP" ? cleaned(input.name) : null;
          state.createdBy = input.createdBy;
          state.participants = input.participants.map((p) => ({
            id: p.id,
            name: p.name,
            avatarColor: p.avatarColor ?? null,
            joinedAt: p.joinedAt,
          }));
        },
      }),

      addParticipant: global({
        input: ph.input({ fields: participantInput() }),
        errors: [NotStarted, DirectIsFixed, DuplicateParticipant, WrongSize],
        reduce(state, input, { errors }) {
          if (!state.kind) throw new errors.NotStarted("It hasn't started.");
          if (state.kind === "DIRECT") {
            throw new errors.DirectIsFixed(
              "Nobody can be added to a direct conversation.",
            );
          }
          if (state.participants.some((p) => p.id === input.id)) {
            throw new errors.DuplicateParticipant("They are in it already.");
          }
          if (state.participants.length >= MAX_PARTICIPANTS) {
            throw new errors.WrongSize(
              `A group has at most ${MAX_PARTICIPANTS} people.`,
            );
          }
          state.participants.push({
            id: input.id,
            name: input.name,
            avatarColor: input.avatarColor ?? null,
            joinedAt: input.joinedAt,
          });
        },
      }),

      removeParticipant: global({
        input: ph.input({ fields: { id: ph.String({ required: true }) } }),
        errors: [DirectIsFixed, MissingParticipant],
        reduce(state, input, { errors }) {
          if (state.kind === "DIRECT") {
            throw new errors.DirectIsFixed(
              "A direct conversation can be closed, not left.",
            );
          }
          const index = state.participants.findIndex((p) => p.id === input.id);
          if (index === -1) {
            throw new errors.MissingParticipant("They aren't in it.");
          }
          state.participants.splice(index, 1);
        },
      }),

      updateParticipant: global({
        input: ph.input({
          fields: {
            id: ph.String({ required: true }),
            name: ph.String({ required: true }),
            avatarColor: ph.String(),
          },
        }),
        errors: [MissingParticipant],
        reduce(state, input, { errors }) {
          const person = state.participants.find((p) => p.id === input.id);
          if (!person) {
            throw new errors.MissingParticipant("They aren't in it.");
          }
          person.name = input.name;
          person.avatarColor = input.avatarColor ?? null;
        },
      }),

      renameConversation: global({
        input: ph.input({ fields: { name: ph.String() } }),
        errors: [NotStarted, DirectIsFixed, InvalidName],
        reduce(state, input, { errors }) {
          if (!state.kind) throw new errors.NotStarted("It hasn't started.");
          if (state.kind === "DIRECT") {
            throw new errors.DirectIsFixed(
              "A direct conversation has no name of its own.",
            );
          }
          if (input.name && input.name.trim().length > 100) {
            throw new errors.InvalidName("A name has at most 100 characters.");
          }
          // Without a name, the app shows who is in it.
          state.name = cleaned(input.name);
        },
      }),
    }),
  },
);
