/**
 * Lens (the Chrome extension, `extension/`): the sites it reads and the header its requests carry. No imports, so the
 * extension's content script can bundle it without the rest of VinVerdict. `extension/manifest.json` lists the same
 * sites (kept equal by a test).
 */

/** Sent on every Lens request; a page on another site can't send it without a CORS preflight /api/lens never answers. */
export const LENS_HEADER = "x-vinverdict-lens";

/** The listing sites Lens reads (a card's page, and its subdomains: raleigh.craigslist.org). */
export const LENS_SITES = [
  "facebook.com",
  "craigslist.org",
  "autotrader.com",
  "cargurus.com",
  "cars.com",
  "autotempest.com",
  "truecar.com",
  "offerup.com",
  "carmax.com",
  "carvana.com",
] as const;

/** Where VinVerdict runs: the extension talks only to these (his own copy while testing on the PC). */
export const LENS_ORIGINS = ["https://vinverdict.vercel.app", "http://localhost:3000"] as const;
