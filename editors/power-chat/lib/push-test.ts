/**
 * A test notification: sent to this device the same way as any other, and
 * then looked for on its screen. So it tells which part of the way fails.
 */
export type TestResult = "SENT" | "ENDED" | "UNKNOWN" | "BUSY" | "REFUSED";
export type TestOutcome =
  /** The browser shows it. */
  | "arrived"
  /** The push service took it, and the browser doesn't show it by now. */
  | "on-its-way"
  | "busy"
  | "refused";

/**
 * It takes a second as a rule, but longer where the browser has yet to connect
 * to its push service.
 */
const ARRIVES_WITHIN_MS = 60_000;
const LOOK_EVERY_MS = 500;
/**
 * Google takes what is sent to a brand-new address, but may lose it in the
 * first seconds, and people test right after turning notifications on.
 */
const AGAIN_AT_MS = [8_000, 25_000];

export async function testHere(deps: {
  /** Saves this browser's address at the server, a new one if it must. */
  renew(): Promise<void>;
  send(): Promise<{ result: TestResult; service: string }>;
  /** Called once the push service has taken it. */
  sent(service: string): void;
  /** Takes the one before away, so that this one can be told from it. */
  clear(): Promise<void>;
  isShown(): Promise<boolean>;
  wait(ms: number): Promise<void>;
}): Promise<{ outcome: TestOutcome; service: string }> {
  await deps.clear();
  await deps.renew();
  let { result, service } = await deps.send();
  // The address ended, or the server lost it: the first try cured that.
  if (result === "ENDED" || result === "UNKNOWN") {
    await deps.renew();
    ({ result, service } = await deps.send());
  }
  if (result !== "SENT") {
    return { outcome: result === "BUSY" ? "busy" : "refused", service };
  }
  deps.sent(service);
  for (let ms = 0; ms < ARRIVES_WITHIN_MS; ms += LOOK_EVERY_MS) {
    if (await deps.isShown()) return { outcome: "arrived", service };
    if (service === "Google" && AGAIN_AT_MS.includes(ms)) {
      const again = await deps.send().catch(() => null);
      // Nothing more comes to that address, so the wait would be for nothing.
      if (again?.result === "ENDED") {
        await deps.renew();
        await deps.send().catch(() => undefined);
      }
    }
    await deps.wait(LOOK_EVERY_MS);
  }
  return { outcome: "on-its-way", service };
}

/** What someone is told about it, and what they can do. */
export function explain(
  outcome: TestOutcome | "sent",
  service: string,
): string {
  const push = service ? `${service}'s push service` : "The push service";
  switch (outcome) {
    case "arrived":
      return "It arrived. If you didn't see or hear it, this device holds it back: check Do Not Disturb or Focus, and this browser in the device's notification settings.";
    case "sent":
      return `${push} took it. It should be here in a moment; the first one can take a minute.`;
    // Not every browser says what it shows, and it may be closed already.
    case "on-its-way":
      return `${push} took it. If it isn't on your screen, check this device's network, Do Not Disturb or Focus, and this browser in the device's notification settings.`;
    case "busy":
      return `${push} doesn't take it right now. Try again in a few minutes.`;
    case "refused":
      return `${push} refused it. If it stays like this, ask whoever looks after your workspace: they can see the reason.`;
  }
}
