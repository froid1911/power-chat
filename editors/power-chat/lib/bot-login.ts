/**
 * Signing in with OpenRouter for a bot. The page leaves for OpenRouter and
 * comes back at the same address, with `?code=…&state=…` in it. Only the
 * server can make a key out of these two, and only for whoever began.
 *
 * Until that is done they stay in the address, as the place a link leads to
 * does: so they outlast a reload, and a sign-in with Renown that Connect is
 * still busy with, or has to ask for. They are gone from it right before the
 * server is asked, as it takes them once.
 */

const KEY = "power-chat:bot-login";
/** Without a word from OpenRouter, this long after someone left for it. */
const CAME_BACK_MS = 60 * 60_000;
const OPENROUTER = "https://openrouter.ai";

export type Answer = { code: string; state: string };

/** What OpenRouter sent along in the address, if anything. */
export function answerIn(search: string): Answer | null {
  const params = new URLSearchParams(search);
  const code = params.get("code");
  const state = params.get("state");
  return code && state ? { code, state } : null;
}

const OURS = ["code", "state", "error", "error_description"];

/** The same address without it. */
export function withoutAnswer(href: string): string {
  const url = new URL(href, "http://here");
  for (const name of OURS) url.searchParams.delete(name);
  return url.pathname + url.search + url.hash;
}

/** Where OpenRouter shall lead back to: here, and to nothing in particular. */
export function returnAddress(href: string): string {
  const url = new URL(href);
  for (const name of [...OURS, "channel", "dm", "message", "user"])
    url.searchParams.delete(name);
  url.hash = "";
  return url.toString();
}

/** The server says where to sign in. Only OpenRouter is a place to go. */
export function checkedAddress(address: string): string {
  if (new URL(address).origin !== OPENROUTER)
    throw new Error("The server named a sign-in page that isn't OpenRouter's.");
  return address;
}

/** What the server calls a sign-in, as its address has it. */
export function stateIn(address: string): string | null {
  const { searchParams } = new URL(address);
  const own = searchParams.get("state");
  if (own) return own;
  const back = searchParams.get("callback_url");
  try {
    return back && new URL(back).searchParams.get("state");
  } catch {
    return null;
  }
}

/**
 * What someone copied by hand: the code alone, or the whole address of the
 * page they ended up on.
 */
export function pastedAnswer(
  pasted: string,
  state: string | null,
): Answer | null {
  const text = pasted.trim();
  if (/^https?:\/\//i.test(text)) {
    try {
      const { searchParams } = new URL(text);
      const code = searchParams.get("code");
      const own = searchParams.get("state") ?? state;
      return code && own ? { code, state: own } : null;
    } catch {
      return null;
    }
  }
  return text && !/\s/.test(text) && state ? { code: text, state } : null;
}

// ── which bot it is for ───────────────────────────────────────────────────

export type Leaving = {
  serverId: string;
  botId: string;
  /** Whether it was being set up, to go on there. */
  settingUp: boolean;
  at: number;
};

/** Back from signing in with OpenRouter, with what it sent along or without. */
export type BotReturn = {
  /** Unknown where the browser forgot it; the server says it then. */
  botId: string | null;
  settingUp: boolean;
  answer: Answer | null;
};

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** Remembers, for this tab, whose AI someone left the page for. */
export function createLeavings(storage: () => Store) {
  const read = (): Leaving | null => {
    try {
      const kept = JSON.parse(storage().getItem(KEY) ?? "null") as Leaving;
      return kept &&
        typeof kept.botId === "string" &&
        typeof kept.serverId === "string" &&
        typeof kept.at === "number"
        ? kept
        : null;
    } catch {
      return null;
    }
  };
  const forget = () => {
    try {
      storage().removeItem(KEY);
    } catch {
      // Then there is nothing to forget.
    }
  };
  return {
    keep(leaving: Leaving): void {
      try {
        storage().setItem(KEY, JSON.stringify(leaving));
      } catch {
        // Coming back, the server still says which bot it was.
      }
    },
    /** Told once, to whoever is back in this chat. */
    take(serverId: string, now = Date.now()): Leaving | null {
      const kept = read();
      if (!kept || kept.serverId !== serverId) return null;
      forget();
      return now - kept.at < CAME_BACK_MS ? kept : null;
    },
  };
}

export const leavings = createLeavings(() => sessionStorage);

/** Codes that were handed over already: each is good for one time. */
const handedOver = new Set<string>();
export function firstTime({ code }: Answer): boolean {
  if (handedOver.has(code)) return false;
  handedOver.add(code);
  return true;
}
