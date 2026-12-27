/** Asks the same thing once, for one question that needs it several times. */
export function onceEach<Answer>(
  ask: (id: string) => Promise<Answer>,
): (id: string) => Promise<Answer> {
  const asked = new Map<string, Promise<Answer>>();
  return (id) => {
    let answer = asked.get(id);
    if (!answer) asked.set(id, (answer = ask(id)));
    return answer;
  };
}
