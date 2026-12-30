/** Which AI the bots may think with. */
import { modelAddress } from "./address.js";
import { titleOf } from "./chatgpt.js";
import { type ChatGptLogin, SignInFailed } from "./chatgpt-login.js";
import { USAGE_PAGE } from "./chatgpt-errors.js";
import { findModels, type Found, lookAtBoth } from "./discovery.js";
import { localId } from "./local.js";
import type { Store } from "./store.js";
import type { Terminal } from "./terminal.js";
import type { Model } from "./types.js";
import { clean, say } from "./words.js";

/** "llama3.3, qwen3 and 4 more" */
function modelNames(models: Model[]): string {
  const names = models.slice(0, 2).map(({ name, id }) => clean(name || id, 30));
  const more = models.length - names.length;
  return `${names.join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
}

/** False if nothing was chosen. */
export async function chooseAi(
  store: Store,
  login: ChatGptLogin,
  terminal: Terminal,
  bot: string,
): Promise<boolean> {
  const { kept } = store;
  const isOn = () => kept.chatgpt.chosen || kept.local.length > 0;
  say("I look for AI models on this computer...");
  const found: Found[] = await findModels();
  // One that was chosen and is off or empty just now stays in the list.
  const off = new Set<Found>();
  for (const { address, title } of kept.local) {
    const place = found.findIndex(
      (one) => localId(one.address) === localId(address),
    );
    if (place >= 0 && found[place].address === address) continue;
    const there = await lookAtBoth(address);
    if (place < 0) {
      const one = there || { address, title, models: [] };
      if (!there) off.add(one);
      found.push(one);
    } else if (there && there.models.length > 0) {
      // Another one has the same port at this computer's other address.
      found[place] = there;
    }
  }
  const isKept = ({ address }: Found) =>
    kept.local.some((one) => localId(one.address) === localId(address));

  for (;;) {
    say();
    say(`What should "${bot}" think with?`);
    say();
    const row = (at: number, title: string, about: string, isChosen: boolean) =>
      say(
        `  ${String(at).padStart(2)}  ${title.padEnd(20)} ${about}${isChosen ? "  (chosen)" : ""}`,
      );
    row(1, "Your ChatGPT plan", "it answers only you", kept.chatgpt.chosen);
    found.forEach((one, place) =>
      row(
        place + 2,
        one.title,
        off.has(one)
          ? "not running"
          : one.models.length > 0
            ? modelNames(one.models)
            : "no model yet",
        isKept(one),
      ),
    );
    const other = found.length + 2;
    row(other, "Another model", "at an address on this computer", false);
    say();
    const typed = await terminal.ask(
      isOn()
        ? "Type a number, or several (1 2). Enter keeps what is chosen:"
        : "Type a number, or several (1 2):",
    );
    if (typed === "" && isOn()) {
      // One that was started again may listen at the other address now.
      kept.local = kept.local.map((one) => {
        const now = found.find(
          ({ address }) => localId(address) === localId(one.address),
        );
        return now ? { address: now.address, title: now.title } : one;
      });
      store.save();
      return true;
    }
    const numbers = [...new Set(typed.split(/[\s,]+/).filter(Boolean))].map(
      Number,
    );
    if (
      numbers.length === 0 ||
      numbers.some((one) => !Number.isInteger(one) || one < 1 || one > other)
    ) {
      say(`Please type numbers from 1 to ${other}.`);
      continue;
    }
    const chosen = numbers.flatMap((one) => found[one - 2] || []);
    if (numbers.includes(other)) {
      const typedIn = await modelTypedIn(terminal);
      if (!typedIn) continue;
      const known = chosen.findIndex(
        (one) => localId(one.address) === localId(typedIn.address),
      );
      if (known >= 0) chosen.splice(known, 1);
      chosen.push(typedIn);
    }
    if (numbers.includes(1)) {
      if (!(await signedIn(login, terminal))) continue;
      kept.chatgpt.chosen = true;
    } else if (kept.chatgpt.chosen || login.state() !== "NO") {
      await login.signOut();
      say("You are signed out of ChatGPT here.");
    }
    kept.local = chosen.map(({ address, title }) => ({ address, title }));
    store.save();
    return true;
  }
}

async function modelTypedIn(terminal: Terminal): Promise<Found | null> {
  say();
  const typed = await terminal.ask("Its address, such as 127.0.0.1:8084 :");
  const address = modelAddress(typed);
  if (!address) {
    say("Only a model on this computer: 127.0.0.1 or localhost, with http.");
    return null;
  }
  const found = await lookAtBoth(address);
  if (!found) {
    say("No AI answers there. Is it running?");
    return null;
  }
  if (found.models.length === 0) {
    say(`${found.title} is there, but it has no model yet.`);
    return null;
  }
  say(`Found: ${found.title}, ${modelNames(found.models)}`);
  return found;
}

async function signedIn(
  login: ChatGptLogin,
  terminal: Terminal,
): Promise<boolean> {
  say();
  if (login.state() === "YES") {
    const again = await terminal.yes(
      `You are signed in (${titleOf(login.plan())}). Sign in again?`,
      false,
    );
    if (!again) return true;
  }
  const another =
    login.hasAccount() &&
    !(await terminal.yes("The same ChatGPT account as last time?", true));
  try {
    await login.signIn({ another });
  } catch (error) {
    if (!(error instanceof SignInFailed)) throw error;
    say(error.message);
    return false;
  }
  if (login.state() === "NO_PLAN") {
    say("You are signed in, but ChatGPT may not let Power Chat use your plan.");
    say("Choose it again to allow that, or choose another AI.");
    return false;
  }
  say(`You're using your ChatGPT plan (${titleOf(login.plan())}).`);
  say("What the bot answers counts towards it. See it and set a limit:");
  say(USAGE_PAGE);
  return true;
}
