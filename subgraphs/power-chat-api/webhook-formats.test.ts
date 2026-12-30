/**
 * The example bodies are the services' own: GitHub's from
 * github.com/octokit/webhooks (without the addresses that nothing reads),
 * Slack's and Discord's from their documentation, Grafana's as its Discord
 * notifier builds it.
 */
import { describe, expect, it } from "vitest";
import {
  blocksOf,
  piecesOf,
  plainText,
} from "../../editors/power-chat/lib/message-text.js";
import { linksIn } from "../../editors/power-chat/lib/links-in.js";
import examples from "./webhook-examples.json" with { type: "json" };
import {
  cut,
  readDelivery,
  slackText,
  words,
  wordsInLines,
} from "./webhook-formats.js";

const send = (
  body: unknown,
  headers: Record<string, string> = { "content-type": "application/json" },
) =>
  readDelivery({
    raw: Buffer.from(typeof body === "string" ? body : JSON.stringify(body)),
    headers,
  });
const textOf = async (...args: Parameters<typeof send>) => {
  const read = await send(...args);
  if (read.is !== "message") throw new Error(`${read.is}: ${read.reason}`);
  return read.text;
};
type Example = keyof typeof examples;
type Change = { [field: string]: unknown };
/** The example with some of its fields as something else. */
const changed = (body: unknown, change: unknown): unknown => {
  const isFields = (value: unknown): value is Change =>
    typeof value === "object" && value !== null && !Array.isArray(value);
  if (!isFields(body) || !isFields(change)) return change;
  const made = { ...body };
  for (const [name, value] of Object.entries(change)) {
    made[name] = name in body ? changed(body[name], value) : value;
  }
  return made;
};
const github = (name: Example, change: Change = {}) =>
  send(changed(examples[name], change), {
    "content-type": "application/json",
    "x-github-event": name.split(":")[0],
  });
const news = async (...args: Parameters<typeof github>) => {
  const read = await github(...args);
  if (read.is !== "message") throw new Error(`${read.is}: ${read.reason}`);
  return read.text;
};
const REPO =
  "[Codertocat/Hello-World](<https://github.com/Codertocat/Hello-World>)";

describe("Discord's format", () => {
  it("shows the text and what is embedded", async () => {
    expect(
      await send({
        content: "Hello, World!",
        tts: false,
        embeds: [
          {
            title: "Hello, Embed!",
            description: "This is an embedded message.",
          },
        ],
      }),
    ).toEqual({
      is: "message",
      kind: "Discord",
      text: "Hello, World!\n\n**Hello, Embed!**\nThis is an embedded message.",
      answers: "DISCORD",
    });
  });

  it("shows an alert of Grafana, whatever name and picture it comes with", async () => {
    const text = await textOf({
      username: "Grafana",
      avatar_url: "https://grafana.com/static/assets/img/fav32.png",
      content:
        "**Firing**\n\nValue: A=93\nLabels:\n - alertname = Disk full\n - host = db_1\nSource: https://grafana.example/alerting/grafana/abc/view",
      embeds: [
        {
          title: "[FIRING:1] Disk full (db_1)",
          type: "rich",
          url: "https://grafana.example/alerting/list",
          color: 14037554,
          footer: {
            text: "Grafana v11.2.0",
            icon_url: "https://grafana.com/static/assets/img/fav32.png",
          },
        },
        {
          title: "Disk full",
          color: 14037554,
          image: { url: "https://grafana.example/render/abc.png" },
        },
      ],
    });
    expect(text).toContain("- alertname = Disk full");
    expect(text).toContain(
      "**[[FIRING:1] Disk full (db_1)](<https://grafana.example/alerting/list>)**\n*Grafana v11.2.0*",
    );
    expect(text).toContain(
      "**Disk full**\nhttps://grafana.example/render/abc.png",
    );
    expect(text).not.toMatch(/fav32|14037554/);
    expect(plainText(text)).toContain("[FIRING:1] Disk full (db_1)\nGrafana");
  });

  it("shows fields, author and links", async () => {
    expect(
      await textOf({
        embeds: [
          {
            author: { name: "ci_bot", url: "https://ci.example/" },
            fields: [
              { name: "Branch", value: "main", inline: true },
              { name: "Log", value: "one\ntwo" },
            ],
            image: { url: "attachment://graph.png" },
          },
        ],
      }),
    ).toBe(
      "[ci\\_bot](<https://ci.example/>)\n**Branch**: main\n**Log**\none\ntwo",
    );
  });

  it("names what only Discord knows by its number", async () => {
    expect(
      await textOf({
        content: "<@!123> in <#45>: <:ship:67> at <t:1700000000:R>",
      }),
    ).toBe("someone in a channel: :ship: at 2023-11-14 22:13 UTC");
  });

  it("comes in a form too, as with files or from curl", async () => {
    const boundary = "xYz";
    const form = [
      `--${boundary}`,
      'Content-Disposition: form-data; name="payload_json"',
      "",
      JSON.stringify({ content: "With a picture", embeds: [] }),
      `--${boundary}`,
      'Content-Disposition: form-data; name="files[0]"; filename="a.png"',
      "Content-Type: image/png",
      "",
      "\u0089PNG",
      `--${boundary}--`,
      "",
    ].join("\r\n");
    expect(
      await textOf(form, {
        "content-type": `multipart/form-data; boundary=${boundary}`,
      }),
    ).toBe("With a picture");
    const urlencoded = { "content-type": "application/x-www-form-urlencoded" };
    expect(
      await textOf(
        `payload_json=${encodeURIComponent('{"content":"a & b"}')}`,
        urlencoded,
      ),
    ).toBe("a & b");
    expect(await textOf("content=Hello+there", urlencoded)).toBe("Hello there");
    expect(await textOf('{"content":"-d alone"}', urlencoded)).toBe("-d alone");
  });
});

