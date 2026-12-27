/** How many queries each route takes: this server is shared with others. */
import { expect, it } from "vitest";
import { Counted, withKey } from "./stand-in.js";

it("is as many as written here", async () => {
  const world = await withKey();
  const power = new Counted();
  await world.restart(power);
  // The first call notes that the key is used, and opens the tables.
  await world.call(["GET", "me"]);
  // And the first look finds that no events wait.
  await world.current.api.outgoing.sendDue();
  await world.settled();
  const asked: Record<string, string> = {};
  const count = async <T>(name: string, task: () => Promise<T>): Promise<T> => {
    power.asked = [];
    const result = await task();
    asked[name] = power.asked.join(" ");
    await world.settled();
    return result;
  };
  await count("me", () => world.call(["GET", "me"]));
  await count("take nothing", () => world.take());
  const order = await world.order();
  const lent = await count("take one", () => world.take());
  await count("ack", () => world.ack(lent));
  await count("ack again", () => world.ack(lent));
  const key = (name: string) => ({ "idempotency-key": name });
  const own = await count("write", () => world.say({ text: "1" }));
  await count("write with a key", () => world.say({ text: "1" }, key("1")));
  await count("the same again", () => world.say({ text: "1" }, key("1")));
  await count("answer", () => world.say({ text: "1", replyToId: order.id }));
  const id = own.body.id as string;
  await count("edit", () =>
    world.call(["PATCH", `messages/${id}`], { text: "2" }),
  );
  expect(asked).toMatchInlineSnapshot(`
    {
      "ack": "Select Update Update",
      "ack again": "Select Update Select",
      "answer": "Select Select Select Select Select Select Insert Update Insert Update Delete",
      "edit": "Select Select Select",
      "me": "Select",
      "take nothing": "Select Select",
      "take one": "Select Select Update",
      "the same again": "Select Select",
      "write": "Select Select Select Insert Update Delete",
      "write with a key": "Select Select Select Insert Update Update",
    }
  `);
});
