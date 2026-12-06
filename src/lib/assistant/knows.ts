/**
 * "What VinVerdict knows": the things that decide a used-car purchase, which ones this
 * page has, and the one-tap way to get each missing one. Pure. It fills in as the person
 * tells VinVerdict things, pastes pages or runs checks.
 */

const $ = (n: number) => `$${n.toLocaleString("en-US")}`;

export type KnownAction =
  | { kind: "tell"; label: string; prefill: string }
  | { kind: "attach"; label: string }
  | { kind: "go"; label: string; target: string }
  | { kind: "link"; label: string; href: string }
  | { kind: "tab"; label: string; tab: string };

export type Known = { key: string; label: string; done: boolean; detail: string; action: KnownAction | null };

export type KnowsInput = {
  car: string | null;
  vin: string | null;
  price: number | null;
  /** The dealer's fee the ad adds on top (Autotrader "Dealer Fee + $799"), shown with the price. */
  dealerFee?: number;
  miles: number | null;
  /** "Not sure: the ad shows $15,990 or $14,990" when the ad gives two prices (or miles). */
  priceNotSure?: string | null;
  milesNotSure?: string | null;
  /** Where the miles come from when it isn't the ad ("Carfax's last reading"). */
  milesFrom?: string | null;
  /** History report answers (from a report the person read or attached). */
  history: { damage: string; title: string; owners: number | null } | null;
  carfax: string | null;
  estimate: { low: number; high: number; basis?: string | null } | null;
  /** Past listings of this VIN (from the price check), or null when not looked up. */
  listings: number | null;
  /** The recall lookup for this VIN was checked (proof attached). */
  recallsChecked: boolean;
  recalls: number | null;
  recallLookup: string | null;
  sellerAnswers: number;
  auctionSold: number | null;
  /** The price check has run (a lean check finds no listing history). */
  priced?: boolean;
  /** The VIN on the car and its title, checked in person (AtTheCar): matched, didn't, or not checked. */
  vinAtCar?: "match" | "mismatch" | null;
  /** What the buyer said their mechanic found. */
  inspection?: { status: "passed" | "issues"; note: string } | null;
  /** The free NICB VINCheck (theft, insurance total loss): its result when attached, and its link. */
  nicb?: "clear" | "problem" | "check" | "read" | "none";
  nicbLink?: string | null;
  /** Bad news about the car's history from listing data, before any report. */
  feedHistory?: string[];
  /** What the ad itself claims about the history ("clean title, no accidents, 1 owner"): never counted as known. */
  adClaims?: string | null;
};

