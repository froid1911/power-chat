/** How tools take what the AI gives them, which can be anything. */
export const asked = (value: unknown) =>
  (value ?? {}) as Record<string, unknown>;

export const textIn = (value: unknown, name: string): string | null => {
  const text = asked(value)[name];
  return typeof text === "string" && text.trim() ? text.trim() : null;
};

export const schema = (
  properties: Record<string, object>,
  required: string[] = [],
) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
