/**
 * Listing cards sent from a browser page (the PC collector, the Collect bookmark's code, Lens) read into cars: the
 * one reader for Auto search, the market table and Lens. A card is { u: its listing's address, t: its text (400
 * characters; a listing's own page, p: 1, up to COLLECT_PAGE_CHARS), g: a Craigslist post's map point }.
 */

import { cardToCar, COLLECT_MAX, COLLECT_PAGE_CHARS, mapPoint } from "./collect";
import { feeFor } from "./fees";
import type { MarketCar } from "./market";

export type SentCard = { u: string; t: string; g: { lat: number; lng: number } | null };

/** The cards in a request, checked: an http(s) address and text, cut to size; anything else dropped. */
export function sentCards(raw: unknown, max = COLLECT_MAX + 20): SentCard[] {
  return (Array.isArray(raw) ? raw.slice(0, max) : []).flatMap((x) => {
    const it = (x ?? {}) as { u?: unknown; t?: unknown; p?: unknown; g?: unknown };
    if (typeof it.u !== "string" || typeof it.t !== "string") return [];
    try {
      const url = new URL(it.u);
      if (url.protocol !== "https:" && url.protocol !== "http:") return [];
      return [{ u: url.toString(), t: it.t.slice(0, it.p === 1 ? COLLECT_PAGE_CHARS : 400), g: mapPoint(it.g) }];
    } catch {
      return [];
    }
  });
}

/** One card as a car (null when it doesn't say enough), with its map point and the dealer fee where it's known. */
export function carOfCard(card: SentCard): MarketCar | null {
  const c = cardToCar(card, new URL(card.u).hostname);
  if (!c) return null;
  // A Craigslist post's map point, sent by the collector when it opens the post: its distance from the buyer.
  const placed = card.g && c.lat == null ? { ...c, lat: card.g.lat, lng: card.g.lng } : c;
  return { ...placed, fee: feeFor({ seller: placed.seller, price: placed.price, feesIncluded: placed.feesIncluded, state: placed.state }) };
}

export const carsOf = (raw: unknown): MarketCar[] => sentCards(raw).map(carOfCard).filter((c): c is MarketCar => c !== null);
