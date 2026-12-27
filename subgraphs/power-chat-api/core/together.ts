/**
 * One question for all who ask the same at the same moment, such as for each
 * of the devices that a message goes to.
 */

/**
 * Puts together what is asked about the same thing until the event loop comes
 * round, and then asks once. The answer is read after the last of them asked,
 * so nobody gets one that is older than their question, and none is kept.
 */
export function together<About, Who, Answer>(
  keyOf: (about: About) => string,
  ask: (about: About, who: Who[]) => Promise<Answer>,
): (about: About, who: Who) => Promise<Answer> {
  const asking = new Map<string, { who: Set<Who>; answer: Promise<Answer> }>();
  return (about, who) => {
    const key = keyOf(about);
    const open = asking.get(key);
    if (open) {
      open.who.add(who);
      return open.answer;
    }
    const all = new Set([who]);
    const answer = new Promise<void>((resolve) => {
      setImmediate(resolve);
    }).then(() => {
      asking.delete(key);
      return ask(about, [...all]);
    });
    asking.set(key, { who: all, answer });
    return answer;
  };
}
