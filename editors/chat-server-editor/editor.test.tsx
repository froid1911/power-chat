/** The name field of the plain editors, drawn without a browser. */
import type * as React from "react";
import { Children, isValidElement, type ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";

const kept = vi.hoisted(() => ({ values: [] as unknown[], at: 0 }));
vi.mock("react", async (real) => ({
  ...(await real<typeof React>()),
  useState: (first: unknown) => {
    const at = kept.at++;
    if (!(at in kept.values)) kept.values[at] = first;
    const set = (next: unknown) => {
      kept.values[at] =
        typeof next === "function" ? next(kept.values[at]) : next;
    };
    return [kept.values[at], set];
  },
}));
vi.mock("@powerhousedao/design-system/connect", () => ({
  DocumentStateViewer: () => null,
  DocumentToolbar: () => null,
}));

const editors = [
  ["chat server", (await import("./editor.js")).default],
  [
    "message bucket",
    (await import("../message-bucket-editor/editor.js")).default,
  ],
] as const;

type Field = {
  title?: string;
  value?: string;
  defaultValue?: string;
  onChange?: (e: unknown) => void;
  onBlur: (e: unknown) => void;
};
const fieldIn = (node: ReactNode): Field | undefined => {
  for (const one of Children.toArray(node)) {
    if (!isValidElement<Field & { children?: ReactNode }>(one)) continue;
    if (one.props.title?.startsWith("Edit document name")) return one.props;
    const inside = fieldIn(one.props.children);
    if (inside) return inside;
  }
};

beforeEach(() => void (kept.values = []));

it.each(editors)("renames a %s only when a name was typed", (_, Editor) => {
  const header = {
    ...{ id: "d1", name: "Old", documentType: "t" },
    createdAtUtcIso: "2026-12-20T10:00:00.000Z",
    lastModifiedAtUtcIso: "2026-12-20T10:00:00.000Z",
  };
  const dispatch = vi.fn();
  const draw = () => {
    kept.at = 0;
    const props = { document: { header, state: {} }, dispatch };
    return fieldIn((Editor as (props: unknown) => ReactNode)(props))!;
  };
  const type = (value: string) => draw().onChange?.({ target: { value } });
  const leave = (value: string) => draw().onBlur({ target: { value } });
  expect(draw().value ?? draw().defaultValue).toBe("Old");
  leave("Old");
  expect(dispatch).not.toHaveBeenCalled();

  // Somebody else renames it meanwhile: that name shows, and stays.
  header.name = "New";
  expect(draw().value).toBe("New");
  leave("New");
  expect(dispatch).not.toHaveBeenCalled();

  type(" Mine ");
  leave(" Mine ");
  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(dispatch.mock.calls[0][0]).toMatchObject({
    type: "SET_NAME",
    input: { name: "Mine" },
  });
  expect(draw().value).toBe(" Mine ");
  header.name = "Mine";
  dispatch.mock.calls[0][2]({}, { rejected: [] });
  header.name = "Newer";
  expect(draw().value).toBe("Newer");
});
