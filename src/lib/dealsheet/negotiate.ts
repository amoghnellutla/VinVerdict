/**
 * The negotiation plan from a checked deal sheet, assuming the buyer says no to every add-on: the out-the-door
 * price to aim for (the car at the advertised price, the dealer's fee the ad showed, government fees and tax,
 * nothing else), the order to negotiate in, a message to send, and answers to the usual pressure lines.
 * Only numbers from the paper, the ad and the state's tax rule; tax is recomputed only when the paper's tax
 * matched the state's rate, otherwise it's left as "plus tax".
 */

import { vehicleTax } from "@/lib/costs/stateTax";
import { STATES, type StateCode } from "@/lib/geo/zip";
import { REF, type SourceRef } from "@/lib/sources";
import type { AdFacts, DealCheck } from "./check";
import { CHARGE_KINDS, type DealSheet } from "./parse";

export type Plan = {
  /** The out-the-door price to ask for, or null without a price line. */
  target: number | null;
  /** How the target is made up, line by line. */
  parts: { label: string; amount: number | null; note?: string }[];
  /** Tax isn't in the target (not on the paper, or not checked against the state's rate): "plus tax". */
  plusTax: boolean;
  /** The target includes a tax VinVerdict worked out from the state's rule (the paper's own tax matched it). */
  taxKnown: boolean;
  /** What the target is: an out-the-door price only when nothing in it is unknown. */
  label: string;
  /** What the target leaves out, in words ("Sales tax: not on this paper."). */
  unknowns: string[];
  /**
   * The paper's own figures, kept apart from the target (whole-cent sums): the total it prints, what its lines add up
   * to (every charge less discounts and rebates; never less the down payment or trade-in), its tax, the charges to
   * refuse, and the lines without those charges and before tax.
   */
  paper: { printed: number | null; calculated: number; tax: number | null; refused: number; withoutRefusedBeforeTax: number };
  steps: string[];
  message: string;
  scripts: { they: string; you: string; source?: SourceRef }[];
};

const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const cents = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const r2 = (n: number) => Math.round(n * 100) / 100;

export const SCRIPTS: Plan["scripts"] = [
  { they: "The add-ons are already on the car.", you: "That's fine, I'm not paying for them. Please take the charge off the buyer's order.", source: REF.ftcAddOns },
  { they: "The bank requires the warranty (or GAP) to approve the loan.", you: "Please show me where the contract says it's required. If it doesn't say so, I'm declining it.", source: REF.cfpbAddOns },
  { they: "This is the best rate we can get you.", you: "I'm pre-approved elsewhere. Can you beat that rate? The rate is negotiable like the price.", source: REF.ftcFinancing },
  { they: "What monthly payment are you looking for?", you: "I'm only discussing the out-the-door price. We can talk about financing after that's agreed." },
  { they: "This price is only good today.", you: "Then please put it in writing, itemized, and I'll decide. A real price will still be real tomorrow." },
  { they: "Everyone pays the doc fee / it's state-required.", you: "Then please lower the car's price by that amount so my out-the-door total stays the same." },
  { they: "Sign here and we'll sort the paperwork later.", you: "I'll sign once the buyer's order matches what we agreed, line by line." },
];

