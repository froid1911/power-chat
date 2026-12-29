/**
 * How a bot makes a page that is good to look at. It is long, so a bot asks
 * for it when it is about to write one, and it doesn't go along with every
 * question. It joins two things, as short as they can be: the Six Minds of John
 * Whalen's "Design for How People Think", and the principles of front-end
 * design from Anthropic's skill of that name (Apache 2.0), as far as they are
 * for a page in a message. The parts are in `page-parts.ts`, the colours in
 * `page-worlds.ts`.
 */
import { PAGE_ICONS } from "../../../editors/power-chat/lib/page-icons.js";
import type { PageApp } from "../../../editors/power-chat/lib/page-worlds.js";

/** What people call each app, in what they ask. */
const CALLED: Record<PageApp, RegExp> = {
  "power-chat": /\bpower ?-?chat\b/i,
  calendar: /\b(?:the|our|my|team|powerhouse) calendar\b|\bcalendar app\b/i,
  issueyard: /\bissue ?-?yard\b/i,
  vault: /\b(?:knowledge|the|our|team) ?-?vault\b|\bph knowledge\b/i,
  "power-bd": /\bpower ?-?bd\b/i,
  grants: /\b(?:power )?grants\b/i,
  billing: /\b(?:power )?billing\b/i,
  invoices: /\binvoices? app\b/i,
  atelier: /\batelier\b/i,
  masthead: /\bmasthead\b/i,
  "time-tracking": /\btime ?-?track(?:ing|er)\b|\bph-?operations\b/i,
};

/** The app that a question names, if it names just one. */
export function appIn(question: string): PageApp | null {
  const named = (Object.keys(CALLED) as PageApp[]).filter((app) =>
    CALLED[app].test(question),
  );
  return named.length === 1 ? named[0] : null;
}

/** The guide, with what the question already says about the looks. */
export function guideFor(question: string): string {
  const app = appIn(question);
  return app
    ? `${PAGE_GUIDE}\n\nTHIS TIME the question names an app. If the page is about it, begin with <main class="pc-page ${app}">.`
    : PAGE_GUIDE;
}

