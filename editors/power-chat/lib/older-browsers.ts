/**
 * Powerhouse 6.3 asks `Error.isError` whenever something fails, and browsers
 * from before spring 2025 don't have it (Chrome 133, Safari 18.3, Firefox 137).
 * There the first sync ended with an error, and no app opened at all.
 */
export function helpOlderBrowsers(errors: {
  isError?: (value: unknown) => boolean;
}): void {
  errors.isError ??= (value) =>
    value instanceof Error ||
    Object.prototype.toString.call(value) === "[object Error]";
}
