/** Telling a wallet's address from a guest's id. */

/** The id of somebody who signs in with Renown. */
export const RENOWN_ADDRESS = /^0x[0-9a-f]{40}$/i;

/** A person as the chat knows them: an address is one however it is written. */
export const personIn = (userId: string): string =>
  RENOWN_ADDRESS.test(userId) ? userId.toLowerCase() : userId.slice(0, 255);
