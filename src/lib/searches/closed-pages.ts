/**
 * Single-listing pages a site's robots.txt asks automated visitors not to open. The collector never opens one by itself:
 * the car stays on the board with what its search showed, and the page is his to open. The search pages are another
 * address and aren't closed. tools/auto_collect.py keeps the same list (`CLOSED_PAGES`; closed-pages.test.ts compares them). Pure.
 */
const CLOSED: { host: RegExp; path: RegExp; site: string; read: string }[] = [
  // https://www.truecar.com/robots.txt: "Disallow: /used-cars-for-sale/listing/*" (and the new cars' one).
  { host: /(?:^|\.)truecar\.com$/, path: /^\/(?:used|new)-cars-for-sale\/listing\//, site: "TrueCar", read: "2027-01-01" },
];

/** The site's name when this page is closed to automated visits, else null. */
export function closedSite(url: string): string | null {
  try {
    const u = new URL(url);
    return CLOSED.find((c) => c.host.test(u.hostname.toLowerCase()) && c.path.test(u.pathname))?.site ?? null;
  } catch {
    return null;
  }
}
