/**
 * Which shared links VinVerdict asks the owner's PC to open (plan step 2c): a car listing on a site it reads, nothing
 * else. The PC's browser is logged in to Facebook, so a link from the share sheet must never point it anywhere else.
 * Each link is cut to its listing's own address (no tracking query), so the same car shared twice is one listing.
 *
 * The PC agent (agent/share.go SHARE_HOSTS) and the collector (tools/auto_collect.py SHARE_HOSTS) check the host
 * again before opening anything; a test keeps the three lists the same.
 */

export type ShareSite = "facebook" | "craigslist" | "offerup" | "autotrader" | "cars.com" | "cargurus" | "carmax" | "carvana" | "truecar";

/** The sites' hosts (without "www."). */
export const SHARE_HOSTS = [
  "facebook.com", "craigslist.org", "offerup.com", "autotrader.com", "cars.com", "cargurus.com", "carmax.com", "carvana.com", "truecar.com",
] as const;

/** What the share sheet's "can't read that" answer lists, in this order. */
export const SHARE_SITE_NAMES = "Facebook Marketplace, Craigslist, OfferUp, Autotrader, Cars.com, CarGurus, CarMax, Carvana and TrueCar";

type Rule = { site: ShareSite; host: RegExp; path: RegExp; keep?: (u: URL, m: RegExpMatchArray) => string };

const RULES: Rule[] = [
  // A Marketplace item, or the app's short share link (it opens the item: the PC checks where it landed).
  { site: "facebook", host: /^(?:www\.|m\.|web\.)?facebook\.com$/, path: /^\/marketplace\/item\/(\d{6,20})\/?$/, keep: (_, m) => `https://www.facebook.com/marketplace/item/${m[1]}/` },
  { site: "facebook", host: /^(?:www\.|m\.)?facebook\.com$/, path: /^\/share\/(?:[a-z]\/)?([A-Za-z0-9]{6,30})\/?$/, keep: (u) => `https://www.facebook.com${u.pathname.replace(/\/?$/, "/")}` },
  // A post: /<area>/cto/d/<title>/<id>.html (the same pattern the PC agent's reader accepts).
  { site: "craigslist", host: /^(?:[a-z0-9-]+\.)?craigslist\.org$/, path: /^\/(?:[a-z0-9-]+\/)*(?:view\/)?d\/[^/]+\/[A-Za-z0-9]+(?:\.html)?$/ },
  { site: "offerup", host: /^(?:www\.)?offerup\.com$/, path: /^\/item\/detail\/[A-Za-z0-9-]{4,60}\/?$/ },
  { site: "autotrader", host: /^(?:www\.)?autotrader\.com$/, path: /^\/cars-for-sale\/vehicle(?:details)?\/\d{6,15}\/?/ },
  { site: "cars.com", host: /^(?:www\.)?cars\.com$/, path: /^\/vehicledetail\/[A-Za-z0-9-]{6,60}\/?$/ },
  { site: "cargurus", host: /^(?:www\.)?cargurus\.com$/, path: /^\/details\/\d{6,15}\/?$/ },
  { site: "carmax", host: /^(?:www\.)?carmax\.com$/, path: /^\/car\/\d{6,15}\/?$/ },
  { site: "carvana", host: /^(?:www\.)?carvana\.com$/, path: /^\/vehicle\/\d{5,15}\/?$/ },
  { site: "truecar", host: /^(?:www\.)?truecar\.com$/, path: /^\/used-cars-for-sale\/listing\/[A-HJ-NPR-Z0-9]{17}\/[A-Za-z0-9-]{1,120}\/?$/ },
];

/**
 * The listing's own address and site, or null when it isn't a car listing VinVerdict reads. Takes what the share sheet
 * gives: a bare link, or words around one ("Check out this listing on Facebook: https://...").
 */
export function shareLink(raw: unknown): { url: string; site: ShareSite } | null {
  if (typeof raw !== "string" || raw.length > 2_000) return null;
  const found = raw.trim().match(/https?:\/\/[^\s<>"']+/i)?.[0];
  if (!found) return null;
  let u: URL;
  try {
    u = new URL(found.replace(/[).,;!?]+$/, ""));
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (u.username || u.password || u.port) return null;
  const host = u.hostname.toLowerCase();
  for (const r of RULES) {
    if (!r.host.test(host)) continue;
    const m = u.pathname.match(r.path);
    if (!m) continue;
    const url = r.keep ? r.keep(u, m) : `https://${host}${u.pathname}`;
    return { url, site: r.site };
  }
  return null;
}

/** A host the PC may open (the agent's and collector's own check, kept here so a test can compare the lists). */
export function shareHostOk(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "https:" || u.username || u.password || u.port) return false;
    const host = u.hostname.toLowerCase();
    return SHARE_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
  } catch {
    return false;
  }
}

/**
 * A screenshot's text as the Shortcut sends it (iOS reads it on the phone): plain text, control characters out, at
 * most 8,000 characters. Null when there's too little to be a listing.
 */
const CONTROL = new RegExp("[\\u0000-\\u0008\\u000b-\\u001f\\u007f\\u200b-\\u200f\\u2028-\\u202e\\u2060-\\u2064\\ufeff]", "g");

export function shareText(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const t = raw
    .replace(/\r\n?/g, "\n")
    .replace(CONTROL, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, 8_000);
  return t.length >= 20 && /[A-Za-z]{3}/.test(t) ? t : null;
}
