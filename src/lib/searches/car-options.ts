/**
 * What the three options on every car (components/CarOptions) need: its listing as a paste, and its deep check, if one
 * is kept. The deep check's link lands on the car's own report page, in the section with id "deep". Pure.
 */

import { checkText } from "./check-text";
import { deepState, type DeepState } from "./deep-complete";
import { answersFor } from "./deep-lookup";
import type { DeepResult, DeepShown } from "./deep-result";
import type { Reviewed } from "./review";
import { listingKey, reportHref } from "./run-view";

/** Where a car's deep check is, and what to know before trusting it ("incomplete"); null when it's complete. */
export type DeepOption = { href: string; note: string | null };
export type DeepAnswers = Map<string, DeepShown>;

const NOTE: Record<DeepState["state"], string | null> = { complete: null, none: null, partial: "incomplete", open: "left something to settle", outdated: "out of date", against: "advises against it" };

/** The deep check on any of these addresses of one car. */
export const deepAt = (deep: DeepAnswers, urls: string[]) => urls.map((u) => deep.get(listingKey(u))).find(Boolean);

/** A found car's deep check, by its listing or the same car's other listings, or null when there isn't one. */
export function deepOption(r: Pick<Reviewed, "url" | "alsoOn" | "vin" | "car" | "price">, deep: DeepAnswers, now: Date): DeepOption | null {
  // The same answer the board decides from: the newest on any of its listings, never one about another car.
  const d = answersFor(deep.values())(r)[0];
  return d ? { href: `${reportHref(r)}#deep`, note: NOTE[deepState(d, r.price, now, r.car.miles).state] } : null;
}

/**
 * Every kept deep check by listing, for a car known only by its address (a note, a saved car): judged at the price it was
 * checked at. Also by VIN, and by the other found listings of that VIN (`sightings`): a note can link one site's listing
 * of a car that was checked on another's.
 */
export function deepByListing(deep: DeepAnswers, now: Date, sightings: { vin: string; url: string }[] = []): Record<string, DeepOption> {
  const out = new Map<string, DeepOption>();
  const byVin = new Map<string, DeepOption>();
  for (const [key, d] of [...deep].sort(([, a], [, b]) => Date.parse(b.at) - Date.parse(a.at))) {
    const o = { href: `/reports/car?u=${encodeURIComponent(d.url)}#deep`, note: NOTE[deepState(d, d.price, now).state] };
    out.set(key, o);
    const vin = d.vin?.toUpperCase();
    if (vin && !byVin.has(vin)) byVin.set(vin, o);
  }
  for (const [vin, o] of byVin) out.set(`vin:${vin}`, o);
  for (const s of sightings) {
    const o = byVin.get(s.vin.toUpperCase());
    if (o && !out.has(listingKey(s.url))) out.set(listingKey(s.url), o);
  }
  return Object.fromEntries(out);
}

/** A deep check drawn on the page itself, at `href`. */
export const sharedDeep = (d: DeepResult, href: string, now: Date): DeepOption => ({ href, note: NOTE[deepState(d, d.price, now).state] });

/** The deep check in `links` for a car known by its address, or its VIN when there is one. */
export function linkedDeep(links: Record<string, DeepOption>, url: string | null | undefined, vin?: string | null): DeepOption | null {
  const at = (k: string) => (Object.hasOwn(links, k) ? links[k] : null);
  return (url ? at(listingKey(url)) : null) ?? (vin ? at(`vin:${vin.toUpperCase()}`) : null);
}

/** A found car's listing as a paste: its own words when they were read, with its VIN and address when they don't say. */
export function listingFill(r: Pick<Reviewed, "url" | "vin" | "car" | "price">): string {
  const text = checkText(r);
  const vin = r.vin ?? r.car.vin;
  return [text, vin && !text.toUpperCase().includes(vin.toUpperCase()) ? `VIN ${vin}` : "", text.includes(r.url) ? "" : r.url].filter(Boolean).join("\n");
}

/** Where a listing says the car is sold ("Raleigh, NC"), or null when it doesn't. */
export const placeSold = (c: { city?: string | null; state?: string | null }): string | null => [c.city, c.state].map((t) => t?.trim()).filter(Boolean).join(", ") || null;

/** The options of a found car, and where it's sold, for a row drawn from it. */
export const optionsOf = (r: Pick<Reviewed, "url" | "alsoOn" | "vin" | "car" | "price" | "gone">, deep: DeepAnswers, now: Date) => ({ fill: listingFill(r), deepLink: deepOption(r, deep, now), taken: !!r.gone, place: placeSold(r.car) });
