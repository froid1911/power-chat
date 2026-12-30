/**
 * Turns what services send into the Markdown that messages show: Discord's
 * and Slack's formats, GitHub's events, and plain text. Only pure functions:
 * nothing here knows of a chat.
 *
 * The formats, as their owners describe them:
 * https://docs.discord.com/developers/resources/webhook#execute-webhook
 * https://docs.slack.dev/messaging/formatting-message-text/
 * https://docs.github.com/en/webhooks/webhook-events-and-payloads
 */
import {
  addressIn,
  bold,
  link,
  visible,
  words,
  wordsInLines,
} from "../../editors/power-chat/lib/webhook-words.js";
export { visible, words, wordsInLines };
import {
  checkedCard,
  packCard,
} from "../../editors/power-chat/lib/webhook-card.js";
import { plainText } from "../../editors/power-chat/lib/message-text.js";
import { MAX_MESSAGE_LENGTH } from "../../document-models/message-bucket/v1/modules/messages.js";

/** How the sender wants to hear that it was taken. */
export type Answers = "DISCORD" | "OK";

export type Reading =
  | {
      is: "message";
      kind: string;
      text: string;
      answers: Answers;
      fallback?: string;
    }
  /** Understood, and nothing the chat shows. */
  | { is: "ignored"; kind: string; reason: string }
  | { is: "refused"; kind: string | null; reason: string };

export type Delivered = {
  raw: Uint8Array;
  /** In lower case. */
  headers: Record<string, string | undefined>;
};

type Fields = Record<string, unknown>;

/** No more than this of any one text is looked at. */
const MOST = MAX_MESSAGE_LENGTH * 2;
/** Discord takes 10 embeds, Slack 50 blocks. */
const MAX_PARTS = 50;
const MAX_COMMITS = 5;
/** How far Slack moves a list in. */
const MAX_INDENT = 8;
/** How much of what a stranger wrote is shown. */
const EXCERPT = 300;
const EXCERPT_LINES = 6;

/** The text, or its beginning with "…" where it is longer. */
export function cut(text: string, most = MAX_MESSAGE_LENGTH): string {
  const whole = text.trim();
  if (whole.length <= most) return whole;
  const upTo = (length: number) =>
    // Not through the middle of an emoji.
    whole
      .slice(0, length)
      .replace(/[\uD800-\uDBFF]$/, "")
      .trimEnd() + "…";
  const endsInCode = (part: string) => part.split("```").length % 2 === 0;
  const short = upTo(most - 1);
  if (!endsInCode(short)) return short;
  // Cut within a block of code, it still has to end. The block may have begun
  // in what is cut away to make room for that.
  const shorter = upTo(most - 5);
  return endsInCode(shorter) ? `${shorter}\n\`\`\`` : shorter;
}

const textIn = (value: unknown): string =>
  typeof value === "string" ? value.slice(0, MOST).trim() : "";
const fieldsIn = (value: unknown): Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Fields)
    : {};
const listIn = (value: unknown, most = MAX_PARTS): Fields[] =>
  Array.isArray(value) ? value.slice(0, most).map(fieldsIn) : [];
const lines = (...parts: string[]) => parts.filter(Boolean).join("\n");

// ── words of strangers ────────────────────────────────────────────────────

/** What stands under the rest and isn't Markdown there. */
const small = (text: string) => {
  const line = words(text);
  return line && !line.includes("*") ? `*${line}*` : line;
};

/** The beginning of what someone wrote, as a quote. */
function excerpt(body: unknown): string {
  const written = textIn(body).replace(/<!--[^]*?(?:-->|$)/g, "");
  const said = visible(plainText(written))
    .split("\n")
    .map((line) => line.trimEnd())
    .filter(Boolean);
  const kept = said.slice(0, EXCERPT_LINES).join("\n");
  const short = cut(kept, EXCERPT);
  if (!short) return "";
  const more = said.length > EXCERPT_LINES && !short.endsWith("…") ? "…" : "";
  return wordsInLines(short + more).replace(/^/gm, "> ");
}

