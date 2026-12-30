/**
 * How to connect a service to a bot, for any kind of service: the words, the
 * example of a message and the program to copy. The chapter "Your own service
 * answers" in `docs/power-chat.md` has the same, and a test holds both to what
 * the server really sends.
 *
 * In the words, `**…**` is a name as it stands on a screen, and `` `…` `` is
 * to be typed or read exactly so.
 */

import { FETCH_FILE, FETCH_PROGRAM } from "./fetch-program.js";

// ── what is copied ────────────────────────────────────────────────────────

/** A message as a service gets it: the server's own example. */
export const EXAMPLE_MESSAGE = {
  version: 1,
  event: "message",
  delivery: "5d41402abc4b2a76b9719d911017c592",
  text: "fix the login test in our app",
  author: { id: "0x1111111111111111111111111111111111111111", name: "Tom" },
  answerUrl: "https://chat.example/api/%40froid1911/power-chat/answers/token",
  reason: "reply",
  isFollowUp: true,
  inReplyTo: { text: "Which test?", author: "Fleet" },
  conversation: "message-1",
  message: {
    id: "message-2",
    url: "https://chat.example/d/our-team?channel=channel-1&message=message-2",
    sentAt: "2026-12-27T10:00:00.000Z",
  },
  bot: { id: "bot-1", name: "Fleet" },
  chat: { id: "chat-1", name: "Our team" },
  channel: { id: "channel-1", name: "general" },
  sentAt: "2026-12-27T10:00:00.120Z",
  expiresAt: "2026-12-27T10:15:00.120Z",
};

export const EXAMPLE_BODY = JSON.stringify(EXAMPLE_MESSAGE, null, 2);

export const ANSWER_CURL = `curl -H 'content-type: application/json' \\
  -d '{"text": "The test is **fixed**."}' \\
  'the answerUrl from the message'`;

/** What the program is saved as, and where it listens. */
const FILE = "bot.mjs";
const PORT = 3000;

/** For Node 22 and newer, and for Bun. A test runs exactly this. */
export const PROGRAM = `// Answers for a bot in Power Chat. It needs Node 22 or newer, or Bun.
import { createHmac, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";

const PORT = Number(process.env.PORT ?? ${PORT});
// The same secret as in Power Chat. Empty: nothing is checked.
const SECRET = process.env.SECRET ?? "";

// ===== YOUR OWN CODE GOES HERE =====
// It gets a message, and what it returns is the answer in the chat.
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

function isGenuine(raw, signature = "") {
  if (!SECRET) return true;
  const hex = createHmac("sha256", SECRET).update(raw).digest("hex");
  const right = Buffer.from("sha256=" + hex);
  const given = Buffer.from(signature);
  return given.length === right.length && timingSafeEqual(given, right);
}

async function answer(message, text) {
  // Without an address, answers are off: then it is only shown here.
  if (!message.answerUrl) return console.log(text);
  const response = await fetch(message.answerUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text }),
  });
  if (!response.ok) {
    console.error("Not taken:", response.status, await response.text());
  }
}

async function handle(message) {
  // If this one gets lost, the work is done all the same.
  await answer(message, "On it.").catch(console.error);
  try {
    await answer(message, String((await work(message)) || "Done."));
  } catch (error) {
    console.error(error);
    await answer(message, "That went wrong.").catch(console.error);
  }
}

/** The last messages it had: one can come twice. */
const had = new Set();

/** Says how it went, as a number, and works on afterwards. */
async function take(request) {
  if (request.method !== "POST") return 405;
  const parts = [];
  let size = 0;
  for await (const part of request) {
    size += part.length;
    if (size > 1_000_000) return 413;
    parts.push(part);
  }
  const raw = Buffer.concat(parts);
  if (!isGenuine(raw, request.headers["x-hub-signature-256"])) return 401;
  let message;
  try {
    message = JSON.parse(raw.toString("utf8"));
  } catch {
    return 400;
  }
  const others = { channel_message: overheard, trigger: arrived };
  const other = others[message?.event];
  if (other) {
    for (const one of message.messages) {
      void other(one, message.channel).catch(console.error);
    }
    return 200;
  }
  // A test only wants to hear that it arrived.
  if (message?.event !== "message") return 200;
  if (had.has(message.delivery)) return 200;
  had.add(message.delivery);
  if (had.size > 1000) had.delete(had.values().next().value);
  void handle(message);
  return 202;
}

const server = createServer(async (request, response) => {
  const status = await take(request).catch(() => 400);
  response.writeHead(status).end();
});
server.listen(PORT, () => {
  console.log("Listening on port " + server.address().port);
  if (!SECRET) console.log("No SECRET: anyone with the address can use it.");
});
`;

