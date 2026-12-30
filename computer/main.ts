/** The commands. */
import { createHash, randomBytes } from "node:crypto";
import { hostname } from "node:os";
import { powerChatAddress } from "./address.js";
import { chatGpt, titleOf } from "./chatgpt.js";
import { type ChatGptLogin, chatGptLogin } from "./chatgpt-login.js";
import { chooseAi } from "./choose.js";
import { type Connection, connect } from "./connection.js";
import { lookAt } from "./discovery.js";
import { asText, type Json } from "./json.js";
import { localModel } from "./local.js";
import { askPowerChat, isUnlinked, Refused } from "./server.js";
import {
  beTheOnlyOne,
  isRunning,
  type Link,
  openStore,
  type Store,
  usualFolder,
} from "./store.js";
import { NobodyThere, openTerminal, type Terminal } from "./terminal.js";
import { type Ai, VERSION } from "./types.js";
import { clean, command, say } from "./words.js";

/** After a sentence that says why. */
class End extends Error {}

const SYSTEMS: Record<string, string> = {
  linux: "Linux",
  darwin: "macOS",
  win32: "Windows",
};

type Tools = {
  folder: string;
  store: Store;
  login: ChatGptLogin;
  terminal: Terminal;
  /** What is to be done if the person ends the program just now. */
  atEnd: (last: (() => Promise<unknown>) | null) => void;
  hasQuit: () => boolean;
};

function help(): void {
  say("Lets a bot in Power Chat think with your ChatGPT plan, or with a model");
  say("that runs on this computer.");
  say();
  const row = (rest: string, about: string) =>
    say(`${command(rest).padEnd(52)} ${about}`);
  row("link <address> <code>", "link this computer to a bot");
  row("", "start it again");
  row("status", "show what is linked");
  row("ai", "choose the AI, or sign in again");
  row("unlink", "end the link and the sign-in");
  say();
  say(
    "The address and the code are in Power Chat, in the settings of the bot.",
  );
}

const named = (link: Link) => `"${clean(link.bot)}" in ${clean(link.chat)}`;

function linkOf(store: Store): Link {
  const { link } = store.kept;
  if (link) return link;
  say("This computer isn't linked to Power Chat yet. In Power Chat, open the");
  say("settings of your bot and choose your computer as its AI.");
  throw new End();
}

function alone({ folder }: Tools, lost: () => void = () => undefined): void {
  const release = beTheOnlyOne(folder, lost);
  if (!release) {
    say("It is already running in another window. Close it there first.");
    throw new End();
  }
  process.on("exit", release);
}

async function link(
  tools: Tools,
  typed: string[],
  lost: () => void,
): Promise<void> {
  const { store, terminal, atEnd, hasQuit } = tools;
  const address = powerChatAddress(typed[0] || "");
  const code = (typed[1] || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!address) {
    say("The address has to begin with https://");
    say(`Like this: ${command("link <address> <code>")}`);
    throw new End();
  }
  if (code.length !== 8) {
    say("The code has 8 letters and numbers, like K7QF-29XM.");
    throw new End();
  }
  alone(tools, lost);
  const before = store.kept.link;
  if (before && !before.gone) {
    say(`This computer is linked to ${named(before)}.`);
    if (!(await terminal.yes("End that link and make a new one?", false))) {
      throw new End();
    }
  }
  const secret = randomBytes(32).toString("base64url");
  let claimed: Json;
  try {
    claimed = await askPowerChat(address, "computers/claim", {
      code: `${code.slice(0, 4)}-${code.slice(4)}`,
      secretHash: createHash("sha256").update(secret).digest("hex"),
      name: clean(hostname()) || "Computer",
      system: SYSTEMS[process.platform] || process.platform,
      version: VERSION,
    });
  } catch (error) {
    say(
      error instanceof Refused
        ? clean(error.message, 200) || "That code doesn't work."
        : "Power Chat can't be reached at that address.",
    );
    if (error instanceof Refused) {
      say("A code works once, for 10 minutes. Power Chat gives you a new one.");
    }
    throw new End();
  }
  const fresh: Link = {
    address,
    computerId: asText(claimed.computerId),
    secret,
    chat: asText(claimed.chat),
    bot: asText(claimed.bot),
    owner: asText(claimed.owner),
    allowed: false,
    gone: false,
  };
  // It becomes a part of a header.
  if (!/^[\w-]{1,100}$/.test(fresh.computerId)) {
    say("Power Chat's answer makes no sense. Nothing was linked.");
    throw new End();
  }
  const leave = () =>
    askPowerChat(address, "computers/leave", {}, { link: fresh }).catch(
      () => undefined,
    );
  atEnd(leave);
  say();
  say(`Bot:   ${clean(fresh.bot)}`);
  say(`Chat:  ${clean(fresh.chat)}`);
  say(`Yours: it is run by ${clean(fresh.owner)}`);
  say();
  say(
    "If you say yes, its questions come to this computer, and it answers with",
  );
  say("the AI you choose here. It sees no files and runs no programs.");
  let isMine = false;
  try {
    isMine = await terminal.yes("Is this your bot?", false);
  } finally {
    if (!isMine) {
      await leave();
      atEnd(null);
    }
  }
  if (!isMine) {
    say("Nothing was linked.");
    throw new End();
  }
  try {
    await askPowerChat(address, "computers/join", {}, { link: fresh });
  } catch {
    if (hasQuit()) throw new End();
    say("Power Chat couldn't finish the link. Try again with a new code.");
    // Only its answer may be lost, and then somebody could still allow it.
    await leave();
    throw new End();
  }
  // The new link is being taken back, so the one before has to stay.
  if (hasQuit()) throw new End();
  // Before the old link ends: that can take a while.
  store.kept.link = fresh;
  store.save();
  atEnd(null);
  if (before && !before.gone) {
    await askPowerChat(
      before.address,
      "computers/leave",
      {},
      { link: before },
    ).catch(() => undefined);
  }
  await run(tools, true);
}