// ── Discord ───────────────────────────────────────────────────────────────

/** People, channels, emoji and times by Discord's numbers, which say nothing here. */
const discordText = (value: unknown) =>
  textIn(value)
    .replace(/<@[!&]?\d+>/g, "someone")
    .replace(/<#\d+>/g, "a channel")
    .replace(/<a?(:\w+:)\d+>/g, "$1")
    .replace(/<t:(-?\d{1,12})(?::[a-zA-Z])?>/g, (whole, seconds: string) =>
      timeOf(Number(seconds) * 1000, whole),
    );

function timeOf(ms: number, otherwise: string): string {
  const at = new Date(ms);
  if (Number.isNaN(at.getTime())) return otherwise;
  return `${at.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

function embedText(embed: Fields): string {
  const author = fieldsIn(embed.author);
  const footer = fieldsIn(embed.footer);
  const image = fieldsIn(embed.image);
  const title = discordText(embed.title).replace(/\s+/g, " ");
  return lines(
    link(words(textIn(author.name)), addressIn(author.url)),
    title && bold(link(title, addressIn(embed.url))),
    discordText(embed.description),
    ...listIn(embed.fields).map((field) => {
      const name = bold(discordText(field.name));
      const value = discordText(field.value);
      // Inline ones stand side by side there: one line each is as short.
      return field.inline === true && !value.includes("\n")
        ? [name, value].filter(Boolean).join(": ")
        : lines(name, value);
    }),
    // One that came along as a file has an address of attachment://.
    addressIn(image.url) ?? "",
    small(textIn(footer.text)),
  );
}

const discordMessage = (body: Fields) =>
  [
    discordText(body.content),
    ...listIn(body.embeds).slice(0, 10).map(embedText),
  ]
    .filter(Boolean)
    .join("\n\n");

// ── Slack ─────────────────────────────────────────────────────────────────

const ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
};
const unescaped = (text: string) =>
  text.replace(/&(?:amp|lt|gt);/g, (entity) => ENTITIES[entity]);

/** What Slack has between < and >. */
function slackTag(inside: string): string {
  const at = inside.indexOf("|");
  const to = unescaped(at < 0 ? inside : inside.slice(0, at));
  const name = at < 0 ? "" : unescaped(inside.slice(at + 1)).trim();
  if (to.startsWith("@")) return name || "someone";
  if (to.startsWith("#")) return name ? `#${name}` : "a channel";
  if (to === "!here") return "@here";
  if (to === "!channel" || to === "!everyone") return "@everyone";
  // Groups and dates bring along what to show instead.
  if (to.startsWith("!")) return name || (at < 0 ? "" : "someone");
  if (/^mailto:[^\s<>()]+$/i.test(to)) {
    return name ? `[${name.replace(/[[\]]/g, "")}](${to})` : to.slice(7);
  }
  const address = addressIn(to);
  if (address) return name ? link(name, address) : address;
  return name || to;
}

/** Slack's own marks as Markdown. */
export function slackText(value: unknown): string {
  const text = textIn(value).replace(/[\uE000-\uF8FF]/g, "");
  return text
    .split(/(```[^]*?```|`[^`\n]+`)/)
    .map((part, i) => {
      if (i % 2 === 1) return unescaped(part);
      // Set aside, so that a * in an address makes nothing bold.
      const tags: string[] = [];
      const marked = part
        .replace(/<([^<>\n]+)>/g, (_, inside: string) => {
          tags.push(slackTag(inside));
          return `\uE000${tags.length - 1}\uE001`;
        })
        .replace(
          /(?<![\p{L}\p{N}*\\])\*(?=[^\s*])([^*\n]*[^\s*])\*(?![\p{L}\p{N}*])/gu,
          "**$1**",
        )
        .replace(
          /(?<![\p{L}\p{N}~\\])~(?=[^\s~])([^~\n]*[^\s~])~(?![\p{L}\p{N}~])/gu,
          "~~$1~~",
        )
        // There it is no heading.
        .replace(/^([ \t]*)#(?=#*[ \t])/gm, "$1\\#");
      return unescaped(marked).replace(
        /\uE000(\d+)\uE001/g,
        (_, n: string) => tags[Number(n)],
      );
    })
    .join("");
}

/** A text of a block, which says itself whether it has marks. */
function slackObject(value: unknown): string {
  const { type, text } = fieldsIn(value);
  return type === "plain_text" ? wordsInLines(textIn(text)) : slackText(text);
}

/** With its blanks, which stand between one piece and the next. */
const asWritten = (value: unknown) =>
  typeof value === "string" ? visible(value.slice(0, MOST)) : "";

/** Words of a rich text, which have their style beside them and no marks. */
function richWords(value: unknown, style: Fields, isStart: boolean): string {
  const marks = [
    style.strike === true ? "~~" : "",
    style.bold === true ? "**" : "",
    style.italic === true ? "*" : "",
  ];
  return asWritten(value)
    .split("\n")
    .map((line, i) => {
      const inner = line.trim();
      if (!inner) return line;
      const isCode = style.code === true && !inner.includes("`");
      // The ( keeps "- " or "1. " in the middle of a line from being escaped.
      const said = isCode ? `\`${inner}\`` : wordsInLines(`(${inner}`).slice(1);
      const isMarked = marks.some(Boolean) && !/[*~]/.test(said);
      if (!isCode && !isMarked && (i > 0 || isStart)) return wordsInLines(line);
      const shown = isMarked
        ? marks.join("") + said + marks.toReversed().join("")
        : said;
      // Blanks stay outside: just inside the marks, these would mean nothing.
      return line.replace(inner, () => shown);
    })
    .join("\n");
}

