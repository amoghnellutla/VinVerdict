/**
 * Pre-filled search links for outside sites (PLAN.md §3 layer 2). Pure.
 *
 * AutoTempest's format was checked 2026-11-09 (it read make, model, zip,
 * radius, minyear/maxyear and maxprice from the link) and it searches many
 * sites at once, so it's the main link. Facebook takes a keyword search plus
 * a max price; the location and radius have to be set on Facebook itself.
 * Every link is built from one normalized request (normalizeSearch) and PROVIDER_CAPS.
 */

export type SearchQuery = {
  make: string;
  model: string;
  zip?: string | null;
  radius?: number | null;
  minYear?: number | null;
  maxYear?: number | null;
  maxPrice?: number | null;
};

export type SearchField = "maxPrice" | "years" | "zip";

const set = (u: URL, k: string, v: string | number | null | undefined) => {
  if (v !== null && v !== undefined && v !== "") u.searchParams.set(k, String(v));
};

/** What each site reads from a link. A supplied field a site can't take is named on the link ("Set location on
 * Facebook"), never dropped without a word. Facebook's years go in as search words. */
export const PROVIDER_CAPS = {
  AutoTempest: { short: "AutoTempest", maxPrice: true, years: true, zip: true },
  "Facebook Marketplace": { short: "Facebook", maxPrice: true, years: true, zip: false },
} as const satisfies Record<string, { short: string } & Record<SearchField, boolean>>;
type Provider = keyof typeof PROVIDER_CAPS;

export type SearchLink = {
  site: Provider;
  href: string;
  note: string;
  /** Supplied fields this link carries. */
  applied: SearchField[];
  /** Supplied fields this site can't take from a link (set them on the site). */
  unsupported: SearchField[];
  /** Supplied fields that weren't valid, so no site got them. */
  invalid: SearchField[];
  /** "Price and years applied · Set location on Facebook". */
  status: string;
};

/** The one normalized request every link is built from: only valid values survive; the rest are listed as invalid. */
export function normalizeSearch(q: SearchQuery, now = new Date()) {
  const invalid: SearchField[] = [];
  const supplied: SearchField[] = [];
  const has = (v: unknown) => v !== null && v !== undefined && v !== "";
  let maxPrice: number | null = null;
  if (has(q.maxPrice)) {
    supplied.push("maxPrice");
    if (Number.isInteger(q.maxPrice) && (q.maxPrice as number) > 0) maxPrice = q.maxPrice as number;
    else invalid.push("maxPrice");
  }
  let years: { min: number; max: number } | null = null;
  if (has(q.minYear) || has(q.maxYear)) {
    supplied.push("years");
    const top = now.getFullYear() + 1;
    const ok = (y: unknown): y is number => Number.isInteger(y) && (y as number) >= 1981 && (y as number) <= top;
    const min = has(q.minYear) ? q.minYear : q.maxYear;
    const max = has(q.maxYear) ? q.maxYear : q.minYear;
    if (ok(min) && ok(max) && min <= max) years = { min, max };
    else invalid.push("years");
  }
  let zip: string | null = null;
  if (has(q.zip)) {
    supplied.push("zip");
    if (/^\d{5}$/.test(q.zip as string) && q.zip !== "00000") zip = q.zip as string;
    else invalid.push("zip");
  }
  const radius = zip && Number.isInteger(q.radius) && (q.radius as number) > 0 ? (q.radius as number) : zip ? 100 : null;
  return { make: q.make.trim(), model: q.model.trim(), maxPrice, years, zip, radius, supplied, invalid };
}

const FIELD_NAME: Record<SearchField, string> = { maxPrice: "Price", years: "Years", zip: "ZIP" };
const ORDER: SearchField[] = ["maxPrice", "years", "zip"];
const list = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

function describe(site: Provider, applied: SearchField[], unsupported: SearchField[], invalid: SearchField[]): string {
  const parts: string[] = [];
  if (applied.length) parts.push(`${list(applied.map((f, i) => (i && f !== "zip" ? FIELD_NAME[f].toLowerCase() : FIELD_NAME[f])))} applied`);
  for (const f of unsupported) parts.push(f === "zip" ? `Set location on ${PROVIDER_CAPS[site].short}` : `Set ${FIELD_NAME[f].toLowerCase()} on ${PROVIDER_CAPS[site].short}`);
  for (const f of invalid) parts.push(`${FIELD_NAME[f]} not applied (${f === "maxPrice" ? "not a valid amount" : f === "years" ? "not a valid range" : "not a valid ZIP"})`);
  return parts.length ? parts.join(" · ") : "No filters applied";
}

function link(site: Provider, href: URL, note: string, r: ReturnType<typeof normalizeSearch>): SearchLink {
  const caps = PROVIDER_CAPS[site];
  const valid = ORDER.filter((f) => r.supplied.includes(f) && !r.invalid.includes(f));
  const applied = valid.filter((f) => caps[f]);
  const unsupported = valid.filter((f) => !caps[f]);
  const invalid = ORDER.filter((f) => r.invalid.includes(f));
  return { site, href: href.toString(), note, applied, unsupported, invalid, status: describe(site, applied, unsupported, invalid) };
}

export function searchLinks(q: SearchQuery, now = new Date()): SearchLink[] {
  const r = normalizeSearch(q, now);
  const at = new URL("https://www.autotempest.com/results");
  set(at, "make", r.make.toLowerCase());
  set(at, "model", r.model.toLowerCase());
  set(at, "zip", r.zip);
  set(at, "radius", r.radius);
  set(at, "minyear", r.years?.min);
  set(at, "maxyear", r.years?.max);
  set(at, "maxprice", r.maxPrice);

  const fb = new URL("https://www.facebook.com/marketplace/search/");
  const years = r.years ? ` ${r.years.min === r.years.max ? r.years.min : `${r.years.min}-${r.years.max}`}` : "";
  set(fb, "query", `${r.make} ${r.model}${years}`);
  set(fb, "maxPrice", r.maxPrice);

  return [
    link("AutoTempest", at, "Searches AutoTrader, Cars.com, Craigslist, eBay and more at once", r),
    link("Facebook Marketplace", fb, "Private sellers: check every listing here", r),
  ];
}

/** Sites to search by hand (PLAN.md §3 layer 2), with what each is best for. Shown under the owner's Shortlist. */
export const OUTSIDE_SITES = [
  { name: "AutoTempest", href: "https://www.autotempest.com", note: "Many sites at once" },
  { name: "CarGurus", href: "https://www.cargurus.com", note: "Dealer deal labels" },
  { name: "Cars.com", href: "https://www.cars.com", note: "Large inventory" },
  { name: "Facebook Marketplace", href: "https://www.facebook.com/marketplace", note: "Private sellers: highest scam risk" },
  { name: "Craigslist", href: "https://www.craigslist.org", note: "Private sellers: highest scam risk" },
  { name: "CarMax", href: "https://www.carmax.com", note: "10-day money-back return" },
  { name: "Carvana", href: "https://www.carvana.com", note: "7-day / 400-mile return" },
  { name: "Enterprise Car Sales", href: "https://www.enterprisecarsales.com", note: "7-day buyback" },
  { name: "Hertz Car Sales", href: "https://www.hertzcarsales.com", note: "Ex-rental cars" },
] as const;
