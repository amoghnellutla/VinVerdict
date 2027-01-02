import "server-only";

import { dealerPage } from "@/lib/deal/history-link-fetch";
import { pageFacts, type PageFacts } from "@/lib/deal/page-facts";
import { mergeTerms, type PriceTerms } from "@/lib/deal/price-terms";
import { withinBudget } from "@/lib/budget";
import type { MarketCar } from "@/lib/deal/market";
import { boardGroups } from "./best";
import type { SavedSearch } from "./match";
import type { Reviewed } from "./review";

/**
 * The dealers' own pages of the cars that lack only their check, and the ones Best so far can't settle for want of a history (2026-12-25: 80 cars lacked only
 * that; of the 50 dealer pages that could be read, 19 linked a free Carfax the board never showed, and 5 said "rebuilt"
 * or "branded" title in the dealer's own words). The page gives the link and those words, never a clean history: the
 * report is his to open. The same page can state the dealer's fee (`withPageFees`), so no extra page is read. Free, through the same robots-respecting fetch as a search's own page.
 */

/** Marketplaces: their pages aren't the dealer's, carry other cars, and answer a server with a bot check. */
const MARKET = /(?:^|\.)(?:truecar|autotrader|cars|cargurus|autolist|autotempest|carvana|carmax|edmunds|craigslist|facebook|offerup|ebay|privateauto|iseecars|carsforsale|capitalone|kbb)\.(?:com|org)$/i;

/** The car's listings on sellers' own sites, its own first. */
export function dealerUrls(r: Pick<Reviewed, "url" | "alsoOn">): string[] {
  return [...new Set([r.url, ...r.alsoOn.map((a) => a.url)])].filter((u) => {
    try {
      const x = new URL(u);
      return x.protocol === "https:" && !MARKET.test(x.hostname);
    } catch {
      return false;
    }
  });
}

type Facts = Extract<PageFacts, { ok: true }>;
export type DealerFinding = { url: string } & Pick<Facts, "report" | "title" | "fee"> & { terms?: PriceTerms | null };

/** How many cars' pages a search reads at most (each kept a week), and how long the board waits for them. */
// The longest search had 58 such cars on 2026-12-25, and every one whose page states a fee came after the 30th; the ones
// that lack only their check come first (a page that says "rebuilt" counts whatever a summary said since).
export const DEALER_PAGES = 240;
/** At once at most. A page read before answers at once from its week's copy, so the next in line starts right away: a
 * nationwide board's 157 (Dec 25's cars) are all read after a few loads, where the same first 80 were read forever. */
export const AT_ONCE = 80;
/** On one dealer's site at most: a lot with 17 of the cars refused every request. */
export const PER_SITE = 5;
const WAIT_MS = 4_000;

/**
 * What those pages gave, by the car's row id. A page that isn't clearly this car's (lib/evidence/page-car) says nothing
 * about it: it goes into `aside` with the reason.
 */
export async function dealerFindings(search: Pick<SavedSearch, "id" | "name">, reviewed: Reviewed[], aside?: Map<number, string>): Promise<Map<number, DealerFinding>> {
  const perSite = new Map<string, number>();
  const groups = boardGroups([{ search: { id: search.id, name: search.name }, reviewed }]);
  // The ones held for their title alone come after: their dealer's page is where "rebuilt", or a free report, is said.
  const open = [...groups.checking.filter((x) => (x.decision.code.startsWith("history") || x.decision.code === "title-missing" || x.decision.code === "fees-missing" || x.decision.code.startsWith("deep"))), ...groups.titles]
    .flatMap((x) => {
      const url = dealerUrls(x.r)[0];
      const vin = (x.r.vin ?? x.r.car.vin ?? "").toUpperCase();
      return url && vin ? [{ id: x.r.id, url, want: { vin, year: x.r.car.year, make: x.r.car.make, model: x.r.car.model, price: x.r.price, state: x.r.car.state ?? null } }] : [];
    })
    .filter(({ url }) => {
      const h = new URL(url).hostname;
      perSite.set(h, (perSite.get(h) ?? 0) + 1);
      return perSite.get(h)! <= PER_SITE;
    })
    .slice(0, DEALER_PAGES);
  const out = new Map<number, DealerFinding>();
  let late = false;
  const line = open.values();
  const work = async () => {
    for (const { id, url, want } of line) {
      const p = await dealerPage(url).catch(() => null);
      // Past the wait, the board has gone on with what it had: a page that comes later is there for the next load.
      if (late) return;
      if (!p) continue;
      const f = pageFacts(p, want);
      if (!f.ok) aside?.set(id, f.why);
      else if (f.report || f.title || f.fee || f.terms) out.set(id, { url, report: f.report, title: f.title, fee: f.fee, terms: f.terms });
    }
  };
  await withinBudget(Promise.all(Array.from({ length: Math.min(AT_ONCE, open.length) }, work)), WAIT_MS);
  late = true;
  return out;
}

/**
 * The found cars with the fee their dealer's own page states, where the listing gave none or only the state's legal
 * maximum. Never over a fee the listing states, a price that includes the fees, or a private sale. The page's price terms
 * (a discount's conditions and dates) are added to the listing's own.
 */
export function withPageFees<F extends { id: number; car: MarketCar }>(found: F[], fees: Map<number, Facts["fee"]>, terms?: Map<number, PriceTerms>): F[] {
  return found.map((was) => {
    const t = terms?.get(was.id);
    const f = t ? { ...was, car: { ...was.car, priceTerms: mergeTerms(was.car.priceTerms, t) ?? undefined } } : was;
    const fee = fees.get(f.id);
    const c = f.car;
    if (!fee || c.feesIncluded === true || c.seller === "private" || (c.fee?.amount != null && c.fee.source !== "cap")) return f;
    return { ...f, car: "included" in fee ? { ...c, feesIncluded: true, fee: { amount: 0, source: "included" as const } } : { ...c, fee: { amount: fee.amount, source: "dealer" as const } } };
  });
}