function richPiece(piece: Fields, isStart: boolean): string {
  switch (piece.type) {
    case "text":
      return richWords(piece.text, fieldsIn(piece.style), isStart);
    case "link": {
      const name = words(textIn(piece.text));
      return slackTag(textIn(piece.url) + (name && `|${name}`));
    }
    case "emoji":
      return `:${words(textIn(piece.name))}:`;
    case "user":
    case "usergroup":
      return "someone";
    case "channel":
      return "a channel";
    case "broadcast":
      return piece.range === "here" ? "@here" : "@everyone";
    case "date":
      return (
        words(textIn(piece.fallback)) ||
        timeOf(countIn(piece.timestamp) * 1000, "")
      );
    case "color":
      return words(textIn(piece.value));
    default:
      return "";
  }
}

/** Every change of style is a piece of its own, so there may be very many. */
function richLine(part: Fields, isStart = true): string {
  let starts = isStart;
  return listIn(part.elements, MOST)
    .map((piece) => {
      const said = richPiece(piece, starts);
      if (said) starts = said.endsWith("\n");
      return said;
    })
    .join("");
}

const countIn = (value: unknown) =>
  typeof value === "number" && value > 0 ? Math.floor(value) : 0;

function richPart(part: Fields): string {
  switch (part.type) {
    case "rich_text_list": {
      const indent = "  ".repeat(Math.min(countIn(part.indent), MAX_INDENT));
      const first = countIn(part.offset) + 1;
      return listIn(part.elements, MOST)
        .map((item, i) => {
          const mark = part.style === "ordered" ? `${first + i}.` : "-";
          const said = richLine(item, false).trim();
          return `${indent}${mark} ${said.replace(/\n/g, `\n${indent}  `)}`;
        })
        .join("\n");
    }
    case "rich_text_quote":
      return richLine(part).trim().replace(/^/gm, "> ");
    case "rich_text_preformatted": {
      const code = listIn(part.elements, MOST)
        .map((piece) => asWritten(piece.text) || asWritten(piece.url))
        .join("");
      // Three of them within the code would end it.
      return `\`\`\`\n${code.replaceAll("```", "``\u200B`")}\n\`\`\``;
    }
    default:
      return richLine(part).replace(/\n$/, "");
  }
}

