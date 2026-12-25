/** Addresses for the pictures in a file, for as long as it shows. */
import { useEffect, useState } from "react";

/** By the same names as the pictures; none until the text around them is drawn. */
export function useUrls(pictures: Record<string, Blob>) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  useEffect(() => {
    const made = Object.fromEntries(
      Object.entries(pictures).map(([name, blob]) => [
        name,
        URL.createObjectURL(blob),
      ]),
    );
    const timer = setTimeout(() => setUrls(made), 0);
    return () => {
      clearTimeout(timer);
      for (const url of Object.values(made)) URL.revokeObjectURL(url);
    };
  }, [pictures]);
  return urls;
}
