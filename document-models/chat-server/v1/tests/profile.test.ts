import { describe, expect, it } from "vitest";
import { ChatServerV1 } from "../../index.js";

const { actions, reducer, utils } = ChatServerV1;

describe("Chat Server v1 profile", () => {
  it("sets the name, description and icon, trimming text", () => {
    const document = reducer(
      utils.createDocument(),
      actions.setServerProfile({
        name: "  Powerhouse HQ ",
        description: " Where the reactor hums ",
        iconColor: "#7c5cff",
        iconEmoji: " ⚡ ",
      }),
    );
    const state = document.state.global;
    expect(state.name).toBe("Powerhouse HQ");
    expect(state.description).toBe("Where the reactor hums");
    expect(state.iconColor).toBe("#7c5cff");
    expect(state.iconEmoji).toBe("⚡");
  });

  it("leaves fields the input omits and clears blank text", () => {
    let document = reducer(
      utils.createDocument(),
      actions.setServerProfile({
        name: "HQ",
        description: "x",
        iconEmoji: "🚀",
      }),
    );
    document = reducer(
      document,
      actions.setServerProfile({ description: "  ", iconEmoji: " " }),
    );
    const state = document.state.global;
    expect(state.name).toBe("HQ");
    expect(state.description).toBeNull();
    expect(state.iconEmoji).toBeNull();
    expect(state.iconColor).toBeNull();
  });

  it("refuses a blank or overlong name", () => {
    let document = reducer(
      utils.createDocument(),
      actions.setServerProfile({ name: "   " }),
    );
    expect(document.operations.global.at(-1)?.error).toBe(
      "A server name has 1 to 100 characters.",
    );
    document = reducer(
      document,
      actions.setServerProfile({ name: "x".repeat(101) }),
    );
    expect(document.operations.global.at(-1)?.error).toBe(
      "A server name has 1 to 100 characters.",
    );
    expect(document.state.global.name).toBe("");
  });
});
