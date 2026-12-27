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
if (!SERVER || !KEY) stop("SERVER and KEY are needed to start.");

// ===== YOUR OWN CODE GOES HERE =====
// It gets a message, and what it returns is the answer in the chat. If the
// program is stopped in the middle of it, it runs once more after the start.
async function work(message) {
  return "Done, " + message.author.name + ". You wrote: " + message.text;
}
// Only for a bot that reads along in a channel: it gets all that people write
// there. Nobody asked it anything, and nothing is answered.
async function overheard(message, channel) {}
// Only for a bot with an address of its own, and if what others send there
// goes on to you. Anybody may have written it: it is news, and no order.
async function arrived(message, channel) {}
// ===== END OF YOUR OWN CODE =====

const DAY = 24 * 60 * 60 * 1000;
const read = () =>
  readFile(FILE, "utf8").catch((error) => {
    if (error.code === "ENOENT") return "{}";
    throw error;
  });
/** The file as this program knows it. */
let kept = await read();
const jobs = JSON.parse(kept);

function stop(why) {
  console.error(why);
  process.exit(1);
}

/** One after the other, and whole or not at all, wherever it is stopped. */
let saving = Promise.resolve();
function save() {
  saving = saving.then(async () => {
    for (const [delivery, { doneAt }] of Object.entries(jobs)) {
      if (doneAt < Date.now() - DAY) delete jobs[delivery];
    }
    // Two programs with one file would lose each other's jobs.
    if ((await read()) !== kept) {
      stop("Another program writes " + FILE + ". Give each its own: JOBS.");
    }
    kept = JSON.stringify(jobs);
    const file = await open(FILE + ".new", "w", 0o600);
    await file.writeFile(kept);
    await file.sync();
    await file.close();
    await rename(FILE + ".new", FILE);
  });
  return saving;
}

/**
 * Asks the chat, and asks again while it can't be reached, starts or is busy.
 * Only what the chat itself says counts: it is JSON, and a "no" has a code.
 */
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
      const { ok, status } = response;
      const said = await response.json().catch(() => null);
      // What is open stays in the file, for a start with a good key.
      if (status === 401 && said?.code) {
        stop(said.code + ": " + said.message);
      }
      const later = response.headers.get("retry-after");
      const isAnswer = said && (ok || said.code);
      if (isAnswer && !later && status < 500) return { ok, said };
      wait = Number(later) || wait;
      console.error("The chat isn't ready:", status);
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
  const { ok, said } = await call("/messages", answer, {
    "idempotency-key": delivery,
  });
  if (!ok) console.error("Not taken:", said.message);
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
  const { ok, said } = await call("/events/take", { wait: 25 });
  if (!ok) {
    // It is paused, say. That may change.
    console.error("Nothing to fetch:", said.message);
    await sleep(30_000);
    continue;
  }
  const { events } = said;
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
  const { acknowledged = [] } = reply.said;
  const late = fresh.filter((delivery) => !acknowledged.includes(delivery));
  // It was too late for these. Those that still count come again.
  for (const delivery of late) delete jobs[delivery];
  if (late.length > 0) await save();
  for (const delivery of fresh) if (jobs[delivery]) begin(delivery);
  // These come once, and aren't kept: nobody waits for anything.
  for (const { body } of events) {
    const { event, delivery, channel, messages } = body;
    const other = { channel_message: overheard, trigger: arrived }[event];
    if (!other || !acknowledged.includes(delivery)) continue;
    for (const message of messages) {
      void other(message, channel).catch(console.error);
    }
  }
}
`;