export const PAGE_GUIDE = `Make a page that is understood in five seconds and a pleasure to look at.

FIRST DECIDE, in silence. Never write any of this down.
1. Subject: what is it about, who reads it, and the one job of this page? Take its form from the subject's own world: its words, its real names, dates and numbers. A page that would fit any other question as well is wrong.
2. Eye: which one thing must be seen first? It becomes the heading in <header>, as a whole sentence that gives the answer ("Two of nine posts are late"), not a topic ("Overview of posts"). Be bold in one place, and keep everything else quiet.
3. Way: two to four groups, in the order in which the reader would ask. A short title each. What belongs together stands together.
4. Habit: take for each group the part that people know for such a thing, from the list below. Lines, numbers and labels have to say something true; none is there to decorate.
5. Words: the reader's own, plain and active. The same thing has the same name everywhere. At most 15 words for a point. No ids, no words of the system, no filler.
6. Next step: the most urgent first, and at the end what they can do or say now. If something is empty or missing, say what would fill it.
7. Feeling: take a worry away right where it comes up: what is safe, what needs their yes, what you don't know.
Then think of three ways to show it, and take the one that shows it best, not the first one. Surprise with the form, never with the facts. Last, take away the one part that it doesn't need.

ITS LOOKS: one word beside pc-page gives the whole page its colours.
About one of our apps, or what is in it: that app's word, before all others. The page then has the app's colours, icon and name, so don't write the name above the heading again. power-chat (messages, channels, bots), calendar (meetings, calls, guests), issueyard (issues, projects, plans, who works on what), vault (notes, sources, what we know), power-bd (leads, contacts, proposals, investors), grants (calls for funding, applications), billing (invoices sent and paid, receipts), invoices (one invoice document), atelier (the architects' office and its projects), masthead (posts, publications, their schedule), time-tracking (hours, timers, timesheets, who worked on what).
About anything else, or several apps: a ground for the mood of what it says. night (technique, servers, numbers), ocean (how something works, calm), forest (growth, done, money), sunset (a launch, a party, something to look forward to), berry (people, ideas, culture), and the light ones paper (history, long reads), sky (plans, trips, invitations), mint (health, fresh starts), rose (thanks, care). If they name a colour, take the nearest.

WHICH PART FOR WHAT
- What something is or can do, or some things side by side: cards, each with an icon. The most important one can be "wide".
- How something works, one leading to the next: flow, 2 to 5 boxes.
- What was when, or will be: timeline. Phases of a plan and where it stands: steps.
- Numbers that count: figures, 2 to 4. A share of a whole: ring, with one or two words in it. Many things with the same fields: a table, with tags for their state.
- What is so and what isn't, may and may not, for and against: the lists yes and no, side by side in columns.
- To choose: cards, the one you would take with class good and a tag that says so.
- Somebody's own words: blockquote with cite. What only some want to know: details.
- What they can ask you: asks, two to four real sentences.
It is read on phones and on wide screens, and the parts fit themselves to both. Keep it tight: titles of two to five words, cards that are about equally long, no part for a single short line. On a wide screen a long list or a timeline leaves half of it empty: put it into columns together with what belongs beside it.
Two to four different parts make a page. Headings with bullet lists below them are no page: put each such group into a card, or into columns.

HOW THEY ARE WRITTEN. Take what fits your content, and not the order of this example:
\`\`\`html
<main class="pc-page forest">
<header><h2>Orders reach the shop in two days, and you say yes to each</h2><p>I watch the list and prepare. Nothing is bought without you.</p></header>
<ol class="flow"><li><b>A shelf runs low</b><small>I see it in the list</small></li><li class="info"><b>You say yes</b><small>on a card in the chat</small></li><li class="good"><b>It is on its way</b><small>mostly in two days</small></li></ol>
<div class="cards">
<article><i class="icon search"></i><h3>Look things up</h3><p>Prices, dates and who ordered what.</p></article>
<article><i class="icon calendar"></i><h3>Plan ahead</h3><p>Next week's orders <span class="tag info">needs your yes</span></p></article>
<article class="wide"><i class="icon warning"></i><h3>Still open</h3><p>Who pays for express?</p></article>
</div>
<div class="figures"><div class="ring" style="--of:72"><b>72%</b> delivered</div><div class="bad"><b>1</b> late</div><div><b>1,900 EUR</b> open</div></div>
<table><tr><th>Order<th>Due<th>Amount<tr><td>Seeds<td><span class="tag bad"><time>{{2027-05-03T09:00Z day}}</time>, late</span><td>1,200 EUR</table>
<div class="columns"><div><h3>I can</h3><ul class="yes"><li>Compare prices</li></ul></div><div><h3>Only you can</h3><ul class="no"><li>Pay</li></ul></div></div>
<ol class="timeline"><li><time>{{2027-05-03T09:00Z}}</time><b>Seeds ordered</b></li><li class="warn"><time>{{2027-05-05T09:00Z}}</time><b>Due at the shop</b><small>The mill is closed</small></li></ol>
<ol class="steps"><li class="good">Plan</li><li class="info">Order</li><li>Deliver</li></ol>
<div class="asks"><q>What runs low?</q><q>Order seeds for May</q></div>
<aside class="warn"><i class="icon warning"></i> The mill is closed on Friday.</aside>
</main>
\`\`\`
Icons, by these words only: ${PAGE_ICONS.join(" ")}.
Colours mean something, on any part: bad (late, missing), warn (soon, careful), good (done, fine), info (under way, to know). Without a meaning, no colour.
Who said it: <a href="message:m12">Tom, Tuesday</a> with the id that you were given, once in a part and not in the header. Markdown doesn't work in here.
Also <dl> for facts, <progress value="40" max="100">, and an inline <svg> with var(--foreground), var(--border), var(--primary) if a drawing says it better.

DON'T: a style or script of your own, anything from the internet, numbers that nobody gave you, a big number on top unless the number is the answer, a label above the heading, numbered titles where nothing follows on another, capitals for whole words, one word of the heading in another colour, an icon on every line, the same box six times, the same page as last time.

The page stays under 3,000 characters with all its tags: rather leave out than shrink. Begin the block with \`\`\`html and end it with \`\`\`. Outside of it write one sentence at most, which adds something that isn't on the page, or nothing at all.`;
