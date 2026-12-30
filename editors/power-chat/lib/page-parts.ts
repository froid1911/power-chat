/**
 * Finished parts for pages that bots write into a message: they write plain
 * HTML in `<main class="pc-page">`, and how it looks comes from here. Only a
 * page with that word gets them, so all others stay as they were. Without them
 * it is still headings, tables and lists that read well anywhere.
 */

/** It asks for the parts. */
export const hasParts = (html: string): boolean =>
  /<main\b[^<>]*\sclass\s*=\s*(?:["'](?:[^"'<>]*\s)?|)pc-page(?=["'\s>])/i.test(
    html,
  );

/** What the words mean that anything can have as a class: a colour, `--c`. */
const MEANINGS = {
  bad: "destructive",
  warn: "warning",
  good: "success",
  info: "info",
};
const names = Object.keys(MEANINGS);
/** The same for each of the words: `td.bad,td.warn`. */
const each = (of: (name: string) => string) => names.map(of).join();

/** Below this, a table with so many columns shows its rows one by one. */
const stacked = (which: string) =>
  [
    `${which},${which} tbody,${which} tr,${which} td{display:block}`,
    `${which} tr{padding:10px 0;border-bottom:1px solid var(--border)}`,
    `${which} tr:last-child{border:0}${which} [data-head]+tr{padding-top:0}`,
    // Still there for those who listen.
    `${which} [data-head]{position:absolute;width:1px;height:1px;padding:0;overflow:hidden;clip-path:inset(50%)}`,
    `${which} td{padding:1px 0 1px 108px;border:0;text-align:left;text-indent:-108px;white-space:normal}`,
    `${which} td:first-child{padding-left:0;text-indent:0;font-weight:600}`,
    `${which} td small{font-weight:400}${which} td:empty{display:none}`,
    `${which} td+td::before{content:attr(data-label);display:inline-block;box-sizing:border-box;width:108px;padding-right:10px;vertical-align:top;text-indent:0;font-weight:400;color:var(--muted-foreground)}`,
  ].join("");

/** The boxes of a flow side by side, with the arrows between them. */
const ACROSS =
  "flex-direction:row;>li{flex:1 1 0;min-width:0}>li:not(:last-child)::after{left:auto;right:-13px;top:50%;bottom:auto;margin:-5px 0 0;rotate:-45deg}";