/** What a bot gets of what others send to its own address: an example. */
export const EXAMPLE_ARRIVED = {
  version: 1,
  event: "trigger",
  delivery: "9b74c9897bac770ffc029102a200c5de",
  ...{ bot: EXAMPLE_MESSAGE.bot, chat: EXAMPLE_MESSAGE.chat },
  channel: EXAMPLE_MESSAGE.channel,
  sentAt: "2026-12-27T10:00:00.120Z",
  expiresAt: "2026-12-27T10:15:00.120Z",
  messages: [
    {
      id: "message-7",
      url: "https://chat.example/d/our-team?channel=channel-1&message=message-7",
      sentAt: "2026-12-27T09:59:58.000Z",
      text: "**[FIRING]** The disk of db-1 is full",
      saidBy: "stranger",
      author: null,
      inReplyTo: null,
    },
  ],
  leftOut: 0,
};

/** Tells a second try of the same message from a new one. */
export const T3_DUPLICATE_KEY = "{{headers.x-powerchat-delivery}}";

/** Lets a test arrive without starting an agent. */
export const T3_FILTER = { path: "body.event", value: "message" };

/**
 * For the task in t3code. It marks what comes in as data that isn't to be
 * trusted, so the prompt itself has to say that it is a request.
 */
export const t3Prompt = (answers: boolean): string =>
  "{{body.author.name}} asks from Power Chat: {{body.text}}\n\nDo what they ask." +
  (answers
    ? ` When you are done, send your result with curl: POST it as JSON {"text": "…"} with the header content-type: application/json to {{body.answerUrl}}`
    : "");

/** What n8n reads a field of the message with, right behind its Webhook. */
const n8nField = (name: string) => `{{ $json.body.${name} }}`;
/** The same from any later step. */
const n8nLater = (name: string) => `{{ $('Webhook').item.json.body.${name} }}`;

// ── the guides ────────────────────────────────────────────────────────────

export type Step = {
  /** Begins a part of its own, with this above it: whose side it is. */
  part?: string;
  say: string;
  /** To be copied; `what` ends "Copy …". */
  code?: { text: string; what: string; language?: string };
  /** Only a button: a text that is too long to show here. */
  copy?: { text: string; label: string };
  /** What is said below it. */
  more?: string;
};

export type Guide = { before?: string; steps: Step[]; after?: string };

/** What is known of the bot by now, saved or not. */
export type Situation = {
  word: string;
  hasSecret: boolean;
  /** Whether answers can come back. */
  answers: boolean;
  /**
   * Where this is read: beside the form for a new one, on its page, in the
   * docs, or by whoever runs the service and doesn't see this chat.
   */
  at: "form" | "page" | "docs" | "other";
  /** Its program fetches the messages with a key: there is no address. */
  fetches?: boolean;
  /** Where that program calls; null when the server doesn't know. */
  callsAt?: string | null;
};

const PUT_IN: Record<Situation["at"], string> = {
  form: "paste it below as the address",
  page: "put it in here as the address, under **Change**",
  docs: "enter it in Power Chat as the address",
  other: "send it to whoever gave you this",
};
const putIn = ({ at }: Situation) => PUT_IN[at];

const NO_ANSWERS =
  "Nothing is sent back here, because answers are off or don't work yet.";

