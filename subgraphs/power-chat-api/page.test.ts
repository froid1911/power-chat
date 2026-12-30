import { describe, expect, it } from "vitest";
import {
  decodeEntities,
  pageText,
  pictureIn,
  readPage,
  tidy,
  webUrl,
} from "./page.js";

const AT = "https://site.example/a/b";

describe("a page's head", () => {
  it("gives the name, the words and the picture made for sharing", () => {
    const page = readPage(
      `<!doctype html><html><head>
      <!-- <meta property="og:title" content="in a comment"> -->
      <title>Plain &amp; simple</title>
      <script>var a = '<meta property="og:title" content="in a script">';</script>
      <meta content="Tom &#38; Jerry&#x2019;s > day" property='og:title'>
      <META PROPERTY=og:site_name CONTENT=Films>
      <meta name="description" content="for search engines">
      <meta property="og:description" content="Two
         lines">
      <meta property="og:image" content="/pictures/1.png?a=1&amp;b=2">
      <meta property="og:image" content="/pictures/2.png">
      <meta name="twitter:card" content="summary_large_image">
      </head><body><meta property="og:title" content="in the body"></body>`,
      AT,
    );
    expect(page).toEqual({
      title: "Tom & Jerry’s > day",
      text: "Two lines",
      site: "Films",
      picture: {
        url: "https://site.example/pictures/1.png?a=1&b=2",
        large: true,
      },
    });
  });

  it("makes do with a title, and with nothing", () => {
    expect(readPage("<title> A\n  page </title>", AT)).toEqual({
      title: "A page",
      text: null,
      site: null,
      picture: null,
    });
    expect(readPage("just text", AT).title).toBeNull();
    expect(readPage("", AT).title).toBeNull();
  });

  it("takes only pictures from the web", () => {
    const from = (url: string) =>
      readPage(`<meta property="og:image" content="${url}">`, AT).picture;
    expect(from("javascript:alert(1)")).toBeNull();
    expect(from("data:image/png;base64,AAAA")).toBeNull();
    expect(from("//cdn.example/x.jpg")?.url).toBe("https://cdn.example/x.jpg");
    expect(webUrl("http://", AT)).toBeNull();
    expect(webUrl(`/${"x".repeat(3000)}`, AT)).toBeNull();
  });

  it("is read in one pass, whatever it is", () => {
    const start = performance.now();
    for (const odd of [
      "<meta ",
      "<meta a=",
      '<meta a="',
      " ",
      "/",
      "\n",
      "a= ",
      "<title>",
      "<!--",
      "<script>",
      "<",
      "&#",
      "<meta content='a' property",
    ]) {
      readPage(odd.repeat(200_000), AT);
      readPage(`<meta ${odd.repeat(100_000)}`, AT);
    }
    pageText(Buffer.from("<meta ".repeat(200_000)), null);
    expect(performance.now() - start).toBeLessThan(5000);
  });
});

describe("words", () => {
  it("lose what can't be seen and what is too long", () => {
    expect(tidy(" a \u202e b\u0000 ", 10)).toBe("a b");
    expect(tidy("a\n\n\n\nb \n c", 20, true)).toBe("a\n\nb\nc");
    expect(tidy("👩‍🚀 up", 10)).toBe("👩‍🚀 up");
    expect(tidy("🎅🎅🎅🎅", 3)).toBe("🎅🎅…");
    expect(tidy(" \n ", 10)).toBeNull();
    expect(decodeEntities("&lt;b&gt; &nope; &#0; &#55296;")).toBe(
      "<b> &nope;  ",
    );
    expect(
      decodeEntities(
        "M&uuml;nchen &Uuml;ber Stra&szlig;e &frac12; &NBSP;&AMP;",
      ),
    ).toBe("München Über Straße ½  &");
    expect(
      decodeEntities(
        "&Eacute;t&eacute; &ccedil;a &iquest;Ni&ntilde;o? &OElig;",
      ),
    ).toBe("Été ça ¿Niño? Œ");
    // No letter has that accent.
    expect(decodeEntities("&qacute; &constructor;")).toBe(
      "&qacute; &constructor;",
    );
  });

  it("are read in the alphabet the page is written in", () => {
    const old = Buffer.from([0x63, 0x61, 0x66, 0xe9]);
    expect(pageText(old, "iso-8859-1")).toBe("café");
    const own = Buffer.concat([Buffer.from('<meta charset="latin1">'), old]);
    expect(pageText(own, null)).toContain("café");
    expect(pageText(Buffer.from("café"), "no-such-alphabet")).toBe("café");
  });
});