export function knowsList(k: KnowsInput): Known[] {
  const list: Known[] = [
    k.vin
      ? { key: "vin", label: "The exact car", done: true, detail: `${k.car ?? "Decoded"} (VIN checked)`, action: null }
      : { key: "vin", label: "The exact car", done: false, detail: "No valid VIN yet", action: { kind: "tell", label: "Add the VIN", prefill: "VIN: " } },
    k.price
      ? { key: "price", label: "Asking price", done: true, detail: k.dealerFee ? `${$(k.price + k.dealerFee)} (${$(k.price)} + ${$(k.dealerFee)} dealer fee)` : $(k.price), action: null }
      : { key: "price", label: "Asking price", done: false, detail: k.priceNotSure ?? "Not known", action: { kind: "tell", label: k.priceNotSure ? "Tell the real price" : "Tell the price", prefill: "They're asking $" } },
    k.miles
      ? { key: "miles", label: "Miles", done: true, detail: `${k.miles.toLocaleString("en-US")} miles${k.milesFrom ? ` (${k.milesFrom})` : ""}`, action: null }
      : { key: "miles", label: "Miles", done: false, detail: k.milesNotSure ?? "Not known", action: { kind: "tell", label: "Tell the miles", prefill: "It has  miles" } },
    k.history
      ? {
          key: "history", label: "Accidents, title, owners", done: true,
          detail: [k.history.damage, k.history.title, k.history.owners ? `${k.history.owners} owner${k.history.owners > 1 ? "s" : ""}` : null].filter(Boolean).join(", "),
          action: null,
        }
      : { key: "history", label: "Accidents, title, owners", done: false, detail: k.feedHistory?.length ? `Known so far: ${k.feedHistory[0]}; the report has the details` : k.adClaims ? `The ad says ${k.adClaims}: confirm it with the report` : k.carfax ? "The dealer has a free Carfax" : "Needs the Carfax or AutoCheck", action: { kind: "attach", label: "Add the report (PDF, Word or screenshot)" } },
    k.estimate
      ? { key: "estimate", label: "Fair price", done: true, detail: k.estimate.basis ? `${$(k.estimate.low)}–${$(k.estimate.high)} from ${k.estimate.basis}` : `Similar cars ${$(k.estimate.low)}–${$(k.estimate.high)}`, action: null }
      : {
          key: "estimate", label: "Fair price", done: false,
          detail: k.auctionSold ? `Sold at auction for ${$(k.auctionSold)}; not compared yet` : k.vin ? "Not compared with similar cars" : "Tell a KBB or Edmunds value to price it",
          // Without a VIN the price check can't run, but a guide value the person looks up can.
          action: k.vin && !k.priced ? { kind: "go", label: "Run the price check", target: "#price-check" } : { kind: "tell", label: "Tell a guide value", prefill: "KBB private party value $" },
        },
    k.listings !== null
      ? { key: "listings", label: "Where else it's been listed", done: true, detail: `${k.listings} past listing${k.listings === 1 ? "" : "s"} found`, action: null }
      : !k.vin
        ? { key: "listings", label: "Where else it's been listed", done: false, detail: "Needs the VIN", action: null }
        : k.priced
          ? { key: "listings", label: "Where else it's been listed", done: false, detail: "Not looked up in this check", action: null }
          : { key: "listings", label: "Where else it's been listed", done: false, detail: "Comes with the price check", action: { kind: "go", label: "Run the price check", target: "#price-check" } },
    k.recallsChecked
      ? { key: "recalls", label: "Open recalls on this car", done: true, detail: "Checked by VIN", action: null }
      : { key: "recalls", label: "Open recalls on this car", done: false, detail: k.recalls ? `${k.recalls} for the model year; which are open?` : "Not checked by VIN", action: k.recallLookup ? { kind: "link", label: "Check by VIN", href: k.recallLookup } : null },
    k.nicb && k.nicb !== "none"
      ? { key: "nicb", label: "Theft or total loss (free check)", done: true, detail: k.nicb === "problem" ? "NICB shows a record: see Check it yourself" : k.nicb === "clear" ? "NICB: no theft or total-loss record" : "NICB result added", action: null }
      : { key: "nicb", label: "Theft or total loss (free check)", done: false, detail: k.vin ? "NICB VINCheck is free: check, then paste or screenshot the result" : "Needs the VIN", action: k.vin && k.nicbLink ? { kind: "link", label: "Open NICB VINCheck", href: k.nicbLink } : null },
    k.vinAtCar === "match"
      ? { key: "vinmatch", label: "VIN on the car and title", done: true, detail: "Matches (checked at the car)", action: null }
      : k.vinAtCar === "mismatch"
        ? { key: "vinmatch", label: "VIN on the car and title", done: true, detail: "Doesn't match: serious warning", action: { kind: "tab", label: "See it", tab: "car" } }
        : { key: "vinmatch", label: "VIN on the car and title", done: false, detail: "Check at the car: windshield plate, door sticker, title", action: { kind: "tab", label: "Check at the car", tab: "car" } },
    k.sellerAnswers > 0
      ? { key: "seller", label: "Seller's answers", done: true, detail: `${k.sellerAnswers} answered`, action: null }
      : { key: "seller", label: "Seller's answers", done: false, detail: "Not asked yet", action: { kind: "go", label: "See what to ask", target: "#before-you-buy" } },
    k.inspection
      ? { key: "inspection", label: "Your mechanic's inspection", done: true, detail: k.inspection.status === "passed" ? "Passed (as you told VinVerdict)" : `Found: ${k.inspection.note}`, action: null }
      : { key: "inspection", label: "Your mechanic's inspection", done: false, detail: "Do this before you pay, then tell VinVerdict what they found", action: { kind: "tell", label: "Tell what they found", prefill: "My mechanic found " } },
  ];
  return list;
}
