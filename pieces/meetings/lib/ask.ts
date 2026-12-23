/** Asks the Power Chat API as the workflow's run user. */
type Asks = {
  query(request: {
    subgraph: string;
    query: string;
    variables?: Record<string, unknown>;
  }): Promise<{
    data?: Record<string, unknown> | null;
    errors?: { message: string }[];
  }>;
};

export async function ask<T>(
  reactor: Asks,
  field: string,
  query: string,
  variables?: Record<string, unknown>,
): Promise<T> {
  const { data, errors } = await reactor.query({
    subgraph: "power-chat-api",
    query,
    variables,
  });
  if (errors?.length) throw new Error(errors[0].message);
  return data?.[field] as T;
}
