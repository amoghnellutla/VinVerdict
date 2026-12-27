/**
 * What a dealer's own page adds to one car, or why the page was set aside. Every fact from a fetched page goes through
 * here (the board, a search's page): first whose page it is (lib/evidence/page-car), then the facts of that car's own
 * section, then the terms the dealer gives for every car it sells. Pure.
 */
import { addressVin, mainHtml, pageAside, pageCar, type PageCar, type Wanted } from "@/lib/evidence/page-car";
import { pageParts } from "@/lib/evidence/page-parts";
import { historyLinks, pageTitleWords, type HistoryLinks, type PageTitleWords } from "./history-link";
import { feeOnPage, feeOpenWords, pagePrices, readFee, settledFee, type FeeReading, type PageFee } from "./page-fee";
import { readPriceTerms, type PriceTerms } from "./price-terms";

export type DealerPage = HistoryLinks & {
  title: PageTitleWords;
  vins: string[];
  fee: PageFee;
  prices: number[];
  /** Absent on a page kept from before 2026-12-26. */
  others?: string[];
  heading?: PageCar["heading"];
  feeRead?: FeeReading;
  terms?: PriceTerms | null;
  /** When the page was read. */
  readAt?: string;
};

/** A fetched page read once: its car, that car's own section, and the dealer's fee words (which may sit below other cars). */
export function readDealerPage(p: { html: string; text: string; url: string; at?: Date }): DealerPage {
  const { main, heading } = pageParts(p.text);
  const car = pageCar(p);
  const feeRead = readFee(p.text);
  // Links after the other cars' heading are theirs. When there are other cars and no heading to stop at, the first link
  // could be any car's: only links that are the same all over the page are kept.
  const html = mainHtml(p.html, heading, main);
  const links = historyLinks(html);
  const unsure = html === p.html && car.others.length > 0;
  const only = (u: string | null, all: RegExp) => (u && unsure && new Set([...p.html.matchAll(all)].map((m) => m[0].replace(/&amp;/g, "&"))).size > 1 ? null : u);
  return {
    carfax: only(links.carfax, /https:\/\/(?:www\.)?carfax\.com\/[^"'<>\s]*(?:vehicle-?history|vhr)[^"'<>\s]*/gi),
    autocheck: only(links.autocheck, /https:\/\/(?:www\.)?autocheck\.com\/[^"'<>\s]+/gi),
    title: pageTitleWords(main), prices: pagePrices(main), fee: settledFee(feeRead), feeRead, terms: readPriceTerms(main),
    vins: car.vins, others: car.others.slice(0, 60), heading: car.heading, readAt: (p.at ?? new Date()).toISOString(),
  };
}

export type PageFacts =
  | { ok: false; why: string }
  | { ok: true; report: { url: string; label: "Carfax" | "AutoCheck" } | null; title: PageTitleWords; fee: ReturnType<typeof feeOnPage>; terms: PriceTerms | null };

export function pageFacts(p: DealerPage, car: Wanted & { price: number; state: string | null }): PageFacts {
  const why = pageAside(p, car);
  if (why) return { ok: false, why };
  // A report link that names another VIN is another car's report.
  const own = (u: string | null) => (u && [null, car.vin.toUpperCase()].includes(addressVin(u)) ? u : null);
  const [carfax, autocheck] = [own(p.carfax), own(p.autocheck)];
  const read = p.feeRead ?? null;
  const open = read ? feeOpenWords(read, car.state) : null;
  const terms: PriceTerms = {
    ...p.terms,
    ...(read?.kind === "by-state" ? { feeByState: read.byState } : {}),
    ...(open ? { feeOpen: open } : {}),
  };
  return {
    ok: true,
    report: carfax ? { url: carfax, label: "Carfax" } : autocheck ? { url: autocheck, label: "AutoCheck" } : null,
    title: p.title,
    fee: feeOnPage(p.fee ?? (read ? settledFee(read) : null), p.prices, car),
    terms: Object.keys(terms).length ? { ...terms, ...(p.readAt ? { readAt: p.readAt } : {}) } : null,
  };
}
