/** Being let into a chat, while who is here changes. */
import { expect, it, vi } from "vitest";
import { type ChatApi, ChatApiError } from "./api.js";
import type { Me } from "./identity.js";
import { draw } from "./test-draw.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("./test-draw.js")).hooks,
}));
const { useMembership } = await import("./use-membership.js");

it("asks again for someone who signed in while their guest was being refused", async () => {
  const asked: Array<{ id: string; answer: (error?: Error) => void }> = [];
  const join = (_server: string, { id }: Me) =>
    new Promise<void>((done, fail) => {
      asked.push({ id, answer: (error) => (error ? fail(error) : done()) });
    });
  const settle = () => new Promise((done) => setTimeout(done));
  const props = {
    api: { join } as unknown as ChatApi,
    serverId: "s",
    isMember: false,
    onRefresh: vi.fn(),
    onNameTaken: vi.fn(),
    toast: vi.fn(),
  };
  const person = (id: string, signedIn: boolean): Me => ({
    id,
    name: "Ann",
    color: "#fff",
    signedIn,
  });
  let now!: ReturnType<typeof useMembership>;
  const hook = draw(
    ({ me }: { me: Me }) => {
      now = useMembership({ ...props, me });
      return null;
    },
    { me: person("guest-1", false) },
  );
  hook.change({ me: person("0x1", true) });
  expect(asked.map(({ id }) => id)).toEqual(["guest-1"]);
  asked[0].answer(new ChatApiError("No guests.", "MEMBERS_ONLY"));
  await settle();
  expect(asked.map(({ id }) => id)).toEqual(["guest-1", "0x1"]);
  asked[1].answer();
  await settle();
  expect(now.refused).toBeNull();
  // And then it rests.
  expect(asked).toHaveLength(2);
  hook.end();
});
