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
const wordsIn = (text: string): string[] =>
  text.toLowerCase().match(/\p{L}+/gu) ?? [];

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

/** A day, two days or a week further. */
const STEPS = [1, 2, 7];
/** Where hours, days of a month and weeks of a year begin anew. */
const ENDS = [12, 24, 28, 29, 30, 31, 52, 53];

/** Whether numbers go on, also from week 52 to 1 and from Q4 2025 to Q1 2026. */
function goOn(numbers: readonly number[][]): boolean {
  const pairs = numbers.slice(1).map((now, at) => ({ now, was: numbers[at] }));
  const isLater = pairs.every(({ now, was }) => {
    const year = now[now.length - 1];
    const isNextYear =
      now.length > 1 && year > 20 && year === was[was.length - 1] + 1;
    return now[0] >= was[0] || isNextYear;
  });
  if (isLater) return true;
  return STEPS.some((step) =>
    pairs.every(({ now: [now], was: [was] }) => {
      const next = was + step;
      return (
        now === next || ENDS.some((end) => was <= end && now === next - end)
      );
    }),
  );
}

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
  const plain = labels.map((label, at) =>
    // The last one is often not over yet: "Week 12 (so far)".
    label.replace(at === last ? /(?<=\d.*)\s*\(.*\)$/ : "", ""),
  );
  const words = plain.map((label) =>
    wordsIn(label.toLowerCase().replace(BESIDE_A_NUMBER, "")),
  );
  // "Set 3" isn't a day of settembre: one that all have doesn't tell a day.
  const isInAll = (word: string) => words.every((own) => own.includes(word));
  const others = words.map((own) =>
    own.filter((one) => isInAll(one) || !isOfDays(one, days)),
  );
  // "under 18 years, 18–24, 25–34"
  if (last > 2 && others.slice(1, -1).every((own) => own.length === 0)) {
    return true;
  }
  const isShared = (word: string) =>
    others.every((own) => own.some((one) => isAlike(one, word)));
  if (!others.flat().every(isShared)) return false;
  return (
    others.flat().length === 0 ||
    words.some((own, at) => own.length > others[at].length) ||
    goOn(plain.map((label) => (label.match(/\d+/g) ?? []).map(Number)))
  );
}
