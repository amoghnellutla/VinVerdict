import { LISTING_HASH } from "@/lib/bookmarklet";

/**
 * "Paste in VinVerdict" (the owner, 2026-12-25: every car shown can be opened, or pasted into the checker). The car
 * travels in the address's fragment, which never reaches a server, and only fills the paste box: nothing runs until
 * Check is pressed (components/analyzer/Analyzer). Plain text throughout. Pure.
 */

/** The address when it's a web page that may be linked, else null (a feed or a pasted ad can hold anything). */
export function webUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return /^https?:$/.test(new URL(url).protocol) ? url : null;
  } catch {
    return null;
  }
}

/** encodeURIComponent throws on half a character (an emoji cut in two): that half is dropped. */
export const pasteHref = (text: string) => `/${LISTING_HASH}${encodeURIComponent(text.replace(/[\uD800-\uDFFF]/gu, ""))}`;

/** What's known of a car as a paste. The check can't read a bare link, so the facts go in with it. */
export function carFill(c: { name: string; price?: number | null; miles?: number | null; vin?: string | null; place?: string | null; url?: string | null }): string {
  return [
    c.name,
    c.price != null ? `$${Math.round(c.price).toLocaleString("en-US")}` : "",
    c.miles != null ? `${c.miles.toLocaleString("en-US")} miles` : "",
    c.vin ? `VIN ${c.vin}` : "",
    c.place ?? "",
    webUrl(c.url) ?? "",
  ].filter(Boolean).join("\n");
}