describe("Slack's format", () => {
  it("shows the text, or the blocks instead of it", async () => {
    expect(await send({ text: "Hello, world." })).toEqual({
      is: "message",
      kind: "Text",
      text: "Hello, world.",
      answers: "OK",
    });
    expect(
      await textOf({
        text: "Danny Torrence left a 1 star review for your property.",
        blocks: [
          {
            type: "header",
            text: { type: "plain_text", text: "New *review*" },
          },
          {
            type: "section",
            text: {
              type: "mrkdwn",
              text: "Danny Torrence left the following review for your property:",
            },
          },
          { type: "divider" },
          {
            type: "section",
            block_id: "section567",
            text: {
              type: "mrkdwn",
              text: "<https://example.com|Overlook Hotel> \n :star: \n Doors had too many axe holes, guest in room 237 was far too rowdy, whole place felt stuck in the 1920s.",
            },
            accessory: {
              type: "image",
              image_url: "https://example.com/a.jpg",
              alt_text: "Haunted hotel image",
            },
          },
          {
            type: "section",
            block_id: "section789",
            fields: [{ type: "mrkdwn", text: "*Average Rating*\n1.0" }],
          },
          {
            type: "context",
            elements: [
              { type: "mrkdwn", text: "from *Booking*" },
              { type: "plain_text", text: "today_1" },
            ],
          },
          { type: "divider" },
        ],
      }),
    ).toBe(
      [
        "### New \\*review\\*",
        "Danny Torrence left the following review for your property:",
        "---",
        "[Overlook Hotel](<https://example.com/>) \n :star: \n Doors had too many axe holes, guest in room 237 was far too rowdy, whole place felt stuck in the 1920s.",
        "**Average Rating**\n1.0",
        "from **Booking** · today\\_1",
      ].join("\n\n"),
    );
  });

  it("shows blocks of rich text and of Markdown, next to others", async () => {
    const words = (text: string, style?: object) => ({
      type: "text",
      text,
      style,
    });
    const section = (...elements: object[]) => ({
      type: "rich_text_section",
      elements,
    });
    const text = await textOf({
      text: "Only for the notification",
      blocks: [
        { type: "header", text: { type: "plain_text", text: "Nightly" } },
        {
          type: "rich_text",
          elements: [
            section(
              words("Build ", { bold: true }),
              words("- 2 of 3 "),
              words("failed", { italic: true, strike: true }),
              words(" in "),
              words("a_b", { code: true }),
              words(", see "),
              { type: "link", url: "https://a.example/1", text: "the log" },
              words(" "),
              { type: "emoji", name: "eyes" },
              words(" "),
              { type: "user", user_id: "U1" },
              words(" "),
              { type: "broadcast", range: "here" },
              words("\n# 2*3*4\n"),
            ),
            {
              type: "rich_text_list",
              style: "ordered",
              offset: 2,
              elements: [section(words("three")), section(words("four"))],
            },
            {
              type: "rich_text_list",
              style: "bullet",
              indent: 1,
              elements: [section(words("- below"))],
            },
            {
              type: "rich_text_quote",
              elements: [words("one\ntwo")],
            },
            {
              type: "rich_text_preformatted",
              elements: [words("x = *p*\n  y")],
            },
          ],
        },
        { type: "markdown", text: "**Done** at _noon_" },
      ],
    });
    expect(text).toBe(
      [
        "### Nightly",
        "",
        "**Build** - 2 of 3 ~~*failed*~~ in `a_b`, see [the log](<https://a.example/1>) :eyes: someone @here",
        "\\# 2\\*3\\*4",
        "3. three",
        "4. four",
        "  - - below",
        "> one",
        "> two",
        "```",
        "x = *p*",
        "  y",
        "```",
        "",
        "**Done** at _noon_",
      ].join("\n"),
    );
    expect(plainText(text)).toContain("# 2*3*4");
  });

  it("shows all of a rich text, however often its style changes", async () => {
    const elements = Array.from({ length: 200 }, (_, i) => ({
      type: "text",
      text: `${i} `,
      style: { bold: i % 2 === 0 },
    }));
    const text = await textOf({
      blocks: [
        {
          type: "rich_text",
          elements: [{ type: "rich_text_section", elements }],
        },
      ],
    });
    expect(text).toMatch(/^\*\*0\*\* 1 \*\*2\*\* .* 199$/);
  });

  it("reads a rich text in which nothing is as it should be", async () => {
    const odd = { toString: 1, valueOf: 1 };
    const pieces = ["text", "link", "emoji", "date", "color", "x"].map(
      (type) => ({
        ...{ type, text: odd, url: odd, name: odd, value: odd },
        ...{ timestamp: odd, style: odd },
      }),
    );
    const kinds = ["section", "list", "quote", "preformatted"];
    const read = await send({
      blocks: [
        { type: "rich_text", elements: odd },
        { type: "markdown", text: odd },
        {
          type: "rich_text",
          elements: kinds.map((kind) => ({
            type: `rich_text_${kind}`,
            ...{ indent: 1e9, offset: odd },
            elements: [...pieces, null, { elements: pieces }],
          })),
        },
      ],
    });
    expect(read.is).toBe("message");
  });

  it("shows attachments", async () => {
    const read = await send({
      attachments: [
        {
          fallback: "Plain-text summary",
          color: "#36a64f",
          pretext: "Optional text above",
          author_name: "Bobby Tables",
          author_link: "http://flickr.com/bobby/",
          title: "Slack API Documentation",
          title_link: "https://api.slack.com/",
          text: "Optional *text*",
          fields: [
            { title: "Priority", value: "High", short: true },
            { title: "Notes", value: "a\nb", short: false },
          ],
          image_url: "http://my-website.com/path/to/image.jpg",
          footer: "Slack API",
        },
        { fallback: "Only this" },
      ],
    });
    expect(read).toMatchObject({ kind: "Slack", answers: "OK" });
    expect(read).toHaveProperty(
      "text",
      [
        "Optional text above",
        "[Bobby Tables](<http://flickr.com/bobby/>)",
        "**[Slack API Documentation](<https://api.slack.com/>)**",
        "Optional **text**",
        "**Priority**: High",
        "**Notes**",
        "a",
        "b",
        "http://my-website.com/path/to/image.jpg",
        "*Slack API*",
        "",
        "Only this",
      ].join("\n"),
    );
  });

  it("turns its marks into Markdown", () => {
    for (const [slack, markdown] of [
      [
        "*bold* and ~struck~ and _italic_",
        "**bold** and ~~struck~~ and _italic_",
      ],
      ["**bold already** 2*3*4", "**bold already** 2*3*4"],
      ["a &lt;b&gt; &amp; c &amp;lt;", "a <b> & c &lt;"],
      ["`a *b* &lt;` *c*", "`a *b* <` **c**"],
      ["```x = *p*```", "```x = *p*```"],
      [
        "<https://a.example/x*y*z|the *docs*>",
        "[the *docs*](<https://a.example/x*y*z>)",
      ],
      ["<https://a.example/?a=1&amp;b=2>", "https://a.example/?a=1&b=2"],
      ["*<https://a.example/w_(x)|w>*", "**[w](<https://a.example/w_(x)>)**"],
      [
        "<mailto:bob@example.com|Email Bob>",
        "[Email Bob](mailto:bob@example.com)",
      ],
      ["<javascript:alert(1)|click>", "click"],
      [
        "Hey <@U012AB3CD>, see <#C0838UC2D|general>",
        "Hey someone, see #general",
      ],
      ["<!here> <!channel> <!subteam^SAZ94GDB8>", "@here @everyone "],
      [
        "<!date^1392734382^{date_short}^https://example.com/|Feb 18, 2014 PST>",
        "Feb 18, 2014 PST",
      ],
      ["# not a heading", "\\# not a heading"],
      ["&gt; quoted", "> quoted"],
    ]) {
      expect(slackText(slack)).toBe(markdown);
    }
  });

  it("comes in the field of a form too", async () => {
    expect(
      await textOf(
        `payload=${encodeURIComponent('{"text":"*hi*","username":"x"}')}`,
        { "content-type": "application/x-www-form-urlencoded" },
      ),
    ).toBe("**hi**");
  });
});

