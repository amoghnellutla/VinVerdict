/**
 * Whose car a fetched or pasted page is about, before any of its facts are used (2026-12-26: opening a dealer's list for
 * a 2017 Accord, stock 009392, came back as another Accord's page with "0 accidents"). The VIN asked for, the page's own
 * address after redirects and its main section must all name the same car. The VIN showing only among "Similar vehicles"
 * isn't enough, and a main section naming several cars settles nothing. A page that fails is set aside whole, with the
 * reason; it is never read as bad news about the car either. Pure.
 */
import { carsNamed, type Named } from "@/lib/listing/subject";
import { checkVin } from "@/lib/vin";
import { plausibleVin } from "@/lib/vin-read";
import { pageParts } from "./page-parts";

export type PageCar = {
  /** The car or cars the page's main section is about: one when it's clear. */
  vins: string[];
  /** VINs elsewhere on the page: other cars' cards. */
  others: string[];
  /** The car its main heading names, when it names one. */
  heading: Named | null;
};

const VIN = /\b(?=[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-HJ-NPR-Z0-9]{17}\b/g;
const vinsOf = (t: string, ok: (v: string) => boolean) => [...new Set(t.toUpperCase().match(VIN) ?? [])].filter(ok);
const goodVin = (v: string) => checkVin(v).ok;
const strip = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/gi, " ").replace(/&amp;/gi, "&").replace(/\s+/g, " ").trim();

/** The VIN an address names ("/listing/<VIN>/2014-toyota-camry", "?vin=<VIN>"), when it names exactly one. */
export function addressVin(url: string | null | undefined): string | null {
  const v = vinsOf((url ?? "").replace(/[/_\-=&?%.]/g, " "), goodVin);
  return v.length === 1 ? v[0] : null;
}

const PRICE = /(?:\$|&#36;|&dollar;)\s?\d{1,3}(?:,\d{3})/;
/** The page's HTML up to the heading its other cars start at; whole when it has none. `main`: the text before it. */
export function mainHtml(html: string, heading: string | null, main: string): string {
  if (!heading) return html;
  const words = heading.replace(/\s+/g, " ").trim().split(" ").map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(String.raw`(?:\s|&nbsp;)+`);
  // The heading as a text of its own, after this car's price: a menu can carry the same words. With no price before the
  // heading, the first one on the page is another car's.
  const price = PRICE.test(main) ? Math.max(0, html.search(PRICE)) : 0;
  const at = html.slice(price).search(new RegExp(`>\\s*${words}\\s*<`, "i"));
  return at < 0 ? html : html.slice(0, price + at);
}

export function pageCar(p: { text: string; html?: string; url?: string | null }): PageCar {
  const { main, heading } = pageParts(p.text);
  const html = p.html ?? "";
  const all = [...new Set([...vinsOf(p.text, goodVin), ...vinsOf(html, plausibleVin)])];
  // Structured data for one car names the page's car; a list of cars doesn't.
  const data = [...new Set([...html.matchAll(/"vehicleIdentificationNumber"\s*:\s*"([^"]{17})"/gi)].map((m) => m[1].toUpperCase()).filter(goodVin))];
  const address = addressVin(p.url);
  const own = vinsOf(main, goodVin);
  const named = own.length ? own : vinsOf(mainHtml(html, heading, main), plausibleVin);
  const marks = [...new Set([...(data.length === 1 ? data : []), ...(address ? [address] : [])])];
  // One car in the main section, and the address and the page's data don't name another: that car. Several: the one the
  // address or the data names. Anything else stays several, which settles nothing.
  const vins = marks.length === 1 && (named.length === 0 || named.includes(marks[0])) ? marks : marks.length ? [...new Set([...named, ...marks])] : named;
  const h1 = [...html.matchAll(/<h1\b[^>]*>([\s\S]{0,400}?)<\/h1>/gi)].map((m) => carsNamed(strip(m[1])));
  const cars = h1.flat();
  return { vins, others: all.filter((v) => !vins.includes(v)), heading: cars.length === 1 ? { year: cars[0].year, make: cars[0].make, model: cars[0].model } : null };
}

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
export type Wanted = { vin: string; year?: number | null; make?: string | null; model?: string | null };

/** Why a page can't speak for the car asked for; null when it's that car's page. */
export function pageAside(p: Pick<PageCar, "vins"> & Partial<PageCar>, want: Wanted): string | null {
  const vin = want.vin.toUpperCase();
  if (!p.vins.length) return p.others?.includes(vin) ? "This VIN shows only among the other cars on the page" : "The page doesn't show this VIN";
  if (p.vins.length > 1) return "The page shows several cars and doesn't make clear which one it's about";
  if (p.vins[0] !== vin) return p.others?.includes(vin) ? `The page is about another car (VIN ${p.vins[0]}); this VIN shows only among its other cars` : `The page is about another car (VIN ${p.vins[0]})`;
  const h = p.heading;
  const [a, b] = [squash(h?.model ?? ""), squash(want.model ?? "")];
  if (h && ((want.year && h.year !== want.year) || (a && b && !a.includes(b) && !b.includes(a)))) return `The page's heading names another car (${[h.year, h.make, h.model].filter(Boolean).join(" ")})`;
  return null;
}
