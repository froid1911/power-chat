import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { sql } from "kysely";
import { describe, expect, it, vi } from "vitest";
import {
  looksUpLinks,
  makePreview,
  NO_PREVIEW,
  pictureKey,
  Pictures,
  type Made,
  type Preview,
  Previews,
  PREVIEWS_NAMESPACE,
  type PreviewsDB,
  setUpPreviews,
  xPostIn,
  youTubeIn,
} from "./previews.js";
import type { fetchPublic } from "./public-fetch.js";

type Answer = { status?: number; type?: string; body?: string | Buffer };

/** The web, as these addresses answer; an address it lacks can't be reached. */
function web(answers: Record<string, Answer | string>) {
  const asked: string[] = [];
  const get = vi.fn<typeof fetchPublic>((url) => {
    asked.push(url);
    const start = url.split("?")[0];
    const found = answers[url] ?? answers[start];
    if (found === undefined) return Promise.reject(new Error("unreachable"));
    const answer = typeof found === "string" ? { body: found } : found;
    const { status = 200, type = "text/html", body = "" } = answer;
    return Promise.resolve({
      status,
      url,
      type,
      charset: null,
      body: Buffer.from(body),
      cut: false,
    });
  });
  const pictures = new Pictures(get);
  return { get, asked, picture: (url: string) => pictures.of(url) };
}

const png = (width: number, height: number, bytes = 40) => {
  const picture = Buffer.alloc(bytes);
  picture.write("\x89PNG\r\n\x1a\n", 0, "latin1");
  picture.writeUInt32BE(width, 16);
  picture.writeUInt32BE(height, 20);
  return { type: "image/png", body: picture };
};
const json = (value: unknown) => ({
  type: "application/json",
  body: JSON.stringify(value),
});
/** The preview alone. */
const look = async (...asked: Parameters<typeof makePreview>) =>
  (await makePreview(...asked)).preview;

describe("a post on X", () => {
  const post = "https://publish.x.com/oembed";
  const said = (words: string) =>
    json({
      author_name: "Claude",
      author_url: "https://x.com/claudeai",
      html: `<blockquote class="twitter-tweet"><p lang="en" dir="ltr">${words}</p>&mdash; Claude (@claudeai) <a href="https://x.com/">December 21, 2026</a></blockquote>`,
    });

  it("is shown with its words, its writer and its time", async () => {
    const x = web({
      [post]: said(
        'Tom &amp; Jerry<br><br>On <a href="https://t.co/a">claude.com</a> <a href="https://t.co/b">pic.twitter.com/aB12</a>',
      ),
    });
    expect(
      await look(
        "https://x.com/claudeai/status/2135097185549070631/video/1?s=19",
        x,
      ),
    ).toEqual({
      ...NO_PREVIEW,
      site: "X",
      author: "Claude (@claudeai)",
      text: "Tom & Jerry\n\nOn claude.com",
      at: "2026-12-21T19:36:51.879Z",
      player: {
        kind: "X",
        id: "2135097185549070631",
        start: null,
        tall: false,
      },
    });
    expect(new URL(x.asked[0]).searchParams.get("url")).toBe(
      "https://x.com/i/status/2135097185549070631",
    );
  });

  it("needs X's own only for a photo or a video", async () => {
    const x = web({ [post]: said("Just words") });
    const found = await look("https://x.com/a/status/20", x);
    expect(found).toMatchObject({ text: "Just words", player: null });
  });

  it("from before X's ids held the time is shown without one", async () => {
    const x = web({ [post]: said("just setting up my twttr") });
    const at = async (id: string) =>
      (await look(`https://x.com/jack/status/${id}`, x))?.at;
    expect(await at("20")).toBeNull();
    expect(await at("29700859246")).toBeNull();
    expect(await at("1212092628029698048")).toBe("2019-12-31T19:26:16.771Z");
  });

  it("that is gone has no preview", async () => {
    const x = web({ [post]: { status: 404 } });
    expect(await look("https://x.com/a/status/20", x)).toBeNull();
  });

  it("is told from the rest of X", () => {
    const id = (url: string) => xPostIn(new URL(url));
    expect(id("https://twitter.com/a_b/status/12?s=1")).toBe("12");
    expect(id("https://mobile.x.com/i/web/status/12/photo/1")).toBe("12");
    expect(id("https://x.com/a_b")).toBeNull();
    expect(id("https://x.com.evil.example/a/status/12")).toBeNull();
    expect(id("https://netflix.com/a/status/12")).toBeNull();
  });
});