function blockText(block: Fields): string {
  switch (block.type) {
    case "header": {
      const title = words(textIn(fieldsIn(block.text).text));
      return title && `### ${title}`;
    }
    case "section":
      return lines(
        slackObject(block.text),
        ...listIn(block.fields).map(slackObject),
      );
    case "context":
      return listIn(block.elements)
        .map(slackObject)
        .filter(Boolean)
        .join(" · ");
    case "divider":
      return "---";
    case "image":
      return lines(
        words(textIn(fieldsIn(block.title).text)),
        addressIn(block.image_url) ?? "",
      );
    case "rich_text":
      return listIn(block.elements, MOST)
        .map(richPart)
        .filter(Boolean)
        .join("\n")
        .trim();
    // Markdown already, and not Slack's own marks.
    case "markdown":
      return textIn(block.text);
    default:
      return "";
  }
}

/** The blocks' texts; none where only lines between them are left. */
function blocksText(value: unknown): string {
  const texts = listIn(value).map(blockText).filter(Boolean);
  while (texts.at(-1) === "---") texts.pop();
  while (texts[0] === "---") texts.shift();
  return texts.join("\n\n");
}

function attachmentText(attachment: Fields): string {
  const text =
    blocksText(attachment.blocks) ||
    lines(
      slackText(attachment.pretext),
      link(
        words(textIn(attachment.author_name)),
        addressIn(attachment.author_link),
      ),
      bold(link(slackText(attachment.title), addressIn(attachment.title_link))),
      slackText(attachment.text),
      ...listIn(attachment.fields).map((field) => {
        const name = bold(slackText(field.title));
        const value = slackText(field.value);
        return field.short === true && !value.includes("\n")
          ? [name, value].filter(Boolean).join(": ")
          : lines(name, value);
      }),
      addressIn(attachment.image_url) ?? "",
      small(unescaped(textIn(attachment.footer))),
    );
  return text || slackText(attachment.fallback);
}

const slackMessage = (body: Fields) =>
  [
    // Next to blocks, the text is only what a notification shows.
    blocksText(body.blocks) || slackText(body.text),
    ...listIn(body.attachments).map(attachmentText),
  ]
    .filter(Boolean)
    .join("\n\n");

// ── GitHub ────────────────────────────────────────────────────────────────

type News = string | { ignored: string };

/** A page of the repository that the news is about, and of no other place. */
function pageOf(repository: Fields, to: unknown): string | null {
  const name = textIn(repository.full_name);
  const address = addressIn(to);
  if (!address || !/^[\w.-]+\/[\w.-]+$/.test(name)) return null;
  const { protocol, pathname } = new URL(address);
  const inside = `${pathname}/`
    .toLowerCase()
    .startsWith(`/${name.toLowerCase()}/`);
  return protocol === "https:" && inside ? address : null;
}

const NAMES_OF_REVIEWS: Record<string, string> = {
  approved: "approved",
  changes_requested: "asked for changes in",
  commented: "reviewed",
};

