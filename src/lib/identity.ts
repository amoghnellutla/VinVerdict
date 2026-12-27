import type { ParsedListing } from "@/lib/listing/parse";
import type { DecodedVin } from "@/lib/nhtsa/parse";

/**
 * Which car a check is about: year, make and model from one record, never one field from the VIN and another from the
 * page. On 2026-12-26 a 2013 Camry's rules line read "Toyota Outback": the make came from its VIN and the model from
 * the dealer's menu. The VIN's record names the car when its check digit is right; the ad fills in only what the
 * decoder leaves out, and only when both agree on the make. Pure.
 */
export type Identity = { year: number | null; make: string | null; model: string | null };

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const agree = (a: string | null | undefined, b: string | null | undefined) => {
  if (!a || !b) return true;
  const [x, y] = [squash(a), squash(b)];
  return x.includes(y) || y.includes(x);
};

type Part = { listing: Pick<ParsedListing, "year" | "make" | "model">; decoded: Pick<DecodedVin, "year" | "make" | "model"> | null | undefined; vinCheck?: { ok: boolean } | null };

export function carIdentity({ listing: l, decoded: d, vinCheck }: Part): Identity {
  const ad = { year: l.year, make: l.make, model: l.model };
  if (!d) return ad;
  const vin = { year: d.year ?? null, make: d.make ?? null, model: d.model ?? null };
  // A VIN that fails its check digit decodes to some other car: the ad's car comes first then.
  const [main, other] = vinCheck?.ok === false ? [ad, vin] : [vin, ad];
  if (!main.year && !main.make && !main.model) return other;
  const same = agree(main.make, other.make) && agree(main.model, other.model) && (!main.year || !other.year || main.year === other.year);
  return same ? { year: main.year ?? other.year, make: main.make ?? other.make, model: main.model ?? other.model } : main;
}
