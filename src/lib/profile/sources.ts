/**
 * Every place the nationwide profile could learn something from, and what VinVerdict really does with each. A name here
 * is not a claim that it's read: `SourceState.lastSuccess` comes only from a run's own report, and is null for a source
 * no run ever read. `access` says what's true of the code today: "automated" (a run reads it), "import" (he brings the
 * page or report in himself), "owner-only" (a person has to open it), "refused" (it turns our reads away), "needs-key",
 * "paid" (never bought by a run) or "not-built". Pure.
 */
import type { SourceState } from "./types";

export type Source = Pick<SourceState, "id" | "name" | "purpose" | "access" | "note"> & {
  cost: "free" | "free quota" | "paid";
  region: string;
  /** Its own limits and how they're kept. */
  limits: string;
  /** What its terms or its behavior ask of us, as far as we know. Not legal advice, and not a permission. */
  terms: string;
};

const PC = "Read by his PC's browser, logged out, one page at a time with pauses; a bot check or refusal closes it for the run.";
const asIs = "Its terms weren't reviewed by a lawyer: read slowly, never past a refusal or a bot check.";
export const SOURCES: Source[] = [
  // Cars for sale.
  { id: "facebook", name: "Facebook Marketplace", purpose: "discovery", access: "automated", cost: "free", region: "15 hubs, 500 miles around each", note: "Read logged out, so only a search's first 24 listings. Each page is a look at an area, never all of it.", limits: PC, terms: "Its terms restrict automated reading. Never logged in, so no account is at risk." },
  { id: "craigslist", name: "Craigslist", purpose: "discovery", access: "automated", cost: "free", region: "An area in every state and DC", note: "Search pages as plain pages, listings in the browser.", limits: "Seconds between pages; a 403 or 429 stops it for the run and waits as long as it asks.", terms: "Its terms restrict automated reading, so the cloud run leaves it alone unless he turns it on." },
  { id: "autotempest", name: "AutoTempest", purpose: "discovery", access: "automated", cost: "free", region: "Nationwide", note: "Shows cards from Cars.com, CarGurus, TrueCar, Carvana, eBay and others. The same car on several counts once.", limits: PC, terms: asIs },
  { id: "autotrader", name: "Autotrader", purpose: "discovery", access: "automated", cost: "free", region: "Nationwide", note: "Its own search, cheapest first.", limits: PC, terms: asIs },
  { id: "autolist", name: "Autolist", purpose: "discovery", access: "automated", cost: "free", region: "Nationwide", note: "Every card shows a VIN. Mostly CarGurus' cars.", limits: PC, terms: asIs },
  { id: "truecar", name: "TrueCar", purpose: "discovery", access: "automated", cost: "free", region: "Nationwide", note: "Dealers only.", limits: "At most 4 pages a run, spread out: it blocks quick visits.", terms: asIs },
  { id: "offerup", name: "OfferUp", purpose: "discovery", access: "refused", cost: "free", region: "Around the PC only", note: "Not searched since 2027-01-02: it asks automated visitors to keep off its search, and it only covers the area around the PC. A listing he shares still gets every check.", limits: "Not asked.", terms: "Its robots.txt closes its search to automated visits, and that is respected." },
  { id: "carvana", name: "Carvana", purpose: "discovery", access: "automated", cost: "free", region: "Nationwide", note: "Read for his other searches; the nationwide search meets its cars on AutoTempest.", limits: PC, terms: asIs },
  { id: "cars.com", name: "Cars.com", purpose: "discovery", access: "automated", cost: "free", region: "Nationwide", note: "Its cars come through AutoTempest; only single listings are opened, for their history and to see they're still there.", limits: PC, terms: asIs },
  { id: "cargurus", name: "CarGurus", purpose: "discovery", access: "automated", cost: "free", region: "Nationwide", note: "Its cars come through AutoTempest and Autolist; only single listings are opened, and it often shows a bot check.", limits: PC, terms: asIs },
  { id: "carmax", name: "CarMax", purpose: "discovery", access: "refused", cost: "free", region: "Nationwide", note: "Its bot check refused every page of every run, so it isn't tried. He can open it himself.", limits: "Not asked.", terms: "It refuses automated visits, and that is respected." },
  { id: "dealers", name: "Dealers' own sites", purpose: "discovery", access: "automated", cost: "free", region: "Wherever a found car's dealer is", note: "A found car's own page: its fee, title words and free report link. Dealers aren't searched on their own.", limits: "One page per car, kept a day.", terms: asIs },
  { id: "carfax-listings", name: "Carfax used-car listings", purpose: "discovery", access: "not-built", cost: "free", region: "Nationwide", note: "Nothing reads its search.", limits: "None known.", terms: "Not checked." },
  { id: "edmunds", name: "Edmunds listings", purpose: "discovery", access: "not-built", cost: "free", region: "Nationwide", note: "Nothing reads its search.", limits: "None known.", terms: "Not checked." },
  { id: "kbb", name: "KBB listings", purpose: "discovery", access: "not-built", cost: "free", region: "Nationwide", note: "Never read. A link to one may show up on an aggregator's card, and only the link is kept. Its values are used nowhere.", limits: "Not asked.", terms: "Not used, by his choice." },
  { id: "ebay", name: "eBay Motors", purpose: "discovery", access: "needs-key", cost: "free quota", region: "Nationwide", note: "eBay's own free program for developers needs a key and code nobody has written. Some of its cars show up on AutoTempest.", limits: "Its program's daily limit.", terms: "Through its own program only." },
  { id: "cpo", name: "Makers' certified used cars", purpose: "discovery", access: "not-built", cost: "free", region: "Nationwide", note: "Nothing reads the makers' own searches. Many of the cars also show up on the big sites.", limits: "None known.", terms: "Not checked." },
  // Other places a car can be found.
  { id: "classifieds", name: "Local classifieds and estate sales", purpose: "discovery", access: "import", cost: "free", region: "Wherever he finds one", note: "Paste or share a listing and it gets the same checks.", limits: "One at a time.", terms: "He opens it." },
  { id: "gov-sales", name: "GSA, GovDeals and Public Surplus", purpose: "auction", access: "owner-only", cost: "free", region: "Nationwide", note: "Government cars are ruled out by the policy, so nothing is searched for it.", limits: "Not asked.", terms: "Not used here." },
  { id: "dealer-auctions", name: "Dealer auctions (Manheim, ADESA)", purpose: "auction", access: "not-built", cost: "paid", region: "Nationwide", note: "Open to licensed dealers only.", limits: "No access.", terms: "Dealers only." },
  // The car itself.
  { id: "nhtsa", name: "NHTSA VIN decoder", purpose: "identity", access: "automated", cost: "free", region: "US cars", note: "What the maker told the government this VIN is.", limits: "50 VINs a request, at most 8 requests at a time, kept for weeks.", terms: "Free government data, no key." },
  { id: "epa", name: "FuelEconomy.gov", purpose: "identity", access: "automated", cost: "free", region: "US cars", note: "EPA's mileage for each version.", limits: "Read from its published file.", terms: "Free government data, no key." },
  { id: "maker-specs", name: "Makers' specs and build records", purpose: "identity", access: "import", cost: "free", region: "By maker", note: "No maker gives an open lookup we use. A window sticker or build sheet can be brought in.", limits: "One at a time.", terms: "He opens it." },
  // Its past.
  { id: "nhtsa-recalls", name: "NHTSA recalls, complaints and crash tests", purpose: "history", access: "automated", cost: "free", region: "US cars", note: "About the model year, not this car. Open recalls on one VIN are looked up by hand.", limits: "Kept a day.", terms: "Free government data, no key." },
  { id: "nicb", name: "NICB VINCheck", purpose: "history", access: "owner-only", cost: "free", region: "US cars", note: "Asks to prove you're a person, so he opens it. Nothing found there isn't a clean history.", limits: "5 a day.", terms: "For people, not programs." },
  { id: "nmvtis", name: "NMVTIS title reports", purpose: "history", access: "paid", cost: "paid", region: "US titles", note: "Sold by approved providers. Offered with its price for a finalist, never bought by a run.", limits: "One purchase at a time, by him.", terms: "Through its approved providers." },
  { id: "state-records", name: "State title and inspection records", purpose: "history", access: "not-built", cost: "free", region: "Some states", note: "Nothing reads them. A state page he pastes counts as evidence.", limits: "Differs by state.", terms: "Differs by state." },
  { id: "carfax", name: "CARFAX", purpose: "history", access: "import", cost: "paid", region: "US cars", note: "A dealer's free report is linked and read when it's pasted. The one-line summary on a listing's page is read by a run.", limits: "One at a time.", terms: "Reports are read only as he brings them in." },
  { id: "autocheck", name: "AutoCheck", purpose: "history", access: "import", cost: "paid", region: "US cars", note: "A dealer's free report is linked and read when it's pasted. The one-line summary on a listing's page is read by a run.", limits: "One at a time.", terms: "Reports are read only as he brings them in." },
  { id: "service-records", name: "Service invoices and battery tests", purpose: "history", access: "import", cost: "free", region: "This car", note: "From the seller. Asked for in the message he sends.", limits: "One at a time.", terms: "He brings them in." },
  // Auctions and prices.
  { id: "auction-records", name: "Copart and IAA sale records", purpose: "auction", access: "automated", cost: "free quota", region: "US cars", note: "Not their own sites: a web search for the full VIN finds pages that kept a sale. Finding none proves nothing.", limits: "The free search's monthly share.", terms: "Public pages a search returns." },
  { id: "marketcheck", name: "MarketCheck", purpose: "price", access: "automated", cost: "free quota", region: "Nationwide", note: "Only for a deep check's price, inside its share of the month. The nationwide search never uses it.", limits: "500 calls a month, stopped before 95%.", terms: "Its free plan." },
  { id: "autodev", name: "Auto.dev", purpose: "price", access: "automated", cost: "free quota", region: "Nationwide", note: "Only for a deep check's price, inside its share of the month. The nationwide search never uses it.", limits: "1,000 calls a month, stopped before 95%.", terms: "Its free plan." },
  { id: "own-asks", name: "Asking prices this search has read", purpose: "price", access: "automated", cost: "free", region: "Nationwide", note: "What similar cars it found ask. Asking prices, not sales.", limits: "Cars seen in the last 21 days.", terms: "Our own notes of public ads." },
];

