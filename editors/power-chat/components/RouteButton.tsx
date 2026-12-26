/** Where a phone plays the call: at the ear, out loud, or in a headset. */
import { useState } from "react";
import type { RouteKind } from "../lib/sound-route.js";
import { useVoice, voice } from "../lib/voice.js";
import { CheckIcon, EarIcon, HeadphonesIcon, SpeakerIcon } from "./icons.js";
import { Modal } from "./ui.js";

function RouteIcon({ kind, size }: { kind: RouteKind; size: number }) {
  if (kind === "ear") return <EarIcon size={size} />;
  if (kind === "speaker" || kind === "auto") return <SpeakerIcon size={size} />;
  return <HeadphonesIcon size={size} />;
}

/** Shows only where the sound can be moved, so never on a computer. */
export function RouteButton({ small = false }: { small?: boolean }) {
  const { routes, route } = useVoice();
  const [choosing, setChoosing] = useState(false);
  if (routes.length === 0 || !route) return null;
  const loud = route.kind === "speaker";
  // Between the ear and out loud, one tap does it.
  const other =
    routes.length === 2 &&
    routes.every((r) => r.kind === "speaker" || r.kind === "ear")
      ? routes.find((r) => r.kind !== route.kind)
      : undefined;
  const label = other ? "Loudspeaker" : `Sound: ${route.name}`;
  return (
    <>
      <button
        type="button"
        data-route={route.kind}
        aria-label={label}
        aria-pressed={other ? loud : undefined}
        aria-haspopup={other ? undefined : "dialog"}
        title={label}
        // The browser allows it only right in the tap.
        onClick={() => (other ? void voice.setRoute(other) : setChoosing(true))}
        className={`flex shrink-0 items-center justify-center rounded-full ${
          small ? "h-11 w-11" : "h-12 w-12"
        } ${
          loud
            ? "bg-[var(--pc-teal)] text-[#06231f]"
            : "bg-[var(--pc-raised)] text-[var(--pc-text)]"
        }`}
      >
        <RouteIcon kind={route.kind} size={small ? 20 : 22} />
      </button>
      {choosing && (
        <Modal
          title="Play the call on"
          fixed
          onClose={() => setChoosing(false)}
        >
          {routes.map((r) => (
            <button
              key={r.id}
              type="button"
              aria-pressed={r.id === route.id}
              onClick={() => {
                void voice.setRoute(r);
                setChoosing(false);
              }}
              className="flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-left text-[15px] hover:bg-[var(--pc-hover)]"
            >
              <RouteIcon kind={r.kind} size={20} />
              <span className="min-w-0 flex-1 truncate">{r.name}</span>
              {r.id === route.id && (
                <CheckIcon size={18} className="text-[var(--pc-teal)]" />
              )}
            </button>
          ))}
        </Modal>
      )}
    </>
  );
}