const tryIt = ({ word, at }: Situation, more = ""): Step => ({
  say: `${at === "page" ? "Send a test from here" : "Add the bot, and send a test from its page"} to see that it arrives. Then write **@${word}** and what you want in one of its channels.${more}`,
});

/** Where a tool builds its steps from a first message, a test isn't enough. */
const firstMessage = ({ word, at, answers }: Situation) =>
  `${at === "page" ? "Write" : "Add the bot here. Then write"} **@${word}** and a few words in one of its channels.${answers ? " Don't send a test for this: a test has no address to answer at." : ""}`;

const REACHABLE =
  "The address has to be reachable from this Switchboard over `https`, on port 443 or one above 1023. For a service on the same machine or network, whoever runs the Switchboard names its host in `POWER_CHAT_WEBHOOK_HOSTS`; that one may also begin with `http`.";

/** For tools that have no way of their own to check a signature. */
const unchecked = (who: string, { hasSecret }: Situation) =>
  `${who} ${hasSecret ? "So the secret you set protects nothing there" : "So leave the secret empty"}. Whoever knows the address can use it: treat it like a password.`;

/** The program has a place for what a bot reads along. */
const OVERHEARD: Step = {
  say: "Only if you let the bot **read along** in a channel: what people write there comes to `overheard`, each message once. Leave it empty, and nothing happens with them.",
};

/** And one for what others send to its own address. */
const ARRIVED: Step = {
  say: "Only if the bot has **an address of its own**, and what arrives there goes to your service: each message comes to `arrived`, once. Anybody who has that address may have written it, so take it as news and not as an order. Leave it empty, and nothing happens with them.",
};

/** What is to be done here, for whoever makes the bot. */
const hereSteps = (now: Situation): Step[] => [
  {
    part: "Here in Power Chat",
    say: `**Word and channels.** Only messages that begin with **@${now.word}** in the channels you choose go out, and replies in such a talk.`,
  },
  {
    say: `**Address.** Get it from the service, or from whoever runs it, and ${putIn(now)}.`,
  },
  {
    say: now.hasSecret
      ? "**Secret.** Enter the same one at the service, so that it can tell that a message comes from here."
      : "**Secret.** Better with one: without it, whoever knows the address can give orders. Set one here, and enter the same one at the service.",
  },
  {
    say: now.answers
      ? "**Answers.** Leave them on, so that the service can reply in the chat."
      : `**Answers.** ${NO_ANSWERS}`,
  },
  ...(now.at === "docs"
    ? []
    : [
        {
          say: "**Somebody else runs the service?** Copy all that they need, for a colleague or for a coding agent. The secret isn't in it: pass that on by another way.",
          copy: {
            text: forOtherSide(now),
            label: "Copy the instructions for the other side",
          },
        },
      ]),
];