/** What one run says it did with one source. Only what it really asked is in it. */
export type SourceRun = { id: string; tried: number; read: number; listings: number; lastAttempt: string | null; lastSuccess: string | null; nextRetry: string | null; why?: string };

const later = (a: string | null, b: string | null) => (!a ? b : !b ? a : Date.parse(a) >= Date.parse(b) ? a : b);
/**
 * Every source with its real state, from the runs' own reports, in any order. A source no run mentioned keeps three
 * nulls and zeros: "never read", whatever its access. One that was refused in its last try says so, with when it's
 * asked again; one that answered since is not waiting.
 */
export function sourceStates(runs: { at: string; sources: SourceRun[] }[]): (SourceState & Pick<Source, "cost" | "region" | "limits" | "terms"> & { why: string | null })[] {
  const sorted = [...runs].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return SOURCES.map((s) => {
    const state = { id: s.id, name: s.name, purpose: s.purpose, access: s.access, note: s.note, cost: s.cost, region: s.region, limits: s.limits, terms: s.terms, lastAttempt: null as string | null, lastSuccess: null as string | null, nextRetry: null as string | null, tried: 0, read: 0, listings: 0, why: null as string | null };
    for (const r of sorted) {
      const x = r.sources.find((y) => y.id === s.id);
      if (!x) continue;
      const newer = !state.lastAttempt || (!!x.lastAttempt && Date.parse(x.lastAttempt) >= Date.parse(state.lastAttempt));
      state.lastAttempt = later(state.lastAttempt, x.lastAttempt);
      state.lastSuccess = later(state.lastSuccess, x.lastSuccess);
      if (newer) state.nextRetry = x.nextRetry;
      if (newer && x.tried > 0) Object.assign(state, { tried: x.tried, read: x.read, listings: x.listings, why: x.why ?? null });
    }
    if (state.lastSuccess && state.nextRetry && Date.parse(state.lastSuccess) > Date.parse(state.nextRetry)) state.nextRetry = null;
    return state;
  });
}
