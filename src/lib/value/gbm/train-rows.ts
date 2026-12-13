/**
 * The price model's training rows (plan step 5): the owner's market listings, cleaned exactly as the generation price
 * cleans them (lib/searches/generation-price `cleanOfGeneration`: clean-labelled only, one row per car, no plug-ins,
 * bait and oddities cut per generation), then encoded with the site's own features. Pure.
 */

import type { MarketCar } from "@/lib/deal/market";
import { tooFewMiles } from "@/lib/deal/collect";
import { GENERATIONS } from "@/lib/cars/generations";
import { cleanOfGeneration, type GenRow } from "@/lib/searches/generation-price";
import { encode, FEATURES, FEATURES_VERSION, MONOTONE } from "./features";

/** A market row as collector_market_rows sends it. */
export type MarketIn = {
  id: number;
  url: string;
  vin: string | null;
  make: string;
  model: string;
  year: number;
  price: number;
  miles: number | null;
  first_seen: string;
  last_seen: string;
  car: Partial<Pick<MarketCar, "cleanTitle" | "accident" | "adText" | "trim" | "seller" | "state" | "hybrid">>;
};

export type TrainRow = {
  /** The car (its VIN, else its listing): the trainer splits by car, so one car is never in two sets. */
  id: string;
  /** Features (null = not known: JSON has no NaN). */
  x: (number | null)[];
  price: number;
  fam: "camry" | "accord";
  gen: string;
  year: number;
  seen: string;
};

export type TrainSet = { featuresVersion: number; features: string[]; monotone: number[]; rows: TrainRow[]; read: number };

const str = (x: unknown, max: number) => (typeof x === "string" ? x.slice(0, max) : undefined);

export function trainRows(all: MarketIn[]): TrainSet {
  // Newest sighting first, so one car seen on two sites keeps its latest listing.
  const sorted = [...all].sort((a, b) => b.last_seen.localeCompare(a.last_seen));
  const rows: TrainRow[] = [];
  for (const g of GENERATIONS) {
    const asGen = sorted.map((r) => ({
      url: r.url,
      vin: r.vin,
      make: r.make,
      model: r.model,
      year: r.year,
      price: r.price,
      miles: tooFewMiles(r.miles, r.year) ? null : r.miles,
      car: {
        cleanTitle: r.car.cleanTitle === true ? true : null,
        accident: r.car.accident === "none" || r.car.accident === "reported" ? r.car.accident : null,
        adText: str(r.car.adText, 4_000),
      },
      src: r,
    })) as (GenRow & { src: MarketIn })[];
    for (const r of cleanOfGeneration(asGen, g) as (GenRow & { src: MarketIn })[]) {
      const x = encode({
        make: r.make,
        model: r.model,
        year: r.year,
        miles: r.miles,
        trim: str(r.src.car.trim, 60) ?? null,
        seller: r.src.car.seller === "dealer" || r.src.car.seller === "private" ? r.src.car.seller : null,
        state: str(r.src.car.state, 4) ?? null,
        adText: r.car.adText,
      });
      rows.push({
        id: r.vin ?? r.url,
        x: x.map((v) => (Number.isNaN(v) ? null : Math.round(v * 1000) / 1000)),
        price: r.price,
        fam: /honda/i.test(r.make) ? "accord" : "camry",
        gen: `${g.make} ${g.model} ${g.name}`,
        year: r.year,
        seen: r.src.first_seen,
      });
    }
  }
  return { featuresVersion: FEATURES_VERSION, features: [...FEATURES], monotone: MONOTONE, rows, read: all.length };
}
