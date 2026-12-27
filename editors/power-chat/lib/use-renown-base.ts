import { useRenown, useRenownUrl } from "@powerhousedao/reactor-browser";

/** The Renown that Connect uses. */
/** The Renown that Connect uses. */
export function useRenownBase(): string | null {
  const renown = useRenown();
  const configured = useRenownUrl();
  const base =
    (renown && typeof renown === "object" ? renown.baseUrl : undefined) ??
    configured;
  return base ? base.replace(/\/+$/, "") : null;
}