describe("a video", () => {
  it("on YouTube is found in all its links", () => {
    const at = (url: string) => youTubeIn(new URL(url));
    const id = "dQw4w9WgXcQ";
    expect(at(`https://www.youtube.com/watch?v=${id}&t=1m5s`)).toEqual({
      kind: "YOUTUBE",
      id,
      start: 65,
      tall: false,
    });
    expect(at(`https://youtu.be/${id}?t=90`)?.start).toBe(90);
    expect(at(`https://m.youtube.com/shorts/${id}`)?.tall).toBe(true);
    expect(at(`https://www.youtube.com/live/${id}?feature=x`)?.id).toBe(id);
    expect(at("https://www.youtube.com/@someone")).toBeNull();
    expect(at("https://www.youtube.com/watch?v=nope")).toBeNull();
    expect(at(`https://youtube.com.evil.example/watch?v=${id}`)).toBeNull();
  });

  it("comes with its name and the sharpest picture there is", async () => {
    const said = json({
      title: "A song",
      author_name: "A singer",
      provider_name: "YouTube",
      thumbnail_url: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
    });
    const site = {
      "https://www.youtube.com/oembed": said,
      "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg": png(480, 360),
    };
    const link = "https://youtu.be/dQw4w9WgXcQ";
    expect(await look(link, web(site))).toMatchObject({
      site: "YouTube",
      author: "A singer",
      title: "A song",
      picture: { width: 480, height: 360, large: true },
      player: { kind: "YOUTUBE", id: "dQw4w9WgXcQ" },
    });
    const sharp = "https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg";
    const found = await look(link, web({ ...site, [sharp]: png(1280, 720) }));
    expect(found?.picture?.url).toBe(sharp);
  });

  it("on Vimeo and Loom plays there, an unlisted one with its key", async () => {
    const vimeo = web({
      "https://vimeo.com/api/oembed.json": json({
        title: "A film",
        html: '<iframe src="https://player.vimeo.com/video/123456?h=ab12cd&amp;app_id=1">',
      }),
    });
    const film = await look("https://vimeo.com/123456/ab12cd", vimeo);
    expect(film?.player).toMatchObject({ kind: "VIMEO", id: "123456/ab12cd" });
    const id = "e5b8c04bca094dd8a5507925ab887002";
    const loom = web({
      "https://www.loom.com/v1/oembed": json({ title: "A demo" }),
    });
    const demo = await look(`https://loom.com/share/${id}?sid=1`, loom);
    expect(demo).toMatchObject({
      title: "A demo",
      player: { kind: "LOOM", id },
    });
  });

  it("that is just a file plays from a safe address only", async () => {
    const file = { type: "video/mp4" };
    const site = web({
      "https://a.example/my%20film.mp4": file,
      "http://a.example/film.mp4": file,
    });
    expect(await look("https://a.example/my%20film.mp4", site)).toMatchObject({
      site: "a.example",
      title: "my film.mp4",
      player: { kind: "FILE", id: "https://a.example/my%20film.mp4" },
    });
    expect(await look("http://a.example/film.mp4", site)).toBeNull();
    const long = `https://a.example/film.mp4?${"x".repeat(3000)}`;
    expect(await look(long, web({ [long]: file }))).toBeNull();
  });
});

