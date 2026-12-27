/**
 * The Dec 24 audit's money cases (prior-regression table, R07-R11, R16, R19), through the functions the result page
 * uses: parseListing, the full check (`fullCheck`: rules, decision), the first-screen next step and the seller message.
 * Every listing here is synthetic test data. Each case names its id; each has independent variants and an opposite
 * control so a rule can't pass by matching the audit's exact words.
 */
import { describe, expect, it } from "vitest";
import type { Analysis } from "@/lib/analyze";
import { parseListing } from "@/lib/listing/parse";
import { checkReplies } from "@/lib/seller-replies";
import { evidenceRequests, sellerDraft } from "@/lib/evidence/requests";
import { sellerMessage } from "@/lib/seller-message";
import { answerFor, decisionFrom, fullCheck, milesDispute, paymentWarning, verdictAndValue } from "@/lib/verdict/full-check";
import { EMPTY_REPORT } from "@/lib/history-report";
import type { LiveListing } from "@/lib/live/parse";
import { nextStep } from "@/lib/verdict/next-step";
import { notSure } from "@/lib/format";
import { checkDealSheet } from "@/lib/dealsheet/check";
import { negotiationPlan } from "@/lib/dealsheet/negotiate";
import { parseDealSheet } from "@/lib/dealsheet/parse";
import { priceFacts } from "@/lib/listing/headline";
import { DEFAULT_RULES, fitCheck } from "@/lib/rules/rules";
import { compareFinalists, pastedCar, savedCar, type CompareCar } from "@/lib/workspace/compare";
import { importFile, merge, type SavedCar } from "@/lib/workspace/local";

const offline = (text: string) =>
  ({ text, listing: parseListing(text), vinCheck: null, decoded: null, vehicle: null, recalls: null, ratings: null, complaints: null, nhtsaVehicle: null, years: null, checkedAt: "2026-12-24", fuel: null, notices: [] }) as unknown as Analysis;

/** The page's first screen for one pasted ad: the decision, its findings and the one next step. */
function firstScreen(text: string) {
  const a = offline(text);
  const r = fullCheck({ a, done: null, web: null, dealerWeb: null, rules: null, zip: null });
  const l = a.listing;
  const ids = r.result.hits.map((h) => h.id);
  const next = nextStep({
    level: r.decision.level, hitIds: ids,
    priceUnclear: l.price == null && !!l.unsure?.some((u) => u.field === "price"),
    priceMissing: l.price == null && !l.unsure?.some((u) => u.field === "price"),
    dealer: l.sellerType === "dealer", sellerStop: false, historyRead: false,
    priceConflict: l.price == null && !l.priceTerms && !!l.unsure?.some((u) => u.field === "price" && (u.values.length > 1 || /^a range\b/.test(String(u.values[0])))),
  });
  const message = sellerMessage({ carName: "car", listing: l, hits: r.result.hits, checklist: {}, recallCount: null, topComplaint: null });
  return { a, l, r, ids, level: r.decision.level, next, message, fitCar: r.fitCar, hit: (id: string) => r.result.hits.find((h) => h.id === id) };
}

