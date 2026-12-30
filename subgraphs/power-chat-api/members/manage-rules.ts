/**
 * What may be changed in a server's settings, and by whom: each action that
 * powerChatManage takes, with the right it needs.
 */
import { ForbiddenError } from "@powerhousedao/reactor-api";
import { GraphQLError } from "graphql";
import { ChatServer } from "../../../document-models/chat-server/index.js";
import { isBotMember } from "../bots/index.js";
import { outranks } from "../moderation.js";
import {
  can,
  channelLevel,
  type Permission,
  type ServerState,
} from "../permissions.js";
import { nameRefusal } from "./naming.js";

/** Actions that change who is on a channel's access list. */
export const CHANNEL_ACCESS_TYPES = new Set([
  "SET_CHANNEL_PRIVACY",
  "SET_CHANNEL_ACCESS",
  "REMOVE_CHANNEL_ACCESS",
]);

/** Actions that change who is an admin or a member, and so who sees private channels. */
export const MEMBERSHIP_TYPES = new Set([
  "ASSIGN_ROLE",
  "UNASSIGN_ROLE",
  "UPDATE_ROLE",
  "REMOVE_ROLE",
  "REMOVE_MEMBER",
]);

/** The channels whose readers these changes may alter; `after` them. */
export function channelsTouched(
  changes: readonly ManageAction[],
  after: Pick<ServerState, "channels">,
): Set<string> {
  const touched = new Set<string>();
  for (const { type, input } of changes) {
    // A removed channel is absent from the new state. Its buckets still exist.
    if (type === "REMOVE_CHANNEL") touched.add(String(input.id));
    if (CHANNEL_ACCESS_TYPES.has(type)) touched.add(String(input.channelId));
  }
  if (changes.some(({ type }) => MEMBERSHIP_TYPES.has(type))) {
    for (const channel of after.channels) {
      if (channel.private) touched.add(channel.id);
    }
  }
  return touched;
}

export const MANAGE_RULES: Record<string, Permission | "self" | "channel"> = {
  SET_SERVER_PROFILE: "MANAGE_SERVER",
  ADD_CATEGORY: "MANAGE_CHANNELS",
  RENAME_CATEGORY: "MANAGE_CHANNELS",
  REMOVE_CATEGORY: "MANAGE_CHANNELS",
  ADD_CHANNEL: "MANAGE_CHANNELS",
  UPDATE_CHANNEL: "channel",
  REMOVE_CHANNEL: "channel",
  SET_CHANNEL_PRIVACY: "channel",
  SET_CHANNEL_ACCESS: "channel",
  REMOVE_CHANNEL_ACCESS: "channel",
  ADD_ROLE: "MANAGE_ROLES",
  UPDATE_ROLE: "MANAGE_ROLES",
  REMOVE_ROLE: "MANAGE_ROLES",
  ASSIGN_ROLE: "MANAGE_ROLES",
  UNASSIGN_ROLE: "MANAGE_ROLES",
  UPDATE_MEMBER: "self",
  REMOVE_MEMBER: "self",
};

export type ManageAction = { type: string; input: Record<string, unknown> };

/** No screen of the app changes nearly as much at once. */
const MOST_ACTIONS = 500;
const MOST_TEXT = 1_000_000;

/** Parses the `actions` argument of powerChatManage, or says what's wrong with it. */
export function parseManageActions(raw: string): ManageAction[] {
  const tooMuch = () =>
    new GraphQLError("These are too many changes at once.", {
      extensions: { code: "TOO_MANY_CHANGES" },
    });
  if (raw.length > MOST_TEXT) throw tooMuch();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new GraphQLError("`actions` must be JSON.");
  }
  if (
    !Array.isArray(parsed) ||
    !parsed.every(
      (a: unknown) =>
        typeof a === "object" &&
        a !== null &&
        typeof (a as { type?: unknown }).type === "string" &&
        typeof (a as { input?: unknown }).input === "object" &&
        (a as { input?: unknown }).input !== null,
    )
  ) {
    throw new GraphQLError("`actions` must be a list of { type, input }.");
  }
  if (parsed.length > MOST_ACTIONS) throw tooMuch();
  return parsed as Array<{ type: string; input: Record<string, unknown> }>;
}