describe("a page", () => {
  const head = (title: string, more = "") => `<title>${title}</title>${more}`;
  const image = '<meta property="og:image" content="/p.png">';

  it("is shown with its picture, large only if it is a wide one", async () => {
    const at = (width: number, height: number) =>
      look(
        "https://www.a.example/x",
        web({
          "https://www.a.example/x": head("A page", image),
          "https://www.a.example/p.png": png(width, height),
        }),
      );
    expect(await at(1200, 630)).toEqual({
      ...NO_PREVIEW,
      site: "a.example",
      title: "A page",
      picture: {
        url: "https://www.a.example/p.png",
        width: 1200,
        height: 630,
        large: true,
      },
    });
    expect((await at(1000, 1000))?.picture?.large).toBe(false);
    expect((await at(64, 32))?.picture?.large).toBe(false);
  });

  it("is shown without a picture that can't be had", async () => {
    const found = await look(
      "https://a.example/",
      web({ "https://a.example/": head("A page", image) }),
    );
    expect(found).toMatchObject({ title: "A page", picture: null });
  });

  it("whose picture didn't come says so, since it may the next time", async () => {
    const page = { "https://a.example/": head("A page", image) };
    const made = (picture: Record<string, Answer>) =>
      makePreview("https://a.example/", web({ ...page, ...picture }));
    expect((await made({})).partial).toBe(true);
    const busy = { "https://a.example/p.png": { status: 503 } };
    expect((await made(busy)).partial).toBe(true);
    const none = { "https://a.example/p.png": { status: 404 } };
    expect((await made(none)).partial).toBe(false);
    // One by itself is nothing without it.
    let up = true;
    const { get } = web({ "https://a.example/p.png": png(800, 600) });
    const picture = () => {
      if (up) return Promise.resolve({ mime: "", width: 800, height: 600 });
      return Promise.reject(new Error("slow"));
    };
    const alone = () => look("https://a.example/p.png", { get, picture });
    expect(await alone()).toMatchObject({ picture: { width: 800 } });
    up = false;
    await expect(alone()).rejects.toThrow("the picture didn't come");
  });

  it("that says nothing but its name has no preview", async () => {
    for (const title of ["", "a.example", "Example", "My Site"]) {
      const name = '<meta property="og:site_name" content="My Site">';
      const site = web({ "https://www.a.example/": head(title, name) });
      const found = await look("https://www.a.example/", site);
      expect(found === null, title).toBe(title !== "Example");
    }
  });

  it("that says nothing but its name has none in any country", async () => {
    const shows = async (host: string, title: string) =>
      (await look(
        `https://${host}/`,
        web({ [`https://${host}/`]: head(title) }),
      )) !== null;
    for (const host of [
      "example.com",
      "www.example.co.uk",
      "app.example.com.au",
      "example.org",
    ]) {
      expect(await shows(host, "Example"), host).toBe(false);
      expect(await shows(host, "Example prices"), host).toBe(true);
    }
    expect(await shows("docs.example.com", "Docs")).toBe(true);
    expect(await shows("www.co.uk", "Co")).toBe(false);
  });

  it("that isn't there has none, and one that fails is no answer", async () => {
    const answers = (status: number) =>
      look(
        "https://a.example/",
        web({ "https://a.example/": { status, body: head("Error page") } }),
      );
    expect(await answers(404)).toBeNull();
    expect(await answers(403)).toBeNull();
    await expect(answers(503)).rejects.toThrow("503");
    await expect(answers(429)).rejects.toThrow("429");
  });

  it("that is a picture shows it, and other files show nothing", async () => {
    const site = web({
      "https://a.example/p.png": png(800, 600),
      "https://a.example/a.svg": { type: "image/svg+xml", body: "<svg/>" },
      "https://a.example/a.pdf": { type: "application/pdf" },
    });
    expect(await look("https://a.example/p.png", site)).toEqual({
      ...NO_PREVIEW,
      picture: {
        url: "https://a.example/p.png",
        width: 800,
        height: 600,
        large: true,
      },
    });
    expect(await look("https://a.example/a.svg", site)).toBeNull();
    expect(await look("https://a.example/a.pdf", site)).toBeNull();
  });
});

