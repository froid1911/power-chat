/**
 * Who is calling: the signed-in wallet where this Switchboard checks identity,
 * and the id that the app gives where it doesn't.
 */
import type { Context, Subgraph } from "@powerhousedao/reactor-api";
import { isBotMember } from "../bots/index.js";
import { isCastMember } from "../seed-content.js";
import { isWebhookAuthor } from "../webhook-author.js";
import { RENOWN_ADDRESS } from "./addresses.js";

/** What {@link Callers} needs of the rest of the chat. */
export type CallersDeps = {
  readonly authorizationService: Subgraph["authorizationService"];
};

/** Tells who makes a request. */
export class Callers {
  constructor(private readonly deps: CallersDeps) {}

  /** Whether this Switchboard knows who is calling. */
  checksIdentity(): boolean {
    return this.deps.authorizationService.config.policy !== "OPEN";
  }

  /**
   * Who is calling: the signed-in Renown address when the request carries a
   * token, in lower case as the app spells it. Otherwise the id the app
   * sends, a guest id kept in the browser. On a Switchboard that checks
   * identity, a request without a token can't claim an address, so nobody
   * reads a signed-in member's private channels or speaks for them.
   */
  actor(request: Context, claimed: string): string {
    return this.actorFor(request.user?.address, claimed);
  }

  /** {@link actor}, from a signed-in address (or none) and the claimed id. */
  actorFor(address: string | undefined, claimed: string): string {
    if (address) return address.toLowerCase();
    // Only webhooks, bots and made-up members have such ids, and none ever calls.
    if (
      isWebhookAuthor(claimed) ||
      isBotMember(claimed) ||
      isCastMember(claimed)
    )
      return "";
    const checksIdentity =
      this.deps.authorizationService.config.policy !== "OPEN";
    if (!RENOWN_ADDRESS.test(claimed)) return claimed;
    return checksIdentity ? "" : claimed.toLowerCase();
  }

  /**
   * Whether the caller is signed in with Renown and this Switchboard knows
   * it. Only then does their name come from there; an open one, which
   * believes any id, leaves it to the app.
   */
  vouched(request: Context): boolean {
    return this.checksIdentity() && !!request.user?.address;
  }
}
