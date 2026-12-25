/** Letters that nobody sees and that turn others around: `exe.fdp` reads as `pdf.exe`. */
const TURNING = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/** A name as it is written, whatever is in it to make it look like another one. */
export const plainName = (name: string): string => name.replace(TURNING, "");
