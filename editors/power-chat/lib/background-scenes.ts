import type { BackgroundPicture } from "./background.js";

const repeat = (n: number, draw: (i: number) => string) =>
  Array.from({ length: n }, (_, i) => draw(i)).join("");

function scene(
  id: string,
  name: string,
  top: string,
  bottom: string,
  detail = "",
): BackgroundPicture {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080" viewBox="0 0 960 540">
    <defs>
      <linearGradient id="sky" x2=".35" y2="1"><stop stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient>
      <radialGradient id="light"><stop stop-color="#fff5da" stop-opacity=".65"/><stop offset="1" stop-color="#fff5da" stop-opacity="0"/></radialGradient>
      <filter id="soft"><feGaussianBlur stdDeviation="1.7"/></filter>
    </defs>
    <rect width="960" height="540" fill="url(#sky)"/>
    ${detail}
  </svg>`;
  return {
    id,
    name,
    own: false,
    thumb: "data:image/svg+xml," + encodeURIComponent(svg),
  };
}

const plant = `<g>
  ${repeat(
    15,
    (i) => `<g transform="rotate(${i * 10 - 70})">
    <path d="M0 0 Q-9 -55 0 -95" fill="none" stroke="#435f52" stroke-width="3"/>
    <ellipse cy="-100" rx="${10 + (i % 4)}" ry="${32 + ((i * 31) % 53)}" fill="${["#496c60", "#73977b", "#355952", "#89a384"][i % 4]}"/>
  </g>`,
  )}
  <path d="M-52 -4H52L39 88H-39Z" fill="#b57760"/><path d="M-52 -4H0L-6 88H-39Z" fill="#df9e7a"/>
</g>`;

const windowLight = `<rect x="26" y="-10" width="310" height="397" fill="#e1f3eb"/>
  <path d="M175 0V388M26 163H337" stroke="#faf7e9" stroke-width="13"/>
  <path d="M335 0V387H26" fill="none" stroke="#a49e90" stroke-width="17"/>
  <path d="M0 385H350" stroke="#fef8e4" stroke-width="18"/>
  <ellipse cx="187" cy="189" rx="480" ry="420" fill="url(#light)"/>`;

export const scenes = [
  scene("iris", "Iris", "#352955", "#9e91d8"),
  scene("lagoon", "Lagoon", "#24405c", "#74c7bf"),
  scene("dawn", "Dawn", "#867cbb", "#ffccb1"),
  scene(
    "office",
    "Quiet study",
    "#e9dcc6",
    "#a49c97",
    `<g filter="url(#soft)">
    ${windowLight}
    <rect x="700" y="64" width="183" height="212" fill="#765748"/>
    <rect x="708" y="72" width="167" height="196" fill="#f3e7d4"/>
    <circle cx="790" cy="152" r="52" fill="#c28467"/>
    <path d="M727 238V195Q795 122 854 219V238" fill="#667974"/>
    <path d="M0 454H960V540H0" fill="#916f57"/><path d="M0 444H960" stroke-width="24" stroke="#c49d78"/>
    <g transform="translate(137 378) scale(.65)">${plant}</g>
    <path d="M758 444H861M810 444V323" stroke="#484750" stroke-width="12"/>
    <circle cx="810" cy="328" r="154" fill="url(#light)"/>
    <path d="M758 265H862L890 353H730Z" fill="#fff1d2"/>
  </g>`,
  ),
  scene(
    "books",
    "Bookshelf",
    "#604837",
    "#362e36",
    `<g filter="url(#soft)">
    ${repeat(
      4,
      (row) => `<g transform="translate(0 ${118 + row * 138})">
      ${repeat(48, (i) => {
        const h = 65 + ((i * 37 + row * 23) % 45);
        return `<g transform="translate(${i * 20} -${h})"><rect rx="2" width="19" height="${h}" fill="${["#835750", "#586879", "#c3a889", "#456064", "#927569", "#a58054", "#635269"][(i * i + row + i * 5) % 7]}"/><path d="M3 9H16M3 ${h - 12}H16" stroke="#dac49b" stroke-width="3"/></g>`;
      })}
      <rect width="960" height="13" fill="#936f55"/>
    </g>`,
    )}
    <path d="M260 0V540M700 0V540" stroke="#85634d" stroke-width="18"/>
    <ellipse cx="60" cy="20" rx="610" ry="400" fill="url(#light)" opacity=".55"/>
  </g>`,
  ),
  scene(
    "plants",
    "Garden window",
    "#a8c0ab",
    "#647a73",
    `<g filter="url(#soft)">
    ${windowLight}
    <g transform="translate(173 333) scale(.6)">${plant}</g>
    <path d="M700 467H960V540H700Z" fill="#735848"/>
    <g transform="translate(817 344) scale(1.4)">${plant}</g>
    <g transform="translate(700 423) scale(.5)">${plant}</g>
  </g>`,
  ),
  scene(
    "peaks",
    "Blue hour",
    "#809bc4",
    "#ffd4bc",
    `
    <circle cx="736" cy="145" r="108" fill="url(#light)"/><circle cx="736" cy="145" r="42" fill="#ffeacd"/>
    <path d="M0 262L164 92L304 231L433 175L601 330L846 167L960 238V540H0" fill="#9b94ac"/>
    <path d="M92 167L164 92L249 177L178 139L159 159L148 137" fill="#e5dbe3"/>
    <path d="M0 209L238 365L406 277L635 389L960 205V540H0" fill="#646b91"/>
    <path d="M0 302Q226 472 516 437T960 318V540H0" fill="#404e74"/>
    <path d="M0 392Q349 541 960 450V540H0" fill="#2c3b57"/>`,
  ),
  scene(
    "stars",
    "Moonrise",
    "#12162f",
    "#745b94",
    `
    ${repeat(155, (i) => `<circle cx="${(i * 673) % 960}" cy="${(i * i * 31 + 71 * i) % 431}" r="${0.5 + (i % 5) * 0.23}" fill="#f2edff" opacity="${0.32 + (i % 6) * 0.1}"/>`)}
    <circle cx="175" cy="121" r="105" fill="url(#light)" opacity=".35"/>
    <path d="M175 82A40 40 0 1 0 214 139A36 36 0 0 1 175 82" fill="#fff3db"/>
    <path d="M0 433Q177 371 433 468T960 363V540H0" fill="#302c54"/>
    <path d="M0 395Q278 556 960 454V540H0" fill="#1e203c"/>`,
  ),
];
