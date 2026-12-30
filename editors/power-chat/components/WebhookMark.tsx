import type { Mark } from "../lib/webhook-card.js";

/** --pc-chat is the lighter of the two grounds that the chat has. */
const CHAT = ["#28223a"];

const rgbOf = (color: string) => {
  const hex =
    color.length === 4 ? color.slice(1).replace(/./g, "$&$&") : color.slice(1);
  return [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16));
};

/**
 * The color, made lighter or darker until it shows on all `grounds`, which are
 * alike. Keeps the hue where possible.
 */
export function markInk(color: string, tint = 14, grounds = CHAT) {
  const rgb = rgbOf(color);
  const linear = (n: number) =>
    n <= 10 ? n / 3294.6 : ((n / 255 + 0.055) / 1.055) ** 2.4;
  const light = ([r, g, b]: number[]) =>
    0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
  // Each one by itself, and under the tinted pill.
  const under = grounds.map(rgbOf).flatMap((ground) => {
    const pill = ground.map((n, i) => n + ((rgb[i] - n) * tint) / 100);
    return [light(ground), light(pill)];
  });
  const isLight = under[0] > 0.18;
  const minimum = 3 * (Math.max(...under) + 0.05) - 0.05;
  const maximum = (Math.min(...under) + 0.05) / 3 - 0.05;
  const shows = () => (isLight ? light(rgb) <= maximum : light(rgb) >= minimum);
  if (shows()) return color;
  while (!shows())
    for (let i = 0; i < 3; i++)
      rgb[i] = isLight
        ? Math.floor(rgb[i] * 0.9)
        : Math.round(rgb[i] * 0.9 + 25.5);
  return "rgb(" + rgb.join(" ") + ")";
}

function shape(icon?: string) {
  const ground = "var(--pc-chat)";
  switch (icon) {
    case "BACKLOG":
    case "UNSTARTED":
    case "STARTED":
      return (
        <>
          <circle
            cx="7"
            cy="7"
            r="5.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeDasharray={icon === "BACKLOG" ? "2.2 1.6" : undefined}
          />
          {icon === "STARTED" && <path d="M7 3.5 A3.5 3.5 0 0 1 7 10.5 Z" />}
        </>
      );
    case "CANCELED":
    case "COMPLETED":
      return (
        <>
          <circle cx="7" cy="7" r="6.25" />
          <path
            d={
              icon === "COMPLETED"
                ? "M4.4 7.2 6.2 9 9.6 5.4"
                : "M5 5 9 9 M9 5 5 9"
            }
            stroke={ground}
            fill="none"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );
    case "URGENT":
      return (
        <>
          <rect x="1" y="1" width="12" height="12" rx="3" />
          <path
            d="M7 3.8v3.9"
            stroke={ground}
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          <circle cx="7" cy="10" r=".9" fill={ground} />
        </>
      );
    case "LOW":
    case "MEDIUM":
    case "HIGH":
      return [0, 1, 2].map((i) => (
        <rect
          key={i}
          x={1.5 + i * 4}
          y={9 - i * 3}
          width="3"
          height={4 + i * 3}
          rx=".8"
          opacity={i <= ["LOW", "MEDIUM", "HIGH"].indexOf(icon) ? 1 : 0.3}
        />
      ));
    default:
      return <circle cx="7" cy="7" r="4" />;
  }
}

export function WebhookMark({
  piece,
  quiet,
  grounds,
}: {
  piece: Mark;
  quiet: boolean;
  /** What it stands on, where that isn't the chat's own ground. */
  grounds?: string[];
}) {
  const tint = quiet ? 6 : 14;
  const color = piece.color ?? "var(--pc-text-2)";
  return (
    <span
      className={`inline-flex max-w-full items-center gap-1 rounded-full px-1.5 align-middle text-[13px] leading-5 text-[var(--pc-text)] ${quiet ? "font-normal" : "font-semibold"}`}
      style={{
        backgroundColor: `color-mix(in srgb, ${color} ${tint}%, transparent)`,
      }}
    >
      <svg
        aria-hidden
        width="14"
        height="14"
        viewBox="0 0 14 14"
        className="shrink-0"
        fill="currentColor"
        style={{ color: piece.color ? markInk(color, tint, grounds) : color }}
      >
        {shape(piece.icon)}
      </svg>
      <span className="min-w-0">{piece.mark}</span>
    </span>
  );
}
