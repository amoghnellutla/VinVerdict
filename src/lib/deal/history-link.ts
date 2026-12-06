/**
 * The free history report a dealer links from its own listing page (a Carfax or AutoCheck link, often behind a
 * "Free CARFAX Report" badge). It's the one free source that settles a car's title and accidents, so VinVerdict puts
 * it on the car (Amogh, 2026-12-06: a dealer page that said nothing about a total loss carried a Carfax link). Pure.
 *
 * Only report links count: badge images, scripts and the sites' home pages don't. VinVerdict never opens the report
 * itself (the buyer does): it only finds the link.
 */

const CARFAX = /^https:\/\/(?:www\.)?carfax\.com\/(?:vehiclehistory|vehicle-history|cfm|vhr|vehiclehistoryreport|VehicleHistory)\b/i;
const AUTOCHECK = /^https:\/\/(?:www\.)?autocheck\.com\/(?:vehiclehistory|members|consumers|dealers?)\b/i;
const ASSET = /\.(?:png|jpe?g|gif|svg|webp|js|css|ico)(?:[?#]|$)/i;

export type HistoryLinks = { carfax: string | null; autocheck: string | null };

/** The report links in a dealer page's HTML (the first of each, decoded, https only, at most 1,000 characters). */
export function historyLinks(html: string): HistoryLinks {
  let carfax: string | null = null;
  let autocheck: string | null = null;
  for (const m of html.matchAll(/href\s*=\s*["']([^"'<>\s]{12,1000})["']/gi)) {
    const url = m[1].replace(/&amp;/g, "&").replace(/&#x2F;|&#47;/gi, "/");
    if (ASSET.test(url)) continue;
    if (!carfax && CARFAX.test(url)) carfax = url;
    else if (!autocheck && AUTOCHECK.test(url)) autocheck = url;
    if (carfax && autocheck) break;
  }
  return { carfax, autocheck };
}
