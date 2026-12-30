/** Finding GIFs at GIPHY, for the picker in the app. */
import { GraphQLError } from "graphql";
import {
  CallBudget,
  gifCallsPerHour,
  type GifDto,
  gifsOf,
  normalizeGifQuery,
} from "../attachments.js";
import { cache } from "../core/cache.js";

/** Finds GIFs. */
export class Gifs {
  /**
   * Giphy search, or trending GIFs for an empty query. A key allows few calls
   * an hour, shared by everyone on this Switchboard, so answers are kept for
   * an hour and calls are budgeted; past the budget, an older answer is
   * served when there is one.
   */
  async searchGifs(
    key: string,
    query: string,
    limit: number,
  ): Promise<GifDto[]> {
    const q = normalizeGifQuery(query);
    const cacheKey = `${q}|${limit}`;
    const gifCache = (cache().gifs ??= new Map<
      string,
      { at: number; gifs: GifDto[] }
    >());
    const budget = (cache().gifBudget ??= new CallBudget(gifCallsPerHour()));
    const hit = gifCache.get(cacheKey);
    if (hit && Date.now() - hit.at < 60 * 60_000) return hit.gifs;
    const resting = () => {
      const minutes = Math.max(1, Math.ceil(budget.waitMs() / 60_000));
      return new GraphQLError(
        `GIF search is taking a break. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`,
        {
          extensions: { code: "GIFS_RATE_LIMITED", retryAfterMinutes: minutes },
        },
      );
    };
    if (!budget.take()) {
      if (hit) return hit.gifs;
      throw resting();
    }
    const url = new URL(
      `https://api.giphy.com/v1/gifs/${q ? "search" : "trending"}`,
    );
    url.searchParams.set("api_key", key);
    url.searchParams.set("limit", String(limit));
    url.searchParams.set("rating", process.env.GIPHY_RATING ?? "r");
    url.searchParams.set("bundle", "messaging_non_clips");
    if (q) url.searchParams.set("q", q);
    const response = await fetch(url, {
      signal: AbortSignal.timeout(5000),
    }).catch(() => null);
    if (response?.status === 429) {
      budget.block();
      if (hit) return hit.gifs;
      throw resting();
    }
    // The time can also run out in the middle of the answer.
    const answer: unknown = response?.ok
      ? await response.json().catch(() => null)
      : null;
    if (!answer) {
      if (hit) return hit.gifs;
      throw new GraphQLError("GIF search is unavailable right now.", {
        extensions: { code: "GIFS_UNAVAILABLE" },
      });
    }
    const gifs = gifsOf(answer);
    // Keep the 500 most recent searches.
    gifCache.delete(cacheKey);
    gifCache.set(cacheKey, { at: Date.now(), gifs });
    if (gifCache.size > 500) {
      const oldest = gifCache.keys().next().value;
      if (oldest !== undefined) gifCache.delete(oldest);
    }
    return gifs;
  }
}