/** What each event says, or why it says nothing. */
const GITHUB: Record<string, (body: Fields) => News> = {
  ping(body) {
    const where =
      repositoryOf(body) ||
      bold(words(textIn(fieldsIn(body.organization).login)));
    return `GitHub is connected. News${where && ` of ${where}`} will show up here.`;
  },

  push(body) {
    const repository = fieldsIn(body.repository);
    const ref = textIn(body.ref);
    const isTag = ref.startsWith("refs/tags/");
    const name = `${isTag ? "tag" : "branch"} ${bold(words(ref.replace(/^refs\/(?:heads|tags)\//, "")))}`;
    const who = bold(words(textIn(fieldsIn(body.pusher).name))) || by(body);
    const where = inRepository(body);
    if (body.deleted === true) return `${who} deleted the ${name}${where}`;
    if (isTag) return `${who} pushed the ${name}${where}`;
    const all = Array.isArray(body.commits) ? body.commits : [];
    const commits = listIn(all.slice(0, MAX_COMMITS));
    if (commits.length === 0) {
      return body.created === true
        ? `${who} created the ${name}${where}`
        : `${who} moved the ${name}${where}`;
    }
    const count = all.length === 1 ? "1 commit" : `${all.length} commits`;
    return lines(
      `${who} ${body.forced === true ? "force-pushed" : "pushed"} ${link(count, pageOf(repository, body.compare))} to the ${name}${where}`,
      ...commits.map((commit) => {
        const id = words(textIn(commit.id).slice(0, 7));
        const [title] = textIn(commit.message).split("\n");
        const author = words(textIn(fieldsIn(commit.author).name));
        return `- ${link(id, pageOf(repository, commit.url))} ${words(cut(title, 120))}${author && ` (${author})`}`;
      }),
      all.length > commits.length
        ? `- and ${all.length - commits.length} more`
        : "",
    );
  },

  pull_request(body) {
    const request = fieldsIn(body.pull_request);
    const what = `${thing(body, request)}${inRepository(body)}`;
    switch (body.action) {
      case "opened":
        return lines(
          `${by(body)} opened pull request ${what}`,
          excerpt(request.body),
        );
      case "closed":
        return `${by(body)} ${request.merged === true ? "merged" : "closed"} pull request ${what}`;
      case "reopened":
        return `${by(body)} opened pull request ${what} again`;
      case "ready_for_review":
        return `${by(body)} says that pull request ${what} is ready for review`;
      default:
        return {
          ignored:
            "Of pull requests, the chat shows only those opened, closed, merged, opened again or ready for review.",
        };
    }
  },

  pull_request_review(body) {
    const review = fieldsIn(body.review);
    const said = excerpt(review.body);
    const did = NAMES_OF_REVIEWS[textIn(review.state).toLowerCase()];
    if (body.action !== "submitted" || !did) {
      return { ignored: "Of reviews, the chat shows only new ones." };
    }
    // Every remark on a line of code comes as such a review too.
    if (did === "reviewed" && !said) {
      return {
        ignored:
          "A review without a text or a verdict isn't shown in the chat.",
      };
    }
    const request = fieldsIn(body.pull_request);
    return lines(
      `${by(body)} ${did} pull request ${thing(body, request, review.html_url)}${inRepository(body)}`,
      said,
    );
  },

  issues(body) {
    const issue = fieldsIn(body.issue);
    const what = `${thing(body, issue)}${inRepository(body)}`;
    switch (body.action) {
      case "opened":
        return lines(`${by(body)} opened issue ${what}`, excerpt(issue.body));
      case "closed":
        return `${by(body)} closed issue ${what}${issue.state_reason === "not_planned" ? " as not planned" : ""}`;
      case "reopened":
        return `${by(body)} opened issue ${what} again`;
      default:
        return {
          ignored:
            "Of issues, the chat shows only those opened, closed or opened again.",
        };
    }
  },

  issue_comment(body) {
    if (body.action !== "created") {
      return { ignored: "Of comments, the chat shows only new ones." };
    }
    const issue = fieldsIn(body.issue);
    const comment = fieldsIn(body.comment);
    const kind = issue.pull_request ? "pull request" : "issue";
    return lines(
      `${by(body)} commented on ${kind} ${thing(body, issue, comment.html_url)}${inRepository(body)}`,
      excerpt(comment.body),
    );
  },

  release(body) {
    if (body.action !== "published") {
      return { ignored: "Of releases, the chat shows only published ones." };
    }
    const release = fieldsIn(body.release);
    const name = words(
      cut(textIn(release.name) || textIn(release.tag_name), 200),
    );
    const to = pageOf(fieldsIn(body.repository), release.html_url);
    return lines(
      `${by(body)} published ${release.prerelease === true ? "pre-release" : "release"} ${link(name, to)}${inRepository(body)}`,
      excerpt(release.body),
    );
  },

  workflow_run(body) {
    const run = fieldsIn(body.workflow_run);
    const why = {
      failure: "failed",
      timed_out: "ran out of time",
      startup_failure: "couldn't start",
    }[textIn(run.conclusion)];
    if (body.action !== "completed" || !why) {
      return { ignored: "Of workflow runs, the chat shows only failed ones." };
    }
    const name =
      textIn(run.name) || textIn(fieldsIn(body.workflow).name) || "A workflow";
    const number =
      typeof run.run_number === "number" ? ` #${run.run_number}` : "";
    const branch = words(textIn(run.head_branch));
    const title = words(cut(textIn(run.display_title), 200));
    return lines(
      `${link(words(name) + number, pageOf(fieldsIn(body.repository), run.html_url))} ${why}${branch && ` on the branch ${bold(branch)}`}${inRepository(body)}`,
      title && `> ${title}`,
    );
  },
};