const RULES = [
  "main{display:block;overflow-wrap:break-word}",
  // First, so that what follows something keeps its distance from it.
  "p,dl{margin:0}main>*{margin:0}main>*+*{margin-top:10px}",
  "h1,h2,h3,h4{margin:0;line-height:1.3;text-wrap:balance}h1,h2{font-family:var(--font-head,inherit)}",
  "h1,h2{font-size:20px}h3,h4{font-size:15px}main>*+h2,main>*+h3{margin-top:18px}main>h2+*,main>h3+*{margin-top:6px}",
  // What the page has to say, seen before all else.
  "main>header{padding:14px 16px;border:1px solid var(--title-line,color-mix(in srgb,var(--c,var(--primary)) 16%,var(--border)));border-radius:calc(var(--radius) + 4px);color:var(--title-text,inherit);background:var(--title,radial-gradient(220px 150px at 100% 0,color-mix(in srgb,var(--c,var(--primary)) 32%,transparent),transparent),radial-gradient(75% 170% at 0 100%,color-mix(in srgb,var(--glow,var(--chart-4)) 24%,transparent),transparent 80%),var(--card))}",
  "main>header>*{margin:0}main>header>*+*{margin-top:4px}",
  "main>header :is(h1,h2){font-size:20px;line-height:1.22;letter-spacing:-.012em}main>header p{text-wrap:pretty;color:var(--title-text,color-mix(in srgb,var(--foreground) 60%,var(--muted-foreground)))}",
  // Longer lines are hard to read, however wide the chat is.
  "p,main>ul,main>ol:not(.steps,.flow){max-width:80ch}p+p{margin-top:6px}",
  "ul,ol{padding-left:20px}li+li{margin-top:3px}",
  "small,figcaption{font-size:12.5px;color:var(--muted-foreground)}",
  "a{color:var(--info)}hr{border:0;border-top:1px solid var(--border)}img,svg{max-width:100%}",
  Object.entries(MEANINGS)
    .map(([name, colour]) => `.${name}{--c:var(--${colour})}`)
    .join(""),
  `${each((n) => `:is(td,span,b,strong,small,p,li).${n}`)}{color:var(--c)}`,
  "table{position:relative;width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}",
  "caption{text-align:left;color:var(--muted-foreground)}",
  "th,td{padding:8px 16px 8px 0;border-bottom:1px solid var(--border);text-align:left;vertical-align:top}",
  "th{font-size:12.5px;font-weight:500;color:var(--muted-foreground)}tr:last-child>td{border-bottom:0}",
  "tr>:last-child{padding-right:0}[data-num]{text-align:right;white-space:nowrap}",
  // As many beside each other as fit; the last ones fill their row. Three
  // stay together on a phone too, and four are two and two.
  ".figures,.cards{--gap:8px;display:flex;flex-wrap:wrap;gap:var(--gap)}",
  ".figures{--w:120px}.figures:has(>:nth-child(3):last-child){--w:88px}.figures:has(>:nth-child(4):last-child){--w:max(120px,21%)}",
  ".figures>*{flex:1 1 var(--w);align-content:center;box-sizing:border-box;padding:8px 10px;border:1px solid var(--border);border-radius:var(--radius);background:var(--card);font-size:12.5px;color:var(--muted-foreground)}",
  ".figures b{display:block;font-size:17px;line-height:1.35;color:var(--foreground);font-variant-numeric:tabular-nums}",
  `${each((n) => `.figures .${n} b,.figures b.${n}`)}{color:var(--c)}`,
  // No row has a hole: 2, 3, 2 + 2, 3 + 2 or 3 + 3, and 1 in each on a phone.
  ".cards{--w:max(200px,26%)}.cards:has(>:nth-child(2):last-child),.cards:has(>:nth-child(4):last-child){--w:max(220px,34%)}",
  ".cards>*{flex:1 1 min(100%,var(--w));min-width:0}.cards>.wide{flex-basis:100%}",
  ".cards>*,main>article{box-sizing:border-box;padding:10px 12px;border:1px solid var(--border);border-radius:var(--radius);background:var(--card)}",
  `${each((n) => `.cards>.${n}`)}{border-color:var(--c)}`,
  ".cards>*>*{margin:0}.cards>*>*+*{margin-top:5px}.cards p{text-wrap:pretty}.cards :is(ul,ol):not([class]){padding-left:17px}",
  ".columns{display:grid;gap:12px 22px;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr))}.columns>*>*{margin:0}.columns>*>*+*{margin-top:6px}",
  // Printers leave colours out, and these are nothing else.
  ":is(.icon,.yes,.no,.timeline,.ring,.flow,progress),:is(.icon,.yes>li,.no>li,.timeline>li,.ring,.flow>li)::before,:is(.timeline,.flow)>li::after{-webkit-print-color-adjust:exact;print-color-adjust:exact}",
  // A sign in a line of text, and on a tile beside the title of a box.
  ".icon{display:inline-block;width:1.15em;height:1.15em;vertical-align:-.2em;background:var(--c,var(--primary));-webkit-mask:var(--i) center/contain no-repeat;mask:var(--i) center/contain no-repeat}",
  ":is(.cards>*,main>header)>.icon:first-child{float:left;display:grid;place-items:center;width:30px;height:30px;margin-right:9px;border-radius:9px;background:color-mix(in srgb,var(--c,var(--primary)) 17%,transparent);-webkit-mask:none;mask:none}",
  ":is(.cards>*,main>header)>.icon:first-child::before{content:'';width:18px;height:18px;background:var(--c,var(--primary));-webkit-mask:var(--i) center/contain no-repeat;mask:var(--i) center/contain no-repeat}",
  ":is(.cards>*,main>header)>.icon:first-child+*{display:flow-root;align-content:center;min-height:30px;margin-top:0}:is(.cards>*,main>header)>.icon:first-child+*+*{clear:left}",
  // What is so, and what isn't.
  ".yes,.no{list-style:none;padding:0}:is(.yes,.no)>li{position:relative;padding-left:24px}",
  ":is(.yes,.no)>li::before{content:'';position:absolute;left:0;top:.2em;width:16px;height:16px;background:var(--success);-webkit-mask:var(--i) center/contain no-repeat;mask:var(--i) center/contain no-repeat}.no>li::before{background:var(--muted-foreground)}",
  "@media(min-width:560px){td .tag{white-space:nowrap}}",
  "dl{display:grid;grid-template-columns:auto 1fr;gap:3px 14px}dt{color:var(--muted-foreground)}dd{margin:0;min-width:0}",
  ".tag{display:inline-block;padding:1px 8px;border-radius:10px;font-size:12.5px;font-weight:500;text-indent:0;color:var(--c);background:color-mix(in srgb,var(--c) 16%,transparent)}",
  `.tag:not(${each((n) => `.${n}`)}){--c:var(--muted-foreground)}`,
  "aside{box-sizing:border-box;padding:8px 12px;border-radius:var(--radius);background:color-mix(in srgb,var(--c,var(--muted-foreground)) 14%,transparent)}",
  "summary{cursor:pointer;font-weight:600}details>*+*{margin-top:8px}",
  "main>details{padding:10px 14px;border:1px solid var(--border);border-radius:var(--radius);background:var(--card)}main>details+details{margin-top:8px}",
  "blockquote{margin:0;padding:11px 14px;border-radius:var(--radius);background:var(--card);font-size:16px}cite{display:block;margin-top:6px;font-size:12.5px;font-style:normal;color:var(--muted-foreground)}",
  // What one can say to a bot, as the bubbles that it would come in.
  ".asks{display:flex;flex-wrap:wrap;gap:6px}.asks>*{margin:0;padding:5px 11px;border:1px solid var(--border);border-radius:14px 14px 14px 4px;background:var(--secondary)}.asks q{quotes:none}",
  // How much of a whole: `--of` is its hundredth parts.
  ".ring{--of:0;position:relative;display:grid;place-content:center;justify-items:center;box-sizing:border-box;width:108px;height:108px;padding:14px;font-size:12.5px;line-height:1.25;text-align:center;color:var(--muted-foreground)}.ring b{font-size:22px;color:var(--foreground)}",
  ".ring::before{content:'';position:absolute;inset:0;border-radius:50%;background:conic-gradient(var(--c,var(--primary)) calc(var(--of)*1%),var(--border) 0);-webkit-mask:radial-gradient(closest-side,transparent calc(100% - 10px),#000 calc(100% - 9px));mask:radial-gradient(closest-side,transparent calc(100% - 10px),#000 calc(100% - 9px))}",
  ".figures>.ring{flex:0 0 96px;height:96px;padding:13px;font-size:11px;border:0;background:none}",
  "progress{display:block;appearance:none;width:100%;min-width:60px;height:8px;margin:6px 0;border:0;border-radius:4px;overflow:hidden;background:var(--border)}",
  "progress::-webkit-progress-bar{background:var(--border)}",
  "progress::-webkit-progress-value{background:var(--c,var(--primary))}",
  "progress::-moz-progress-bar{background:var(--c,var(--primary))}",
  ".steps{list-style:none;padding:0}.steps>li{position:relative;margin:0;padding:0 0 14px 24px;color:inherit}",
  ".steps>li::before{content:'';position:absolute;left:2px;top:5px;box-sizing:border-box;width:11px;height:11px;border:2px solid var(--c,var(--muted-foreground));border-radius:50%}",
  `${each((n) => `.steps>.${n}::before`)}{background:var(--c)}`,
  ".steps>li:not(:last-child)::after{content:'';position:absolute;left:7px;top:20px;bottom:-1px;width:1px;background:var(--border)}",
  ".steps>:last-child{padding-bottom:0}.steps small{display:block}",
  // One leads to the next: below each other, or side by side where they fit.
  ".flow{list-style:none;padding:0;display:flex;flex-direction:column;gap:20px}.flow>li{position:relative;box-sizing:border-box;margin:0;padding:8px 12px;border:1px solid var(--border);border-radius:var(--radius);background:var(--card);color:inherit}.flow :is(b,small){display:block}",
  `${each((n) => `.flow>.${n}`)}{border-color:var(--c)}`,
  ".flow>li:not(:last-child)::after{content:'';position:absolute;left:50%;bottom:-13px;width:8px;height:8px;margin-left:-5px;border:solid var(--muted-foreground);border-width:0 2px 2px 0;rotate:45deg}",
  // What was when, or will be.
  ".timeline{list-style:none;padding:0}.timeline>li{position:relative;margin:0;padding:0 0 10px 24px;color:inherit}.timeline>:last-child{padding-bottom:0}.timeline time{display:block;font-size:12.5px;color:var(--muted-foreground)}.timeline small{display:block}",
  ".timeline>li::before{content:'';position:absolute;left:2px;top:5px;width:11px;height:11px;border-radius:50%;background:var(--c,var(--primary))}.timeline>li:not(:last-child)::after{content:'';position:absolute;left:7px;top:20px;bottom:-1px;width:1px;background:var(--border)}",
  "@media(min-width:560px){main>*+*{margin-top:12px}.figures,.cards{--gap:10px}main>header{padding:18px 20px}main>header :is(h1,h2){font-size:24px}main>header p{font-size:15px}.figures b{font-size:20px}.cards>*{padding:12px 14px}}",
  // The day stands beside it where the whole width is there for it.
  "@media(min-width:560px){main>.timeline>li{padding-left:120px}main>.timeline time{position:absolute;left:0;top:1px;width:86px;text-align:right}main>.timeline>li::before{left:98px}main>.timeline>li:not(:last-child)::after{left:103px}}",
  `@media(min-width:560px){main>.flow:not(:has(>:nth-child(4))){${ACROSS}}}@media(min-width:640px){main>.flow:not(:has(>:nth-child(5))){${ACROSS}}}@media(min-width:860px){main>.flow:not(:has(>:nth-child(6))){${ACROSS}}}`,
  `@media(max-width:560px){${stacked("[data-wide]")}}`,
  `@media(max-width:900px){${stacked("[data-wide=very]")}}`,
  "@media(min-width:900px){.steps{display:flex}.steps>li{flex:1;padding:22px 14px 0 0}.steps>li::before{left:0;top:2px}.steps>li:not(:last-child)::after{left:17px;right:6px;top:7px;bottom:auto;width:auto;height:1px}}",
].join("");