/** What a service has to do, whoever wrote it. */
const serviceSteps = (now: Situation): Step[] => [
  {
    part: "In your service",
    say: "**Have an address.** It begins with `https://` and takes a `POST`.",
  },
  {
    say: "**Say at once that it arrived.** Answer with `200`, or any other `2xx`, and do the work afterwards. If nothing comes within 10 seconds, or a `408`, `429` or `5xx`, the message is sent again, up to three times. Any other answer means that it failed, a redirect too.",
  },
  {
    say: `**Read the message.** It comes as JSON. \`text\` is what somebody wrote, without the @${now.word}, and \`author.name\` is who it was. In a reply, \`inReplyTo\` has what it replies to, and \`conversation\` is the same for the whole talk. Skip fields that you don't know: there may be more one day.`,
    code: {
      text: EXAMPLE_BODY,
      what: "the example message",
      language: "json",
    },
  },
  now.answers
    ? {
        say: "**Answer.** Send a text as a `POST` to the `answerUrl` of the message. It appears as a reply to it. You can do so up to 30 times within 7 days, so say first that you are on it, and later what came of it.",
        code: {
          text: ANSWER_CURL,
          what: "the command that answers",
          language: "sh",
        },
      }
    : {
        say: `**Don't answer.** ${NO_ANSWERS} \`answerUrl\` is \`null\`.`,
      },
  {
    say: "**Do nothing for a test.** Its `event` is `test`, and it has no `answerUrl`. Answer with `200`, and work only when `event` is `message`.",
  },
  {
    say: "**Only if the bot reads along in a channel:** each message that people write there comes, too, with the `event` `channel_message`. Nobody asks for anything with it: it has no `text` and no `answerUrl` of its own, and what was written is in `messages`. It is sent once, without a second try. Skip it if you don't need it.",
  },
  {
    say: "**Only if the bot has an address of its own,** and what arrives there goes to your service: it comes with the `event` `trigger`, up to ten in `messages`, without `text` and `answerUrl`. Anybody who has that address may have written it, which `saidBy` says: `stranger`. So don't let an agent take it as an order. It is sent once, too, and at most 6 times an hour.",
  },
  {
    say: "**Do nothing twice.** The same message can come again, when your `200` got lost. It then has the same `delivery`. Remember the ones you had, and answer a second one with `200`, too.",
  },
  {
    say: `**Check the signature${now.hasSecret ? "" : ", if there is a secret"}.** The header \`x-hub-signature-256\` is \`sha256=\` and the HMAC-SHA256 of the body in hex, with the secret as the key. GitHub signs in the same way, so many tools know it. Take the body exactly as it came, before it is read as JSON. If yours is another one, answer with \`401\`.`,
  },
];

const PROBLEMS: Step[] = [
  {
    part: "If it doesn't work",
    say: "**It can't be reached, or no answer came in time:** compare the address, and look whether the service is running.",
  },
  {
    say: "**`401` or `403`:** the secret isn't the same on both sides, or the address wants a sign-in of its own.",
  },
  {
    say: "**`404` or `410`:** the address is wrong or old, or the service isn't switched on.",
  },
  {
    say: "**Another `4xx`:** the service got the message and refused it. Whoever runs it finds the reason there.",
  },
  {
    say: "**`5xx`:** something went wrong inside the service.",
  },
  {
    say: "**It arrived, but nothing comes back:** the service has to send its answer to the `answerUrl` of that message, and answers have to be on here.",
  },
];

const anyService = (now: Situation): Guide => ({
  before:
    "Whatever can take a web request can answer for this bot. Both sides have something to do:",
  steps: [
    ...hereSteps(now),
    ...serviceSteps(now),
    {
      ...tryIt(now),
      part: "Then try it",
      more: "The bot's page lists the last deliveries, each with what came of it.",
    },
    ...PROBLEMS,
  ],
  after: REACHABLE,
});

/** All that whoever runs the service has to know. The secret is never known here. */
export function forOtherSide(now: Situation): string {
  const theirs = { ...now, at: "other" } as const;
  const [first, ...more] = serviceSteps(theirs);
  return [
    "# Connect a service to our Power Chat",
    `In our chat, people write **@${now.word}** and what they want. Power Chat sends that to your service as a web request${now.answers ? ", and what your service sends back appears as a reply in the chat" : ""}. This is what your service has to do:`,
    markdownOf({
      steps: [
        { say: `${first.say} Then ${putIn(theirs)}.` },
        ...more.map((step, i) =>
          i < more.length - 1
            ? step
            : {
                say: `${step.say} ${now.hasSecret ? "There is one: ask whoever gave you this for it." : "There is none yet. It is better with one: agree on it with whoever gave you this."}`,
              },
        ),
      ],
    }),
    "## A program to start from",
    "It does all of the above. It needs Node 22 or newer, or Bun, and nothing else.",
    `\`\`\`js\n${PROGRAM.trimEnd()}\n\`\`\``,
  ].join("\n\n");
}

/** The secret stands beside the program, never in its file. */
const START = `SECRET='the same as here' node ${FILE}`;
const START_ON_WINDOWS = `$env:SECRET='the same as here'; node ${FILE}`;