/** Who did it, as GitHub calls them. */
const by = (body: Fields) =>
  bold(words(textIn(fieldsIn(body.sender).login))) || "Someone";

function repositoryOf(body: Fields): string {
  const repository = fieldsIn(body.repository);
  const name = words(textIn(repository.full_name));
  return name && link(name, pageOf(repository, repository.html_url));
}
function inRepository(body: Fields): string {
  const repository = repositoryOf(body);
  return repository && ` in ${repository}`;
}

/** A pull request or an issue by its number and title. */
function thing(body: Fields, it: Fields, to: unknown = it.html_url): string {
  const number = typeof it.number === "number" ? `#${it.number} ` : "";
  return link(
    number + words(cut(textIn(it.title), 200)),
    pageOf(fieldsIn(body.repository), to),
  );
}

function githubNews(event: string, body: Fields): Reading {
  const isName = /^[a-z_]{1,40}$/.test(event);
  const called = event.replace(/_/g, " ");
  const kind = isName ? `GitHub: ${called}` : "GitHub";
  if (!Object.hasOwn(GITHUB, event)) {
    return {
      is: "ignored",
      kind,
      reason: isName
        ? `GitHub's news of the kind “${called}” isn't shown in the chat.`
        : "This kind of news from GitHub isn't shown in the chat.",
    };
  }
  // Every event that is read here comes from somewhere.
  if (
    !repositoryOf(body) &&
    !(event === "ping" && Object.keys(body).length > 0)
  ) {
    return {
      is: "refused",
      kind,
      reason: "GitHub's news doesn't say which repository it is about.",
    };
  }
  const news = GITHUB[event](body);
  return typeof news === "string"
    ? { is: "message", kind, text: cut(news), answers: "OK" }
    : { is: "ignored", kind, reason: news.ignored };
}

// ── what was sent ─────────────────────────────────────────────────────────

type Body = { fields: Fields } | { text: string } | { why: string };

const NOT_JSON =
  "The delivery says that it is JSON, but it can't be read as such.";
const NOT_TEXT = "The delivery isn't text that can be read.";
const UNKNOWN =
  "The delivery has nothing to show. Power Chat reads Discord's format (content, embeds), Slack's format (text, attachments, blocks), GitHub's events and plain text.";