/** Nobody changes or removes a member who may do more than they may. */
export function assertMayActOn(
  state: ServerState,
  actor: string,
  type: string,
  input: Record<string, unknown>,
): void {
  const target =
    type === "REMOVE_MEMBER" || type === "UPDATE_MEMBER"
      ? input.id
      : type === "ASSIGN_ROLE" || type === "UNASSIGN_ROLE"
        ? input.memberId
        : undefined;
  if (typeof target !== "string" || target === actor) return;
  if (!outranks(state, actor, target)) {
    throw new ForbiddenError("to act on someone with more permissions");
  }
}

/** What nobody does to a bot by hand: its settings do it, or nothing does. */
export function assertNotOfABot(
  type: string,
  input: Record<string, unknown>,
): void {
  const target =
    type === "ASSIGN_ROLE" || type === "UNASSIGN_ROLE"
      ? input.memberId
      : input.id;
  if (typeof target !== "string" || !isBotMember(target)) return;
  if (type === "UPDATE_MEMBER") {
    throw new GraphQLError("A bot's name and color are in its settings.", {
      extensions: { code: "BOT" },
    });
  }
  if (type === "ASSIGN_ROLE") {
    throw new GraphQLError(
      "Bots have no roles. What one may do is in its settings.",
      { extensions: { code: "BOT" } },
    );
  }
}

/**
 * Role changes can't hand out more than the actor holds: granting, assigning,
 * changing or removing a role needs every permission that role carries.
 */
export function assertNoEscalation(
  state: ServerState,
  actor: string,
  type: string,
  input: Record<string, unknown>,
): void {
  const needs: Permission[] = [];
  if (
    (type === "ADD_ROLE" || type === "UPDATE_ROLE") &&
    Array.isArray(input.permissions)
  ) {
    needs.push(...(input.permissions as Permission[]));
  }
  const roleId =
    type === "ASSIGN_ROLE" || type === "UNASSIGN_ROLE"
      ? input.roleId
      : type === "UPDATE_ROLE" || type === "REMOVE_ROLE"
        ? input.id
        : undefined;
  if (typeof roleId === "string") {
    const role = state.roles.find((r) => r.id === roleId);
    if (role) needs.push(...role.permissions);
  }
  for (const permission of needs) {
    if (!can(state, actor, permission)) {
      throw new ForbiddenError(
        `to hand out ${permission}, which you don't hold`,
      );
    }
  }
}

/** One action, once the actor may take it in this state of the server. */
export function checkedAction(
  state: ServerState,
  actor: string,
  type: string,
  input: Record<string, unknown>,
): Parameters<typeof ChatServer.reducer>[1] {
  const rule = Object.hasOwn(MANAGE_RULES, type) && MANAGE_RULES[type];
  if (!rule) throw new GraphQLError(`${type} can't be managed here.`);
  if (rule === "channel") {
    // Channel admins manage their channel; MANAGE_CHANNELS manages all. The
    // id is the one the model goes by, whatever else the input holds.
    const channelId = CHANNEL_ACCESS_TYPES.has(type)
      ? input.channelId
      : input.id;
    const channel = state.channels.find((c) => c.id === channelId);
    if (
      !can(state, actor, "MANAGE_CHANNELS") &&
      channelLevel(state, actor, channel) !== "ADMIN"
    ) {
      throw new ForbiddenError("to manage this channel");
    }
  }
  const self = rule === "self" && input.id === actor;
  if (rule !== "channel" && !self) {
    const permission = rule === "self" ? "MANAGE_SERVER" : rule;
    if (!can(state, actor, permission)) {
      throw new ForbiddenError(`without the ${permission} permission`);
    }
  }
  assertNoEscalation(state, actor, type, input);
  assertMayActOn(state, actor, type, input);
  assertNotOfABot(type, input);
  if (type === "UPDATE_MEMBER" && typeof input.name === "string") {
    const refusal = nameRefusal(state, String(input.id), input.name.trim());
    if (refusal) {
      throw new GraphQLError(refusal, { extensions: { code: "NAME_TAKEN" } });
    }
  }
  const creatorName = type
    .toLowerCase()
    .replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
  const creator = (
    ChatServer.actions as unknown as Record<
      string,
      (input: unknown) => Parameters<typeof ChatServer.reducer>[1]
    >
  )[creatorName];
  return creator(input);
}
