/**
 * Version 1 of the Chat Server document model: one chat server (a "guild"),
 * with its categories, channels, roles and members.
 *
 * A chat server is structure, not traffic: it changes when someone renames a
 * channel or joins, not when someone posts. Messages live in Message Bucket
 * documents, so this document stays small however much the server talks.
 */
import { defineDocumentModel, ph } from "document-model";

export const ChatChannelKind = ph.enum("ChatChannelKind", {
  values: ["TEXT", "VOICE", "ANNOUNCEMENT"],
});

export const ChatPermission = ph.enum("ChatPermission", {
  values: [
    "ADMINISTRATOR",
    "MANAGE_SERVER",
    "MANAGE_CHANNELS",
    "MANAGE_ROLES",
    "MANAGE_MESSAGES",
    "SEND_MESSAGES",
    "ADD_REACTIONS",
    "CONNECT_VOICE",
    "MENTION_EVERYONE",
  ],
});

/** Access to a private channel, as in a drive's sharing. */
export const ChatAccessLevel = ph.enum("ChatAccessLevel", {
  values: ["READ", "WRITE", "ADMIN"],
});

export const ChatChannelAccess = ph.object("ChatChannelAccess", {
  fields: {
    memberId: ph.String({ required: true }),
    level: ph.ref(ChatAccessLevel, { required: true }),
  },
});

export const ChatCategory = ph.object("ChatCategory", {
  fields: {
    id: ph.OID({ required: true }),
    name: ph.String({ required: true }),
  },
});

export const ChatChannel = ph.object("ChatChannel", {
  fields: {
    id: ph.OID({ required: true }),
    name: ph.String({ required: true }),
    kind: ph.ref(ChatChannelKind, { required: true }),
    categoryId: ph.OID(),
    topic: ph.String(),
    /** A private channel shows only to the members in `access`, and to admins. */
    private: ph.Boolean(),
    access: ph.list(ph.ref(ChatChannelAccess, { required: true })),
  },
});

export const ChatRole = ph.object("ChatRole", {
  fields: {
    id: ph.OID({ required: true }),
    name: ph.String({ required: true }),
    color: ph.String({ required: true }),
    permissions: ph.list(ph.ref(ChatPermission, { required: true }), {
      required: true,
    }),
    hoist: ph.Boolean({ required: true }),
  },
});

export const ChatMember = ph.object("ChatMember", {
  fields: {
    id: ph.String({ required: true }),
    name: ph.String({ required: true }),
    avatarColor: ph.String(),
    roleIds: ph.list(ph.OID({ required: true }), { required: true }),
    joinedAt: ph.DateTime({ required: true }),
  },
});

/** The id of the role every member has. It can't be removed. */
export const EVERYONE_ROLE_ID = "everyone";

export const chatServerModel = defineDocumentModel({
  id: "powerchat/chat-server",
  name: "Chat Server",
  description:
    "A chat server with categories, text and voice channels, roles and members. Messages live in Message Bucket documents.",
  extension: ".pcserver",
  version: 2,
  author: {
    name: "Powerhouse",
    website: "https://powerhouse.inc",
  },
  scopes: {
    global: {
      schema: ph.object("ChatServerState", {
        fields: {
          name: ph.String({ required: true }),
          description: ph.String(),
          iconColor: ph.String(),
          iconEmoji: ph.String(),
          categories: ph.list(ph.ref(ChatCategory, { required: true }), {
            required: true,
          }),
          channels: ph.list(ph.ref(ChatChannel, { required: true }), {
            required: true,
          }),
          roles: ph.list(ph.ref(ChatRole, { required: true }), {
            required: true,
          }),
          members: ph.list(ph.ref(ChatMember, { required: true }), {
            required: true,
          }),
        },
      }),
      initialValue: {
        name: "",
        description: null,
        iconColor: null,
        iconEmoji: null,
        categories: [],
        channels: [],
        roles: [
          {
            id: EVERYONE_ROLE_ID,
            name: "@everyone",
            color: "#a1a8b8",
            permissions: ["SEND_MESSAGES", "ADD_REACTIONS", "CONNECT_VOICE"],
            hoist: false,
          },
        ],
        members: [],
      },
    },
  },
});
