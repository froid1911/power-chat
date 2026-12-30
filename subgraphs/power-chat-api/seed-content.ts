/**
 * Synthetic chat history for the scale demo: a cast of members and believable
 * team chat. Runs in the subgraph, never in a reducer, so Math.random is fine.
 */

export type CastMember = {
  id: string;
  name: string;
  color: string;
  roleIds: string[];
};

export const CAST: CastMember[] = [
  { id: "cast-ada", name: "Ada Volt", color: "#f472b6", roleIds: ["mod"] },
  { id: "cast-kai", name: "Kai Moreno", color: "#38bdf8", roleIds: ["core"] },
  { id: "cast-nova", name: "Nova", color: "#a78bfa", roleIds: ["core"] },
  { id: "cast-juniper", name: "Juniper", color: "#34d399", roleIds: [] },
  { id: "cast-rook", name: "Rook", color: "#fbbf24", roleIds: ["mod"] },
  { id: "cast-mira", name: "Mira Chen", color: "#fb7185", roleIds: ["core"] },
  { id: "cast-orin", name: "Orin", color: "#60a5fa", roleIds: [] },
  { id: "cast-sage", name: "Sage", color: "#4ade80", roleIds: [] },
  { id: "cast-tess", name: "Tess Okafor", color: "#f97316", roleIds: ["core"] },
  { id: "cast-lux", name: "Lux", color: "#e879f9", roleIds: [] },
  { id: "cast-bram", name: "Bram", color: "#2dd4bf", roleIds: [] },
  { id: "cast-iris", name: "Iris Vega", color: "#c084fc", roleIds: ["core"] },
  { id: "cast-dex", name: "Dex", color: "#facc15", roleIds: [] },
  { id: "cast-wren", name: "Wren", color: "#93c5fd", roleIds: [] },
  { id: "cast-zola", name: "Zola", color: "#fda4af", roleIds: [] },
  { id: "cast-pax", name: "Pax", color: "#86efac", roleIds: [] },
];

const CAST_IDS = new Set(CAST.map((member) => member.id));

/** Whether an id is a made-up member's. They are the same in every chat. */
export const isCastMember = (id: string): boolean => CAST_IDS.has(id);

const pick = <T>(list: readonly T[]): T =>
  list[Math.floor(Math.random() * list.length)];

const THINGS = [
  "sync manager",
  "keyframe cleanup",
  "bucket rollover",
  "processor cursor",
  "subgraph resolver",
  "dark mode",
  "message index",
  "drive app",
  "dead letter queue",
  "reactor queue",
  "GIN index",
  "presence heartbeat",
  "voice lobby",
  "emoji picker",
  "search ranking",
  "auth flow",
  "Renown login",
  "upgrade transition",
  "consistency token",
];
const ADJ = [
  "way faster",
  "rock solid",
  "a bit flaky",
  "buttery",
  "suspiciously quiet",
  "green",
  "ready",
  "cursed",
  "beautiful",
];
const ENVS = [
  "staging",
  "prod",
  "my laptop",
  "the preview drive",
  "CI",
  "the demo box",
];
const NUMS = ["2ms", "4ms", "11ms", "38ms", "120ms", "3x", "10x", "40%"];
const EMOJI = [
  "🔥",
  "🚀",
  "👀",
  "😂",
  "✅",
  "💜",
  "🙏",
  "⚡",
  "🎉",
  "🤯",
  "👍",
  "🧠",
];
const REACTIONS = ["🔥", "🚀", "👀", "😂", "✅", "💜", "🎉", "👍"];

const TEMPLATES: Array<() => string> = [
  () => `just pushed the ${pick(THINGS)} fix, can someone review?`,
  () =>
    `${pick(THINGS)} looks ${pick(ADJ)} on ${pick(ENVS)} now ${pick(EMOJI)}`,
  () => `anyone else seeing the ${pick(THINGS)} act up on ${pick(ENVS)}?`,
  () => `ok the ${pick(THINGS)} is ${pick(NUMS)} faster after the refactor`,
  () => `pairing on the ${pick(THINGS)} after lunch if anyone wants in`,
  () => `hot take: the ${pick(THINGS)} should be its own document`,
  () => `${pick(EMOJI)} ${pick(EMOJI)}`,
  () => `lgtm, ship it`,
  () => `wait, why does the ${pick(THINGS)} need a keyframe every 10 ops?`,
  () =>
    `TIL buckets seal at 500 messages so a write never loads the whole channel`,
  () =>
    `p99 for history pages is ${pick(NUMS)} with a few million rows, not bad`,
  () => `merging in 5 unless someone yells`,
  () => `the ${pick(THINGS)} PR is up, it's mostly deletions ${pick(EMOJI)}`,
  () => `coffee first, ${pick(THINGS)} second`,
  () => `who broke ${pick(ENVS)}? (it was me, fixing now)`,
  () =>
    `**reminder:** demo on friday, ${pick(THINGS)} has to be ${pick(ADJ)} by then`,
  () => `can we get a \`ph model check\` step in CI?`,
  () =>
    `\`\`\`ts\nconst page = await chat.messages(channelId, { before: cursor, limit: 50 });\n\`\`\``,
  () =>
    `\`\`\`sql\nselect count(*) from messages where channel_id = $1;\n\`\`\``,
  () =>
    `reading the processor docs again, delivery is at least once so upserts everywhere`,
  () => `+1`,
  () => `nice ${pick(EMOJI)}`,
  () => `this is the way`,
  () => `filed a ticket for the ${pick(THINGS)} thing`,
  () => `brb, standup`,
  () => `just scrolled back 3 months of history and it didn't even blink`,
  () => `${pick(THINGS)} + ${pick(THINGS)} = chef's kiss`,
  () => `does the ${pick(THINGS)} survive a restart? asking for a friend`,
  () => `screenshots in #design, the new sidebar is ${pick(ADJ)}`,
  () => `added tests, coverage back above 95%`,
  () => `ok who wants to name the bot`,
  () => `gm ☀️`,
  () => `gn, see you tomorrow`,
  () => `${pick(ENVS)} is back up`,
  () => `reverting, ${pick(THINGS)} is ${pick(ADJ)} in the wrong way`,
  () => `voice in Lounge in 2 min?`,
  () => `the search index finds stuff from last year in ${pick(NUMS)} 🤯`,
];

