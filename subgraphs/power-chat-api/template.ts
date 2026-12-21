/**
 * The actions that turn a new Chat Server document into a ready server:
 * categories, channels, roles and its owner as an admin.
 */
import { generateId } from "document-model";
import { ChatServer } from "../../document-models/chat-server/index.js";

const { actions } = ChatServer;

export type ServerOwner = { id: string; name: string; color?: string | null };

export function serverTemplate(name: string, owner: ServerOwner) {
  const info = generateId();
  const text = generateId();
  const build = generateId();
  const voice = generateId();
  const at = new Date().toISOString();

  return [
    actions.setServerProfile({
      name,
      description:
        "Built on Powerhouse. Messages stream into bucket documents.",
      iconColor: "#8b5cf6",
      iconEmoji: "⚡",
    }),
    actions.addRole({
      id: "admin",
      name: "Admin",
      color: "#f43f5e",
      permissions: ["ADMINISTRATOR"],
      hoist: true,
    }),
    actions.addRole({
      id: "mod",
      name: "Moderator",
      color: "#22d3ee",
      permissions: ["MANAGE_MESSAGES", "MANAGE_CHANNELS", "MENTION_EVERYONE"],
      hoist: true,
    }),
    actions.addRole({
      id: "core",
      name: "Core Team",
      color: "#a3e635",
      permissions: ["SEND_MESSAGES", "ADD_REACTIONS", "CONNECT_VOICE"],
      hoist: true,
    }),
    actions.addCategory({ id: info, name: "Information" }),
    actions.addCategory({ id: text, name: "Text Channels" }),
    actions.addCategory({ id: build, name: "Build" }),
    actions.addCategory({ id: voice, name: "Voice Channels" }),
    actions.addChannel({
      id: generateId(),
      name: "announcements",
      kind: "ANNOUNCEMENT",
      categoryId: info,
      topic: "Ship notes and big news. Mods post, everyone reacts.",
    }),
    actions.addChannel({
      id: generateId(),
      name: "general",
      kind: "TEXT",
      categoryId: text,
      topic: "Say hi. Every message here is an operation in a bucket document.",
    }),
    actions.addChannel({
      id: generateId(),
      name: "random",
      kind: "TEXT",
      categoryId: text,
      topic: "Memes, links and late-night ideas.",
    }),
    actions.addChannel({
      id: generateId(),
      name: "reactor-dev",
      kind: "TEXT",
      categoryId: build,
      topic: "Sync, processors, subgraphs. Bring stack traces.",
    }),
    actions.addChannel({
      id: generateId(),
      name: "design",
      kind: "TEXT",
      categoryId: build,
      topic: "Pixels, tokens and dark mode debates.",
    }),
    actions.addChannel({
      id: generateId(),
      name: "Lounge",
      kind: "VOICE",
      categoryId: voice,
    }),
    actions.addChannel({
      id: generateId(),
      name: "Standup",
      kind: "VOICE",
      categoryId: voice,
    }),
    actions.addMember({
      id: owner.id,
      name: owner.name,
      avatarColor: owner.color ?? null,
      roleIds: ["admin"],
      joinedAt: at,
    }),
  ];
}