describe("what is known", () => {
  const page = (title: string): Preview => ({ ...NO_PREVIEW, title });
  const made = (title: string, partial = false): Made => ({
    preview: page(title),
    partial,
  });
  /** Links that Ann wrote. */
  const anns = (...links: string[]) => new Map(links.map((l) => [l, "ann"]));

  async function setUp(
    make: (link: string) => Promise<Made>,
    perHour?: number,
    perAuthor?: number,
  ) {
    const db =
      await createTestRelationalDb().createNamespace<PreviewsDB>(
        PREVIEWS_NAMESPACE,
      );
    await setUpPreviews(db);
    const clock = { now: Date.parse("2026-12-25T12:00:00.000Z") };
    const looked = vi.fn(make);
    const start = () =>
      new Previews(
        () => Promise.resolve(db),
        looked,
        () => clock.now,
        perHour,
        perAuthor,
      );
    return { db, clock, looked, start };
  }

  it("is looked up once, also after a restart", async () => {
    const { looked, start } = await setUp((link) =>
      Promise.resolve(
        link === "none" ? { preview: null, partial: false } : made(link),
      ),
    );
    const previews = start();
    const links = anns("a", "none");
    const [first, second] = await Promise.all([
      previews.of(links, 1000),
      previews.of(links, 1000),
    ]);
    expect(first).toEqual(second);
    expect(first.get("a")).toEqual({ found: page("a"), pending: false });
    expect(first.get("none")).toEqual({ found: null, pending: false });
    expect(await start().of(links, 1000)).toEqual(first);
    expect(looked).toHaveBeenCalledTimes(2);
  });

  it("includes who closed which preview, also after a restart", async () => {
    const { start } = await setUp((link) => Promise.resolve(made(link)));
    const previews = start();
    // Each says whether it changed anything.
    expect(await previews.close("1", "a", "ann", true)).toBe(true);
    expect(await previews.close("1", "a", "ann", true)).toBe(false);
    expect(await previews.close("2", "a", "", true)).toBe(true);
    const closedFor = async (userId: string) => {
      const closed = await start().closedFor(["1", "2", "3"], userId);
      return ["1", "2", "3"].flatMap((id) =>
        ["a", "b"].filter((link) => closed(id, link)).map((l) => `${id}${l}`),
      );
    };
    expect(await closedFor("ann")).toEqual(["1a", "2a"]);
    expect(await closedFor("bob")).toEqual(["2a"]);
    expect(await previews.close("2", "a", "ann", false)).toBe(false);
    expect(await closedFor("ann")).toEqual(["1a", "2a"]);
    expect(await previews.close("1", "a", "ann", false)).toBe(true);
    expect(await previews.close("2", "a", "", false)).toBe(true);
    expect(await previews.close("2", "a", "", false)).toBe(false);
    expect(await closedFor("ann")).toEqual([]);
  });

  it("doesn't guess who closed what when that can't be read", async () => {
    const { db } = await setUp((link) => Promise.resolve(made(link)));
    let down = false;
    const previews = new Previews(
      () => (down ? Promise.reject(new Error("down")) : Promise.resolve(db)),
      (link) => Promise.resolve(made(link)),
    );
    await previews.close("1", "a", "", true);
    down = true;
    // Not "nothing is closed", which would show what was taken away.
    await expect(previews.closedFor(["1"], "bob")).rejects.toThrow("down");
    await expect(previews.close("1", "b", "", true)).rejects.toThrow("down");
    down = false;
    expect((await previews.closedFor(["1"], "bob"))("1", "a")).toBe(true);
  });

  it("forgets what was closed on a message that is gone", async () => {
    const { db, start } = await setUp((link) => Promise.resolve(made(link)));
    const previews = start();
    for (const user of ["", "ann", "bob"]) {
      await previews.close("1", "a", user, true);
      await previews.close("2", "a", user, true);
    }
    await previews.forget("1");
    await previews.forget("missing");
    const rows = await db.selectFrom("closed_previews").selectAll().execute();
    expect(rows.map((row) => row.message_id)).toEqual(["2", "2", "2"]);
  });

  it("is kept next to the previews, in a table that says what it holds", async () => {
    const { db } = await setUp((link) => Promise.resolve(made(link)));
    // As a Switchboard from before made it: nothing there is lost.
    await db
      .insertInto("previews")
      .values({ link: "x", found: "null", checked_at: "2026-12-01" })
      .execute();
    await setUpPreviews(db);
    const { rows } = await sql<{ name: string }>`
      select table_name as name from information_schema.tables
      where table_name in ('closed', 'closed_previews')`.execute(db);
    expect(rows.map((row) => row.name)).toEqual(["closed_previews"]);
    expect(await db.selectFrom("previews").selectAll().execute()).toHaveLength(
      1,
    );
  });

  it("is looked up again when old, and shown meanwhile", async () => {
    let title = "old";
    const { clock, looked, start } = await setUp(() =>
      Promise.resolve(made(title)),
    );
    const previews = start();
    await previews.of(anns("a"), 1000);
    title = "new";
    clock.now += 8 * 24 * 3_600_000;
    expect((await previews.of(anns("a"), 1000)).get("a")?.found).toEqual(
      page("old"),
    );
    await vi.waitFor(async () =>
      expect((await previews.of(anns("a"), 1000)).get("a")?.found).toEqual(
        page("new"),
      ),
    );
    expect(looked).toHaveBeenCalledTimes(2);
  });

  it("doesn't keep anyone waiting for a slow site", async () => {
    let answer = (_: Made) => undefined as void;
    const { start } = await setUp(
      (link) =>
        new Promise((done) => {
          if (link === "slow") answer = done;
          else done(made(link));
        }),
    );
    const previews = start();
    const asked = await previews.of(anns("slow", "quick"), 20);
    expect(asked.get("slow")).toEqual({ found: null, pending: true });
    expect(asked.get("quick")?.found).toEqual(page("quick"));
    answer(made("at last"));
    expect((await previews.of(anns("slow"), 1000)).get("slow")).toEqual({
      found: page("at last"),
      pending: false,
    });
  });

  it("leaves a site that fails alone for a while", async () => {
    const { clock, looked, start } = await setUp(() =>
      Promise.reject(new Error("down")),
    );
    const previews = start();
    for (let i = 0; i < 3; i++) {
      expect((await previews.of(anns("a"), 1000)).get("a")).toEqual({
        found: null,
        pending: false,
      });
    }
    expect(looked).toHaveBeenCalledTimes(1);
    clock.now += 6 * 60_000;
    await previews.of(anns("a"), 1000);
    expect(looked).toHaveBeenCalledTimes(2);
  });

  it("stays known while it is asked for, however much else is", async () => {
    const { looked, start } = await setUp(
      (link) => Promise.resolve(made(link)),
      3000,
      3000,
    );
    const previews = start();
    const many = Array.from({ length: 2000 }, (_, i) => `link-${i}`);
    await previews.of(anns(...many), 50_000);
    await start().of(anns("new"), 1000);
    expect(looked).toHaveBeenCalledTimes(2001);
    // One from memory that is the oldest there, and one from the table.
    const found = await previews.of(anns("link-0", "new"), 1000);
    expect(found.get("link-0")?.found).toEqual(page("link-0"));
    expect(looked).toHaveBeenCalledTimes(2001);
  });

  it("has a limit per hour", async () => {
    const { looked, start } = await setUp(
      (link) => Promise.resolve(made(link)),
      2,
    );
    const found = await start().of(anns("a", "b", "c"), 1000);
    expect(looked).toHaveBeenCalledTimes(2);
    expect(found.get("c")).toEqual({ found: null, pending: false });
  });

  it("leaves room for others, whoever writes many links", async () => {
    const { looked, start } = await setUp(
      (link) => Promise.resolve(made(link)),
      10,
      2,
    );
    const links = anns("a", "b", "c").set("d", "bob");
    const found = await start().of(links, 1000);
    expect(looked.mock.calls.flat()).toEqual(["a", "b", "d"]);
    expect(found.get("c")).toEqual({ found: null, pending: false });
  });

  it("is looked up again within the hour when its picture didn't come", async () => {
    let partial = true;
    const { clock, looked, start } = await setUp((link) =>
      Promise.resolve(made(link, partial)),
    );
    const previews = start();
    await previews.of(anns("a"), 1000);
    clock.now += 50 * 60_000;
    await start().of(anns("a"), 1000);
    expect(looked).toHaveBeenCalledTimes(1);
    clock.now += 20 * 60_000;
    partial = false;
    expect((await previews.of(anns("a"), 1000)).get("a")?.found).toEqual(
      page("a"),
    );
    await vi.waitFor(() => expect(looked).toHaveBeenCalledTimes(2));
    clock.now += 24 * 3_600_000;
    await previews.of(anns("a"), 1000);
    expect(looked).toHaveBeenCalledTimes(2);
  });

  it("is forgotten once nobody looked at it for a month", async () => {
    const { db, clock, start } = await setUp((link) =>
      Promise.resolve(made(link)),
    );
    const previews = start();
    const rows = async () =>
      (await db.selectFrom("previews").selectAll().execute()).length;
    await previews.of(anns("a", "b"), 1000);
    expect(await rows()).toBe(2);
    clock.now += 20 * 24 * 3_600_000;
    await previews.of(anns("b", "c"), 1000);
    await vi.waitFor(async () => expect(await rows()).toBe(3));
    clock.now += 15 * 24 * 3_600_000;
    await previews.of(anns("d"), 1000);
    // Not the one seen fifteen days ago.
    await vi.waitFor(async () => expect(await rows()).toBe(3));
  });

  it("can be turned off", () => {
    expect(looksUpLinks({})).toBe(true);
    expect(looksUpLinks({ POWER_CHAT_LINK_PREVIEWS: "on" })).toBe(true);
    expect(looksUpLinks({ POWER_CHAT_LINK_PREVIEWS: " Off " })).toBe(false);
  });
});

