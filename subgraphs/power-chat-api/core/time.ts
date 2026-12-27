/** The time, as the chat stores and tells it. */

/** This moment, as it is stored and sent. */
export const now = () => new Date(Date.now()).toISOString();

/** Milliseconds since `start`, for the calls that say how long they took. */
export const ms = (start: number) =>
  Math.round((performance.now() - start) * 100) / 100;