export const PARTS = `<style>${RULES}</style>`;

/** One thing after the other on a page: what it is, and how much it says. */
type Piece = { tag: string; letters: number; isPlain: boolean };
const TEXTS = new Set(["p", "ul", "ol", "dl"]);
const MOST_LEAD = 320;
const MOST_IN_A_CARD = 480;
const MOST_CARDS = 6;
const MOST_BESIDE = 4;

/**
 * Where a page that is only headings with text below them has its lead and its
 * groups, as places from and to (which isn't part of it any more); null for a
 * page that is more than that, or has too much to say for cards.
 */
export function groupsIn(
  pieces: readonly Piece[],
): { lead: number; groups: [number, number][] } | null {
  const isText = (at: number) =>
    at < pieces.length && pieces[at].isPlain && TEXTS.has(pieces[at].tag);
  const isTitle = (at: number) => /^h[12]$/.test(pieces.at(at)?.tag ?? "");
  let at = 0;
  let letters = 0;
  if (pieces.length > 0 && isTitle(0)) {
    for (at = 1; pieces[at]?.tag === "p" && pieces[at].isPlain; at++)
      letters += pieces[at].letters;
  }
  const lead = letters > MOST_LEAD ? 0 : at;
  const groups: [number, number][] = [];
  while (pieces[at]?.tag === "h3" || pieces[at]?.tag === "h2") {
    const from = at;
    let said = 0;
    for (at += 1; isText(at); at++) said += pieces[at].letters;
    if (at === from + 1 || said > MOST_IN_A_CARD) return null;
    groups.push([from, at]);
  }
  const rest = pieces.slice(at);
  const isMore = rest.some(({ tag }) => !["p", "aside"].includes(tag));
  return isMore || groups.length < 2 || groups.length > MOST_CARDS
    ? null
    : { lead, groups };
}

