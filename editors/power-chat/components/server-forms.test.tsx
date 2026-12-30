/** What the forms of the server settings save, without a browser. */
import type { ComponentProps, ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { ChatServer } from "../../../document-models/chat-server/index.js";
import { AVATAR_COLORS } from "../lib/identity.js";
import { type Drawn, hold } from "../lib/held-hooks.js";
import type { ServerState } from "../lib/server.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/held-hooks.js")).heldHooks,
}));
vi.mock("@powerhousedao/reactor-browser", async (real) => ({
  ...(await real<object>()),
  useRenown: () => null,
  useRenownUrl: () => undefined,
}));
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });

const { ServerSettings } = await import("./ServerSettings.js");
const { Field, PrimaryButton, Swatches } = await import("./ui.js");

type Settings = ComponentProps<typeof ServerSettings>;
type Part = (props: Record<string, unknown>) => ReactNode;

const ME = "0x1";
const general = {
  ...{ id: "general", name: "general", kind: "TEXT", topic: "All of it" },
  ...{ categoryId: "c1", private: false, access: [] },
};
const team = {
  ...{ name: "Team", description: "Ours", iconEmoji: "⚡" },
  iconColor: AVATAR_COLORS[0],
  members: [{ id: ME, name: "Ada", roleIds: ["admin"] }],
  roles: [{ id: "admin", name: "Admin", permissions: ["ADMINISTRATOR"] }],
  categories: [
    { id: "c1", name: "One" },
    { id: "c2", name: "Two" },
  ],
  channels: [general],
} as unknown as ServerState;

const named = (name: string) => (element: Drawn) =>
  typeof element.type === "function" && element.type.name === name;
const soon = () => new Promise((done) => setTimeout(done));

/** One of the forms, which goes on when the server changes. */
function form(name: "General" | "ChannelForm") {
  const onManage = vi.fn<Settings["onManage"]>(() => Promise.resolve());
  const settings = hold(() =>
    ServerSettings({
      ...{ state: team, fallbackName: "Team", me: { id: ME, name: "Ada" } },
      ...{ api: {}, serverId: "s1", driveId: null, checksIdentity: true },
      ...{ features: null, back: null, onManage },
    } as unknown as Settings),
  );
  if (name === "ChannelForm")
    settings
      .find((e) => e.props.role === "tab" && e.props.children === "Channels")
      .props.onClick();
  let part = settings.find(named(name === "General" ? "General" : "Channels"));
  if (name === "ChannelForm") {
    const { type, props } = part;
    const list = hold(() => (type as Part)(props));
    list.find((e) => e.props["aria-expanded"] === false).props.onClick();
    part = list.find(named(name));
  }
  const { type } = part;
  let props: Record<string, unknown> = {
    ...part.props,
    run: (work: () => Promise<void>) => work().then(() => true),
  };
  const page = hold(() => (type as Part)(props));
  const field = (label: string) =>
    (
      page.find((e) => e.type === Field && e.props.label === label).props
        .children as Drawn
    ).props;
  const button = () => page.find((e) => e.type === PrimaryButton).props;
  return {
    page,
    value: (label: string) => {
      // What is set while it draws shows in the next one.
      page.elements();
      return field(label).value;
    },
    type: (label: string, value: string) =>
      field(label).onChange({ target: { value } }),
    /** Someone else saved something, or the own change is there. */
    comes: (more: Record<string, unknown>) => {
      props = { ...props, ...more };
      page.elements();
    },
    label: () => button().children,
    save: async () => {
      if (name === "General")
        (
          page.find((e) => e.type === "form").props.onSubmit as (
            e: unknown,
          ) => void
        )({ preventDefault: () => undefined });
      else button().onClick();
      await soon();
      return onManage.mock.calls.splice(0).flatMap(([actions]) => actions);
    },
  };
}

it("saves of the server only what was changed", async () => {
  const { type, value, comes, save, label } = form("General");
  type("Description", "All of us");
  comes({ state: { ...team, name: "Crew" } });
  expect(value("Name")).toBe("Crew");
  expect(value("Description")).toBe("All of us");
  expect(await save()).toEqual([
    { type: "SET_SERVER_PROFILE", input: { description: "All of us" } },
  ]);
  // Until the own change is back, it stays as it was typed.
  expect(value("Description")).toBe("All of us");
  comes({ state: { ...team, name: "Crew", description: "All of us" } });
  comes({ state: { ...team, name: "Crew", description: "Everybody" } });
  expect(value("Description")).toBe("Everybody");
  // With nothing to save there is nothing to wait for.
  expect(await save()).toEqual([]);
  expect(label()).toBe("Saved");
});

