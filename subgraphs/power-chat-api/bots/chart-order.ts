/** Which labels of a chart go on, as days do, so that some can be left out. */

const LANGUAGES = ["en", "de", "fr", "es", "it", "pt", "nl"];
const FORMS: Intl.DateTimeFormatOptions[] = [
  { weekday: "long" },
  { weekday: "short" },
  { month: "long" },
  { month: "short" },
  // Some languages have another word for a month beside its day.
  { month: "long", day: "numeric" },
  { month: "short", day: "numeric" },
];
const wordsIn = (text: string) => text.toLowerCase().match(/\p{L}+/gu) ?? [];

/** Words of days and months. */
function daysIn(language: string): string[] {
  try {
    // A day in each month, and on each day of the week.
    const days = Array.from({ length: 12 }, (_, at) => Date.UTC(2026, at, 15));
    return FORMS.flatMap((form) => {
      const how = new Intl.DateTimeFormat(language, {
        ...form,
        timeZone: "UTC",
      });
      return days.flatMap((day) => wordsIn(how.format(day)));
    });
  } catch {
    // No such language.
    return [];
  }
}
let usual: string[] | undefined;

/** Also "Sept" and "Thurs". */
const isOfDays = (word: string, days: readonly string[]) =>
  word === "mrz" ||
  days.some((day) => day === word || (word.length > 1 && day.startsWith(word)));

/** Also "day" and "days". */
const isAlike = (a: string, b: string) =>
  (a.startsWith(b) || b.startsWith(a)) && Math.abs(a.length - b.length) <= 2;

/** "5th", "10 am". */
const BESIDE_A_NUMBER = /(?<=\d)(?:\s?[ap]\.?m|st|nd|rd|th|er)\b/g;

/**
 * Whether labels are days or something else that goes on. Names can have a
 * number as well, such as "Windows 11", so this has to be sure: besides words
 * of days, there are only such that all labels have.
 */
export function areInOrder(
  labels: readonly string[],
  language: string,
): boolean {
  if (!labels.every((label) => /\d/.test(label))) return false;
  usual ??= LANGUAGES.flatMap(daysIn);
  const days = LANGUAGES.includes(language)
    ? usual
    : [...usual, ...daysIn(language)];
  const last = labels.length - 1;
  const words = labels.map((label, at) =>
    wordsIn(
      label
        // The last one is often not over yet: "Week 12 (so far)".
        .replace(at === last ? /\s*\(.*\)$/ : "", "")
        .toLowerCase()
        .replace(BESIDE_A_NUMBER, ""),
    ),
  );
  const others = words.map((own) => own.filter((one) => !isOfDays(one, days)));
  // "under 18 years, 18–24, 25–34"
  if (last > 2 && others.slice(1, -1).every((own) => own.length === 0)) {
    return true;
  }
  const isShared = (word: string) =>
    others.every((own) => own.some((one) => isAlike(one, word)));
  if (!others.flat().every(isShared)) return false;
  const numbers = labels.map((label) => Number(/\d+/.exec(label)));
  return (
    others.flat().length === 0 ||
    words.some((own, at) => own.length > others[at].length) ||
    // In a new month or year it begins anew.
    numbers.every((one, at) => at === 0 || one >= numbers[at - 1] || one <= 7)
  );
}
