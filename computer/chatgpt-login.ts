/**
 * "Continue with ChatGPT", for a program on somebody's own computer. The
 * sign-in stays here: Power Chat never sees it. Taken over from
 * knowledge-vault-app (sidecar/src/chatgpt/session.ts), same owner, same
 * licence. OpenAI's rules, read again on 26 December 2026:
 * developers.openai.com/siwc/token-sharing-open-source/sign-in
 */
import { createHash, randomBytes } from "node:crypto";
import { openBrowser, wayBack } from "./browser.js";
import { failureOf, instant, refusalIn, USAGE_PAGE } from "./chatgpt-errors.js";
import { checkIdToken, WrongIdToken } from "./id-token.js";
import {
  asCount,
  asList,
  asObject,
  asText,
  type Json,
  parsed,
  readText,
} from "./json.js";
import type { Registration, Store, Tokens } from "./store.js";
import { Failure, type Model, MOST_MODELS } from "./types.js";
import { clean, command, type Say } from "./words.js";

const ISSUER = "https://auth.openai.com";
const SIGN_IN = `${ISSUER}/api/accounts/authorize`;
const TOKEN = `${ISSUER}/api/accounts/oauth/token`;
const REVOKE = `${ISSUER}/api/accounts/oauth/revoke`;
const KEYS = `${ISSUER}/.well-known/jwks.json`;
export const API = "https://api.openai.com/v1";

/** The right to use the person's plan. They can say no to it. */
const PLAN_SCOPE = "chatgpt.tokens.use.direct";
const SCOPES = `openid profile email offline_access resource.invoke ${PLAN_SCOPE}`;
/** Stands for "not known yet" at the first sign-in. */
const NEW_CLIENT = "dynamic_agent_client";
const APP_NAME = "Power Chat";

/** An hour is what they last. A long answer shouldn't start on a short rest. */
const RENEW_BEFORE_MS = 5 * 60_000;
const STILL_GOOD_MS = 30_000;

/** OpenAI's names for a sign-in that can't be renewed any more. */
const ENDED =
  /^(invalid_grant|invalid_refresh_token|token_expired|refresh_token_(expired|invalidated|reused))$/;

/** Why a sign-in didn't work, for the terminal and the browser. */
export class SignInFailed extends Error {}

const random = () => randomBytes(32).toString("base64url");
const pause = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

type Reply = { status: number; body: Json; text: string };

async function post(
  url: string,
  fields: Record<string, string>,
): Promise<Reply> {
  const response = await fetch(url, {
    method: "POST",
    headers: { accept: "application/json" },
    body: new URLSearchParams(fields),
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });
  const text = await readText(response, 1024 * 1024);
  return { status: response.status, body: asObject(parsed(text)) || {}, text };
}

/** `{ error: "name" }` or `{ error: { code: "name" } }`. */
const nameOfError = (body: Json): string => {
  const error = asObject(body.error);
  const name = error ? asText(error.code) : asText(body.error);
  return /^\w{1,60}$/.test(name) ? name : "";
};

function tokensIn(body: Json, before: Tokens | null): Tokens | null {
  const access = asText(body.access_token);
  const refresh = asText(body.refresh_token) || (before ? before.refresh : "");
  if (!access || !refresh) return null;
  return {
    access,
    refresh,
    scopes:
      typeof body.scope === "string"
        ? body.scope.split(/\s+/).filter(Boolean)
        : before
          ? before.scopes
          : [],
    endsAt: Date.now() + (asCount(body.expires_in) || 3600) * 1000,
    notBefore: instant(body.earliest_refresh_at) || 0,
  };
}

/** Ends a sign-in at OpenAI. False if OpenAI didn't confirm it. */
async function revoke(clientId: string, refresh: string): Promise<boolean> {
  for (let tries = 0; tries < 3; tries += 1) {
    if (tries > 0) await pause(1_000 * tries);
    try {
      const { status } = await post(REVOKE, {
        token: refresh,
        token_type_hint: "refresh_token",
        client_id: clientId,
      });
      if (status === 200) return true;
      if (status < 500) return false;
    } catch {
      // No connection: once more.
    }
  }
  return false;
}

export type ChatGptLogin = {
  /** YES, NO, or that the person didn't allow the use of their plan. */
  state(): "YES" | "NO" | "NO_PLAN";
  plan(): string;
  /** Somebody signed in here before. */
  hasAccount(): boolean;
  /** `another`: a ChatGPT account that wasn't used here before. */
  signIn(options: { another: boolean }): Promise<void>;
  signOut(): Promise<boolean>;
  accessToken(): Promise<string>;
  /** ChatGPT refused `refused`: another one, if there is one. */
  renewed(refused: string): Promise<string>;
  models(): Promise<Model[]>;
};

