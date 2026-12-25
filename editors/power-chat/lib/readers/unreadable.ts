/** A file that can't be shown, with a sentence for whoever opened it. */
export class Unreadable extends Error {
  override name = "Unreadable";
}

export const BROKEN = "This file is damaged or incomplete.";
export const TOO_LARGE = "There is too much in this file to show it here.";
