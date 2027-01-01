import { preload } from "react-dom";

/** On a full page load, asks for the page's first reads from the HTML, so they arrive while its code is still loading. */
export function preloadReads(urls: readonly string[]) {
  if (typeof window !== "undefined") return;
  for (const url of urls) preload(url, { as: "fetch", crossOrigin: "anonymous" });
}
