/** Smileys become emojis while someone types, and go back if they don't want it. */
import {
  type ChangeEvent,
  type KeyboardEvent,
  type RefObject,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { justTyped, placesIn, withEmojis } from "./emoticons.js";

export type Typed = { text: string; caret: number };

export class Emoticons {
  /** What they want as they typed it, in this message. */
  private readonly kept = new Set<string>();
  /** The one that was made last, while nothing was typed after it. */
  private last: { now: Typed; before: Typed; typed: string } | null = null;

  /** After each change: what the box has instead, or null. */
  change(was: string, { text, caret }: Typed): Typed | null {
    const back = this.last;
    this.last = null;
    if (!text) this.kept.clear();
    if (
      back &&
      caret === back.now.caret - 1 &&
      text === without(back.now) &&
      was === back.now.text
    ) {
      this.kept.add(back.typed);
      return back.before;
    }
    // Taking something away behind one makes none.
    if (text.length <= was.length) return null;
    const place = justTyped(text, caret);
    if (!place || this.kept.has(place.typed)) return null;
    const { start, typed, emoji } = place;
    const end = start + typed.length;
    const now = {
      text: text.slice(0, start) + emoji + text.slice(end),
      caret: start + emoji.length + 1,
    };
    const before = { text: without({ text, caret }), caret: caret - 1 };
    this.last = { now, before, typed };
    return now;
  }

  /** What Ctrl+Z brings back, or null if the last thing was something else. */
  undo(text: string): Typed | null {
    const back = this.last;
    if (back?.now.text !== text) return null;
    this.last = null;
    this.kept.add(back.typed);
    return back.before;
  }

  /** The whole message, as it is sent. */
  finish(text: string): string {
    return withEmojis(text, this.kept);
  }

  done(): void {
    this.kept.clear();
    this.last = null;
  }

  /** What a message has already stays as it is when it is edited. */
  keep(text: string): void {
    for (const { typed } of placesIn(text)) this.kept.add(typed);
  }
}

/** The text without the sign before the caret. */
const without = ({ text, caret }: Typed): string =>
  text.slice(0, caret - 1) + text.slice(caret);

type Box = HTMLTextAreaElement;

/** For a text box: takes over what it does with each change. */
export function useEmoticons(
  ref: RefObject<Box | null>,
  text: string,
  setText: (text: string) => void,
) {
  const [emoticons] = useState(() => new Emoticons());
  const caret = useRef<number | null>(null);
  // Before any further key lands.
  useLayoutEffect(() => {
    const at = caret.current;
    caret.current = null;
    if (at !== null) ref.current?.setSelectionRange(at, at);
  }, [text, ref]);
  const put = (typed: Typed) => {
    caret.current = typed.caret;
    setText(typed.text);
  };
  return {
    onChange: ({ target, nativeEvent }: ChangeEvent<Box>) => {
      const { value, selectionStart } = target;
      // Words that a keyboard still puts together aren't touched.
      const made = (nativeEvent as InputEvent).isComposing
        ? null
        : emoticons.change(text, { text: value, caret: selectionStart });
      if (made) put(made);
      else setText(value);
    },
    /** Ctrl+Z, right after one was made. */
    onKeyDown: (e: KeyboardEvent<Box>) => {
      if (e.key !== "z" || e.shiftKey || !(e.ctrlKey || e.metaKey)) return;
      const back = emoticons.undo(text);
      if (!back) return;
      e.preventDefault();
      put(back);
    },
    finish: (whole: string) => emoticons.finish(whole),
    keep: (whole: string) => emoticons.keep(whole),
    done: () => emoticons.done(),
  };
}
