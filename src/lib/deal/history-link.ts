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

/**
 * What a dealer's own listing page says about the car's title, in its own words: many small lots write "Rebuilt title"
 * in the description while the feeds (MarketCheck) carry none (Amogh, 2026-12-06: a dealer's Instagram said "Rebuilt
 * Title due to previous theft recovery" about a car its feed row didn't). Only the page above a "similar vehicles"
 * section counts (that part is about other cars); boilerplate ("we buy salvage cars"), negations ("no accidents, clean
 * title") and the site's menus are ignored. `level`: "stop" when the words state a branded title, else "check".
 */
export type PageTitleWords = { quote: string; level: "stop" | "check" } | null;
const BRAND = /\b(rebuilt|reconstructed|salvage|branded|flood|lemon|buy ?back|total loss|theft recovery|recovered theft|frame damage|biohazard)\b/i;
const STATES_TITLE = /\b(rebuilt|reconstructed|salvage|branded)\b[^.!?\n]{0,25}\btitle\b|\btitle\b[^.!?\n]{0,25}\b(rebuilt|reconstructed|salvage|branded)\b|\b[rR]-?title\b/i;
const BOILERPLATE = /\b(we buy|sell us|cash for|trade[- ]?in|financ\w*|credit|apply|warranty|privacy|cookies?|terms|copyright|newsletter|sign up|subscribe|disclaimer|all vehicles are subject)\b/i;
const NOT = /\b(no|not|never|without|none|clean)\b[^.!?\n]{0,30}\b(rebuilt|reconstructed|salvage|branded|flood|lemon|buy ?back|total loss|theft|frame damage)\b|\b(clean|clear)\s+title\b/i;
const OTHER_CARS = /\b(similar (vehicles|cars|inventory)|you (may|might) also like|recently viewed|other great matches|other vehicles|related vehicles|more vehicles like this|featured vehicles|compare (to|with) similar)\b/i;

export function pageTitleWords(text: string): PageTitleWords {
  const cut = text.search(OTHER_CARS);
  const own = (cut > 200 ? text.slice(0, cut) : text).slice(0, 60_000);
  const sentences = own.replace(/[ \t]+/g, " ").split(/(?<=[.!?])\s+|\n+/).map((x) => x.trim()).filter((x) => x.length >= 8 && x.length <= 400);
  let best: PageTitleWords = null;
  for (const sen of sentences) {
    if (!BRAND.test(sen) || NOT.test(sen) || BOILERPLATE.test(sen)) continue;
    // A short fragment ("Salvage Title") may be a site menu or filter; it states this car's title only as a spec field
    // ("Title: Rebuilt", "Title Status - Salvage") or inside a real sentence.
    const field = /\btitle(?:\s*(?:status|type|brand))?\s*[:\-–]\s*(rebuilt|reconstructed|salvage|branded)\b/i.test(sen);
    // A state's title brand on a line of its own ("NY rebuilt", "CA salvage title"): a dealer's description, not a
    // menu (audit of the Dec 13 run: a 2024 Camry Hybrid's whole description was "NY rebuilt").
    const said = /^([A-Za-z]{2}|state)\s+(rebuilt|reconstructed|salvage|branded)(?:\s+title)?\.?$/i.exec(sen);
    const stateBrand = said != null && (/^[A-Z]{2}$/.test(said[1]) || /^state$/i.test(said[1]));
    if (stateBrand) {
      best = { quote: sen.slice(0, 240), level: "stop" };
      break;
    }
    if (!field && sen.split(/\s+/).length < 4) continue;
    const level = STATES_TITLE.test(sen) ? "stop" : "check";
    if (!best || (level === "stop" && best.level !== "stop")) best = { quote: sen.slice(0, 240), level };
    if (best.level === "stop") break;
  }
  return best;
}