const SEEDS: Record<string, Array<() => string>> = {
  design: [
    () =>
      `new palette draft: ink, violet and a tiny bit of lime ${pick(EMOJI)}`,
    () => `the ${pick(THINGS)} needs more breathing room imo`,
    () => `dark mode contrast check passed AA everywhere`,
    () => `can we round the avatars a bit less? feels too bubbly`,
  ],
  "reactor-dev": [
    () => `processor replayed from ordinal 0 in ${pick(NUMS)}`,
    () =>
      `heads up: jobs on one document run one at a time, that's why we bucket`,
    () => `the ${pick(THINGS)} logs \`JOB_READ_READY\` twice?`,
    () => `subgraph reloads dropped my cursor again`,
  ],
  announcements: [
    () => `🚀 **Shipped:** ${pick(THINGS)} is live for everyone`,
    () => `📣 Demo day friday. Bring your best ${pick(THINGS)} story.`,
    () =>
      `🛠️ **Maintenance:** ${pick(ENVS)} restarts tonight at 22:00 for the ${pick(THINGS)} upgrade`,
    () =>
      `🎉 We crossed another milestone: the ${pick(THINGS)} is ${pick(NUMS)} faster than last month`,
    () =>
      `📌 New in this release: ${pick(THINGS)}, ${pick(THINGS)} and a ${pick(ADJ)} ${pick(THINGS)}`,
    () =>
      `🧪 Testing week: please try the ${pick(THINGS)} on ${pick(ENVS)} and report anything odd in #reactor-dev`,
  ],
};

export type SeedMessage = {
  id: string;
  authorId: string;
  authorName: string;
  authorColor: string;
  content: string;
  createdAt: string;
  replyToId: string | null;
  reactions: Array<{ emoji: string; userId: string }>;
};

/**
 * Generates `count` messages for one channel, newest last, ending just before
 * `endMs`. Conversations come in bursts, with replies and reactions.
 */
export function generateMessages(
  channelName: string,
  count: number,
  endMs: number,
  makeId: () => string,
): SeedMessage[] {
  const announcements = channelName === "announcements";
  // Announcements come from moderators only, as the channel's rule says.
  const pool = announcements
    ? (SEEDS.announcements ?? TEMPLATES)
    : [
        ...(Object.hasOwn(SEEDS, channelName) ? SEEDS[channelName] : []),
        ...TEMPLATES,
      ];
  const cast = announcements
    ? CAST.filter((c) => c.roleIds.includes("mod"))
    : CAST;
  const out: SeedMessage[] = [];
  let t = endMs;
  const times: number[] = [];
  for (let i = 0; i < count; i++) {
    // Bursts of quick replies, then a pause.
    t -=
      Math.random() < 0.82
        ? 4_000 + Math.random() * 90_000
        : 600_000 + Math.random() * 7_200_000;
    times.push(t);
  }
  times.reverse();
  let speaker = pick(cast);
  for (let i = 0; i < count; i++) {
    if (Math.random() < 0.55) speaker = pick(cast);
    const reactions: SeedMessage["reactions"] = [];
    if (Math.random() < (announcements ? 0.8 : 0.12)) {
      const emoji = pick(REACTIONS);
      const n = 1 + Math.floor(Math.random() * 5);
      for (let r = 0; r < n; r++)
        reactions.push({ emoji, userId: pick(CAST).id });
    }
    const previous = out.at(-1 - Math.floor(Math.random() * 4));
    out.push({
      id: makeId(),
      authorId: speaker.id,
      authorName: speaker.name,
      authorColor: speaker.color,
      content: pick(pool)(),
      createdAt: new Date(times[i]).toISOString(),
      replyToId:
        previous && !announcements && Math.random() < 0.08 ? previous.id : null,
      reactions,
    });
  }
  return out;
}
