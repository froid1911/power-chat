import { hashActionV2 } from "document-model";
import { expect, it, vi } from "vitest";
import { signChange } from "./signing.js";

const address = "0x" + "a".repeat(40);
const other = "0x" + "b".repeat(40);
const user = { address, networkId: "eip155", chainId: 1 };
const browser = () => ({
  user: { ...user, address: address.toUpperCase() },
  did: "did:key:here",
  signer: { sign: vi.fn(async () => new Uint8Array(64)) },
});
const lines = ["A title", "Body", "A brief"].map((after) => ({
  label: "Text",
  before: "Before",
  after,
}));
const common = { by: { id: address }, at: "123" };
const action = {
  id: "a",
  type: "EDIT_CONTENT",
  timestampUtcMs: common.at,
  scope: "global",
  input: {
    ...common,
    title: "A title",
    excerpt: "Body",
    body: "Body",
    aiAssisted: true,
  },
};
const batch = [{ documentId: "post", actions: [action] }];

it("signs each whole action on main in the name of the person here", async () => {
  const here = browser();
  const documents = await signChange(here, address, lines, async () => [
    ...batch,
    {
      documentId: "another",
      actions: [
        {
          ...action,
          id: "b",
          type: "EDIT_BRIEF",
          input: { ...common, brief: "A brief" },
        },
        {
          ...action,
          id: "c",
          type: "ADD_COMMENT",
          input: { ...common, id: "comment", text: "Body" },
        },
      ],
    },
  ]);
  expect(here.signer.sign).toHaveBeenCalledTimes(3);
  const signer = { user, app: { name: "", key: here.did } };
  for (const { documentId, actions } of documents) {
    for (const one of actions) {
      const signed = one.context?.signer;
      expect(signed).toMatchObject(signer);
      expect(signed?.signatures[0][2]).toBe(
        await hashActionV2(one, { documentId, branch: "main" }, signer),
      );
    }
  }
  expect(action).not.toHaveProperty("context");
});

it("checks even the last action before signing the first", async () => {
  const here = browser();
  for (const wrong of [
    { type: "PUBLISH" },
    { context: {} },
    { scope: "local" },
    { extra: true },
    ...[
      { extra: "Body" },
      { title: "Before" },
      { body: "Bod" },
      { body: "Body\u202E" },
      { aiAssisted: false },
      { at: "456" },
      { by: { id: other } },
      { by: { id: address, name: "Me" } },
    ].map((fields) => ({ input: { ...action.input, ...fields } })),
    { input: { ...common, aiAssisted: true } },
    { type: "EDIT_BRIEF", input: { ...common, text: "Body" } },
    { type: "ADD_COMMENT", input: { ...common, text: "Body" } },
  ]) {
    await expect(
      signChange(here, address, lines, async () => [
        ...batch,
        { documentId: "another", actions: [{ ...action, ...wrong }] },
      ]),
    ).rejects.toThrow("This isn't what the card shows, so nothing was signed.");
  }
  expect(here.signer.sign).not.toHaveBeenCalled();
});

it("checks who is here before asking and on both sides of each signature", async () => {
  const here = browser();
  const prepare = vi.fn(async () => batch);
  await expect(signChange(undefined, address, lines, prepare)).rejects.toThrow(
    /Renown/,
  );
  await expect(signChange(here, other, lines, prepare)).rejects.toThrow(
    /Renown/,
  );
  expect(prepare).not.toHaveBeenCalled();
  await expect(
    signChange(here, address, lines, async () => {
      here.user.address = other;
      return batch;
    }),
  ).rejects.toThrow(/Renown/);
  expect(here.signer.sign).not.toHaveBeenCalled();
  here.user.address = address;
  here.signer.sign.mockImplementationOnce(async () => {
    here.user.address = other;
    return new Uint8Array(64);
  });
  await expect(signChange(here, address, lines, prepare)).rejects.toThrow(
    /Renown/,
  );
  expect(here.signer.sign).toHaveBeenCalledOnce();
});