describe("a picture", () => {
  const png = (width: number, height: number) => {
    const bytes = Buffer.alloc(40);
    bytes.write("\x89PNG\r\n\x1a\n", 0, "latin1");
    bytes.writeUInt32BE(width, 16);
    bytes.writeUInt32BE(height, 20);
    return bytes;
  };

  it("is known by its bytes", () => {
    expect(pictureIn(png(1200, 630))).toEqual({
      mime: "image/png",
      width: 1200,
      height: 630,
    });
    const gif = Buffer.alloc(40);
    gif.write("GIF89a", 0, "latin1");
    gif.writeUInt16LE(32, 6);
    gif.writeUInt16LE(16, 8);
    expect(pictureIn(gif)).toMatchObject({ width: 32, height: 16 });
    const jpeg = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00]),
      Buffer.from([0xff, 0xff, 0xc2, 0x00, 0x11, 0x08, 0x02, 0x58, 0x03, 0x20]),
      Buffer.alloc(30),
    ]);
    expect(pictureIn(jpeg)).toEqual({
      mime: "image/jpeg",
      width: 800,
      height: 600,
    });
    const webp = Buffer.alloc(40);
    webp.write("RIFF", 0, "latin1");
    webp.write("WEBPVP8X", 8, "latin1");
    webp.writeUIntLE(1279, 24, 3);
    webp.writeUIntLE(719, 27, 3);
    expect(pictureIn(webp)).toMatchObject({ width: 1280, height: 720 });
  });

  it("is as upright as a camera says it was held", () => {
    const photo = (order: "II" | "MM", turned: number) => {
      const exif = Buffer.alloc(44);
      const u16 = (value: number, at: number) =>
        order === "II"
          ? exif.writeUInt16LE(value, at)
          : exif.writeUInt16BE(value, at);
      exif.set([0xff, 0xe1, 0, 42]);
      exif.write(`Exif\0\0${order}`, 4, "latin1");
      u16(42, 12);
      // Where its list begins, in four bytes, and how much is on it.
      u16(8, order === "II" ? 14 : 16);
      u16(2, 18);
      u16(0x010f, 20);
      u16(0x0112, 32);
      u16(3, 34);
      u16(turned, 40);
      return Buffer.concat([
        Buffer.from([0xff, 0xd8]),
        exif,
        Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0x58, 0x03, 0x20]),
        Buffer.alloc(30),
      ]);
    };
    const lying = { mime: "image/jpeg", width: 800, height: 600 };
    const upright = { mime: "image/jpeg", width: 600, height: 800 };
    for (const order of ["II", "MM"] as const) {
      expect(pictureIn(photo(order, 1))).toEqual(lying);
      expect(pictureIn(photo(order, 3))).toEqual(lying);
      expect(pictureIn(photo(order, 6))).toEqual(upright);
      expect(pictureIn(photo(order, 8))).toEqual(upright);
    }
    // One that says its list is somewhere else altogether.
    const broken = photo("MM", 6);
    broken.fill(0xff, 16, 20);
    expect(pictureIn(broken)).toEqual(lying);
  });

  it("is nothing else, nor one too large to show", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>`;
    expect(pictureIn(Buffer.from(svg))).toBeNull();
    expect(pictureIn(Buffer.from("<html>".repeat(20)))).toBeNull();
    expect(pictureIn(Buffer.alloc(0))).toBeNull();
    expect(pictureIn(png(60_000, 60_000))).toBeNull();
    expect(pictureIn(png(0, 10))).toBeNull();
    // A JPEG without an end to its pieces.
    expect(pictureIn(Buffer.alloc(100_000, 0xff))).toBeNull();
  });
});
