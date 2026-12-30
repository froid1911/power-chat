/**
 * Parts of the app that load when they are first shown, so that nobody waits
 * for them before the chat. Until one is there, its place is held.
 */
import { type ComponentType, type ReactNode, useEffect, useState } from "react";

type Later<P> = ComponentType<P> & {
  /** Loads it ahead of its use. A failure is left to the use itself. */
  warm: () => void;
};

/** `instead` holds the place; `failed` says that the part didn't load. */
export function later<P extends object>(
  load: () => Promise<ComponentType<P>>,
  instead: (props: P, failed: boolean) => ReactNode,
): Later<P> {
  let Part: ComponentType<P> | null = null;
  let loading: Promise<void> | null = null;
  const start = () =>
    (loading ??= load().then(
      (loaded) => {
        Part = loaded;
      },
      (error: unknown) => {
        // Not kept: whoever opens it again tries again.
        loading = null;
        throw error;
      },
    ));

  function LaterPart(props: P) {
    const [state, setState] = useState<"loading" | "there" | "failed">(
      Part ? "there" : "loading",
    );
    useEffect(() => {
      // Also where it is there by now: it may have come after this was drawn.
      let gone = false;
      start().then(
        () => !gone && setState("there"),
        (error: unknown) => {
          console.warn("[power-chat] A part didn't load:", error);
          if (!gone) setState("failed");
        },
      );
      return () => {
        gone = true;
      };
    }, []);
    return Part ? <Part {...props} /> : instead(props, state === "failed");
  }
  return Object.assign(LaterPart, {
    warm: () => void start().catch(() => undefined),
  });
}