function aisIn({ store, login }: Tools): Ai[] {
  const { chatgpt, local } = store.kept;
  return [
    ...(chatgpt.chosen ? [chatGpt(login)] : []),
    ...local.map(localModel),
  ];
}

/** Stays on until the link ends or the person ends it. */
async function run(tools: Tools, choose: boolean): Promise<void> {
  const { store, login, terminal, atEnd } = tools;
  const link = linkOf(store);
  const connection: Connection = connect(link, say);
  atEnd(() => connection.stop());
  const unlinked = connection.ended.then(() => {
    throw new End();
  });
  unlinked.catch(() => undefined);
  const orEnd = <T>(work: Promise<T>) => Promise.race([work, unlinked]);
  try {
    if (!link.allowed) {
      say();
      say(`Press "Allow" in Power Chat. I wait here.`);
      if (!(await orEnd(connection.allowed))) throw new End();
      link.allowed = true;
      store.save();
      say("Allowed.");
      say();
    }
    const hasNone = () => aisIn(tools).length === 0;
    if (choose || hasNone()) {
      await orEnd(chooseAi(store, login, terminal, clean(link.bot)));
    }
    terminal.close();
    const ais = aisIn(tools);
    await orEnd(connection.use(ais));
    const isThere = await orEnd(connection.begins);
    link.gone = false;
    store.save();
    say();
    const ready = ais.map((ai) => ai.offer());
    for (const { title, ready: isReady, problem } of ready) {
      if (!isReady) say(`${title}: ${clean(problem || "", 200)}`);
    }
    if (isThere && ready.some((offer) => offer.ready)) {
      say(`${clean(link.bot)} can think now. Keep this window open.`);
    } else {
      say(`${clean(link.bot)} can't think yet. Keep this window open.`);
    }
    if (ready.length > 1) {
      say("Which of these it uses, you choose in Power Chat.");
    }
    say("Ctrl+C ends it.");
    say();
    await unlinked;
  } catch (error) {
    // The window of a question is of no use without the link.
    terminal.close();
    if ((await stateOf(connection)) !== "UNLINKED") throw error;
    link.gone = true;
    store.save();
    say();
    if (link.allowed) {
      say(`This computer isn't linked to ${named(link)} any more.`);
      if (login.state() !== "NO") {
        say(`To end the sign-in to ChatGPT as well: ${command("unlink")}`);
      }
    } else {
      say(`Nobody pressed "Allow", so nothing was linked. Get a new code.`);
    }
    throw new End();
  }
}

const stateOf = ({ ended }: Connection) =>
  Promise.race([ended, Promise.resolve("RUNNING" as const)]);

