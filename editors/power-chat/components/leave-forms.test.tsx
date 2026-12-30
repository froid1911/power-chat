/** What the forms of a webhook and of a service's bot hold, and what they send. */
import {
  Children,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { Webhook } from "../lib/api.js";
import { changedIn } from "../lib/outgoing.js";
import type {
  OutgoingInput,
  OutgoingSettings,
  OutgoingWebhook,
} from "../lib/services-api.js";
import type { ServerState } from "../lib/server.js";

/** What the form said last: whether leaving it asks first. */
const last = vi.hoisted(() => ({ held: false }));
vi.mock("./settings-parts.js", async (real) => ({
  ...(await real<object>()),
  useHeld: (dirty: boolean) => void (last.held = dirty),
}));
// Drawn once, as on a server: a store is what it is now.
vi.mock("react", async (real) => ({
  ...(await real<object>()),
  useSyncExternalStore: (_watch: unknown, now: () => unknown) => now(),
}));
vi.mock("@powerhousedao/reactor-browser", async (real) => ({
  ...(await real<object>()),
  useRenown: () => null,
  useRenownUrl: () => undefined,
}));

const { Swatches } = await import("./Dialogs.js");
const { OutgoingForm } = await import("./OutgoingForm.js");
const { WebhookForm } = await import("./WebhookForm.js");

const nothing = () => undefined;
const TOM = `0x${"1".repeat(40)}`;
const channel = (id: string) => ({
  id,
  name: id,
  kind: "TEXT",
  private: false,
});
const state = {
  members: [{ id: TOM, name: "Tom", roleIds: [] }],
  roles: [{ id: "everyone", name: "everyone", permissions: [] }],
  categories: [],
  channels: [channel("general"), channel("plans")],
} as unknown as ServerState;

const webhookForm = (webhook: Webhook | null) =>
  WebhookForm({
    ...{ state, webhook, busy: false },
    ...{ onSave: nothing, onCancel: nothing },
  });
const botForm = (
  webhook: OutgoingWebhook | null,
  onSave: (input: OutgoingInput) => void = nothing,
) =>
  OutgoingForm({
    ...{ state, webhook, meId: TOM, busy: false, guide: "any" },
    settings: {
      ...{ webhooks: [], available: true, whyNot: null },
      ...{ provesPeople: true, hasPublicAddress: true },
    } as OutgoingSettings,
    ...{ onSave, onGuide: nothing, onCancel: nothing },
  });
const looks = { color: null, picture: null, hasSecret: true };
const webhook = {
  ...{ ...looks, id: "w1", name: "GitHub", channelId: "general" },
  ...{ signature: "GITHUB", signatureHeader: null, mentions: false },
} as Webhook;
const bot = {
  ...{ ...looks, id: "o1", name: "Fleet", word: "fleet", who: "OWNER" },
  ...{ channelIds: ["general", "plans"], people: [], answers: true },
  ...{ host: "hooks.example" },
} as unknown as OutgoingWebhook;

type Drawn = ReactElement<{
  children?: ReactNode;
  placeholder?: string;
  label?: string;
  type?: string;
  onChange: (now: unknown) => void;
  onSubmit?: (event: object) => void;
}>;
const partsOf = (of: ReactNode): Drawn[] =>
  Children.toArray(of)
    .filter((one) => isValidElement(one))
    .map((one) => one as Drawn)
    .flatMap((one) => [one, ...partsOf(one.props.children)]);

/** Draws the form, and does one thing after the other in it. */
function asks(form: () => ReactNode, ...acts: Array<(all: Drawn[]) => void>) {
  const left = [...acts];
  last.held = false;
  const Probe = () => {
    const drawn = form();
    left.shift()?.(partsOf(drawn));
    return drawn;
  };
  renderToStaticMarkup(<Probe />);
  expect(left).toEqual([]);
  return last.held;
}
const type = (placeholder: string, value: string) => (all: Drawn[]) =>
  all
    .find(({ props }) => props.placeholder === placeholder)!
    .props.onChange({ target: { value } });
const enter = (label: string, value: unknown) => (all: Drawn[]) =>
  all.find(({ props }) => props.label === label)!.props.onChange(value);
const tickFirst = (all: Drawn[]) =>
  all.find(({ props }) => props.type === "checkbox")!.props.onChange(null);

it("asks before a half filled in webhook is left, and only then", () => {
  for (const of of [null, webhook]) {
    const form = () => webhookForm(of);
    const name = of?.name ?? "";
    expect(asks(form)).toBe(false);
    expect(asks(form, type("GitHub", "Shop"))).toBe(true);
    expect(asks(form, enter("May notify people", true))).toBe(true);
    // As it was again: nothing would be lost.
    expect(asks(form, type("GitHub", "Shop"), type("GitHub", name))).toBe(
      false,
    );
  }
});

it("asks before a half filled in bot of a service is left, and only then", () => {
  for (const of of [null, bot]) {
    const form = () => botForm(of);
    expect(asks(form)).toBe(false);
    expect(asks(form, type("Fleet", "Shop"))).toBe(true);
    expect(asks(form, enter("Address", "https://a.example/x"))).toBe(true);
    expect(asks(form, tickFirst)).toBe(true);
    expect(asks(form, tickFirst, tickFirst)).toBe(false);
  }
});

it("changes nothing of a bot without a color that is saved as it was", () => {
  const send = (all: Drawn[]) =>
    all.find(({ props }) => props.onSubmit)!.props.onSubmit!({
      preventDefault: nothing,
    });
  const pick = (all: Drawn[]) =>
    all.find(({ type }) => type === Swatches)!.props.onChange("#60a5fa");
  const sent: OutgoingInput[] = [];
  const form = () =>
    botForm(bot, (input) => void sent.push(changedIn(bot, input)));
  asks(form, send);
  asks(form, pick, send);
  expect(sent).toEqual([{}, { color: "#60a5fa" }]);
});
