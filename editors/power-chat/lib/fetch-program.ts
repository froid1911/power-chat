/**
 * The program to copy for a bot whose program fetches its messages with a key.
 * For Node 22 and newer, and for Bun. A test runs exactly this against the
 * server's own code, and stops it at each point.
 */
export const FETCH_FILE = "fetch.mjs";

export const FETCH_PROGRAM = `// Answers for a bot in Power Chat, from any computer: it fetches the messages
// itself, so it needs no address. It needs Node 22 or newer, or Bun.
import { open, readFile, rename } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";

// Both are on the bot's page in Power Chat.
const SERVER = process.env.SERVER ?? "";
const KEY = process.env.KEY ?? "";
/** What it has to do, and what it did lately. Keep it between two starts. */
const FILE = process.env.JOBS ?? "jobs.json";

// ===== YOUR OWN CODE GOES HERE =====
// It gets a message, and what it returns is the answer in the chat. If the
// program is stopped in the middle of it, it runs once more after the start.
async function work(message) {
  return "Done, " + message.author.name + ". You wrote: " + message.text;
}
// ===== END OF YOUR OWN CODE =====

const DAY = 24 * 60 * 60 * 1000;
const jobs = JSON.parse(
  await readFile(FILE, "utf8").catch((error) => {
    if (error.code === "ENOENT") return "{}";
    throw error;
  }),
);

/** One after the other, and whole or not at all, wherever it is stopped. */
let saving = Promise.resolve();
function save() {
  saving = saving.then(async () => {
    for (const [delivery, { doneAt }] of Object.entries(jobs)) {
      if (doneAt < Date.now() - DAY) delete jobs[delivery];
    }
    const file = await open(FILE + ".new", "w");
    await file.writeFile(JSON.stringify(jobs));
    await file.sync();
    await file.close();
    await rename(FILE + ".new", FILE);
  });
  return saving;
}

/** Asks the chat, and asks again while it can't be reached or is busy. */
async function call(path, body, headers = {}) {
  for (;;) {
    let wait = 5;
    try {
      const response = await fetch(SERVER + path, {
        method: "POST",
        headers: {
          authorization: "Bearer " + KEY,
          "content-type": "application/json",
          ...headers,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(60_000),
      });
      const later = response.headers.get("retry-after");
      if (!later && response.status < 500) return response;
      wait = Number(later) || wait;
      console.error("The chat is busy:", response.status);
    } catch (error) {
      console.error("The chat can't be reached:", error.message);
    }
    await sleep(wait * 1000);
  }
}

async function finish(delivery) {
  const job = jobs[delivery];
  if (job.text === undefined) {
    try {
      job.text = String((await work(job.message)) || "Done.").slice(0, 4000);
    } catch (error) {
      console.error(error);
      job.text = "That went wrong.";
    }
    await save();
  }
  const { channel, message } = job.message;
  const answer = {
    channelId: channel.id,
    replyToId: message.id,
    text: job.text,
  };
  // With the same key, it is written once, however often it is sent.
  const response = await call("/messages", answer, {
    "idempotency-key": delivery,
  });
  if (!response.ok) console.error("Not taken:", await response.text());
  jobs[delivery] = { doneAt: Date.now() };
  await save();
}

/** One job after the other, while new ones are fetched. */
let line = Promise.resolve();
const begin = (delivery) => (line = line.then(() => finish(delivery)));

// What was open when it stopped comes first.
for (const [delivery, { doneAt }] of Object.entries(jobs)) {
  if (!doneAt) begin(delivery);
}

console.log("Asking for messages");
for (;;) {
  // The chat answers as soon as there is something, or after 25 seconds.
  const response = await call("/events/take", { wait: 25 });
  if (!response.ok) {
    console.error("Nothing to fetch:", await response.text());
    // A key that is no good never will be. Anything else may change.
    if (response.status === 401) process.exit(1);
    await sleep(30_000);
    continue;
  }
  const { events } = await response.json();
  if (events.length === 0) continue;
  const fresh = [];
  for (const { body } of events) {
    // A test has nothing to do, and what it has already isn't new.
    if (body.event !== "message" || jobs[body.delivery]) continue;
    jobs[body.delivery] = { message: body };
    fresh.push(body.delivery);
  }
  // First saved, then "I have it", then done: so nothing gets lost.
  if (fresh.length > 0) await save();
  const reply = await call("/events/ack", {
    events: events.map(({ lease, body }) => ({
      lease,
      delivery: body.delivery,
    })),
  });
  const { acknowledged = [] } = await reply.json();
  for (const delivery of fresh) {
    if (acknowledged.includes(delivery)) begin(delivery);
    // It was too late for this one. If it still counts, it comes again.
    else delete jobs[delivery];
  }
}
`;