describe("pictures", () => {
  it("are loaded once while there is room for them", async () => {
    const site = web({
      "https://a.example/1.png": png(10, 10, 600),
      "https://a.example/2.png": png(10, 10, 600),
      "https://a.example/page": "<html>",
    });
    const pictures = new Pictures(site.get, 1000);
    const [one] = await Promise.all([
      pictures.of("https://a.example/1.png"),
      pictures.of("https://a.example/1.png"),
    ]);
    expect(one).toMatchObject({ mime: "image/png", width: 10 });
    expect(site.asked).toHaveLength(1);
    await pictures.of("https://a.example/2.png");
    await pictures.of("https://a.example/2.png");
    expect(site.asked).toHaveLength(2);
    await pictures.of("https://a.example/1.png");
    expect(site.asked).toHaveLength(3);
    expect(await pictures.of("https://a.example/page")).toBeNull();
  });

  it("that weren't there are asked for again after a while", async () => {
    const url = "https://a.example/1.png";
    const answers: Record<string, Answer> = { [url]: { status: 404 } };
    const site = web(answers);
    let now = 0;
    const pictures = new Pictures(site.get, 1000, 9, () => now);
    expect(await pictures.of(url)).toBeNull();
    answers[url] = png(10, 10, 600);
    now += 59 * 60_000;
    expect(await pictures.of(url)).toBeNull();
    expect(site.asked).toHaveLength(1);
    now += 2 * 60_000;
    expect(await pictures.of(url)).toMatchObject({ width: 10 });
    // One that is there stays, for as long as there is room.
    now += 24 * 60 * 60_000;
    expect(await pictures.of(url)).toMatchObject({ width: 10 });
    expect(site.asked).toHaveLength(2);
  });

  it("that fail are asked for again, within an hourly limit", async () => {
    const site = web({});
    const pictures = new Pictures(site.get, 1000, 2);
    for (let i = 0; i < 3; i++) {
      await expect(pictures.of("https://a.example/1.png")).rejects.toThrow();
    }
    expect(site.asked).toHaveLength(2);
    expect(pictureKey("https://a.example/1.png")).toMatch(/^[\da-f]{24}$/);
  });
});
