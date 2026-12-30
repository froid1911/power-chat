import { describe, expect, it } from "vitest";
import { ChatServerV1, ChatServerV2 } from "../../index.js";
import { v2 as upgradeToV2 } from "../../upgrades/v2.js";
import { nameKey } from "../names.js";

const { actions, reducer, utils } = ChatServerV2;

type Doc = ReturnType<typeof utils.createDocument>;
type Action = Parameters<typeof reducer>[1];

const JOINED = "2026-12-22T10:00:00.000Z";

function apply(document: Doc, ...list: Action[]): Doc {
  return list.reduce((doc, action) => reducer(doc, action), document);
}
const lastError = (document: Doc) => document.operations.global.at(-1)?.error;
const names = (document: Doc) =>
  document.state.global.members.map((m) => m.name);

function withFrank(): Doc {
  return apply(
    utils.createDocument(),
    actions.addMember({ id: "0xfrank", name: "Frank", joinedAt: JOINED }),
  );
}

describe("member names compare as @mentions do", () => {
  it("ignores case, spaces, punctuation and width", () => {
    expect(nameKey("Frank P.")).toBe(nameKey("frank_p"));
    expect(nameKey("FRANK-P")).toBe(nameKey(" Frank P "));
    expect(nameKey("Ｆｒａｎｋ")).toBe(nameKey("frank"));
  });

  it("reads look-alike Cyrillic and Greek letters as the Latin ones", () => {
    expect(nameKey("Frаnk")).toBe(nameKey("Frank")); // Cyrillic а
    expect(nameKey("Νοvа")).toBe(nameKey("Nova")); // Greek Ν, ο, Cyrillic а
  });

  it("keeps names apart that only share a beginning", () => {
    expect(nameKey("Fran")).not.toBe(nameKey("Frank"));
  });

  it("keeps a name of only symbols, such as emoji, distinct from others", () => {
    expect(nameKey("🔥")).not.toBe(nameKey("🚀"));
    expect(nameKey("🔥")).not.toBe("");
  });
});

describe("Chat Server v2 member names", () => {
  it("refuses a new member who takes a member's name", () => {
    const document = apply(
      withFrank(),
      actions.addMember({ id: "0xmallory", name: "frank", joinedAt: JOINED }),
    );
    expect(lastError(document)).toBe("The name “frank” is taken.");
    expect(names(document)).toStrictEqual(["Frank"]);
  });

  it("refuses a rename to a name another member holds, look-alikes included", () => {
    let document = apply(
      withFrank(),
      actions.addMember({ id: "0xmallory", name: "Mallory", joinedAt: JOINED }),
      actions.updateMember({ id: "0xmallory", name: "Frаnk" }),
    );
    expect(lastError(document)).toBe("The name “Frаnk” is taken.");
    expect(names(document)).toStrictEqual(["Frank", "Mallory"]);
    document = apply(
      document,
      actions.updateMember({ id: "0xmallory", name: "F r a n k" }),
    );
    expect(lastError(document)).toBe("The name “F r a n k” is taken.");
  });

  it("still takes the names that older documents hold", () => {
    const document = apply(
      utils.createDocument(),
      actions.addMember({ id: "a", name: "Мария", joinedAt: JOINED }),
      actions.addMember({ id: "b", name: "мария", joinedAt: JOINED }),
    );
    expect(lastError(document)).toBeUndefined();
    expect(names(document)).toStrictEqual(["Мария", "мария"]);
  });

  it("lets a member keep or restyle their own name", () => {
    const document = apply(
      withFrank(),
      actions.updateMember({ id: "0xfrank", name: "FRANK" }),
    );
    expect(lastError(document)).toBeUndefined();
    expect(names(document)).toStrictEqual(["FRANK"]);
  });

  it("frees a name when its member leaves or renames", () => {
    const document = apply(
      withFrank(),
      actions.updateMember({ id: "0xfrank", name: "Frankie" }),
      actions.addMember({ id: "0xother", name: "Frank", joinedAt: JOINED }),
    );
    expect(lastError(document)).toBeUndefined();
    expect(names(document)).toStrictEqual(["Frankie", "Frank"]);
  });

  it("reserves the names @mentions use for everyone", () => {
    let document = apply(
      utils.createDocument(),
      actions.addMember({ id: "a", name: "Everyone", joinedAt: JOINED }),
    );
    expect(lastError(document)).toBe("The name “Everyone” is reserved.");
    document = apply(
      document,
      actions.addMember({ id: "a", name: "here", joinedAt: JOINED }),
    );
    expect(lastError(document)).toBe("The name “here” is reserved.");
  });
});

describe("upgrading a Chat Server from v1", () => {
  it("keeps the members, names two already share included", () => {
    const v1 = ChatServerV1;
    let old = v1.utils.createDocument();
    old = v1.reducer(
      old,
      v1.actions.addMember({ id: "a", name: "Sam", joinedAt: JOINED }),
    );
    old = v1.reducer(
      old,
      v1.actions.addMember({ id: "b", name: "sam", joinedAt: JOINED }),
    );
    expect(old.operations.global.at(-1)?.error).toBeUndefined();

    const document = upgradeToV2.upgradeReducer(
      old as never,
      { type: "UPGRADE_DOCUMENT" } as never,
    ) as Doc;
    expect(upgradeToV2.toVersion).toBe(2);
    expect(names(document)).toStrictEqual(["Sam", "sam"]);
  });
});