it("saves of a channel only what was changed", async () => {
  const { type, value, comes, save } = form("ChannelForm");
  type("Topic", "News");
  comes({ channel: { ...general, name: "lobby", categoryId: "c2" } });
  expect(value("Name")).toBe("lobby");
  expect(value("Category")).toBe("c2");
  expect(await save()).toEqual([
    { type: "UPDATE_CHANNEL", input: { id: "general", topic: "News" } },
  ]);
});

it("takes a channel out of its category, and leaves the others as they are", async () => {
  const { page, type, comes, save } = form("ChannelForm");
  const offers = () =>
    page.elements().some((e) => e.type === "option" && !e.props.value);
  expect(offers()).toBe(true);
  type("Category", "");
  type("Topic", "News");
  const { actions, reducer, utils } = ChatServer;
  const start = [
    actions.addCategory({ id: "c1", name: "One" }),
    actions.addCategory({ id: "c2", name: "Two" }),
    ...["general", "other"].map((id) =>
      actions.addChannel({ id, name: id, kind: "TEXT", categoryId: "c1" }),
    ),
  ];
  const { state } = [...start, ...((await save()) as typeof start)].reduce(
    (doc, action) => {
      const next = reducer(doc, {
        ...actions.removeCategory({ id: "" }),
        ...action,
      } as typeof action);
      expect(next.operations.global.at(-1)?.error).toBeUndefined();
      return next;
    },
    utils.createDocument(),
  );
  expect(state.global.categories).toEqual(team.categories);
  expect(
    state.global.channels.map((c) => [c.id, c.categoryId, c.topic]),
  ).toEqual([
    ["general", null, "News"],
    ["other", "c1", null],
  ]);
  // Whoever manages only this channel makes no categories.
  const access = [{ memberId: ME, level: "ADMIN" }];
  const mine = { ...general, private: true, access };
  comes({ channel: mine, state: { ...team, roles: [], channels: [mine] } });
  expect(offers()).toBe(false);
});

it("doesn't say Saved of a color that was picked afterwards", async () => {
  const { page, type, save, label } = form("General");
  type("Name", "Crew");
  await save();
  expect(label()).toBe("Saved");
  const swatches = page.find((e) => e.type === Swatches);
  (swatches.props.onChange as unknown as (color: string) => void)(
    AVATAR_COLORS[1],
  );
  expect(label()).toBe("Save changes");
});

it("takes any emoji whole as the icon, and few letters", () => {
  const { page, type, value } = form("General");
  const field = page.find((e) => e.props.label === "Icon emoji").props
    .children as Drawn;
  // A browser cuts what is typed or pasted at this, before anyone hears of it.
  expect(field.props.maxLength).toBeUndefined();
  for (const [typed, kept] of [
    ["👩‍💻", "👩‍💻"],
    ["🏴󠁧󠁢󠁳󠁣󠁴󠁿", "🏴󠁧󠁢󠁳󠁣󠁴󠁿"],
    ["👩🏽‍❤️‍💋‍👨🏿", "👩🏽‍❤️‍💋‍👨🏿"],
    ["👩‍💻👩‍💻", "👩‍💻"],
    ["🚀🔥", "🚀🔥"],
    ["🚀🔥⚡", "🚀🔥"],
    ["🚀👩‍💻", "🚀"],
    ["Team", "Team"],
    ["Teams", "Team"],
    ["", ""],
  ]) {
    type("Icon emoji", typed);
    expect(value("Icon emoji")).toBe(kept);
  }
});

it("opens on Roles for whoever comes from a channel, where @here is explained", () => {
  const open = (more: object) =>
    hold(() =>
      ServerSettings({
        ...{ state: team, fallbackName: "Team", me: { id: ME, name: "Ada" } },
        ...{ api: {}, serverId: "s1", driveId: null, checksIdentity: true },
        ...{ features: null, back: null, ...more },
      } as unknown as Settings),
    );
  const tab = (more: object) =>
    open(more).find((e) => e.props["aria-selected"] === true).props.children;
  expect(tab({})).toBe("General");
  expect(tab({ first: "roles" })).toBe("Roles");

  const drawn = (part: Drawn) => hold(() => (part.type as Part)(part.props));
  const roles = drawn(open({ first: "roles" }).find(named("Roles")));
  roles.find((e) => e.props["aria-expanded"] === false).props.onClick();
  const role = drawn(roles.find(named("RoleForm")));
  expect(role.elements().map((e) => e.props.children)).toContain(
    "Notify everyone in a channel with @here",
  );
});