export function chatGptLogin(
  store: Store,
  say: Say,
  open: (url: string) => void = openBrowser,
): ChatGptLogin {
  const { chatgpt } = store.kept;
  let renewing: Promise<string> | null = null;

  const account = (): Registration | null =>
    chatgpt.registrations.find((one) => one.clientId === chatgpt.active) ||
    null;

  const state = () => {
    if (!chatgpt.tokens) return "NO";
    return chatgpt.tokens.scopes.includes(PLAN_SCOPE) ? "YES" : "NO_PLAN";
  };

  const notSignedIn = () =>
    new Failure(
      "NOT_SIGNED_IN",
      `The sign-in to ChatGPT has ended. Sign in again on the computer: ${command("ai")}`,
    );

  async function signIn({ another }: { another: boolean }): Promise<void> {
    if (!chatgpt.hostId) {
      chatgpt.hostId = `urn:uuid:${globalThis.crypto.randomUUID()}`;
      store.save();
    }
    const known = another ? null : account();
    const ticket = random();
    const nonce = random();
    const verifier = random();
    const back = await wayBack(ticket);
    try {
      const fields: Record<string, string> = {
        response_type: "code",
        client_id: known ? known.clientId : NEW_CLIENT,
        ...(known ? {} : { agent_name_hint: APP_NAME }),
        ext_agent_host_id: chatgpt.hostId,
        redirect_uri: back.address,
        scope: SCOPES,
        resource: API,
        state: ticket,
        nonce,
        code_challenge_method: "S256",
        code_challenge: createHash("sha256")
          .update(verifier)
          .digest("base64url"),
        // They said no to the use of their plan before: ask them again.
        ...(known && state() === "NO_PLAN" ? { prompt: "consent" } : {}),
      };
      // No `login_hint` and no `id_token_hint`: the address is printed, and
      // they are the e-mail address and a token.
      const url = `${SIGN_IN}?${Object.entries(fields)
        .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
        .join("&")}`;
      say("Continue with ChatGPT in the browser on this computer.");
      say("If it doesn't open by itself, open this address there:");
      say();
      process.stdout.write(`${url}\n`);
      say();
      open(url);
      const query = await back.answer;
      if (!query) {
        throw new SignInFailed("The sign-in took more than ten minutes.");
      }
      try {
        await finish(query, { known, verifier, nonce, address: back.address });
        await back.show({
          ok: true,
          title:
            state() === "YES"
              ? "You're using your ChatGPT plan"
              : "Signed in, but without your plan",
          text: "You can close this window and go back to the terminal.",
        });
      } catch (error) {
        const text =
          error instanceof SignInFailed
            ? error.message
            : "ChatGPT can't be reached.";
        await back.show({ ok: false, title: "That didn't work", text });
        throw new SignInFailed(text);
      }
    } finally {
      back.close();
    }
  }

  async function finish(
    query: URLSearchParams,
    begun: {
      known: Registration | null;
      verifier: string;
      nonce: string;
      address: string;
    },
  ): Promise<void> {
    const { known } = begun;
    const from = query.get("iss");
    if (from && from !== ISSUER) {
      throw new SignInFailed("That answer wasn't from ChatGPT.");
    }
    const error = query.get("error");
    if (error === "access_denied") {
      throw new SignInFailed("You didn't allow it, so nothing was changed.");
    }
    if (error) {
      throw new SignInFailed(
        `ChatGPT broke the sign-in off (${clean(error, 40)}).`,
      );
    }
    const code = query.get("code");
    const given = query.get("client_id") || "";
    const clientId = known ? known.clientId : given;
    if (!code || !clientId || clientId === NEW_CLIENT) {
      throw new SignInFailed("ChatGPT didn't finish the sign-in. Try again.");
    }
    if (given && given !== clientId) {
      throw new SignInFailed("ChatGPT answered for another sign-in.");
    }
    const reply = await post(TOKEN, {
      grant_type: "authorization_code",
      client_id: clientId,
      code,
      code_verifier: begun.verifier,
      redirect_uri: begun.address,
      resource: API,
    });
    const tokens = reply.status === 200 ? tokensIn(reply.body, null) : null;
    if (!tokens) {
      const name = nameOfError(reply.body);
      throw new SignInFailed(
        `ChatGPT didn't finish the sign-in${name ? ` (${name})` : ""}. Try again.`,
      );
    }
    if (tokens.scopes.length === 0) {
      tokens.scopes = (query.get("scope") || "").split(/\s+/).filter(Boolean);
    }
    let who: { subject: string; plan: string };
    try {
      const keys = await fetch(KEYS, {
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
      });
      who = checkIdToken(
        asText(reply.body.id_token),
        { issuer: ISSUER, clientId, nonce: begun.nonce },
        parsed(await readText(keys, 1024 * 1024)),
      );
      if (known && known.subject !== who.subject) {
        throw new SignInFailed(
          "That was another ChatGPT account than last time. To change to it, say so before you sign in.",
        );
      }
    } catch (problem) {
      // What came isn't used, so it shouldn't work either.
      await revoke(clientId, tokens.refresh);
      if (problem instanceof WrongIdToken) {
        throw new SignInFailed(
          `ChatGPT's proof of who you are isn't right: ${problem.message}`,
        );
      }
      throw problem;
    }
    const before = { ...chatgpt };
    chatgpt.registrations = [
      ...chatgpt.registrations.filter((one) => one.clientId !== clientId),
      { clientId, subject: who.subject, plan: who.plan },
    ];
    chatgpt.active = clientId;
    chatgpt.tokens = tokens;
    try {
      store.save();
    } catch {
      Object.assign(chatgpt, before);
      await revoke(clientId, tokens.refresh);
      throw new SignInFailed(
        "The sign-in couldn't be saved on this computer, so nothing was changed.",
      );
    }
    if (before.tokens) await revoke(before.active, before.tokens.refresh);
  }

  async function renew(): Promise<string> {
    const { tokens, active } = chatgpt;
    if (!tokens) throw notSignedIn();
    let reply: Reply;
    try {
      reply = await post(TOKEN, {
        grant_type: "refresh_token",
        client_id: active,
        refresh_token: tokens.refresh,
        resource: API,
      });
    } catch {
      throw new Failure("UNREACHABLE", "ChatGPT can't be reached right now.");
    }
    const next = reply.status === 200 ? tokensIn(reply.body, tokens) : null;
    if (next) {
      chatgpt.tokens = next;
      // Before it is used: the old one is worth nothing now.
      store.save();
      return next.access;
    }
    const name = nameOfError(reply.body);
    if (reply.status < 500 && (ENDED.test(name) || name === "invalid_client")) {
      chatgpt.tokens = null;
      if (name === "invalid_client") {
        chatgpt.registrations = chatgpt.registrations.filter(
          (one) => one.clientId !== active,
        );
        chatgpt.active = "";
      }
      store.save();
      say(`The sign-in to ChatGPT has ended. Sign in again: ${command("ai")}`);
      throw notSignedIn();
    }
    throw new Failure(
      "UNREACHABLE",
      "ChatGPT can't renew the sign-in right now. Try again in a minute.",
    );
  }

  /** One at a time: of two renewals the second would end the sign-in. */
  function renewOnce(): Promise<string> {
    if (!renewing) {
      renewing = renew().finally(() => {
        renewing = null;
      });
    }
    return renewing;
  }

  async function accessToken(): Promise<string> {
    const { tokens } = chatgpt;
    if (!tokens) throw notSignedIn();
    if (state() === "NO_PLAN") {
      throw new Failure(
        "NOT_SIGNED_IN",
        `ChatGPT wasn't allowed to let Power Chat use the plan. Allow it on the computer: ${command("ai")}`,
      );
    }
    const now = Date.now();
    const left = tokens.endsAt - now;
    const early = now < tokens.notBefore && left > STILL_GOOD_MS;
    if (left > RENEW_BEFORE_MS || early) return tokens.access;
    try {
      return await renewOnce();
    } catch (error) {
      if (chatgpt.tokens && left > STILL_GOOD_MS) return tokens.access;
      throw error;
    }
  }

  async function renewed(refused: string): Promise<string> {
    const { tokens } = chatgpt;
    return tokens && tokens.access !== refused ? tokens.access : renewOnce();
  }

  async function models(): Promise<Model[]> {
    const list = async (token: string) => {
      try {
        const response = await fetch(`${API}/models`, {
          headers: { authorization: `Bearer ${token}` },
          redirect: "error",
          signal: AbortSignal.timeout(15_000),
        });
        const text = await readText(response, 8 * 1024 * 1024);
        return { response, text };
      } catch {
        throw new Failure("UNREACHABLE", "ChatGPT can't be reached right now.");
      }
    };
    const token = await accessToken();
    let { response, text } = await list(token);
    if (response.status === 401) {
      ({ response, text } = await list(await renewed(token)));
    }
    if (!response.ok) {
      throw failureOf(refusalIn(response.status, text, response.headers));
    }
    return modelsIn(asObject(parsed(text)) || {});
  }

  return {
    state,
    plan: () => {
      const known = account();
      return known ? known.plan : "";
    },
    hasAccount: () => account() !== null,
    signIn,
    async signOut() {
      const { tokens, active } = chatgpt;
      if (renewing) await renewing.catch(() => "");
      const last = chatgpt.tokens || tokens;
      const confirmed = last ? await revoke(active, last.refresh) : true;
      // How ChatGPT knows this program stays, as OpenAI asks for: signing in
      // again then makes no second entry in the person's settings.
      chatgpt.tokens = null;
      chatgpt.chosen = false;
      store.save();
      if (!confirmed) {
        say(
          "ChatGPT didn't confirm that the sign-in has ended. You can end it",
        );
        say(`yourself: ${USAGE_PAGE}`);
      }
      return confirmed;
    },
    accessToken,
    renewed,
    models,
  };
}

/** Those that ChatGPT wants to be shown, in its order. */
export function modelsIn(body: Json): Model[] {
  return asList(body.models)
    .flatMap((given): Model[] => {
      const model = asObject(given) || {};
      const id = asText(model.slug);
      if (!id || model.visibility !== "list") return [];
      const contextTokens = asCount(model.context_window);
      const reads = model.input_modalities;
      return [
        {
          id,
          name: asText(model.display_name) || id,
          tools: true,
          ...(contextTokens ? { contextTokens } : {}),
          ...(Array.isArray(reads)
            ? { pictures: reads.includes("image") }
            : {}),
        },
      ];
    })
    .slice(0, MOST_MODELS);
}