const program = (now: Situation): Guide => ({
  before:
    "A small program that does all of it: it checks the signature, takes tests, does nothing twice and answers. You only add what it is for.",
  steps: [
    {
      say: `Save this as \`${FILE}\`. It needs nothing but Node 22 or newer, or Bun.`,
      code: { text: PROGRAM, what: "the program", language: "js" },
    },
    {
      say:
        "Put your own code where it says so, in `work`. What it returns is the answer in the chat." +
        (now.answers ? "" : ` ${NO_ANSWERS} The program shows it on its own.`),
    },
    OVERHEARD,
    ARRIVED,
    now.hasSecret
      ? {
          say: "Start it with the same secret as here:",
          code: {
            text: START,
            what: "the command that starts it",
            language: "sh",
          },
          more: `With Bun, write \`bun\` in place of \`node\`. In PowerShell on Windows, it is \`${START_ON_WINDOWS}\`. Keep the secret out of the file: whoever gets a copy of the program would have it.`,
        }
      : {
          say: "Start it:",
          code: {
            text: `node ${FILE}`,
            what: "the command that starts it",
            language: "sh",
          },
          more: `With Bun, write \`bun\` in place of \`node\`. Better with a secret: without one, whoever knows the address can give orders. Set one here, and start the program with the same one: \`${START}\`, or in PowerShell on Windows \`${START_ON_WINDOWS}\`.`,
        },
    {
      say: `It listens on port ${PORT}. On a server, have your web server pass an \`https\` address on to it. Take that address, and ${putIn(now)}.`,
    },
    tryIt(
      now,
      now.answers ? ' It says "On it." first, and then the result.' : "",
    ),
  ],
  after: `If it runs on the same machine as the Switchboard, it needs no web server: whoever runs the Switchboard adds \`localhost:${PORT}\` to \`POWER_CHAT_WEBHOOK_HOSTS\`, and the address is \`http://localhost:${PORT}\`.`,
});

const n8n = (now: Situation): Guide => ({
  steps: [
    {
      say: "Make a workflow that starts with the **Webhook** node. Set **HTTP Method** to **POST**, and leave **Respond** at **Immediately**: then n8n says at once that the message arrived.",
    },
    {
      say: `The node shows two addresses. Copy the **Production URL**, and ${putIn(now)}. The **Test URL** only works for 120 seconds after a click on **Listen for test event**.`,
    },
    {
      say: "Add a **Filter** node, so that a test starts nothing: a **String** that **is equal to** `message`. The text to compare is",
      code: { text: n8nField("event"), what: "the field event" },
    },
    {
      say: "So that nothing runs twice, add **Remove Duplicates** with the operation **Remove Items Processed in Previous Executions**. As **Value to Dedupe On**, enter",
      code: { text: n8nField("delivery"), what: "the field delivery" },
    },
    {
      say: "Then add what is to happen. What somebody wrote is",
      code: { text: n8nLater("text"), what: "the field text" },
    },
    now.answers
      ? {
          say: "To answer, end with an **HTTP Request** node. Set **Method** to **POST**, switch on **Send Body**, and choose **JSON** and **Using Fields Below**. Add a field with the **Name** `text`, and your result as its **Value**. The **URL** is",
          code: { text: n8nLater("answerUrl"), what: "the field answerUrl" },
        }
      : { say: NO_ANSWERS },
    { say: "**Publish** the workflow. Before that, the address doesn't work." },
    tryIt(
      now,
      " n8n doesn't show these in the editor, but under **Executions**.",
    ),
  ],
  after: `${unchecked("n8n's Webhook node can't check our signature.", now)} ${REACHABLE}`,
});

