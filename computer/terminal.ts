/** Questions to the person at the terminal. */
import { createInterface, type Interface } from "node:readline";

/** Nobody is there to answer: the input has ended, or Ctrl+C. */
export class NobodyThere extends Error {}

export type Terminal = {
  ask(question: string): Promise<string>;
  yes(question: string, otherwise: boolean): Promise<boolean>;
  close(): void;
};

export function openTerminal(onCtrlC: () => void): Terminal {
  let lines: Interface | null = null;
  const typed: string[] = [];
  let hasEnded = false;
  let take: ((line: string | null) => void) | null = null;

  function open(): Interface {
    if (lines) return lines;
    const opened = createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    opened.on("line", (line) => {
      if (take) take(line);
      // Typed before the question was there: only a script may do that.
      else if (!process.stdin.isTTY) typed.push(line);
    });
    opened.on("SIGINT", onCtrlC);
    opened.on("close", () => {
      if (lines !== opened) return;
      hasEnded = true;
      if (take) take(null);
    });
    lines = opened;
    return opened;
  }

  async function ask(question: string): Promise<string> {
    const input = open();
    if (hasEnded) {
      // A closed input throws at a prompt, and what was typed before counts.
      process.stdout.write(`  ${question} `);
    } else {
      input.setPrompt(`  ${question} `);
      input.prompt();
    }
    const early = typed.shift();
    const line =
      early !== undefined
        ? early
        : hasEnded
          ? null
          : await new Promise<string | null>((resolve) => {
              take = (given) => {
                // At once: the next line may come before this goes on.
                take = null;
                resolve(given);
              };
            });
    // Only Enter in a terminal ends the line by itself.
    if (line === null || !process.stdin.isTTY) process.stdout.write("\n");
    if (line === null) throw new NobodyThere();
    return line.trim();
  }

  return {
    ask,
    async yes(question, otherwise) {
      const answer = await ask(`${question} ${otherwise ? "[Y/n]" : "[y/N]"}`);
      return answer === "" ? otherwise : /^y(es)?$/i.test(answer);
    },
    close() {
      const open = lines;
      lines = null;
      if (open) open.close();
    },
  };
}
