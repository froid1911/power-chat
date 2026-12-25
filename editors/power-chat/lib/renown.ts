/** Asking Renown from the browser, as Connect does. */

const TIMEOUT_MS = 8_000;

/** What is at an address, or what it answers to `body`. */
async function json(url: string, body?: unknown): Promise<unknown> {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    ...(body !== undefined && {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
  if (!response.ok) throw new Error(`Renown answered ${response.status}.`);
  return response.json();
}

/**
 * Asks the Switchboard with every profile, which Renown names, as @renown/sdk
 * does it. `switchboard` is where that one is.
 */
export async function askRenown<T>(
  renownUrl: string,
  query: string,
  variables: Record<string, unknown>,
): Promise<{ data: T; switchboard: string }> {
  const found = (await json(`${renownUrl}/api/switchboard`)) as {
    endpoint: string;
  };
  const endpoint = new URL(found.endpoint).href;
  const said = (await json(endpoint, { query, variables })) as {
    data?: T | null;
  };
  if (!said.data) throw new Error("Renown gave no answer.");
  return {
    data: said.data,
    switchboard: endpoint.replace(/\/graphql(?:\/.*)?$/, ""),
  };
}

/** Connect's own way, for one person at a time. It knows less. */
export async function askProfile<T>(
  renownUrl: string,
  address: string,
): Promise<T | null> {
  const { profile } = (await json(`${renownUrl}/api/profile`, {
    ethAddress: address,
  })) as { profile?: T | null };
  return profile ?? null;
}
