/** Test-only: made-up ads and reports, in the shape the readers get them, and the seven like cars a price is compared with. */
import type { DecodedVin } from "@/lib/nhtsa/parse";
import type { Card } from "./surfaces";
import { vinOf, w } from "./world";

export const HOUR = 3_600_000;
export const NEAR: [number, number] = [40.35, -74.66];
export type Ad = { title?: string; price?: number | string; miles?: number | null; vin?: string | null; fees?: string | null; dealer?: string; gearbox?: string; fuel?: string | null; more?: string[] };
export const MAZDA = "2016 Mazda Mazda3 i Touring Sedan";
export const adText = (o: Ad = {}) => [o.title ?? MAZDA, typeof o.price === "string" ? o.price : `$${(o.price ?? 9_500).toLocaleString("en-US")}`, o.miles === null ? null : `${(o.miles ?? 45_000).toLocaleString("en-US")} miles`, o.vin ? `VIN: ${o.vin}` : null, `Transmission: ${o.gearbox ?? "Automatic"}`, o.fuel === null ? null : `Fuel type: ${o.fuel ?? "Gasoline"}`, o.fees === null ? null : o.fees ?? "Price includes all dealer fees", `${o.dealer ?? "Synthetic Motors"} - Newark, NJ`, ...(o.more ?? [])].filter((x) => x != null).join("\n");
/** What a dealer's page says around the car; over 600 characters, so the reader stores it as a page (lib/deal/collect). */
const PAGE = ["Features", ...["Air conditioning, power windows, power locks and a tilting steering column.", "Cloth seats with a folding rear bench, two cup holders and a center console.", "Keyless entry with two remotes, cruise control and steering wheel audio buttons.", "Bluetooth, a USB socket, six speakers and a color display in the dashboard.", "Fog lights, alloy wheels, body-colored mirrors and a rear window defroster.", "Front, side and curtain airbags, stability control and antilock brakes.", "Our lot is open Monday to Saturday; ask for a time to see it and drive it.", "Every vehicle is washed, photographed and parked out front for you to look at."]];
/** A listing's own page, and a search page's card. */
export const pageOf = (u: string, o: Ad = {}): Card => ({ u, t: adText({ ...o, more: [...PAGE, ...(o.more ?? [])] }), p: 1, g: NEAR });
export const cardOf = (u: string, o: Ad = {}): Card => ({ u, t: adText({ ...o, more: [] }), g: NEAR });

export const mazdaVin = (n: number) => {
  const v = vinOf("JM1BM1V7XG1", 300_000 + n);
  w.decodes[v] ??= { year: 2016, make: "MAZDA", model: "Mazda3", transmission: "Automatic", transmissionKind: "automatic", displacementL: 2, cylinders: 4 };
  return v;
};
export const OIL_ONLY = { source: "https://example.com/schedule", items: [{ id: "oil" as const, label: "Oil change", miles: 10_000, months: null }] };
const day = (daysAgo: number) => {
  const d = new Date(Date.now() - daysAgo * 86_400_000).toISOString();
  return `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(2, 4)}`;
};

export type Rep = { vin: string; car?: string; days?: number; owners?: string; accident?: string[]; title?: string[]; more?: string[] };
export const NO_ACCIDENT = ["No Issues Reported", "No accidents or damage reported to CARFAX."];
/** A whole Carfax: dated rows, owners, use, title, recalls, an oil change every 10,000 miles. */
export const reportText = (o: Rep) => [
  "CARFAX Vehicle History Report", o.car ?? "2016 Mazda Mazda3", `VIN: ${o.vin}`, o.owners ?? "1 previous owner", "Titled or registered as personal vehicle",
  `This CARFAX Vehicle History Report is based only on information supplied to CARFAX and available as of ${day(o.days ?? 3)} at 9:05:00 AM (CST).`,
  "Accident / Damage", ...(o.accident ?? NO_ACCIDENT),
  "Damage Brands", "Salvage | Junk | Rebuilt | Fire | Flood | Hail | Lemon", ...(o.title ?? ["Guaranteed", "No Problem"]), "No open recalls", "No loans or liens reported",
  "02/10/2016    12    Title issued or updated, registration issued, first owner reported", "03/02/2017    10,020    Oil and filter changed", "03/08/2018    19,900    Oil and filter changed", "04/11/2019    29,870    Oil and filter changed", "05/20/2021    39,700    Oil and filter changed", ...(o.more ?? []),
].join("\n");

export const LIKE = Array.from({ length: 7 }, () => 14_000);
/** Seven like it at other dealers, no history on file: what makes a low price a saving, and nothing of their own to tell. */
export const likeCards = (vin: (n: number) => string = mazdaVin, o: Ad = {}, by = 0) => LIKE.map((price, k) => cardOf(`https://like${k}.example/used/${k}`, { price: price + by, vin: vin(50 + k), miles: (o.miles ?? 45_000) + k * 900, dealer: `Like Motors ${"ABCDEFG"[k]}`, ...(o.title ? { title: o.title } : {}), ...(o.fuel ? { fuel: o.fuel } : {}) }));
/** Another made-up model, decoded as given. */
export const maker = (pattern: string, d: Partial<DecodedVin>) => (n: number) => {
  const v = vinOf(pattern, 300_000 + n);
  w.decodes[v] ??= { transmission: "Automatic", transmissionKind: "automatic", ...d };
  return v;
};
export const HYBRID = { fuel: "Gasoline", electrification: "Strong HEV (Hybrid Electric Vehicle)", displacementL: 2.5, cylinders: 4 };
/** A page's own history section, as the collector marks it (lib/deal/collect `HISTORY_BLOCK`). */
export const withHistory = (c: Card, lines: string[]): Card => ({ ...c, t: `Vehicle history (this car):\n${lines.join("\n")}\nEnd of vehicle history (this car).\n${c.t}` });