function parsed(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** The fields of a form; one that holds the whole body as JSON counts as that. */
function formFields(entries: Iterable<[string, string]>): Body {
  const form: Fields = Object.fromEntries(entries);
  for (const name of ["payload_json", "payload"]) {
    const inner = form[name];
    if (typeof inner !== "string") continue;
    const body = parsed(inner);
    if (typeof body !== "object" || body === null) return { why: NOT_JSON };
    return { fields: { ...form, ...fieldsIn(body) } };
  }
  return { fields: form };
}

const READ_FIELDS =
  "payload_json payload content embeds text attachments blocks card".split(" ");

/** Whether what is called a form is one, and no text that begins like it. */
function isForm(text: string): boolean {
  if (!/^[\w[\]%.+-]+=/.test(text)) return false;
  const form = new URLSearchParams(text);
  if (READ_FIELDS.some((name) => form.has(name))) return true;
  // One with other fields has no blanks, and more than a single plain word.
  return !/\s/.test(text) && /&|%[\da-f]{2}/i.test(text);
}

async function bodyOf({ raw, headers }: Delivered): Promise<Body> {
  const type = headers["content-type"] ?? "";
  const media = type.split(";")[0].trim().toLowerCase();
  if (media === "multipart/form-data") {
    try {
      const form = await new Response(new Uint8Array(raw), {
        headers: { "content-type": type },
      }).formData();
      const texts: Array<[string, string]> = [];
      for (const [name, value] of form.entries()) {
        // Files stay out; the text around them counts.
        if (typeof value === "string") texts.push([name, value]);
      }
      return formFields(texts);
    } catch {
      return {
        why: "The delivery says that it is a form, but it can't be read as such.",
      };
    }
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(raw).trim();
  } catch {
    return { why: NOT_TEXT };
  }
  const isJson = media === "application/json" || media.endsWith("+json");
  // curl calls everything a form unless it is told otherwise.
  if (isJson || text.startsWith("{")) {
    const body = parsed(text);
    if (typeof body === "string") return { text: body };
    if (typeof body === "object" && body !== null) {
      return { fields: fieldsIn(body) };
    }
    if (isJson) return { why: text ? NOT_JSON : UNKNOWN };
  }
  if (media === "application/x-www-form-urlencoded" && isForm(text)) {
    return formFields(new URLSearchParams(text));
  }
  const isText =
    !media ||
    media.startsWith("text/") ||
    media === "application/x-www-form-urlencoded" ||
    media === "application/octet-stream";
  // eslint-disable-next-line no-control-regex
  return isText && !/[\u0000-\u0008]/.test(text) ? { text } : { why: NOT_TEXT };
}

/** What a delivery says, and how to answer it. */
export async function readDelivery(delivered: Delivered): Promise<Reading> {
  const body = await bodyOf(delivered);
  const reading = readBody(body, delivered);
  if (!("fields" in body)) return reading;
  const card = checkedCard(body.fields.card);
  if (!card) return reading;
  const text = packCard(card);
  if (!text) return reading;
  if (reading.is === "message")
    return { ...reading, text, fallback: reading.text };
  return {
    is: "message",
    kind: reading.kind ?? "Text",
    text,
    answers: body.fields.content != null ? "DISCORD" : "OK",
  };
}

function readBody(body: Body, delivered: Delivered): Reading {
  const event = delivered.headers["x-github-event"];
  if ("why" in body) {
    return {
      is: "refused",
      kind: event === undefined ? null : "GitHub",
      reason: body.why,
    };
  }
  if (event !== undefined) {
    return githubNews(event, "fields" in body ? body.fields : {});
  }
  if ("text" in body) {
    const text = cut(body.text);
    return text
      ? { is: "message", kind: "Text", text, answers: "OK" }
      : { is: "refused", kind: "Text", reason: "The delivery is empty." };
  }
  const { fields } = body;
  const has = (...names: string[]) =>
    names.some((name) => fields[name] !== undefined && fields[name] !== null);
  const discord = discordMessage(fields);
  if (discord || (has("content", "embeds") && !has("text", "blocks"))) {
    // A script that sends only a text needs no name of someone else's format.
    const kind = has("embeds", "username", "avatar_url", "allowed_mentions")
      ? "Discord"
      : "Text";
    return discord
      ? { is: "message", kind, text: cut(discord), answers: "DISCORD" }
      : { is: "refused", kind, reason: "The message has no text." };
  }
  const slack = slackMessage(fields);
  const kind = has("attachments", "blocks", "username", "channel", "icon_emoji")
    ? "Slack"
    : "Text";
  if (slack) return { is: "message", kind, text: cut(slack), answers: "OK" };
  return has("text", "attachments", "blocks")
    ? { is: "refused", kind, reason: "The message has no text." }
    : { is: "refused", kind: null, reason: UNKNOWN };
}