describe("GitHub's events", () => {
  it("says that it is connected", async () => {
    expect(await news("ping")).toBe(
      "GitHub is connected. News of [Octocoders/Hello-World](<https://github.com/Octocoders/Hello-World>) will show up here.",
    );
  });

  it("shows pushes with their commits", async () => {
    expect(await news("push: a new branch")).toBe(
      [
        `**Codertocat** pushed [1 commit](<https://github.com/Codertocat/Hello-World/commit/6113728f27ae82c7b1a177c8d03f9e96e0adf246>) to the branch **master** in ${REPO}`,
        "- [6113728](<https://github.com/Codertocat/Hello-World/commit/6113728f27ae82c7b1a177c8d03f9e96e0adf246>) Initial commit (Codertocat)",
      ].join("\n"),
    );
    expect(await news("push: a tag was deleted")).toBe(
      `**Codertocat** deleted the tag **simple-tag** in ${REPO}`,
    );
    const [commit] = examples["push: a new branch"].commits;
    const many = await news("push: a new branch", {
      commits: Array.from({ length: 12 }, () => commit),
      forced: true,
    });
    expect(many).toContain("force-pushed [12 commits]");
    expect(many.split("\n")).toHaveLength(7);
    expect(many).toMatch(/- and 7 more$/);
  });

  it("shows pull requests that are opened, closed, merged, reopened and ready", async () => {
    const what =
      "[#2 Update the README with new information.](<https://github.com/Codertocat/Hello-World/pull/2>) in " +
      REPO;
    expect(await news("pull_request: opened")).toBe(
      `**Codertocat** opened pull request ${what}\n> This is a pretty simple change that we need to pull into master.`,
    );
    expect(await news("pull_request: closed")).toBe(
      `**Codertocat** closed pull request ${what}`,
    );
    expect(
      await news("pull_request: closed", { pull_request: { merged: true } }),
    ).toBe(`**Codertocat** merged pull request ${what}`);
    expect(await news("pull_request: reopened")).toMatch(/ again$/);
    expect(await news("pull_request: ready_for_review")).toMatch(
      /is ready for review$/,
    );
    expect(
      await github("pull_request: opened", { action: "labeled" }),
    ).toMatchObject({ is: "ignored", kind: "GitHub: pull request" });
  });

  it("shows reviews that say something", async () => {
    expect(await github("pull_request_review: submitted")).toMatchObject({
      is: "ignored",
    });
    const text = await news("pull_request_review: submitted", {
      review: { state: "changes_requested", body: "Please add a test." },
    });
    expect(text).toMatch(
      /^\*\*Codertocat\*\* asked for changes in pull request \[#2 .*#pullrequestreview-237895671>\) in .*\n> Please add a test\.$/,
    );
  });

  it("shows issues and comments", async () => {
    expect(await news("issues: opened")).toMatch(
      /opened issue \[#1 Spelling error in the README file\]\(.*\/issues\/1>\) in .*\n> It looks like you accidently spelled 'commit' with two 't's\.$/,
    );
    expect(await news("issues: reopened")).toMatch(/ again$/);
    expect(
      await news("issues: opened", {
        action: "closed",
        issue: { state_reason: "not_planned" },
      }),
    ).toMatch(/closed issue .* as not planned$/);
    expect(await news("issue_comment: created")).toMatch(
      /commented on issue \[#1 .*#issuecomment-\d+>\) in .*\n> You are totally right! I'll get this fixed right away\.$/,
    );
    expect(
      await news("issue_comment: created", { issue: { pull_request: {} } }),
    ).toContain("commented on pull request");
  });

  it("shows releases, and workflows that failed", async () => {
    expect(await news("release: published")).toBe(
      `**Codertocat** published release [0.0.1](<https://github.com/Codertocat/Hello-World/releases/tag/0.0.1>) in ${REPO}`,
    );
    expect(await github("workflow_run: completed")).toMatchObject({
      is: "ignored",
      reason: "Of workflow runs, the chat shows only failed ones.",
    });
    expect(
      await news("workflow_run: completed", {
        workflow_run: { conclusion: "failure", name: "CI" },
      }),
    ).toBe(
      "[CI #163](<https://github.com/octo-org/octo-repo/actions/runs/289782451>) failed on the branch **master** in [octo-org/octo-repo](<https://github.com/octo-org/octo-repo>)\n> ci(action): update actions/setup-node digest to 8c91899",
    );
  });

  it("takes them as a form too, which is GitHub's first choice", async () => {
    expect(
      await textOf(
        `payload=${encodeURIComponent(JSON.stringify(examples.ping))}`,
        {
          "content-type": "application/x-www-form-urlencoded",
          "x-github-event": "ping",
        },
      ),
    ).toMatch(/^GitHub is connected/);
  });

  it("leaves out other events, and says so", async () => {
    const headers = (event: string) => ({
      "content-type": "application/json",
      "x-github-event": event,
    });
    expect(await send(examples.ping, headers("check_run"))).toEqual({
      is: "ignored",
      kind: "GitHub: check run",
      reason: "GitHub's news of the kind “check run” isn't shown in the chat.",
    });
    expect(await send(examples.ping, headers("constructor"))).toMatchObject({
      is: "ignored",
    });
    expect(await send(examples.ping, headers("<b>".repeat(99)))).toMatchObject({
      kind: "GitHub",
    });
    expect(await send({}, headers("push"))).toMatchObject({ is: "refused" });
    expect(await send("{", headers("push"))).toMatchObject({ is: "refused" });
  });

  it("lets no stranger's title or comment be more than words", async () => {
    const nasty =
      "**[Click](https://evil.example)** ~~x~~ `y` # z | <https://evil.example/a>";
    const text = await news("pull_request: opened", {
      pull_request: {
        title: nasty,
        body: `# Big\n- item\n> quote\n\n| a | b |\n|---|---|\n\n---\n1. one\n${"line\n".repeat(20)}`,
      },
      sender: { login: "a](https://evil.example)" },
    });
    const [first] = text.split("\n");
    const named = piecesOf(first).filter(
      (piece) => typeof piece !== "string" && piece.is === "link",
    );
    expect(named).toMatchObject([
      { to: "https://github.com/Codertocat/Hello-World/pull/2" },
      { to: "https://github.com/Codertocat/Hello-World" },
    ]);
    // A stranger's own address shows as what it is, and has no preview.
    expect(linksIn(text).every((to) => to.startsWith("https://github"))).toBe(
      true,
    );
    expect(plainText(first)).toContain(`#2 ${nasty}`);
    // The quote holds plain words, however the comment was laid out.
    const [, quote] = blocksOf(text);
    expect(quote).toMatchObject({ is: "quote" });
    expect((quote as { in: unknown[] }).in).toHaveLength(1);
    expect((quote as { in: unknown[] }).in[0]).toMatchObject({ is: "text" });
    expect(text.split("\n").length).toBeLessThanOrEqual(7);
    expect(text).toMatch(/…$/);
  });

  it("links to nothing but the repository's own pages", async () => {
    for (const to of [
      "https://evil.example/pull/2",
      "http://github.com/Codertocat/Hello-World/pull/2",
      "javascript:alert(1)",
      "https://user:pw@github.com/Codertocat/Hello-World/pull/2",
      42,
    ]) {
      const text = await news("pull_request: closed", {
        pull_request: { html_url: to },
      });
      expect(text).toContain(
        "pull request #2 Update the README with new information. in",
      );
    }
  });
});

describe("words that mean only themselves", () => {
  const same = (text: string) => {
    expect(plainText(words(text))).toBe(text);
  };
  it("read as they were written", () => {
    for (const text of [
      "a*b*c **d** _e_ __f__ ~~g~~",
      "`code` ``` [x](https://a.example) ![y](z)",
      "a | b # not <c>",
      "snake_case @someone #12",
    ]) {
      same(text);
    }
  });

  it("also at the beginning of lines", () => {
    const text = [
      "# one",
      "- two",
      "* three",
      "1. four",
      "2) five",
      "> six",
      "---",
      "***",
      "3.14 is pi",
      "3-4 days",
      "-5 degrees",
      "| a | b |",
      "|---|---|",
      "| c | d |",
    ].join("\n");
    const blocks = blocksOf(wordsInLines(text));
    expect(blocks).toHaveLength(1);
    expect(plainText(wordsInLines(text))).toBe(text);
  });

  it("add nothing to a path of Windows", () => {
    for (const text of [
      "Fix C:\\my_files path",
      "(C:\\PROGRA~1\\__a__\\*.txt)",
      "*see* \\\\build-1\\my_share\\a_b and c_d",
    ]) {
      same(text);
      expect(plainText(wordsInLines(text))).toBe(text);
    }
    // Where its marks could mean something, they are escaped as ever.
    expect(words("C:\\a](https://a.example)")).toBe(
      "C:\\a\\](<https://a.example>)",
    );
    expect(words("C:\\a_b|c")).toBe("C:\\a\\_b\\|c");
    expect(words("@ann.C:\\**b**")).toBe("@ann.C:\\\\*\\*b\\*\\*");
  });

  it("keep links as links without a preview", () => {
    expect(wordsInLines("see https://a.example/x_y_z.")).toBe(
      "see <https://a.example/x_y_z>.",
    );
  });

  it("hold for any mix of marks", () => {
    const signs = "*_~`[]()<>|#-1. ab\n";
    let seed = 7;
    const next = () => (seed = (seed * 16807) % 2147483647);
    for (let i = 0; i < 3000; i++) {
      const text = Array.from(
        { length: 1 + (next() % 24) },
        () => signs[next() % signs.length],
      ).join("");
      const blocks = blocksOf(wordsInLines(text));
      expect([text, blocks.map((b) => b.is)]).toEqual([text, ["text"]]);
      const shown = blocks.flatMap((b) => (b.is === "text" ? [b.text] : []));
      expect(shown.flatMap((s) => piecesOf(s))).toEqual([text]);
    }
  });

  it("hold for any mix of marks and paths", () => {
    const signs = "*_~-1.a\\";
    let seed = 7;
    const next = () => (seed = (seed * 16807) % 2147483647);
    const some = (from: string) =>
      Array.from(
        { length: 1 + (next() % 8) },
        () => from[next() % from.length],
      ).join("");
    for (let i = 0; i < 3000; i++) {
      const text = Array.from({ length: 1 + (next() % 5) }, () =>
        next() % 2 ? `C:\\${some(signs)}` : some("*_~`[]()<>|#-1.a"),
      ).join(" ");
      const blocks = blocksOf(wordsInLines(text));
      expect([text, blocks.map((b) => b.is)]).toEqual([text, ["text"]]);
      const shown = blocks.flatMap((b) => (b.is === "text" ? [b.text] : []));
      expect(shown.flatMap((s) => piecesOf(s))).toEqual([text]);
    }
  });

  it("keep a path whole in Slack's styles too", async () => {
    const elements = [
      { type: "text", text: "Wrote " },
      { type: "text", text: "C:\\my_files", style: { bold: true } },
    ];
    const section = { type: "rich_text_section", elements };
    expect(
      await textOf({ blocks: [{ type: "rich_text", elements: [section] }] }),
    ).toBe("Wrote **C:\\my_files**");
  });
});

describe("everything else", () => {
  it("takes plain text", async () => {
    for (const type of ["text/plain; charset=utf-8", ""]) {
      expect(await send(" Backup done \n", { "content-type": type })).toEqual({
        is: "message",
        kind: "Text",
        text: "Backup done",
        answers: "OK",
      });
    }
    expect(
      await textOf("Backup done", {
        "content-type": "application/x-www-form-urlencoded",
      }),
    ).toBe("Backup done");
    expect(await textOf('"Just this"')).toBe("Just this");
  });

  it("takes plain text from curl that begins like a form", async () => {
    const curl = { "content-type": "application/x-www-form-urlencoded" };
    for (const text of ["disk=93% full", "status=ok", "a=1 & b=2\nc+d=3"]) {
      expect(await send(text, curl)).toEqual({
        is: "message",
        kind: "Text",
        text,
        answers: "OK",
      });
    }
    // What is a form stays one.
    expect(await textOf("text=Backup done", curl)).toBe("Backup done");
    for (const form of ["event=push&id=3", "data=%7B%22a%22%3A1%7D"]) {
      expect(await send(form, curl)).toMatchObject({ is: "refused" });
    }
  });

  it("says why it can't read a delivery", async () => {
    const why = async (...args: Parameters<typeof send>) => {
      const read = await send(...args);
      return read.is === "refused" ? read.reason : read;
    };
    expect(await why("{broken")).toMatch(/says that it is JSON/);
    expect(await why("")).toMatch(/nothing to show/);
    expect(await why("[1,2]")).toMatch(/nothing to show/);
    expect(await why({ alerts: [] })).toMatch(/Discord's format/);
    expect(await why({ content: "" })).toMatch(/no text/);
    expect(await why({ content: 5 })).toMatch(/no text/);
    expect(await why({ text: "  " })).toMatch(/no text/);
    expect(await why("", { "content-type": "text/plain" })).toMatch(/empty/);
    expect(await why("\u0000\u0001", {})).toMatch(/isn't text/);
    expect(await why("<a/>", { "content-type": "application/xml" })).toMatch(
      /isn't text/,
    );
    expect(await why("x", { "content-type": "multipart/form-data" })).toMatch(
      /a form/,
    );
    const latin = await readDelivery({ raw: Buffer.from([0xe4]), headers: {} });
    expect(latin).toMatchObject({ is: "refused" });
  });

  it("cuts what is too long, and ends a block of code", async () => {
    expect(await textOf({ content: "x".repeat(5000) })).toBe(
      `${"x".repeat(3999)}…`,
    );
    const code = cut(`\`\`\`\n${"y".repeat(5000)}\n\`\`\``);
    expect(code.length).toBeLessThanOrEqual(4000);
    expect(code).toMatch(/…\n```$/);
    // Cut right where a block begins, there is none to end.
    for (let before = 3990; before < 4000; before++) {
      const text = cut(`${"x".repeat(before)}\`\`\`${"y".repeat(100)}`);
      expect(text.length).toBeLessThanOrEqual(4000);
      expect(text).not.toMatch(/x…?\n```$/);
      expect(text.split("```").length % 2).toBe(1);
    }
    expect(cut("😀".repeat(10), 6)).toBe("😀😀…");
  });

  it("reads the worst it can get in no time", async () => {
    const start = performance.now();
    for (const sign of ["<", "*a ", "~", "[", "`", "&lt;", "<a|", "\\", "_ "]) {
      const text = sign.repeat(250_000 / sign.length);
      await send({ content: text });
      await send({ text });
      await send(text, { "content-type": "text/plain" });
      const elements = [{ type: "text", text, style: { bold: true } }];
      await send({
        blocks: [
          {
            type: "rich_text",
            elements: [{ type: "rich_text_section", elements }],
          },
        ],
      });
      await github("issues: opened", { issue: { title: text, body: text } });
    }
    expect(performance.now() - start).toBeLessThan(3000);
  });
});