export function negotiationPlan(input: { sheet: DealSheet; check: DealCheck; ad: AdFacts | null; state: StateCode | null; modelYear: number | null; car?: string | null; myAprPct?: number | null; now?: Date }): Plan {
  const { sheet, check, ad } = input;
  const live = sheet.lines.filter((l) => !l.declined && !l.fromAi);
  const sum = (kinds: string[]) => r2(live.filter((l) => kinds.includes(l.kind)).reduce((s, l) => s + l.amount, 0));
  const isNew = check.condition === "new";
  // A new car's price is compared and agreed with its destination charge, as on the window sticker.
  const destination = isNew ? r2(live.filter((l) => l.kind === "dealerFee" && l.name === "Destination charge").reduce((s, l) => s + l.amount, 0)) : 0;
  // Discounts are already in the selling price when an MSRP line minus them gives it.
  const refs = live.filter((l) => l.kind === "reference").map((l) => l.amount);
  const listedCredits = sum(["discount", "rebate"]);
  const credits = refs.some((r) => Math.abs(r - listedCredits - sum(["price"])) <= 1) ? 0 : listedCredits;
  // A doc fee inside the price is counted once, as the doc fee.
  const adFeeShown = ad && ad.sellerType === "dealer" ? ad.docFee : null;
  const insideLine = r2(live.filter((l) => l.kind === "docFee" && l.inPrice).reduce((s, l) => s + l.amount, 0));
  // "Selling Price incl. Doc Fee" with no amount: the ad's fee is what's inside.
  const inside = insideLine || (live.some((l) => l.kind === "price" && l.feeInPrice) && adFeeShown != null ? adFeeShown : 0);
  const paperPrice = sum(["price"]) ? r2(sum(["price"]) - credits - inside + destination) : null;
  // The ad's price plus a down payment it requires is what the car sells for (see checkDealSheet).
  const adPrice = ad?.price != null ? ad.price + (ad.down != null && ad.down > 0 ? ad.down : 0) : null;
  const carPrice = paperPrice == null ? adPrice : adPrice == null ? paperPrice : Math.min(paperPrice, adPrice);
  const adFee = ad && ad.sellerType === "dealer" ? ad.docFee : null;
  const paperDoc = sum(["docFee"]);
  const docFee = adFee != null ? Math.min(adFee, paperDoc || adFee) : paperDoc;
  const gov = sum(["stateFee"]);
  // Fees that may be the state's (smog, e-filing, a fee it can't place) stay in the target until the dealer says
  // what they are: leaving out a real state fee would set a walk-away number no dealer can meet.
  const askFees = live.filter((l) => l.kind === "dealerFee" && (l.name === "Smog or emissions" || l.name === "Electronic filing fee" || l.name === "Other fee" || l.name === "Loan fee"));
  const asked = r2(askFees.reduce((s, l) => s + l.amount, 0));

  // Tax: recomputed only when the paper's tax matched the state's rule (the tax row says "right").
  const taxRow = check.rows.find((r) => r.line.kind === "tax" && !r.line.declined);
  let tax: number | null = null;
  if (taxRow && taxRow.verdict === "right" && input.state && carPrice != null) {
    // The same way the paper worked it out: with or without the doc fee, before a maker's rebate, less the trade-in.
    const rule = check.taxRule ?? { withDoc: !/on the price\.$/.test(taxRow.note), withExtras: false, lessTrade: false, keepRebate: false };
    const rebate = r2(live.filter((l) => l.kind === "rebate").reduce((s, l) => s + l.amount, 0));
    // A fee inside the price was taxed with it.
    const taxable = r2(carPrice + (rule.withDoc || inside > 0 ? docFee : 0) + (rule.keepRebate && credits ? rebate : 0) - (rule.lessTrade ? sum(["tradeIn"]) : 0));
    const t = vehicleTax(input.state, { taxable: Math.max(0, taxable), price: carPrice, seller: "dealer", modelYear: input.modelYear, localPct: 0, now: input.now ?? new Date() });
    tax = r2(t.lines.reduce((s, l) => s + l.amount, 0));
  }
  // A lease has no out-the-door price to pay: what's negotiated is the selling price (the capitalized cost).
  const target = carPrice == null || sheet.lease ? null : r2(carPrice + docFee + gov + asked + (tax ?? 0));
  const plusTax = tax == null && target != null;
  const stateName = input.state ? STATES[input.state] : null;
  // The paper's tax is never carried over to a different price: it's unknown until the dealer works it out again.
  const unknowns = target == null ? [] : [
    ...(tax != null ? [] : !taxRow ? ["Sales tax: not on this paper."]
      : !input.state ? [`Sales tax: the paper's ${cents(taxRow.line.amount)} can't be checked without where you'll register the car. Choose the state above.`]
      : [`Sales tax: the paper's ${cents(taxRow.line.amount)} didn't match ${stateName}'s rate on its lines, so it isn't reused on the lower price. Ask them to work it out again.`]),
    ...(gov ? [] : ["Title and registration: not on this paper."]),
  ];
  const label = tax == null ? "Target before tax, with every add-on refused"
    : unknowns.length ? "Target before title and registration, with every add-on refused"
      : "Out-the-door price to ask for, with every add-on refused";
  const otd = target == null ? "" : tax == null ? `${usd(target)} before tax` : unknowns.length ? `${usd(target)} before title and registration` : `${usd(target)} out the door`;

  // The paper's own figures, in whole cents (a sum of dollars and cents in floating point drifts).
  const c = (n: number) => Math.round(n * 100);
  const liveC = (kinds: readonly string[]) => live.filter((l) => kinds.includes(l.kind) && !l.inPrice).reduce((s, l) => s + c(l.amount), 0);
  const calculated = liveC(CHARGE_KINDS) - liveC(["discount", "rebate"]);
  const paperTax = live.some((l) => l.kind === "tax") ? liveC(["tax"]) : null;
  const refused = check.rows.filter((r) => r.verdict === "remove" && !r.line.declined && !r.line.fromAi).reduce((s, r) => s + c(r.line.amount), 0);
  const printed = live.find((l) => l.kind === "total")?.amount ?? null;
  const paper = { printed, calculated: calculated / 100, tax: paperTax != null ? paperTax / 100 : null, refused: refused / 100, withoutRefusedBeforeTax: (calculated - (paperTax ?? 0) - refused) / 100 };

  const parts: Plan["parts"] = [
    { label: "The car", amount: carPrice, note: isNew && destination ? `with the ${usd(destination)} destination charge${adPrice != null && paperPrice != null && paperPrice > adPrice ? ", at the sticker or advertised price" : ""}` : adPrice != null && paperPrice != null && paperPrice > adPrice ? "the advertised price" : undefined },
    ...(docFee ? [{ label: "Doc fee", amount: docFee, note: adFee != null ? "as the ad showed" : "ask for it to be lowered" }] : []),
    ...(gov ? [{ label: "Government fees", amount: gov, note: "title, registration, plates" }] : []),
    ...(asked ? [{ label: "Fees to ask about", amount: asked, note: "keep them only if they're the state's" }] : []),
    ...(tax != null ? [{ label: "Tax", amount: tax, note: "on the lower price" }] : plusTax ? [{ label: "Tax", amount: null, note: "not in the figure: ask them to work it out on the lower price" }] : []),
  ];

  const removes = check.rows.filter((r) => r.verdict === "remove").map((r) => `${r.line.name ?? r.line.label} (${usd(r.line.amount)})`);
  const priceOver = adPrice != null && paperPrice != null && paperPrice > adPrice + 1;
  const L = check.loan;
  const options = check.paymentOptions;
  const spread = options.length >= 2 ? Math.max(...options.map((o) => o.total)) - Math.min(...options.map((o) => o.total)) : 0;
  const steps = sheet.lease ? [
    `Negotiate the selling price (the capitalized cost) first, like a purchase${adPrice != null ? `: the ad's ${usd(adPrice)}` : ""}.`,
    "Say no to every add-on and optional product.",
    "Ask for the money factor and the residual in writing. The money factor times 2,400 is roughly the interest rate: ask whether it's the leasing company's base rate or marked up.",
    "Ask for the leasing company's own acquisition fee, and what's due at signing line by line.",
    "Before you sign, check the final paper again here.",
  ] : [
    "Agree the out-the-door price first, in writing. Not the monthly payment.",
    isNew
      ? "Compare the paper with the window sticker: the price, and the destination charge exactly (it's printed there by law). Ask which maker rebates and incentives you qualify for."
      : "Before you sign, read the Buyers Guide on the car's window: it says whether the car is sold As Is or with a warranty, and it overrides the sales contract (FTC).",
    ...(options.length >= 2 ? [`This worksheet shows monthly payments, not a price. The longest option costs ${usd(spread)} more in total than the shortest: ask for the out-the-door price and the interest rate in writing.`] : []),
    ...(check.negativeEquity > 0 ? [`${usd(check.negativeEquity)} of your old loan is carried into this deal. Consider paying it down first, or selling the trade-in yourself for more.`] : []),
    "Say no to every add-on and every optional product. You can buy a warranty or GAP later, elsewhere, if you want one.",
    ...(check.loan?.without && check.loan.without.drop > 0
      ? [`If they say "it's only a few dollars a month": without them the payment is ${cents(check.loan.without.payment)}, ${cents(check.loan.without.drop)} less, and they cost ${usd(check.loan.without.withInterest)} with interest over the loan.`]
      : []),
    ...(sheet.lines.some((l) => l.kind === "tradeIn" && !l.declined) ? ["Then the trade-in, as a separate number. Bring a written offer from CarMax, Carvana or another dealer."] : []),
    "Then the financing: bring a bank or credit union pre-approval and ask the dealer to beat it.",
    "Before you sign, check the final paper again here: every line should match what you agreed.",
    target != null ? `Walk away if they won't come to ${otd}${unknowns.length ? ` (${unknowns.map((u) => u.split(":")[0].toLowerCase()).join(" and ")} still to add)` : ""}. Other cars like this one exist.` : "Walk away if they won't put an itemized out-the-door price in writing.",
  ];

  const car = input.car ? `the ${input.car}` : "the car";
  const lines: string[] = [];
  if (target != null) {
    const made = parts.filter((p) => p.amount != null).map((p) => `${usd(p.amount!)} ${p.label === "The car" ? "for the car" : p.label === "Doc fee" ? "doc fee" : p.label === "Government fees" ? "in government fees" : p.label === "Fees to ask about" ? "in other fees" : "tax"}`);
    const extra = tax == null ? `, plus tax worked out on that price${gov ? "" : ", and title and registration"}` : gov ? "" : ", plus title and registration";
    lines.push(`Hi, I'm ready to buy ${car} at ${otd}${extra}: ${made.join(", ")}.`);
  } else {
    lines.push(sheet.lease && carPrice != null
      ? `Hi, I'd like to lease ${car} at a selling price of ${usd(carPrice)}.`
      : `Hi, I'm interested in ${car}. Please send me an itemized out-the-door price.`);
  }
  if (priceOver) lines.push(`Your buyer's order shows ${usd(paperPrice!)} for the car; it was advertised at ${usd(adPrice!)}. Please honor the advertised price.`);
  // An add-on the paper doesn't call required or optional: the fact is asked for first, in writing.
  const unclear = check.rows.filter((r) => r.unclear && !r.line.declined && !r.line.fromAi).map((r) => `the ${r.line.label} (${usd(r.line.amount)})`);
  if (unclear.length) lines.push(`Please confirm in writing whether ${unclear.length === 1 ? unclear[0] : `${unclear.slice(0, -1).join(", ")} and ${unclear[unclear.length - 1]}`} ${unclear.length === 1 ? "is" : "are"} required to buy the car, and whether ${unclear.length === 1 ? "it's" : "they're"} already in the selling price.`);
  if (removes.length) lines.push(`Please remove ${removes.length === 1 ? removes[0] : `${removes.slice(0, -1).join(", ")} and ${removes[removes.length - 1]}`}. I'm not buying any add-ons.`);
  if (askFees.length) lines.push(`Please tell me what ${askFees.length === 1 ? `the ${askFees[0].label} is` : `these are: ${askFees.map((l) => l.label).join(", ")}`} for, and whether ${askFees.length === 1 ? "it's" : "they're"} set by the state.`);
  if (L && L.verdict !== "right" && L.diff > 0) lines.push(`Your payment of ${cents(L.stated)} doesn't match ${cents(L.principal)} at ${L.aprPct}% for ${L.months} months (${cents(L.expected)}). Please list everything included in it.`);
  if (L && input.myAprPct != null && input.myAprPct < L.aprPct) lines.push(`I'm pre-approved at ${input.myAprPct}%. Can you beat that rate?`);
  if (sheet.lease) lines.push("Please send the money factor, the residual and the leasing company's acquisition fee in writing.");
  if (options.length >= 2 && !sheet.lease) lines.push("Please send the out-the-door price and the interest rate in writing, not only monthly payments.");
  lines.push("Please send an updated, itemized buyer's order. Thank you.");

  return { target, parts, plusTax, taxKnown: tax != null, label, unknowns, paper, steps, message: lines.join(" "), scripts: SCRIPTS };
}
