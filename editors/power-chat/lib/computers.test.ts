import { describe, expect, it } from "vitest";
import type { Bot, BotComputer, BotProvider } from "./api.js";
import { computerTrouble, doingOf, goesTo } from "./bots.js";
import {
  computerName,
  endOf,
  isPhone,
  leftOf,
  linkLine,
  offersFor,
  otherBots,
  shellOf,
} from "./computers.js";

const base = "https://sb.example/api/@froid1911/power-chat";

describe("the line for the terminal", () => {
  it("fits the system of the computer", () => {
    expect(linkLine("UNIX", base, "K7QF-29XM")).toBe(
      `curl -fsSL '${base}/computer' -o power-chat-computer.mjs && node power-chat-computer.mjs link '${base}' K7QF-29XM`,
    );
    expect(linkLine("WINDOWS", base, "K7QF-29XM")).toBe(
      `curl.exe -fsSL '${base}/computer' -o power-chat-computer.mjs; node power-chat-computer.mjs link '${base}' K7QF-29XM`,
    );
  });
  it("holds nothing but a code and an address", () => {
    expect(() => linkLine("UNIX", base, "K7QF; rm x")).toThrow();
    expect(() => linkLine("UNIX", `${base}' x`, "K7QF-29XM")).toThrow();
  });
  it("is guessed from the browser", () => {
    expect(shellOf("Mozilla/5.0 (Windows NT 10.0; Win64)")).toBe("WINDOWS");
    expect(shellOf("Mozilla/5.0 (X11; Linux x86_64)")).toBe("UNIX");
    expect(shellOf("Mozilla/5.0 (Macintosh; Intel Mac OS X)")).toBe("UNIX");
    expect(isPhone("Mozilla/5.0 (Linux; Android 15) Mobile")).toBe(true);
    expect(isPhone("Mozilla/5.0 (X11; Linux x86_64)")).toBe(false);
  });
});

it("counts a code down, whatever this device's clock says", () => {
  const now = Date.parse("2026-12-26T12:00:00Z");
  const end = endOf("2026-12-26T12:09:30Z", now);
  expect(leftOf(end, now)).toBe("10 more minutes");
  expect(leftOf(end, now + 9 * 60_000)).toBe("1 more minute");
  expect(leftOf(end, now + 10 * 60_000)).toBe("");
  // An hour behind or ahead.
  expect(leftOf(endOf("2026-12-26T13:10:00Z", now), now)).toBe(
    "10 more minutes",
  );
  expect(leftOf(endOf("2026-12-26T11:10:00Z", now), now)).toBe(
    "10 more minutes",
  );
});

it("names a computer, what it lends, and who else needs it", () => {
  expect(computerName({ name: "laptop", system: "darwin" })).toBe(
    "laptop, Mac",
  );
  expect(computerName({ name: "laptop", system: "Linux" })).toBe(
    "laptop, Linux",
  );
  expect(computerName({ name: "laptop", system: "" })).toBe("laptop");
  const offer = { title: "", ready: true, problem: null, models: 1 };
  const offers = [
    { ...offer, id: "chatgpt", kind: "CHATGPT" as const },
    { ...offer, id: "local:1", kind: "LOCAL" as const },
  ];
  expect(offersFor({ offers }, "LOCAL").map(({ id }) => id)).toEqual([
    "local:1",
    "chatgpt",
  ]);
  expect(otherBots({ bots: ["Ada", "Max"] }, "Ada")).toEqual(["Max"]);
});

describe("a bot behind a computer", () => {
  const computer: BotComputer = {
    id: "c1",
    name: "laptop",
    ownerName: "Tom",
    isOn: true,
    isMine: true,
    offerId: "chatgpt",
    title: "ChatGPT Plus",
    ready: true,
    problem: null,
  };
  const bot = (
    more: Partial<BotComputer>,
    standing: string = "ON",
    provider: BotProvider = "CHATGPT",
  ) =>
    ({
      ownerName: "Tom",
      standing,
      ai: { provider, computer: { ...computer, ...more } },
    }) as unknown as Bot;
  it("says why it can't answer, with the computer's name", () => {
    expect(doingOf(bot({})).text).toBe("Working");
    expect(doingOf(bot({ isOn: false })).text).toBe("Waits: laptop is off");
    expect(doingOf(bot({}, "COMPUTER_OFF")).text).toBe("Waits: laptop is off");
    expect(doingOf(bot({ ready: false })).text).toContain("isn't ready");
    expect(doingOf(bot({}, "NO_CREDIT")).text).toContain("is used up");
    // Not told to others.
    expect(computerTrouble(bot({ isMine: false, ready: null }))).toBeNull();
  });
  it("says first what holds whatever the computer does", () => {
    expect(doingOf(bot({ isOn: false }, "PAUSED")).text).toBe("Paused");
    expect(computerTrouble({ standing: "ON", ai: null })).toBeNull();
  });
  it("bears a reason that a newer server has", () => {
    expect(doingOf(bot({}, "ASLEEP")).text).toBe("It can't answer now");
  });
  it("says who gets to read what it reads", () => {
    expect(goesTo(bot({}), undefined)).toBe(
      "OpenAI, through the ChatGPT plan of Tom",
    );
    expect(goesTo(bot({}, "ON", "LOCAL"), undefined)).toBe(
      "a model on the computer of Tom",
    );
  });
});
