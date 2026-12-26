/** What a bot may change in another app, as its administrators set it. */
export const CHANGE_MODES = ["OFF", "ASK", "DIRECT"] as const;
/** Never; once somebody says yes; or at once, if whoever asks may do it. */
export type ChangeMode = (typeof CHANGE_MODES)[number];
/** By the name of each kind of change; one that isn't named is OFF. */
export type ChangeModes = Readonly<Record<string, ChangeMode>>;

const isMode = (value: unknown): value is ChangeMode =>
  (CHANGE_MODES as readonly unknown[]).includes(value);

export function modesIn(json: string | null): ChangeModes {
  try {
    const given = JSON.parse(json ?? "{}") as Record<string, unknown> | null;
    return Object.fromEntries(
      Object.entries(given ?? {}).flatMap(([name, mode]) =>
        isMode(mode) ? [[name, mode] as const] : [],
      ),
    );
  } catch {
    return {};
  }
}

/** What counts, whatever was set before the app called it careful. */
export function modeOf(
  modes: ChangeModes,
  { name, careful }: { name: string; careful: boolean },
): ChangeMode {
  const mode = Object.hasOwn(modes, name) ? modes[name] : "OFF";
  return careful && mode === "DIRECT" ? "ASK" : mode;
}
