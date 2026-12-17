/**
 * How much of the maker's hybrid battery warranty a used car has left, from its model year and miles (Amogh shops
 * Camry and Accord Hybrids: a battery out of warranty is thousands of dollars of risk at the moment he chooses). Pure.
 *
 * Only terms the makers publish (lib/sources REF.toyotaBattery, REF.hondaAccordBattery, read 2026-12-07):
 * - Toyota, model year 2020 and newer: "10 years from date of first use/150,000 miles, whichever comes first";
 *   2019 and older: 8 years/100,000 miles (the release extends it "from" that).
 * - Honda Accord Hybrid: "Eight-year/100,000-mile or ten-year/150,000 mile Li-Ion battery limited warranty depending
 *   on the state of purchase/registration": the shorter term is used, the longer one named.
 * The exact start is the car's first-use (in-service) date, which listings don't give: the earliest plausible one
 * (October 1 of the year before its model year) is used, so the time left is never overstated; a dealer confirms it by
 * VIN. Other makes and non-hybrids: null (nothing to say).
 */

export type BatteryTerm = { years: number; miles: number; longer?: { years: number; miles: number }; maker: "Toyota" | "Honda"; source: "toyotaBattery" | "hondaAccordBattery" };

export function batteryTerm(make: string | null | undefined, model: string | null | undefined, year: number | null | undefined, hybrid: boolean | null | undefined): BatteryTerm | null {
  if (!hybrid || !year) return null;
  const mk = (make ?? "").toLowerCase();
  if (mk === "toyota") return year >= 2020 ? { years: 10, miles: 150_000, maker: "Toyota", source: "toyotaBattery" } : { years: 8, miles: 100_000, maker: "Toyota", source: "toyotaBattery" };
  if (mk === "honda" && /accord/i.test(model ?? "")) return { years: 8, miles: 100_000, longer: { years: 10, miles: 150_000 }, maker: "Honda", source: "hondaAccordBattery" };
  return null;
}

export type BatteryLeft = { term: BatteryTerm; over: boolean; monthsLeft: number; milesLeft: number | null; endsBy: "time" | "miles" | null; longerLeft?: BatteryLeft; miles?: number | null };

/** What's left of the term (the shorter of time and miles). */
export function batteryLeft(term: BatteryTerm, year: number, miles: number | null | undefined, now = new Date()): BatteryLeft {
  const start = Date.UTC(year - 1, 9, 1);
  const end = Date.UTC(year - 1 + term.years, 9, 1);
  const monthsLeft = Math.max(0, Math.floor((end - Math.max(start, now.getTime())) / (30.44 * 86_400_000)));
  const milesLeft = miles != null ? Math.max(0, term.miles - miles) : null;
  const over = monthsLeft === 0 || milesLeft === 0;
  // Which runs out first, at the car's own pace so far.
  const monthsUsed = Math.max(1, (now.getTime() - start) / (30.44 * 86_400_000));
  const milesMonthsLeft = miles != null && milesLeft != null ? milesLeft / (miles / monthsUsed || 1) : Infinity;
  const out: BatteryLeft = { term, over, monthsLeft, milesLeft, endsBy: over ? null : milesMonthsLeft < monthsLeft ? "miles" : "time", miles: miles ?? null };
  if (term.longer) out.longerLeft = batteryLeft({ ...term, ...term.longer, longer: undefined }, year, miles, now);
  return out;
}

/** In words, for a card: "about 3 years or 34,000 miles left (Toyota: 10 years/150,000 miles from first use)". */
export function batteryText(b: BatteryLeft): string {
  const t = b.term;
  const termText = `${t.maker}: ${t.years} years/${t.miles.toLocaleString("en-US")} miles${t.longer ? ` (${t.longer.years}/${t.longer.miles.toLocaleString("en-US")} in some states)` : ""} from first use`;
  if (b.over && t.longer && b.longerLeft && !b.longerLeft.over) {
    const l = b.longerLeft;
    return `Hybrid battery warranty: past ${t.maker}'s ${t.years}-year/${t.miles.toLocaleString("en-US")}-mile term, but if it was first sold in a state with the ${t.longer.years}-year/${t.longer.miles.toLocaleString("en-US")}-mile term, about ${l.monthsLeft >= 24 ? `${Math.floor(l.monthsLeft / 12)} years` : `${l.monthsLeft} months`}${l.milesLeft != null ? ` or ${l.milesLeft.toLocaleString("en-US")} miles` : ""} left: ask a ${t.maker} dealer to check by VIN`;
  }
  if (b.over) {
    const past = b.miles != null && b.miles > t.miles ? `${b.miles.toLocaleString("en-US")} miles is ${(b.miles - t.miles).toLocaleString("en-US")} past its ${t.miles.toLocaleString("en-US")}-mile limit` : `more than ${t.years} years since first use`;
    return `Hybrid battery warranty: past ${t.maker}'s ${t.years}-year/${t.miles.toLocaleString("en-US")}-mile term (${past}). Other coverage may still apply (a certified or extended warranty): ask the dealer to check by VIN, and get a battery health test before buying`;
  }
  const yrs = b.monthsLeft >= 24 ? `about ${Math.floor(b.monthsLeft / 12)} years` : `about ${b.monthsLeft} months`;
  const mls = b.milesLeft != null ? ` or ${b.milesLeft.toLocaleString("en-US")} miles` : "";
  const first = b.endsBy === "miles" ? " (at its pace, the miles run out first)" : "";
  return `Hybrid battery warranty: ${yrs}${mls} left${first} (${termText}; the dealer can confirm the start date by VIN)`;
}

/** The battery line for a listed car, or null when there's nothing published to say. */
export function batteryFor(car: { make?: string | null; model?: string | null; year?: number | null; hybrid?: boolean | null; miles?: number | null }, hybridSearch?: boolean | null, now = new Date()): BatteryLeft | null {
  const t = batteryTerm(car.make, car.model, car.year, car.hybrid ?? hybridSearch ?? null);
  return t && car.year ? batteryLeft(t, car.year, car.miles ?? null, now) : null;
}