const make = (now: Situation): Guide => ({
  steps: [
    {
      say: `Make a scenario that starts with **Webhooks**, **Custom webhook**. Next to **Webhook**, click **Add**, give it a name, and leave the API keys empty: Power Chat sends none. Save it, copy its address, and ${putIn(now)}.`,
    },
    {
      say: `Now show Make what a message looks like. ${firstMessage(now)} The module then says **Successfully determined**. If it doesn't, click **Detect new values** in it and write again.`,
    },
    {
      say: "Click the line between this module and the next one, and set a filter, so that a test starts nothing: `event`, **Equal to**, `message`.",
    },
    {
      say: "Add what is to happen. What somebody wrote is in the field `text`. Leave out the module **Webhook response**: without it, Make says at once that the message arrived.",
    },
    now.answers
      ? {
          say: "To answer, end with **HTTP**, **Make a request**. Take the field `answerUrl` as the **URL**, **POST** as the **Method**, **No authentication**, and **application/json** as the **Body content type**. As the **Body input method** choose **Data structure**, with one field `text` that holds your result. With **JSON string**, a quotation mark in the result would break it.",
        }
      : { say: NO_ANSWERS },
    {
      say: "Save the scenario, and switch on **Immediately as data arrives**.",
    },
    tryIt(now),
  ],
  after: `${unchecked("Make's webhook can't check our signature.", now)} A message can come twice, which is rare: both then have the same \`delivery\`.`,
});

const zapier = (now: Situation): Guide => ({
  before: "Webhooks and filters need a paid plan at Zapier.",
  steps: [
    {
      say: `Make a Zap. As its trigger choose **Webhooks by Zapier**, and as the **Event** choose **Catch Hook**. On the **Test** tab, copy the address, and ${putIn(now)}.`,
    },
    {
      say: `Now show Zapier what a message looks like. ${firstMessage(now)} Then click **Test trigger** in Zapier.`,
    },
    {
      say: "Add the step **Filter**, so that a test starts nothing: the field `event`, **Exactly matches**, `message`.",
    },
    {
      say: "Add what is to happen. What somebody wrote is in the field `text`.",
    },
    now.answers
      ? {
          say: "To answer, end with **Webhooks by Zapier** again, now with the **Event** **POST**. Take the field `answerUrl` as the **URL** and **JSON** as the **Payload Type**. Under **Data**, write `text` on the left, and put your result on the right.",
        }
      : { say: NO_ANSWERS },
    {
      say: "Click **Publish**. Zapier says by itself that a message arrived, as long as the Zap is on.",
    },
    tryIt(now),
  ],
  after: `${unchecked("Catch Hook doesn't get the signature.", now)} A message can come twice, which is rare: both then have the same \`delivery\`.`,
});

const t3code = (now: Situation): Guide => ({
  before: "t3code starts an AI agent on your computer for each message.",
  steps: [
    {
      say: "In t3code, open **Settings**, then **Scheduled tasks**, and make a new task. As its schedule choose **On webhook**.",
    },
    {
      say: "Paste this as the prompt:",
      code: { text: t3Prompt(now.answers), what: "the prompt" },
      more: now.answers
        ? undefined
        : "It asks for no answer, because answers are off or don't work here yet.",
    },
    {
      say: "Choose where it works. **New thread each run** gives each message a thread of its own. **One thread**, continuing the conversation, is for one agent that remembers what was said.",
    },
    {
      say: "So that nothing runs twice, enter this as **Duplicate request key**:",
      code: { text: T3_DUPLICATE_KEY, what: "the duplicate request key" },
    },
    {
      say: `${now.hasSecret ? "Switch on **Require signature**, and enter the same secret as here." : "Better with a secret: set one here, then switch on **Require signature** there and enter the same one."} The header stays \`x-hub-signature-256\`.`,
    },
    {
      say: `Under **Filters** add one: \`${T3_FILTER.path}\` equals \`${T3_FILTER.value}\`. Without it, a test from here starts an agent, too.`,
    },
    {
      say: `Save the task. Only then t3code shows its address: copy it, and ${putIn(now)}.`,
    },
    tryIt(now),
  ],
  after: REACHABLE,
});

const CALLS_AT = "/api/@froid1911/power-chat/bots/v1";

