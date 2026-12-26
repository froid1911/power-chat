/** What is kept on this computer: one file that only its owner can read. */
import {
  chmodSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { modelAddress, powerChatAddress } from "./address.js";
import { asList, asObject, asText, type Json, parsed } from "./json.js";

export type Link = {
  address: string;
  computerId: string;
  /** Power Chat has only a SHA-256 of it. */
  secret: string;
  chat: string;
  bot: string;
  owner: string;
  /** Somebody pressed "Allow" in Power Chat. */
  allowed: boolean;
  /** Power Chat doesn't know this computer any more. */
  gone: boolean;
};

export type Tokens = {
  access: string;
  /** Each renewal gives another one, and this one ends. */
  refresh: string;
  scopes: string[];
  endsAt: number;
  /** OpenAI doesn't renew it before that. */
  notBefore: number;
};

/** How ChatGPT knows this program for one account. Not a secret. */
export type Registration = { clientId: string; subject: string; plan: string };

export type ChatGptKept = {
  /** The owner chose it as an AI for bots. */
  chosen: boolean;
  /** Names this computer to ChatGPT. Made once, tells nothing. */
  hostId: string;
  registrations: Registration[];
  active: string;
  tokens: Tokens | null;
};

export type LocalKept = { address: string; title: string };

export type Kept = {
  link: Link | null;
  chatgpt: ChatGptKept;
  local: LocalKept[];
};

export type Store = {
  readonly kept: Kept;
  save(): void;
};

/** Where each system wants such files. */
export function usualFolder(
  system: string = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): string {
  if (system === "win32") {
    return join(env.APPDATA || join(home, "AppData", "Roaming"), "Power Chat");
  }
  if (system === "darwin") {
    return join(home, "Library", "Application Support", "Power Chat");
  }
  return join(env.XDG_CONFIG_HOME || join(home, ".config"), "power-chat");
}

const FILE = "computer.json";

export function openStore(folder: string): Store {
  const path = join(folder, FILE);
  const kept = keptIn(contentOf(path));
  return {
    kept,
    save() {
      makeFolder(folder);
      // Written beside it and then moved: a crash never leaves half a file,
      // and with it a sign-in that can't be renewed.
      const beside = `${path}.new`;
      remove(beside);
      writeFileSync(beside, `${JSON.stringify(kept, null, 2)}\n`, {
        mode: 0o600,
        flag: "wx",
      });
      move(beside, path);
    },
  };
}

function makeFolder(folder: string): void {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  // It may have been there before, open to others.
  chmodSync(folder, 0o700);
}

function contentOf(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

function remove(path: string): void {
  try {
    unlinkSync(path);
  } catch {
    // It wasn't there.
  }
}

/** Windows holds on to a fresh file for a moment. */
function move(from: string, to: string): void {
  for (let tries = 1; ; tries += 1) {
    try {
      renameSync(from, to);
      return;
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (tries > 7 || !/^(EPERM|EACCES|EBUSY)$/.test(code || "")) throw error;
      const nothing = new Int32Array(new SharedArrayBuffer(4));
      Atomics.wait(nothing, 0, 0, 100 * tries);
    }
  }
}

function keptIn(text: string): Kept {
  const whole = asObject(parsed(text)) || {};
  const chatgpt = asObject(whole.chatgpt) || {};
  const registrations = asList(chatgpt.registrations).flatMap((one) => {
    const entry = asObject(one) || {};
    const clientId = asText(entry.clientId);
    const subject = asText(entry.subject);
    return clientId && subject
      ? [{ clientId, subject, plan: asText(entry.plan) }]
      : [];
  });
  return {
    link: linkIn(asObject(whole.link)),
    chatgpt: {
      chosen: chatgpt.chosen === true,
      hostId: asText(chatgpt.hostId),
      registrations,
      active: asText(chatgpt.active),
      tokens: tokensIn(asObject(chatgpt.tokens)),
    },
    local: asList(whole.local).flatMap((one) => {
      const entry = asObject(one) || {};
      const address = modelAddress(asText(entry.address));
      return address ? [{ address, title: asText(entry.title) }] : [];
    }),
  };
}

function linkIn(link: Json | null): Link | null {
  if (!link) return null;
  const address = powerChatAddress(asText(link.address));
  const computerId = asText(link.computerId);
  const secret = asText(link.secret);
  if (!address || !computerId || !secret) return null;
  return {
    address,
    computerId,
    secret,
    chat: asText(link.chat),
    bot: asText(link.bot),
    owner: asText(link.owner),
    allowed: link.allowed === true,
    gone: link.gone === true,
  };
}

function tokensIn(tokens: Json | null): Tokens | null {
  if (!tokens) return null;
  const access = asText(tokens.access);
  const refresh = asText(tokens.refresh);
  if (!access || !refresh) return null;
  return {
    access,
    refresh,
    scopes: asList(tokens.scopes).map(asText),
    endsAt: Number(tokens.endsAt) || 0,
    notBefore: Number(tokens.notBefore) || 0,
  };
}

const RUNNING = "running";
const BEAT_MS = 5_000;
/** Without a beat for so long, the copy that made the file is gone. */
const DEAD_MS = 30_000;

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** Whether another copy of this program works with the same folder. */
export function isRunning(folder: string): boolean {
  const path = join(folder, RUNNING);
  try {
    const pid = Number(readFileSync(path, "utf8").split(" ")[0]);
    return (
      pid > 0 &&
      pid !== process.pid &&
      Date.now() - statSync(path).mtimeMs < DEAD_MS &&
      alive(pid)
    );
  } catch {
    return false;
  }
}

/**
 * Only one copy at a time: two would renew the same sign-in, and ChatGPT
 * ends one that is renewed twice. Null if there is another one. `lost` is
 * called if one took over, which can happen after a long sleep.
 */
export function beTheOnlyOne(
  folder: string,
  lost: () => void,
): (() => void) | null {
  if (isRunning(folder)) return null;
  makeFolder(folder);
  const path = join(folder, RUNNING);
  const mine = `${process.pid} ${randomBytes(8).toString("hex")}`;
  remove(path);
  try {
    writeFileSync(path, mine, { mode: 0o600, flag: "wx" });
  } catch {
    return null;
  }
  const beat = setInterval(() => {
    if (contentOf(path) !== mine) {
      clearInterval(beat);
      lost();
      return;
    }
    const now = new Date();
    try {
      utimesSync(path, now, now);
    } catch {
      // The next beat finds out why.
    }
  }, BEAT_MS);
  beat.unref();
  return () => {
    clearInterval(beat);
    if (contentOf(path) === mine) remove(path);
  };
}