/**
 * What was when leaves half of a wide page empty, and cards that follow it can
 * stand there. On a phone they are below each other as before.
 */
function besideCards(page: Document): void {
  for (const line of page.querySelectorAll(
    "main.pc-page>.timeline:has(>:nth-child(3)):has(+.cards)",
  )) {
    const cards = line.nextElementSibling;
    if (!cards || cards.children.length > MOST_BESIDE) continue;
    const columns = page.createElement("div");
    columns.className = "columns";
    line.before(columns);
    for (const one of [line, cards]) {
      const column = page.createElement("div");
      column.append(one);
      columns.append(column);
    }
  }
}

/**
 * A page of headings with lists below them reads like any other text. Its
 * groups become cards here, whatever the bot that wrote it knows of pages.
 */
export function readyGroups(page: Document): void {
  const main = page.querySelector("main.pc-page");
  if (!main) return;
  // Words right in the page count as a paragraph, and go where one would.
  const shown = [...main.childNodes].filter(
    (node): node is Element | Text =>
      node.nodeType === 1 ||
      (node.nodeType === 3 && !!node.textContent?.trim()),
  );
  const isElement = (one: Element | Text) => one.nodeType === 1;
  // Those before everything else stay there.
  const all = shown.slice(shown.findIndex(isElement));
  const groupsOf = (those: (Element | Text)[]) =>
    groupsIn(
      those.map((one) => ({
        tag: "localName" in one ? one.localName : "p",
        letters: one.textContent.trim().length,
        isPlain: !("classList" in one) || one.classList.length === 0,
      })),
    );
  // So do those at the end that are too many for the last card.
  const found =
    groupsOf(all) ?? groupsOf(all.slice(0, all.findLastIndex(isElement) + 1));
  if (!found) return besideCards(page);
  const into = (name: string, those: (Element | Text)[], className = "") => {
    const box = page.createElement(name);
    if (className) box.className = className;
    those[0].before(box);
    box.append(...those);
    return box;
  };
  const cards = found.groups.map(([from, to]) =>
    into("article", all.slice(from, to)),
  );
  into("div", cards, "cards");
  if (found.lead > 0) into("header", all.slice(0, found.lead));
}

