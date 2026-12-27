import { renderToString } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { later } from "./later.js";

const Hello = ({ name }: { name: string }) => <b>{`Hello ${name}`}</b>;

it("holds the place of a part until that is there", async () => {
  const load = vi.fn(() => Promise.resolve(Hello));
  const Later = later(load, ({ name }) => <i>{`${name} comes`}</i>);
  expect(load).not.toHaveBeenCalled();
  expect(renderToString(<Later name="Ann" />)).toBe("<i>Ann comes</i>");
  Later.warm();
  Later.warm();
  await load.mock.results[0].value;
  await Promise.resolve();
  expect(load).toHaveBeenCalledTimes(1);
  // At once from now on, without the place that was held.
  expect(renderToString(<Later name="Ann" />)).toContain("<b>Hello");
});

it("asks again for a part that didn't load", async () => {
  const load = vi
    .fn<() => Promise<typeof Hello>>()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue(Hello);
  const Later = later(load, () => null);
  Later.warm();
  await vi.waitFor(() => {
    Later.warm();
    expect(load).toHaveBeenCalledTimes(2);
  });
  await vi.waitFor(() =>
    expect(renderToString(<Later name="Ann" />)).toContain("<b>Hello"),
  );
});