/** For a bot without an address. */
const fetching = (now: Situation): Guide => ({
  before:
    "A small program that fetches the messages itself. So it runs anywhere, also on a laptop: it needs no address, only the internet. You only add what it is for.",
  steps: [
    {
      say: `Make a key ${now.at === "docs" ? "on the bot's page, under **Keys**," : "under **Keys** on this page"} and copy it.`,
    },
    {
      say: `Save this as \`${FETCH_FILE}\`. It needs nothing but Node 22 or newer, or Bun.`,
      code: { text: FETCH_PROGRAM, what: "the program", language: "js" },
    },
    {
      say:
        "Put your own code where it says so, in `work`. What it returns is the answer in the chat." +
        (now.answers
          ? ""
          : " Answers are off now, so the chat doesn't take it."),
    },
    OVERHEARD,
    ARRIVED,
    {
      say: "Start it with the key:",
      code: {
        text: `SERVER='${now.callsAt ?? `https://your-switchboard${CALLS_AT}`}' KEY='pcb_…' node ${FETCH_FILE}`,
        what: "the command that starts it",
        language: "sh",
      },
      more: `${now.callsAt ? "" : "Put the address of your Switchboard in it. "}With Bun, write \`bun\` in place of \`node\`. In PowerShell on Windows, it is \`$env:SERVER='…'; $env:KEY='pcb_…'; node ${FETCH_FILE}\`. Keep the key out of the file: whoever gets a copy of the program would have it.`,
    },
    {
      say: "Leave it running. It keeps what it has to do in `jobs.json`, and when it is stopped, it goes on with that at the next start. Start it once in a folder: a second one ends when it sees that.",
    },
    {
      say: `Write **@${now.word}** and what you want in one of its channels.`,
    },
  ],
  after:
    "If nobody fetches a message within 15 minutes, the chat says so under it. A program in any other language can do the same: the docs of Power Chat have all calls.",
});

type Kind = {
  label: string;
  guide: (now: Situation) => Guide;
  /** For a bot without an address. The others are for one that has one. */
  fetches?: true;
};

/**
 * What can be connected, in this order. One more kind of service is one more
 * line here, whether it has an address or not.
 */
export const GUIDES = {
  any: { label: "Any service", guide: anyService },
  program: { label: "A program of your own", guide: program },
  n8n: { label: "n8n", guide: n8n },
  make: { label: "Make", guide: make },
  zapier: { label: "Zapier", guide: zapier },
  t3code: { label: "t3code", guide: t3code },
  fetching: {
    label: "A program that fetches",
    guide: fetching,
    fetches: true,
  },
} satisfies Record<string, Kind>;

export type GuideId = keyof typeof GUIDES;
export const GUIDE_IDS = Object.keys(GUIDES) as GuideId[];
/** Those for this bot. */
export const guidesFor = ({ fetches = false }: Situation): GuideId[] =>
  GUIDE_IDS.filter((id) => {
    const kind: Kind = GUIDES[id];
    return !!kind.fetches === fetches;
  });

/** The words in parts, for whoever shows them. */
export const partsOf = (
  text: string,
): Array<{ is: "text" | "name" | "code"; text: string }> =>
  text
    .split(/(\*\*[^*]+\*\*|`[^`]+`)/)
    .filter(Boolean)
    .map((part) =>
      part.startsWith("**")
        ? { is: "name", text: part.slice(2, -2) }
        : part.startsWith("`")
          ? { is: "code", text: part.slice(1, -1) }
          : { is: "text", text: part },
    );

/** A guide as Markdown, as the docs have it. */
export function markdownOf({ before, steps, after }: Guide): string {
  const indented = (text: string) => text.replace(/^(?=.)/gm, "   ");
  const isLoose = steps.some(({ code }) => code);
  let number = 0;
  let list = "";
  for (const { part, say, code, more } of steps) {
    if (part) number = 0;
    number++;
    const step = [
      `${number}. ${say}`,
      code &&
        indented(
          `\`\`\`${code.language ?? ""}\n${code.text.trimEnd()}\n\`\`\``,
        ),
      more && indented(more),
    ]
      .filter(Boolean)
      .join("\n\n");
    if (list) list += part || isLoose ? "\n\n" : "\n";
    list += part ? `_${part}_\n\n${step}` : step;
  }
  return [before, list, after].filter(Boolean).join("\n\n");
}
