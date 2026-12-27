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

const RULES = [
  "main{display:block;overflow-wrap:break-word}",
  // First, so that what follows something keeps its distance from it.
  "p,dl{margin:0}main>*{margin:0}main>*+*{margin-top:12px}",
  "h1,h2,h3,h4{margin:0;line-height:1.3;text-wrap:balance}",
  "h1,h2{font-size:20px}h3,h4{font-size:15px}main>*+h2,main>*+h3{margin-top:22px}main>h2+*,main>h3+*{margin-top:8px}",
  // Longer lines are hard to read, however wide the chat is.
  "p,main>ul,main>ol:not(.steps){max-width:80ch}p+p{margin-top:8px}",
  "ul,ol{padding-left:20px}li+li{margin-top:4px}",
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
  // As many beside each other as fit; the last ones fill their row.
  ".figures{display:flex;flex-wrap:wrap;gap:10px}",
  ".figures>*{flex:1 1 130px;box-sizing:border-box;padding:10px 12px;border:1px solid var(--border);border-radius:var(--radius);background:var(--card);font-size:12.5px;color:var(--muted-foreground)}",
  ".figures b{display:block;font-size:20px;line-height:1.35;color:var(--foreground);font-variant-numeric:tabular-nums}",
  `${each((n) => `.figures .${n} b,.figures b.${n}`)}{color:var(--c)}`,
  ".cards{--w:260px;display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(min(100%,var(--w)),1fr))}",
  // Three stand side by side a little earlier, or one would be left over.
  ".cards:has(>:nth-child(3):last-child){--w:200px}",
  ".cards>*,main>article{box-sizing:border-box;padding:12px 14px;border:1px solid var(--border);border-radius:var(--radius);background:var(--card)}",
  `${each((n) => `.cards>.${n}`)}{border-color:var(--c)}`,
  ".cards>*>*{margin:0}.cards>*>*+*{margin-top:8px}",
  "dl{display:grid;grid-template-columns:auto 1fr;gap:3px 14px}dt{color:var(--muted-foreground)}dd{margin:0;min-width:0}",
  ".tag{display:inline-block;padding:1px 8px;border-radius:99px;font-size:12.5px;font-weight:500;text-indent:0;color:var(--c);background:color-mix(in srgb,var(--c) 16%,transparent)}",
  `.tag:not(${each((n) => `.${n}`)}){--c:var(--muted-foreground)}`,
  "aside{box-sizing:border-box;padding:10px 14px;border-radius:var(--radius);background:color-mix(in srgb,var(--c,var(--muted-foreground)) 14%,transparent)}",
  "summary{cursor:pointer;font-weight:600}details>*+*{margin-top:8px}",
  "progress{display:block;appearance:none;width:100%;min-width:60px;height:8px;margin:6px 0;border:0;border-radius:4px;overflow:hidden;background:var(--border)}",
  "progress::-webkit-progress-bar{background:var(--border)}",
  "progress::-webkit-progress-value{background:var(--c,var(--primary))}",
  "progress::-moz-progress-bar{background:var(--c,var(--primary))}",
  ".steps{list-style:none;padding:0}.steps>li{position:relative;margin:0;padding:0 0 14px 24px;color:inherit}",
  ".steps>li::before{content:'';position:absolute;left:2px;top:5px;box-sizing:border-box;width:11px;height:11px;border:2px solid var(--c,var(--muted-foreground));border-radius:50%}",
  `${each((n) => `.steps>.${n}::before`)}{background:var(--c)}`,
  ".steps>li:not(:last-child)::after{content:'';position:absolute;left:7px;top:20px;bottom:-1px;width:1px;background:var(--border)}",
  ".steps>:last-child{padding-bottom:0}.steps small{display:block}",
  `@media(max-width:560px){${stacked("[data-wide]")}}`,
  `@media(max-width:900px){${stacked("[data-wide=very]")}}`,
  "@media(min-width:900px){.steps{display:flex}.steps>li{flex:1;padding:22px 14px 0 0}.steps>li::before{left:0;top:2px}.steps>li:not(:last-child)::after{left:17px;right:6px;top:7px;bottom:auto;width:auto;height:1px}}",
].join("");

export const PARTS = `<style>${RULES}</style>`;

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