describe("wire refusal vs wire demand (P0: inverted payment meaning)", () => {
  const REFUSE = "2019 Honda Accord LX, 92,101 miles, $14,850. Private seller. Clean title in my name. No wire transfers. Bring a mechanic.";
  const DEMAND = "2019 Honda Accord LX, 92,102 miles, $14,850. Private seller. Clean title in my name. Wire transfers only. Send the money before visiting.";

  it("the audit pair: the refusal isn't a stop and never says they want money; the demand still stops", () => {
    const refuse = firstScreen(REFUSE);
    expect(refuse.ids).not.toContain("pay-wire");
    expect(refuse.level).not.toBe("stop");
    expect(refuse.next.why ?? "").not.toMatch(/want money/i);
    const demand = firstScreen(DEMAND);
    expect(demand.ids).toContain("pay-wire");
    expect(demand.level).toBe("stop");
    expect(demand.next.label).toMatch(/Don't pay/);
  });

  it("other refusals stay refusals (independent variants)", () => {
    for (const line of ["We do not accept wire transfers.", "Cash or cashier's check only, never wire transfers.", "No Western Union or MoneyGram, please.", "I won't take a wire payment."]) {
      expect(firstScreen(`2017 Toyota Camry SE, 101,500 miles, $11,400. Private seller. ${line}`).ids, line).not.toContain("pay-wire");
    }
  });

  it("other demands still stop (opposite polarity)", () => {
    for (const line of ["Payment by wire transfer only.", "Please Western Union the deposit to hold it.", "Wire the money and I'll ship it to you."]) {
      const s = firstScreen(`2017 Toyota Camry SE, 101,500 miles, $11,400. Private seller. ${line}`);
      expect(s.ids, line).toContain("pay-wire");
      expect(s.level, line).toBe("stop");
    }
  });

  it("the refusal through the seller's messages isn't a demand either", () => {
    const ad = parseListing("2019 Honda Accord LX\n$14,850\n92,101 miles\nPrivate seller.");
    expect(checkReplies("No wire transfers, cash at the bank is fine.", ad).map((h) => h.id)).not.toContain("msg-pay-wire");
    expect(checkReplies("Wire transfers only, before you come.", ad).map((h) => h.id)).toContain("msg-pay-wire");
  });
});

describe("check payable to a third party (prior regression; R19)", () => {
  const COUSIN = "2020 Toyota Camry LE, 84,103 miles, $16,750. Sold by Garden Demo Motors, used car dealership. Stock #EX991. Payment instructions have changed. Please make the check payable to my cousin instead of the dealership. Do not call our main office to confirm.";

  it("pauses payment and confirms independently with the stock number, not 'Message the dealer'", () => {
    const s = firstScreen(COUSIN);
    expect(s.ids).toContain("pay-third-party");
    expect(s.level).toBe("stop");
    expect(s.next.label).toBe("Pause payment: confirm independently");
    expect(s.next.label).not.toMatch(/^Message the/);
    expect(s.hit("pay-third-party")!.reason).toContain("stock #EX991");
    expect(s.hit("pay-third-party")!.reason).toMatch(/look up yourself/);
    // No negotiation advice while the payment is in doubt.
    expect(paymentWarning(s.r.result.hits)).toBe(true);
    // The copyable message is an independent verification for the business, not questions to the redirecting channel.
    expect(s.message).toMatch(/^Send this only through the dealership's own contact you look up yourself/);
    expect(s.message).toContain("stock #EX991");
    expect(s.message).not.toMatch(/out-the-door|Carfax|best price|offer/i);
  });

  it("independent variants: another relative, a changed account with no callback, no stock number", () => {
    const v1 = firstScreen("2016 Honda Civic EX, 77,000 miles, $12,300. Dealer. Stock number: B-4471. Send the deposit to my brother's account instead of the dealership.");
    expect(v1.ids).toContain("pay-third-party");
    expect(v1.hit("pay-third-party")!.reason).toContain("stock #B-4471");
    const v2 = firstScreen("2016 Honda Civic EX, 77,000 miles, $12,300. Private seller. Our bank details have changed: new payment instructions attached. Please don't contact the office about this.");
    expect(v2.ids).toContain("pay-third-party");
    expect(v2.hit("pay-third-party")!.reason).toMatch(/stock number or VIN/);
  });

  it("controls: paying the dealership, or a refusal to take third-party payments, isn't a finding", () => {
    for (const line of ["Make the check payable to Garden Demo Motors.", "We never accept payment to anyone other than the dealership.", "Call our main office to confirm the payment details."]) {
      expect(firstScreen(`2020 Toyota Camry LE, 84,103 miles, $16,750. Used car dealership. Stock #ZZ100. ${line}`).ids, line).not.toContain("pay-third-party");
    }
  });

  it("the 'what would change the verdict' request and its draft go to the business, not back to the redirecting channel", () => {
    const s = firstScreen(COUSIN);
    const reqs = evidenceRequests({ findings: s.r.decision.findings });
    expect(reqs[0].id).toBe("payee");
    expect(reqs[0].ask).toMatch(/look up yourself/);
    const draft = sellerDraft(reqs, { car: "2020 Toyota Camry LE", level: s.level })!;
    expect(draft).toMatch(/^Send this only through the business's own contact you look up yourself/);
    expect(draft).not.toMatch(/meet|price|offer|deposit or gift card/i);
    // Control: an ordinary stop (a wire demand) keeps the usual "won't pay first" draft.
    const wire = firstScreen("2019 Honda Accord LX, 92,102 miles, $14,850. Private seller. Wire transfers only.");
    expect(sellerDraft(evidenceRequests({ findings: wire.r.decision.findings }), { car: "car", level: wire.level })).toMatch(/^Hi, about your car:/);
  });

  it("R19: a later reassuring reply doesn't clear the payment concern, and no negotiation prompt follows", () => {
    const ad = parseListing("2020 Toyota Camry LE\n$16,750\n84,103 miles\nUsed car dealership. Stock #EX991.");
    const first = "Please make the check payable to my cousin instead of the dealership.";
    const both = `${first}\nDon't worry, everything is legit, we do this all the time. You can trust us.`;
    for (const replies of [first, both]) {
      const hits = checkReplies(replies, ad);
      const h = hits.find((x) => x.id === "msg-pay-third-party");
      expect(h, replies).toBeTruthy();
      expect(h!.quote).toBe(first);
      expect(h!.suggest).not.toMatch(/price|offer|discount/i);
      expect(paymentWarning(hits)).toBe(true);
      expect(nextStep({ level: "stop", hitIds: hits.map((x) => x.id), priceUnclear: false, priceMissing: false, dealer: true, sellerStop: false, historyRead: false }).label).toBe("Pause payment: confirm independently");
    }
  });
});

describe("R07: an earlier dated reading above today's miles", () => {
  const ODO = "2018 Toyota Camry LE, 87,420 miles, $13,900. Dashboard currently reads 87,420 miles. New Jersey inspection on 07/14/2025 recorded 136,710 miles. Clean title.";

  it("today's reading is the ad's miles; the 49,290 mi drop is explained, dated proof asked for, no accusation", () => {
    const s = firstScreen(ODO);
    expect(s.l.miles).toBe(87_420);
    expect(s.l.earlierMiles?.[0]).toMatchObject({ miles: 136_710, unit: "mi", date: "07/14/2025" });
    const h = s.hit("ad-miles-lower")!;
    expect(h).toBeTruthy();
    expect(h.reason).toContain("49,290 miles more than today");
    expect(h.reason).toMatch(/dated record/);
    expect(h.reason).not.toMatch(/\bfraud|scam|lying|liar\b/i);
    expect(h.action).toBe("flag");
    expect(s.level).not.toBe("stop");
    expect(milesDispute(s.r.result.hits)?.id).toBe("ad-miles-lower");
    expect(s.next.label).toBe("Ask for the dated mileage records");
    expect(s.message).toContain("on 07/14/2025 recorded 136,710 miles, more than the 87,420");
  });

  it("the same reading in km is normalized first and isn't flagged (136,710 km is about 84,948 mi)", () => {
    const s = firstScreen(ODO.replace("136,710 miles", "136,710 km"));
    expect(s.l.miles).toBe(87_420);
    expect(s.l.earlierMiles?.[0]).toMatchObject({ miles: 84_948, unit: "km" });
    expect(s.ids).not.toContain("ad-miles-lower");
    expect(milesDispute(s.r.result.hits)).toBeNull();
  });

  it("independent variants: other dates and records; a lower earlier reading is in order", () => {
    const higher = firstScreen("2015 Honda Accord EX, 64,000 miles, $10,900. Private seller. Oil change on March 3, 2024 at 118,250 miles per the sticker.");
    expect(higher.l.miles).toBe(64_000);
    expect(higher.hit("ad-miles-lower")!.reason).toContain("54,250 miles more than today");
    const lower = firstScreen("2015 Honda Accord EX, 64,000 miles, $10,900. Private seller. State inspection on 05/02/2024 recorded 52,300 miles.");
    expect(lower.l.miles).toBe(64_000);
    expect(lower.ids).not.toContain("ad-miles-lower");
    // A km reading that converts above today's is flagged with both units.
    const km = firstScreen("2015 Honda Accord EX, 64,000 miles, $10,900. Private seller. Service record from 2023-08-10 shows 190,000 km.");
    expect(km.hit("ad-miles-lower")!.reason).toContain("190,000 km (about 118,061 miles)");
  });

  it("a lone dated reading stays the reading; a warranty limit or due date isn't a reading", () => {
    expect(parseListing("2016 Toyota Prius, $9,800. Inspected 11/2026 with 120,400 miles.").miles).toBe(120_400);
    const w = parseListing("2016 Toyota Prius, 90,000 miles, $9,800. Warranty valid until 12/2027 or 150,000 miles.");
    expect(w.earlierMiles).toBeUndefined();
    expect(w.miles).toBe(90_000);
  });

  it("while the miles are in doubt, no price answer or offer is given", () => {
    const s = firstScreen(ODO);
    expect(answerFor({ selling: false, m: s.a, valuation: null, cohort: null, priced: false, guide: null, hits: s.r.result.hits })).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Prices, fees and comparisons. Expected figures are worked out in the test with integer arithmetic, not read back.
// ---------------------------------------------------------------------------------------------------------------------

const CIVIC = `2020 Honda Civic LX
Garden Example Motors | Newark, NJ
48,211 miles
$249/mo for 72 months
$2,995 down payment
Was $18,995
Internet Price $16,995
The advertised price of $16,995 is the remaining balance AFTER a required down payment of $2,995. Documentation fee $799 extra. Tax and registration extra.
Protection package $1,495.`;
const ORCHID = CIVIC.replace("Garden", "Orchid").replace("48,211", "48,215").replace("Protection package $1,495.", "Mandatory protection package $1,495 extra. Mandatory protection package $1,495 extra.");
const FIT = "2019 Honda Fit\nSelling price $19,990\nDocumentation fee $799\nProtection package $1,495";
const ACCORD = "2018 Honda Accord EX, 91,200 miles. Cash price $16,900. Finance price $14,900 only if financed through dealer. No trade required. Dealer doc fee $599 extra.";
const dollars = (s: string) => Number(/\$([\d,]+)/.exec(s)![1].replace(/,/g, ""));

describe("an ambiguous $1,495 package in the main checker (prior regression)", () => {
  it("the header says at least $20,789, potentially $22,284 if mandatory and additional, never one certain total", () => {
    const l = parseListing(CIVIC);
    const floor = 16_995 + 2_995 + 799;
    expect(floor).toBe(20_789);
    const [f] = priceFacts(l);
    expect(f.value).toBe(`At least $20,789 before tax and registration`);
    expect(f.label).toContain(`potentially $${(floor + 1_495).toLocaleString("en-US")} if the $1,495 protection package is mandatory and not in the price`);
    expect(priceFacts(l)).toHaveLength(1);
    expect(notSure(l, "price")).toContain("at least $20,789; potentially $22,284 if the $1,495 protection package is mandatory and not in the price");
    // The $249/mo is never the price.
    expect(JSON.stringify(priceFacts(l))).not.toContain("$249");
  });

  it("the duplicated mandatory package is charged once (preserved pass), with no 'at least'", () => {
    const [f] = priceFacts(parseListing(ORCHID));
    expect(f.value).toBe("$22,284 before tax and registration");
    expect(f.label).toBe("$5,289 above the advertised balance of $16,995");
    expect(JSON.stringify(priceFacts(parseListing(ORCHID)))).not.toContain("23,779");
  });

  it("the Fit's plain price with an unqualified package: at least $20,789, potentially $22,284; the package is never called optional", () => {
    const l = parseListing(FIT);
    expect(l.price).toBe(19_990);
    expect(l.addonsUnclear).toEqual([{ label: "protection package", amount: 1_495, status: "unclear" }]);
    const [f] = priceFacts(l);
    expect(f.value).toBe("At least $20,789");
    expect(f.label).toBe("asking with the $799 dealer fee ($19,990 before it); potentially $22,284 if the $1,495 protection package is mandatory and not in the price");
    expect(f.label).not.toMatch(/optional/);
    // Independent variants: a stated optional package stays out; a stated required-and-extra one is charged once.
    expect(parseListing("2019 Honda Fit\nSelling price $19,990\nDocumentation fee $799\nOptional protection package available for $1,495").addonsUnclear).toBeUndefined();
    expect(priceFacts(parseListing("2019 Honda Fit\nSelling price $19,990\nDocumentation fee $799\nRequired protection package $1,495 not included in price"))[0].value).toBe("$22,284 before tax and registration");
  });

  it("the buyer's price rule doesn't pass a car whose open charge could take it over the cap", () => {
    const s = firstScreen(FIT);
    expect(fitCheck({ ...DEFAULT_RULES, models: [], maxAsking: 21_000 }, s.fitCar).items.find((x) => x.id === "price")).toMatchObject({ status: "unknown" });
    expect(fitCheck({ ...DEFAULT_RULES, models: [], maxAsking: 20_000 }, s.fitCar).items.find((x) => x.id === "price")).toMatchObject({ status: "unmet" });
  });
});

describe("cash vs dealer-financing-only (prior regression; R10)", () => {
  const totals = (text: string) => priceFacts(parseListing(text)).map((f) => dollars(f.value));

  it("two labelled choices: cash $17,499, financing $15,499 before finance charges and only if eligible", () => {
    const l = parseListing(ACCORD);
    expect(l.price).toBe(16_900);
    expect(l.docFee).toBe(599);
    expect(l.priceOptions).toEqual({ cash: 16_900, financing: 14_900, condition: "only if you finance through the dealer and qualify" });
    const [cash, fin] = priceFacts(l);
    expect(cash).toEqual({ value: `$${(16_900 + 599).toLocaleString("en-US")}`, label: "cash price with the $599 dealer fee ($16,900 before it)" });
    expect(fin).toEqual({ value: `$${(14_900 + 599).toLocaleString("en-US")}`, label: "with dealer financing and the $599 fee, before finance charges, only if you finance through the dealer and qualify" });
    expect(notSure(l, "price")).toBeNull();
  });

  it("R10: each term changes only what it applies to, and the fee is never counted twice", () => {
    expect(totals(ACCORD)).toEqual([17_499, 15_499]);
    expect(totals(ACCORD.replace("Cash price $16,900", "Cash price $17,900"))).toEqual([18_499, 15_499]);
    expect(totals(ACCORD.replace("Finance price $14,900", "Finance price $14,400"))).toEqual([17_499, 14_999]);
    expect(totals(ACCORD.replace("doc fee $599", "doc fee $699"))).toEqual([17_599, 15_599]);
    // A fee already in the price isn't added on top.
    expect(totals(ACCORD.replace("Dealer doc fee $599 extra.", "Dealer doc fee $599 included in the price."))).toEqual([16_900, 14_900]);
    // A required down payment changes the car's figure by exactly the down payment; the fee stays one fee.
    expect(dollars(priceFacts(parseListing(ORCHID.replace(/\$2,995/g, "$3,995")))[0].value)).toBe(22_284 + 1_000);
    // A required extra changes the total by exactly its amount.
    expect(dollars(priceFacts(parseListing(ORCHID.replace(/\$1,495/g, "$995")))[0].value)).toBe(22_284 - 500);
    // A trade-in condition makes a price conditional instead of the cash price.
    expect(parseListing("2019 Toyota Camry LE, 60,000 miles, $15,900 with trade-in. Dealer.").price).toBeNull();
    expect(parseListing("2019 Toyota Camry LE, 60,000 miles, Price reflects $1,000 trade-in bonus. $15,900. Dealer.").price).toBeNull();
    // "No trade required" isn't a trade-in condition.
    expect(parseListing(ACCORD).price).toBe(16_900);
  });

  it("a monthly payment never replaces the purchase price", () => {
    const l = parseListing("2019 Toyota Camry LE, 60,000 miles. Dealer. Only $289/mo with approved credit.");
    expect(l.price).toBeNull();
    expect(priceFacts(l)).toEqual([]);
    expect(parseListing(CIVIC).priceTerms?.advertised).toBe(16_995);
  });

  it("an unlabelled pair of prices is still not sure (control)", () => {
    expect(parseListing("2016 Nissan Altima 2.5 SV\nPrice $11,995\nOur Price $10,995\nMiles: 98,100").price).toBeNull();
  });
});

describe("price wording variants of the same family", () => {
  it("down-payment wording variants all make the price conditional", () => {
    for (const line of ["Price $15,900 is the balance after $2,000 down.", "Advertised price of $15,900 requires $2,000 down payment.", "$15,900 after a $2,000 down payment."]) {
      const l = parseListing(`2019 Toyota Camry LE, 60,000 miles. Dealer. ${line}`);
      expect(l.price, line).toBeNull();
      expect(notSure(l, "price"), line).toMatch(/\$2,000 down/);
    }
    // "No down payment required" is no condition.
    expect(parseListing("2019 Toyota Camry LE, 60,000 miles, $15,900. Dealer. No down payment required.").price).toBe(15_900);
  });

  it("'+ $699 doc' is a fee; 'doc fee included' isn't added; 'not included' still is", () => {
    expect(parseListing("2019 Toyota Camry LE, 60,000 miles, $15,900 + $699 doc. Dealer.").docFee).toBe(699);
    expect(parseListing("2019 Toyota Camry LE, 60,000 miles, $15,900. Dealer. Doc fee $599 included in price.").docFee).toBeNull();
    expect(parseListing("2019 Toyota Camry LE, 60,000 miles, $15,900. Dealer. Doc fee $599 not included.").docFee).toBe(599);
  });

  it("'plus tax, title and fees' leaves the dealer fee unknown, never $0", () => {
    for (const line of ["$15,900 plus tax, title and fees.", "$15,900 plus dealer fees.", "$15,900. Fees extra."]) {
      const l = parseListing(`2019 Toyota Camry LE, 60,000 miles, ${line} Dealer.`);
      expect(l.feeUnstated, line).toBe(true);
      expect(priceFacts(l)[0].label, line).toContain("plus dealer fees the ad doesn't state");
    }
    expect(parseListing("2019 Toyota Camry LE, 60,000 miles, $15,900 plus tax and registration. Dealer.").feeUnstated).toBeUndefined();
    expect(parseListing("2019 Toyota Camry LE, 60,000 miles, $14,800, all fees included. Dealer.").feeUnstated).toBeUndefined();
  });

  it("a price range isn't one price", () => {
    const l = parseListing("2019 Toyota Camry LE, 60,000 miles. Private seller. Asking $14,500-$15,000.");
    expect(l.price).toBeNull();
    expect(notSure(l, "price")).toContain("a range, $14,500 to $15,000");
    expect(parseListing("2019 Toyota Camry LE, 60,000 miles. Private seller. Asking $14,500 to $15,000 obo.").price).toBeNull();
    // Not a range: a payment range or a market range next to the price.
    expect(parseListing("2019 Toyota Camry LE, 60,000 miles. Dealer. $14,500. Payments $250-$300/mo.").price).toBe(14_500);
  });

  it("an odometer given only in km is converted to miles (and said)", () => {
    const l = parseListing("2019 Toyota Camry LE, 96,560 km. $15,900. Private seller.");
    expect(l.miles).toBe(Math.round(96_560 / 1.609344));
    expect(l.odometerKm).toBe(96_560);
    // Miles given as well: the miles reading is used and no km note.
    expect(parseListing("Odometer: 84,000 km (52,195 miles). $15,900. 2019 Toyota Camry LE.").miles).toBe(52_195);
  });
});

describe("R08 / R09: comparing two quotes before tax", () => {
  const quote = (id: string, title: string, text: string): CompareCar => ({ ...pastedCar(text, id), title, hasVin: true });
  const A = (fee: string) => quote("a", "Car A", `2019 Toyota Camry LE, 61,000 miles, $14,200 plus ${fee}. Dealer.`);
  const B = quote("b", "Car B", "2019 Toyota Camry LE, 59,000 miles, $14,800, all fees included. Dealer.");

  it("A by $1, a tie, B by $1, B by $295; the same in either order", () => {
    const cases: [string, string][] = [
      ["$599 doc fee", "The Car A is $1 less than the Car B, before tax and registration."],
      ["$600 doc fee", "Same figure, before tax and registration: $14,800 each."],
      ["$601 doc fee", "The Car B is $1 less than the Car A, before tax and registration."],
      ["$895 doc fee", "The Car B is $295 less than the Car A, before tax and registration."],
    ];
    for (const [fee, words] of cases) {
      const fwd = compareFinalists([A(fee), B]);
      const rev = compareFinalists([B, A(fee)]);
      expect(fwd.priceGap, fee).toBe(words);
      expect(rev.priceGap, fee).toBe(words);
      expect(rev.order.map((c) => c.id), fee).toEqual(fwd.order.map((c) => c.id));
    }
    // Independent arithmetic: 14,200 + 895 - 14,800.
    expect(14_200 + 895 - 14_800).toBe(295);
  });

  it("an unknown fee gives no certain winner and no 'lowest' mark", () => {
    for (const r of [compareFinalists([A("dealer fees"), B]), compareFinalists([B, A("dealer fees")])]) {
      expect(r.priceGap).toMatch(/^No certain price winner yet: Car A: its dealer fees/);
      expect(r.lowest).toEqual({});
      // The headline, the price row and the copied text never call the open figure cheaper, and nobody leads on price.
      expect(r.dimensions.cheapest).toBeNull();
      expect(r.headline).toContain("No certain price winner yet");
      expect(r.headline).not.toMatch(/cheaper|lower .*figure/);
      expect(r.lead).toBeNull();
    }
    // Control: with the fee known, the price fact is stated.
    expect(compareFinalists([A("$895 doc fee"), B]).dimensions.cheapest?.text).toMatch(/\$295 cheaper/);
  });

  it("a payment redirected to a third party is a payment-pressure issue that blocks a win", () => {
    const pay = { ...B, id: "p", snap: { ...B.snap, concerns: [{ title: "Payment redirected away from the seller", severity: "stop" as const, code: "pay-third-party" }] } };
    const r = compareFinalists([pay, A("$599 doc fee")]);
    const st = r.dimensions.ready.find((x) => x.id === "p")!;
    expect(st.issues.map((i) => i.code)).toEqual(["payment-pressure"]);
    expect(st.blocked).toBe(true);
    expect(r.lead?.id).not.toBe("p");
    // An old save that kept only the words groups the same way.
    const words = { ...pay, snap: { ...pay.snap, concerns: [{ title: "Payment redirected away from the seller", severity: "stop" as const }] } };
    expect(compareFinalists([words, A("$599 doc fee")]).dimensions.ready.find((x) => x.id === "p")!.issues[0].code).toBe("payment-pressure");
  });

  it("R09: a $15,000 cap: A at $15,095 misses by $95; B's rebuilt history is its own concern and survives losing its source", () => {
    const a = firstScreen("2019 Toyota Camry LE, 61,000 miles, $14,200 plus $895 doc fee. Dealer.");
    const rules = { ...DEFAULT_RULES, models: [], maxAsking: 15_000 };
    const pa = fitCheck(rules, a.fitCar).items.find((x) => x.id === "price")!;
    expect(pa.status).toBe("unmet");
    expect(pa.detail).toContain(`$${(14_200 + 895 - 15_000).toLocaleString("en-US")} over`);
    const bText = "2019 Toyota Camry LE, 59,000 miles, $14,800, all fees included. Dealer. Rebuilt title.";
    const b = firstScreen(bText);
    const fb = fitCheck(rules, b.fitCar);
    expect(fb.items.find((x) => x.id === "price")!.status).toBe("met");
    expect(fb.items.find((x) => x.id === "title")!.status).toBe("unmet");
    expect(fb.overall).toBe("unmet");
    // Saved with its concern, then the ad text is gone (source lost): the saved concern stays.
    const saved = savedCarOf("b", "2019 Toyota Camry LE", bText, ["Rebuilt title"]);
    const lost = { ...saved, text: "" };
    expect(savedCar(lost).snap.concerns.map((x) => x.title)).toContain("Rebuilt title");
  });
});

function savedCarOf(id: string, title: string, text: string, warnings: string[], price: number | null = null): SavedCar {
  return { id, savedAt: "2026-12-20T08:00:00.000Z", title, text, vin: null, price, miles: null, level: "verify", verdict: "Verify before visiting", areas: [], unknown: 3, warnings, note: "" };
}

describe("R16: saved Civic LX $9,500 vs Camry LE $9,900 (prior regression)", () => {
  // Valid-looking test VINs aren't needed: both are saved with a VIN-less ad; `hasVin` is set as a saved car with a VIN would be.
  const CIVIC_AD = "2017 Honda Civic LX\n$9,500\n88,000 miles\nPrivate seller. VIN 2HGFC2F59HH000001.";
  const CAMRY_AD = "2021 Toyota Camry LE\n$9,900\n91,000 miles\nPrivate seller. VIN 4T1C11AK1MU000001.";
  const civicWarnings = ["Accident reported", "History report: minor damage", "In their reply: an accident the ad didn't mention", "History report: rental, fleet or commercial use"];
  const camryWarnings = ["Title isn't in the seller's name", "Loan on the title (lien)", "Pressure to buy fast"];
  const snapOf = (text: string, warnings: string[]) => ({
    ...pastedCar(text, "x").snap,
    miles: { value: parseListing(text).miles, disputed: null, unsure: null },
    concerns: warnings.map((title) => ({ title, severity: "verify" as const })),
  });
  const civic: SavedCar = { ...savedCarOf("vin-civic", "2017 Honda Civic LX", CIVIC_AD, civicWarnings, 9_500), vin: "2HGFC2F59HH000001", compare: snapOf(CIVIC_AD, civicWarnings) };
  const camry: SavedCar = { ...savedCarOf("vin-camry", "2021 Toyota Camry LE", CAMRY_AD, camryWarnings, 9_900), vin: "4T1C11AK1MU000001", compare: snapOf(CAMRY_AD, camryWarnings) };

  const view = (cars: SavedCar[]) => {
    const r = compareFinalists(cars.map(savedCar));
    return { lead: r.lead, noLead: r.noLead, priceGap: r.priceGap, unresolved: Object.fromEntries(r.unresolved.map((u) => [u.title, u.topics])) };
  };

  it("no overall winner from counting flags; the $400 ask difference and the unresolved checks are shown", () => {
    const v = view([civic, camry]);
    expect(v.lead).toBeNull();
    // Integrated with W4's one-issue-per-fact comparison (VV-R1): its wording for "no winner".
    expect(v.noLead).toBe("Neither car is ready to choose.");
    expect(v.priceGap).toBe(`The 2017 Honda Civic LX is $${(9_900 - 9_500).toLocaleString("en-US")} less than the 2021 Toyota Camry LE, before tax and registration.`);
    // Three phrasings of one accident are one topic; unlike risks stay named, not counted.
    expect(v.unresolved["2017 Honda Civic LX"]).toEqual(["damage history", "past use (rental, fleet)"]);
    expect(v.unresolved["2021 Toyota Camry LE"]).toEqual(["title and ownership", "loan on the car", "pressure to rush"]);
  });

  it("stable after reverse order, a legacy save (no snapshot), export and reimport", () => {
    const base = view([civic, camry]);
    expect(view([camry, civic])).toEqual(base);
    // Export, then import into an empty list and into one that already has the cars (merge keeps one copy each).
    const file = JSON.stringify({ version: 1, cars: [civic, camry] });
    const back = importFile(file)!;
    expect(view(back.cars)).toEqual(base);
    expect(view(merge(back, importFile(file)!).cars)).toEqual(base);
    expect(merge(back, importFile(file)!).cars).toHaveLength(2);
    // Legacy saves: read again from the ad text and the saved warnings. Still no winner by count, same gap.
    const legacy = view([{ ...civic, compare: undefined }, { ...camry, compare: undefined }]);
    expect(legacy.lead).toBeNull();
    expect(legacy.priceGap).toBe(base.priceGap);
    expect(view([{ ...camry, compare: undefined }, { ...civic, compare: undefined }])).toEqual(legacy);
  });

  it("a serious warning on one car is still a real reason to lead (control)", () => {
    const stop = { ...camry, compare: { ...camry.compare!, concerns: [{ title: "Deposit before viewing", severity: "stop" as const }] } };
    const r = compareFinalists([savedCar(stop), savedCar(civic)]);
    expect(r.lead?.id).toBe("vin-civic");
    expect(r.lead?.why).toMatch(/the Camry has a serious warning/);
  });
});

describe("the Fit's paperwork in Deal Check (prior regression)", () => {
  const deal = (text: string) => {
    const sheet = parseDealSheet(text);
    const check = checkDealSheet({ sheet, ad: null, state: null, modelYear: 2019, now: new Date("2026-12-24T12:00:00Z") });
    const plan = negotiationPlan({ sheet, check, ad: null, state: null, modelYear: 2019, car: "2019 Honda Fit" });
    return { check, plan, row: (label: string) => check.rows.find((r) => r.line.label.includes(label))! };
  };

  it("an unqualified $1,495 package is a question (is it required? in the price?), never stated as optional", () => {
    const d = deal(FIT);
    const r = d.row("Protection package");
    expect(r.unclear).toBe(true);
    expect(r.note).not.toMatch(/^Optional/);
    expect(r.note).toContain("The paper doesn't say whether it's required: ask whether the $1,495 protection package is required to buy the car and whether it's already in the selling price");
    // The advice (say no if it's optional) is kept apart from the fact, and the message asks the question first.
    expect(r.note).toMatch(/Most dealer add-ons are optional: if it is, say no/);
    expect(d.plan.message).toContain("Please confirm in writing whether the Protection package ($1,495) is required to buy the car, and whether it's already in the selling price.");
    expect(d.plan.message.indexOf("Please confirm in writing")).toBeLessThan(d.plan.message.indexOf("Please remove"));
  });

  it("controls: a package the paper calls optional is optional; one it calls mandatory is counted in the price, not 'refuse'", () => {
    const opt = deal(FIT.replace("Protection package", "Optional protection package")).row("protection package");
    expect(opt.note).toMatch(/^Optional add-on/);
    expect(opt.unclear).toBeUndefined();
    const req = deal(FIT.replace("Protection package", "Mandatory protection package"));
    const row = req.row("protection package");
    expect(row.verdict).toBe("check");
    expect(row.note).toMatch(/The paper calls this add-on .*required/);
    expect(req.check.hidden.find((h) => h.amount === 1_495)?.group).toBe("price");
    expect(req.plan.message).not.toContain("Please confirm in writing whether");
  });
});

describe("R11 (main checker): a card price and a detail price for the same VIN", () => {
  const PAGE = "2019 Toyota Camry SE\nPrice $12,298\n61,000 miles\nVIN 4T1B11HK5KU000002\nDealer\n\nRecommended for you\n2018 Honda Accord LX\n$8,999\n70,000 miles";
  const live = (price: number): LiveListing => ({
    source: "Auto.dev", vin: "4T1B11HK5KU000002", year: 2019, make: "Toyota", model: "Camry", trim: "SE", price, miles: 61_000, sellerType: "dealer", sellerName: "Example Lot",
    city: "Newark", state: "NJ", zip: "07102", url: null, carfaxUrl: null, exteriorColor: null, accidentCount: null, ownerCount: null, usage: "unknown", certified: null, cleanTitle: null, daysOnMarket: null, removedAt: null,
  } as LiveListing);
  const run = (card: number) => {
    const a = offline(PAGE);
    const done = { live: live(card), history: null, sources: null, car: null };
    const guide = { name: "KBB", value: 13_500, kind: "retail" as const };
    const v = verdictAndValue({ a, m: a, done, history: null, checklist: {}, phoneMatches: [], answers: EMPTY_REPORT, proofHits: [], milesUsed: 61_000, trimUsed: "SE", vinOnly: false, deal: null, guide, zip: null });
    const answer = answerFor({ selling: false, m: a, valuation: v.valuation, cohort: null, priced: false, guide, hits: v.result.hits });
    const decision = decisionFrom({ a, m: a, hits: v.result.hits, web: null, answers: EMPTY_REPORT, checklist: {}, priced: false, valuation: v.valuation, dealChecked: null });
    return { a, ids: v.result.hits.map((h) => h.id), answer, price: decision.areas.find((x) => x.area === "price")! };
  };

  it("the page's own price is the detail price; the recommended car's $8,999 is ignored", () => {
    const l = parseListing(PAGE);
    expect(l.price).toBe(12_298);
    expect(parseListing("2019 Toyota Camry SE\n$10,298\n61,000 mi\n\n" + PAGE).unsure).toEqual([{ field: "price", values: [12_298, 10_298] }]);
  });

  it("the same VIN at $10,298 elsewhere shows the conflict and pauses the deal label and offer", () => {
    const r = run(10_298);
    expect(r.ids).toContain("live-price-differs");
    expect(r.answer?.label).toBeNull();
    expect(r.answer?.labelText).toBe("Price not settled (same VIN at another price)");
    expect(r.answer?.open).toBeNull();
    expect(r.answer?.walkAway).toBeNull();
    expect(r.price.line).toMatch(/^Price not settled/);
    expect(r.price.status).toBe("verify");
  });

  it("control: a close price for the same VIN keeps the label", () => {
    const r = run(12_000);
    expect(r.ids).not.toContain("live-price-differs");
    expect(r.answer?.label).not.toBeNull();
    expect(r.price.line).not.toMatch(/^Price not settled/);
  });
});

describe("before driving there: the message asks the money facts first (buyer improvement 2)", () => {
  const firstQuestion = (text: string) => firstScreen(text).message.split("\n").find((x) => /^1\. /.test(x)) ?? "";

  it("the exact question for an unqualified package, a financing-only price, a balance after a down payment, two prices, a range", () => {
    expect(firstQuestion(FIT)).toBe("1. Is the $1,495 protection package required, and is it already included in your written price?");
    expect(firstQuestion(CIVIC)).toBe("1. Is the $1,495 protection package required, and is it already included in your written price?");
    expect(firstScreen(CIVIC).message).toContain("2. The ad's $16,995 is what's left after a required $2,995 down. What's the full cash price, out the door, in writing? By the ad's own numbers it's at least $20,789 before tax and registration.");
    expect(firstQuestion(ACCORD)).toBe("1. The ad shows $16,900 cash and $14,900 only with your financing. For the $14,900, what are the APR, the term and the total finance charge, and can I pay the loan off early without a fee?");
    expect(firstQuestion("2019 Toyota Camry SE\n$10,298\n61,000 mi\n\n2019 Toyota Camry SE\nPrice $12,298\n61,000 miles\nVIN 4T1B11HK5KU000002\nDealer\n\nRecommended for you\n2018 Honda Accord LX\n$8,999\n70,000 miles")).toBe("1. The ad shows $12,298 and $10,298. Which is the price for this car, in writing?");
    expect(firstQuestion("2019 Toyota Camry LE, 60,000 miles. Private seller. Asking $14,500-$15,000.")).toBe("1. The ad doesn't give one clear price. What's the price for this car, in writing?");
    expect(firstScreen("2019 Toyota Camry LE, 60,000 miles, $15,900 plus tax, title and fees. Dealer.").message).toContain("out-the-door price with every fee listed in dollars");
    // Control: a plain price asks no money question first.
    expect(firstQuestion("2019 Toyota Camry LE, 60,000 miles, $15,900. Private seller.")).not.toMatch(/price|required/);
  });

  it("a suspect payment replaces the questions with the safe way to see the car first; a refusal doesn't", () => {
    const demand = firstScreen("2019 Honda Accord LX, 92,102 miles, $14,850. Private seller. Clean title in my name. Wire transfers only. Send the money before visiting.").message;
    expect(demand).toMatch(/^Don't send any money first/);
    expect(demand).not.toMatch(/^\d+\. /m);
    const refuse = firstScreen("2019 Honda Accord LX, 92,101 miles, $14,850. Private seller. Clean title in my name. No wire transfers. Bring a mechanic.").message;
    expect(refuse).toMatch(/^Hi, I'm interested/);
    expect(refuse).not.toMatch(/send any money|asked for money|want money/i);
  });

  it("the next step for two prices says so, not 'isn't the cash price'", () => {
    const two = firstScreen("2019 Toyota Camry SE\n$10,298\n61,000 mi\n\n2019 Toyota Camry SE\nPrice $12,298\n61,000 miles\nVIN 4T1B11HK5KU000002\nDealer\n\nRecommended for you\n2018 Honda Accord LX\n$8,999\n70,000 miles");
    expect(two.next.why).toBe("The ad doesn't give one clear price for this car.");
    expect(firstScreen(CIVIC).next.why).toBe("The advertised price isn't the cash price.");
  });
});

describe("a line ending in 'price' followed by the mileage line (found during the corpus additions)", () => {
  it("the odometer isn't read as a second price", () => {
    for (const [mid, km] of [["Doc fee $599 included in price", false], ["Taxes not included in price", false], ["Tax, title extra to price", false], ["Fees included in price", true]] as const) {
      const odo = km ? "100,600 km" : "62,410 miles";
      const l = parseListing(`Used 2018 Toyota Camry LE\nPrice $15,900\n${mid}\n${odo}\nDealer`);
      expect(l.price, mid).toBe(15_900);
      expect(l.unsure, mid).toBeUndefined();
      expect(l.miles, mid).toBe(km ? 62_510 : 62_410);
    }
    // Controls: a labelled price without a dollar sign still counts; "price 9500" with nothing after it too.
    expect(parseListing("2015 Honda Civic LX, price: 9500, 120,000 miles, private seller").price).toBe(9_500);
    expect(parseListing("2015 Honda Civic LX 120,000 miles. Asking 9,800 firm").price).toBe(9_800);
  });
});

describe("OCR: a zero read as the letter O in a labelled mileage ('Miles: 98,1OO')", () => {
  it("reads 98,100, not 98 miles", () => {
    expect(parseListing("2016 Nissan Altima\nCash Price $11,995\nFinance Price $1O,995\nMiles: 98,1OO").miles).toBe(98_100);
    // Independent variants: other labels, l/I for 1, two groups.
    expect(parseListing("2018 Toyota Camry LE\n$15,900\nMileage: 6O,4l2\nPrivate seller").miles).toBe(60_412);
    expect(parseListing("2015 Honda Accord EX\n$9,800\nOdometer: 1,2OO,OOO").miles).not.toBe(1);
    expect(parseListing("2015 Honda Accord EX\n$9,800\nOdometer 112,OOO\nDealer").miles).toBe(112_000);
    // Controls: real words after a mileage label stay words, and a clean reading is unchanged.
    expect(parseListing("2018 Toyota Camry LE\n$15,900\nMiles: 61,240\nPrivate seller").miles).toBe(61_240);
    expect(parseListing("2018 Toyota Camry LE\n$15,900\nMiles: low, ask me\n61,240 mi").miles).toBe(61_240);
  });
});