async function status({ folder, store, login }: Tools): Promise<void> {
  const link = linkOf(store);
  say(`Linked:  ${named(link)}, run by ${clean(link.owner)}`);
  say(
    link.gone
      ? "Now:     Power Chat doesn't know this computer any more"
      : isRunning(folder)
        ? "Now:     on, in another window"
        : `Now:     off. Start it with: ${command()}`,
  );
  const { chatgpt, local } = store.kept;
  if (chatgpt.chosen) {
    const state = login.state();
    say(
      `AI:      ${titleOf(login.plan())}, ${
        state === "YES"
          ? "signed in"
          : state === "NO"
            ? `not signed in. Sign in with: ${command("ai")}`
            : `but it may not use your plan. Allow it with: ${command("ai")}`
      }`,
    );
  }
  for (const { address, title } of local) {
    const found = await lookAt(address);
    say(
      `AI:      ${clean(title)} at ${address}, ${
        found ? `on, models: ${found.models.length}` : "not running"
      }`,
    );
  }
  if (!chatgpt.chosen && local.length === 0) {
    say(`AI:      none yet. Choose one with: ${command("ai")}`);
  }
}

async function unlink(tools: Tools): Promise<void> {
  const { store, login } = tools;
  const { kept } = store;
  if (!kept.link && login.state() === "NO") linkOf(store);
  alone(tools);
  const { link } = kept;
  if (link) {
    let isTold = true;
    try {
      await askPowerChat(link.address, "computers/leave", {}, { link });
    } catch (error) {
      isTold = isUnlinked(error);
    }
    kept.link = null;
    store.save();
    say(`${named(link)} can't use this computer any more.`);
    if (!isTold) {
      say("Power Chat couldn't be reached. Remove the computer there as well.");
    }
  }
  const wasSignedIn = login.state() !== "NO";
  const isConfirmed = await login.signOut();
  if (wasSignedIn && isConfirmed) say("The sign-in to ChatGPT has ended.");
  kept.local = [];
  store.save();
}

async function main(): Promise<number> {
  const [name = "", ...rest] = process.argv.slice(2);
  let last: (() => Promise<unknown>) | null = null;
  const doLast = () => (last ? last().catch(() => undefined) : null);
  let isEnding = false;
  const hasQuit = () => isEnding;

  /** Ctrl+C, or the window was closed. */
  const quit = () => {
    if (isEnding) process.exit(1);
    isEnding = true;
    // In a closed window nothing can be written, and Power Chat still has to
    // hear of the end.
    process.stdout.on("error", () => undefined);
    process.stdout.write("\n");
    say("Ended.");
    const late = new Promise((resolve) => setTimeout(resolve, 800));
    Promise.race([Promise.resolve(doLast()), late]).then(
      () => process.exit(0),
      () => process.exit(0),
    );
  };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
    process.on(signal, quit);

  const folder = usualFolder();
  const store = openStore(folder);
  const terminal = openTerminal(quit);
  const login = chatGptLogin(store, say);
  const tools: Tools = {
    folder,
    store,
    login,
    terminal,
    atEnd: (next) => {
      last = next;
    },
    hasQuit,
  };
  const lost = () => {
    say("It was started in another window, so it ends here.");
    process.exit(1);
  };

  say();
  try {
    switch (name) {
      case "":
        linkOf(store);
        alone(tools, lost);
        await run(tools, false);
        break;
      case "link":
        await link(tools, rest, lost);
        break;
      case "ai":
        linkOf(store);
        alone(tools, lost);
        await run(tools, true);
        break;
      case "status":
        await status(tools);
        break;
      case "unlink":
        await unlink(tools);
        break;
      case "help":
      case "--help":
      case "-h":
        help();
        break;
      default:
        say(`I don't know "${clean(name)}".`);
        say();
        help();
        return 1;
    }
    return 0;
  } catch (error) {
    // Ctrl+C says and does the rest itself.
    if (hasQuit()) return new Promise<number>(() => undefined);
    if (error instanceof End) return 1;
    await doLast();
    if (error instanceof NobodyThere) {
      say("There was no answer, so nothing more happens.");
      return 1;
    }
    const code = asText((error as { code?: unknown }).code);
    say(`That didn't work${code ? ` (${clean(code)})` : ""}. Try again.`);
    return 1;
  } finally {
    terminal.close();
  }
}

main().then(
  (code) => process.exit(code),
  () => process.exit(1),
);