/** An amount, whichever currency stands on which side: "EUR 1,190.00", "51 %". */
const AMOUNT =
  /^(?:[A-Z]{3,5}\s?)?[-–+~]?[\p{Sc}]?\s?\d[\d\s.,'’–-]*(?:%|[\p{Sc}]|[A-Z]{3,5})?$/u;
const DAY = /^\d{4}-\d\d-\d\d|^\d\d?\.\d\d?\./;
const NOTHING = /^[\s–—-]*$/;
const MOST_LABEL = 60;

/**
 * Makes tables ready for a narrow screen, where their rows stand one below
 * the other: each cell gets the name of its column, as a word to show. What a
 * row and a cell is, is said as well, as browsers forget it for such a table.
 * Numbers find out here that they are some.
 */
export function readyTables(page: ParentNode): void {
  for (const table of page.querySelectorAll<HTMLTableElement>(
    "main.pc-page table",
  )) {
    if (table.rows.length === 0) continue;
    const [head, ...rows] = [...table.rows].map((row) => ({
      row,
      cells: [...row.cells],
    }));
    if (head.cells.length === 0 || head.cells.some((c) => c.localName !== "th"))
      continue;
    const labels = head.cells.map(({ textContent }) =>
      textContent.replace(/\s+/g, " ").trim().slice(0, MOST_LABEL),
    );
    // One that has cells over several columns is as it is.
    if (rows.some(({ cells }) => cells.length !== labels.length)) continue;
    labels.forEach((_, at) => {
      const said = rows.map(({ cells }) =>
        cells[at].textContent.replace(/\[\d+\]/g, "").trim(),
      );
      const amounts = said.filter((text) => !NOTHING.test(text));
      if (
        amounts.length > 0 &&
        amounts.every((text) => AMOUNT.test(text) && !DAY.test(text))
      )
        for (const { cells } of [head, ...rows])
          cells[at].setAttribute("data-num", "");
    });
    if (labels.length < 4) continue;
    table.setAttribute("data-wide", labels.length > 6 ? "very" : "");
    table.setAttribute("role", "table");
    head.row.setAttribute("data-head", "");
    for (const { row, cells } of [head, ...rows]) {
      row.setAttribute("role", "row");
      cells.forEach((cell, at) => {
        cell.setAttribute("role", row === head.row ? "columnheader" : "cell");
        if (row !== head.row) cell.setAttribute("data-label", labels[at]);
      });
    }
  }
}
