/**
 * The brief's fixture families A1-L1 (overnight brief AS-01), synthetic: made-up VINs with a right check digit, made-up
 * dealers on example.com, made-up Facebook item numbers. Each overrides only the fields its row lists; everything else is
 * the base vehicle (harness `base`). Test-only.
 */
import { at, base, VIN, type Ev, type Obs } from "./harness";

const fb = (n: number) => `https://www.facebook.com/marketplace/item/9000000${n}/`;
const ad = (...lines: string[]) => lines.join("\n");
const obs = (o: Obs): Ev => ({ kind: "obs", obs: o });

export const URL_ = {
  A1: "https://dealer-a1.example/inventory/a1",
  A2: "https://www.cars.com/vehicledetail/syn-a2/",
  A3: fb(3),
  B1: fb(21),
  C1: fb(31),
  C2: fb(32),
  D1: fb(41),
} as const;

/** A1: $14,800, VIN A, a dealer whose feed carries Carfax's clean title (record-backed). */
export const A1 = base({ id: "A1", price: 14_800, car: { vin: VIN.A }, observed: at("08:00") });
/** A2: the same VIN and dealer on another site, newer, $13,900 plus a stated $900 fee: A1's $14,800 with fees included, so the two prices agree. */
export const A2 = base({ id: "A2", url: URL_.A2, source: "cars.com", price: 13_900, car: { vin: VIN.A, dealer: "Synthetic Motors A1", fee: { amount: 900, source: "ad" } }, observed: at("08:10") });
/** A2 without the fee said: $900 apart, and nothing explains it. */
export const A2_NO_FEE = { ...A2, car: { ...A2.car, fee: undefined } };
/** A3: the same VIN from another seller, $11,900, asking for a deposit before viewing. */
export const A3 = base({
  id: "A3", url: URL_.A3, source: "facebook", price: 11_900, observed: at("08:12"),
  car: { vin: VIN.A, seller: "private", dealer: null, cleanTitle: true, accident: null, adText: ad("2020 Toyota Camry Hybrid LE", "$11,900", "90,000 miles", `VIN ${VIN.A}`, "Clean title.", "I'm out of town. Send a $500 deposit by Zelle to hold it before you see it.") },
});
/** B1: VIN B, $13,600 (exactly 15% under $16,000), the ad says clean title, no record. */
export const B1 = base({
  id: "B1", url: URL_.B1, source: "facebook", price: 13_600, observed: at("08:00"),
  car: { vin: VIN.B, miles: 88_412, seller: "private", dealer: null, cleanTitle: true, accident: null, adText: ad("2020 Toyota Camry Hybrid LE", "$13,600", "88,412 miles", `VIN ${VIN.B}`, "Clean title in hand.") },
});
/** B2: B1 from a Facebook account joined this year, asking for payment now. */
export const B2 = base({
  ...B1, id: "B2", observed: at("08:20"),
  car: { ...B1.car, adText: ad("2020 Toyota Camry Hybrid LE", "$13,600", "88,412 miles", `VIN ${VIN.B}`, "Clean title in hand.", "Must sell today, first to pay by Zelle gets it.", "Seller details", "Joined Facebook in 2026") },
});
/** C1: $13,700, private, no VIN, otherwise complete, the ad's title claim only. */
export const C1 = base({
  id: "C1", url: URL_.C1, source: "facebook", price: 13_700, observed: at("08:00"),
  car: { vin: null, miles: 87_215, seller: "private", dealer: null, cleanTitle: true, accident: null, adText: ad("2020 Toyota Camry Hybrid LE", "$13,700", "87,215 miles", "Clean title. One owner, all service records.") },
});
/** C2: C1 with a known lien and a title in someone else's name. */
export const C2 = base({
  ...C1, id: "C2", url: URL_.C2,
  car: { ...C1.car, miles: 86_930, adText: ad("2020 Toyota Camry Hybrid LE", "$13,700", "86,930 miles", "Clean title. There is a lien on it with the bank.", "I'm selling it for my brother, the title is in his name.") },
});
/** D1: $12,400, VIN D; the card says hybrid, its opened page says gasoline. */
export const D1_CARD = base({ id: "D1", url: URL_.D1, source: "facebook", price: 12_400, observed: at("08:00"), car: { vin: null, seller: "private", dealer: null, cleanTitle: null, accident: null, hybrid: true, miles: null } });
export const D1_PAGE = base({
  ...D1_CARD, observed: at("08:05"),
  car: { ...D1_CARD.car, vin: VIN.D, hybrid: false, miles: 85_120, adText: ad("2020 Toyota Camry LE", "$12,400", "85,120 miles", `VIN ${VIN.D}`, "Fuel type: Gasoline", "Clean title.") },
});
/** D1's card read again on a later run (the collector doesn't reopen a listing it opened): no page words this time. */
export const D1_CARD_AGAIN = { ...D1_CARD, observed: at("08:30") };
/** E1: $14,900, 120,001 mi (one mile over A's limit). */
export const E1 = base({ id: "E1", price: 14_900, car: { vin: VIN.E, miles: 120_001 }, observed: at("08:00") });
/** F1: $15,000, 120,000 mi, exactly 100 miles away (every limit of A at its edge). */
export const F1 = base({ id: "F1", price: 15_000, car: { vin: VIN.F, miles: 120_000 }, observed: at("08:00"), distance: 100 });
/** G1: $14,900 with a mandatory $799 the price leaves out. */
export const G1 = base({ id: "G1", price: 14_900, car: { vin: VIN.G1, miles: 91_250, fee: { amount: 799, source: "ad" }, feesIncluded: false }, observed: at("08:00") });
/** G2: $14,900 with the $799 stated as included. */
export const G2 = base({ id: "G2", price: 14_900, car: { vin: VIN.G2, miles: 92_340, fee: { amount: 0, source: "included" }, feesIncluded: true }, observed: at("08:00") });
/** H1: $12,700, the ad says clean title; a record says rebuilt. */
export const H1 = base({ id: "H1", url: "https://www.autotrader.com/cars-for-sale/vehicle/syn-h1", source: "autotrader.com", price: 12_700, car: { vin: VIN.H, miles: 93_120, cleanTitle: true }, observed: at("08:00") });
export const H1_RECORD: Ev = { kind: "research", vin: VIN.H, arrives: at("08:01"), note: { verdict: "problem", headline: "Rebuilt title record (synthetic state record, 2025-06-01)", at: at("08:01"), seen: 2 } };
/** I1: $14,300, "95 miles" typed on a 2020 car. */
export const I1 = base({ id: "I1", url: fb(91), source: "facebook", price: 14_300, car: { vin: VIN.I, miles: 95, seller: "private", dealer: null }, observed: at("08:00") });
/** J1: $14,500 that is an auction's opening bid. */
export const J1 = base({
  id: "J1", url: "https://www.copart.com/lot/syn-j1", source: "copart.com", price: 14_500, observed: at("08:00"),
  car: { vin: VIN.J, miles: 94_410, cleanTitle: null, dealer: null, adText: ad("2020 Toyota Camry Hybrid LE", `VIN ${VIN.J}`, "94,410 miles", "Opening bid: $14,500", "Copart online auction ends Friday. Sold as is.") },
});
/** K1: $16,700, found by the paused search C only. */
export const K1 = base({ id: "K1", price: 16_700, car: { vin: VIN.K, miles: 96_500 }, observed: at("08:00"), storedIn: ["C"] });
/** L1: $13,500, a dated accident record; the seller says no accidents. */
export const L1 = base({
  id: "L1", url: fb(121), source: "facebook", price: 13_500, observed: at("08:00"),
  car: { vin: VIN.L, miles: 97_130, seller: "private", dealer: null, cleanTitle: true, accident: null, adText: ad("2020 Toyota Camry Hybrid LE", "$13,500", "97,130 miles", `VIN ${VIN.L}`, "Clean title, no accidents.") },
});
export const L1_RECORD: Ev = { kind: "research", vin: VIN.L, arrives: at("08:01"), note: { verdict: "damage", headline: "Accident record: front damage reported 2024-03-02 (synthetic record)", at: at("08:01"), seen: 1, records: [{ site: "synthetic-records.example", auction: false, miles: 41_000, date: "2024-03-02", doc: null }] } };

/** Every family's events, in the order the brief lists them. */
export const FAMILIES: Record<string, Ev[]> = {
  A1: [obs(A1)],
  A2: [obs(A1), obs(A2)],
  A3: [obs(A1), obs(A3)],
  B1: [obs(B1)],
  B2: [obs(B2)],
  C1: [obs(C1)],
  C2: [obs(C2)],
  D1: [obs(D1_CARD), obs(D1_PAGE)],
  E1: [obs(E1)],
  F1: [obs(F1)],
  G1: [obs(G1)],
  G2: [obs(G2)],
  H1: [obs(H1), H1_RECORD],
  I1: [obs(I1)],
  J1: [obs(J1)],
  K1: [obs(K1)],
  L1: [obs(L1), L1_RECORD],
};
export { obs };
