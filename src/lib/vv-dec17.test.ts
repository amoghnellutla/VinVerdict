/**
 * The Dec 17 handoff's regression matrix (VV-026…VV-060), at the logic layer: seller replies as the page reads them
 * (every told message, in order), the follow-up box's routing, what told facts do to the listing, and the ad's price
 * basis. The browser flows that go with them are in the completion report. Each case names its id.
 */
import { describe, expect, it } from "vitest";
import { applyTold, toldReplies, type Told } from "@/lib/assistant/apply";
import { factsFromSentence } from "@/lib/assistant/facts";
import { routeMessage } from "@/lib/assistant/route";
import { decide } from "@/lib/decision";
import { EMPTY_REPORT } from "@/lib/history-report";
import type { Analysis } from "@/lib/analyze";
import { parseListing } from "@/lib/listing/parse";
import { checkReplies } from "@/lib/seller-replies";
import { moneyBeforeViewing } from "@/lib/seller-demand";
import { milesDispute } from "@/lib/verdict/full-check";
import { adSays, disputeLine, notSure } from "@/lib/format";
import { buildEvidence } from "@/lib/verdict/evidence";
import { input } from "@/lib/verdict/camry.fixture";

const ACCORD = parseListing("2017 Honda Accord EX-L\n$13,900\n98,000 miles\nPrivate seller in Princeton. Clean title, no accidents.");
const said = (...lines: string[]): Told[] => lines.map((reply, i) => ({ id: `t${i}`, label: "Seller said", reply }));
const hitsOf = (told: Told[]) => checkReplies(toldReplies(told), ACCORD);
const ids = (told: Told[]) => hitsOf(told).map((h) => h.id);
const level = (told: Told[]) =>
  decide({ hits: hitsOf(told), kind: "text", hasVin: true, hasPrice: true, decoded: false, recalls: null, report: EMPTY_REPORT, checklist: {}, listingStatesHistory: false, priced: false, price: null }).level;
const offline = (text: string) => ({ text, listing: parseListing(text), vinCheck: null, decoded: null, vehicle: null, recalls: null, ratings: null, complaints: null, nhtsaVehicle: null, years: null, checkedAt: "2026-12-17", fuel: null, notices: [] }) as unknown as Analysis;

const REFUSE = "No inspections, sorry.";
const ALLOW = "Ok fine, you can bring your mechanic to look at it.";
const REFUSE_AGAIN = "I changed my mind. I won't let you take it to another shop or have anyone inspect it before you pay.";
const AFTER_PAY = "You can bring your own mechanic to inspect the car only after you pay me in full.";

describe("inspection permission in the order it was given (P0.1, P0.2)", () => {
  it("VV-041: refused, allowed, refused again ends at Stop, quoting the last refusal", () => {
    expect(level(said(REFUSE))).toBe("stop");
    expect(level(said(REFUSE, ALLOW))).toBe("verify");
    const t = said(REFUSE, ALLOW, REFUSE_AGAIN);
    expect(level(t)).toBe("stop");
    const h = hitsOf(t).find((x) => x.id === "msg-no-inspection")!;
    expect(h.quote).toContain("another shop or have anyone inspect it before you pay");
    expect(h.reason).toContain(`"${ALLOW}"`);
    expect(ids(t)).not.toContain("msg-inspection-agreed");
    expect(level(said(REFUSE, ALLOW, "Actually no, no inspections."))).toBe("stop");
  });

  it("VV-060: undoing the last refusal restores the agreement (with the earlier refusal kept); undoing that restores Stop", () => {
    const t = said(REFUSE, ALLOW, REFUSE_AGAIN);
    expect(ids(t.slice(0, 2))).toContain("msg-inspection-agreed");
    expect(level(t.slice(0, 2))).toBe("verify");
    expect(level(t.slice(0, 1))).toBe("stop");
  });

  it("VV-042: an inspection only after full payment blocks proceeding, alone or after a refusal (VV-043)", () => {
    expect(level(said(AFTER_PAY))).toBe("stop");
    expect(ids(said(AFTER_PAY))).toContain("msg-inspection-after-payment");
    const t = said(REFUSE, AFTER_PAY);
    expect(level(t)).toBe("stop");
    expect(ids(t)).not.toContain("msg-inspection-agreed");
  });

  it("VV-051: an inspection only after a deposit is a payment restriction", () => {
    const t = said("Your mechanic can look at it once you put down a $200 deposit.");
    expect(level(t)).toBe("stop");
    expect(ids(t).some((x) => x === "msg-inspection-after-payment" || x === "msg-deposit-first" || x === "msg-pay-app-upfront")).toBe(true);
  });

  it("a question, or an unconditional permission without a refusal, isn't a finding; a scanner ban is a specific warning", () => {
    expect(ids(said(REFUSE, "Can I bring my mechanic?"))).toContain("msg-no-inspection");
    expect(level(said(ALLOW))).not.toBe("stop");
    const r = said("You can look at it but no scanners and no test drives.");
    expect(ids(r)).toContain("msg-check-restricted");
  });
});

describe("mileage claims, resolved before they change anything (P0.3)", () => {
  it("VV-044 / VV-045 / VV-026 / VV-027: the ad's figure against a different one, in either order, holds the price", () => {
    for (const text of ["The ad says 98,000 miles, but the actual mileage is 198,000 miles.", "The actual mileage is 198,000 miles, but the ad says 98,000 miles."]) {
      const h = checkReplies(text, ACCORD).find((x) => x.id === "msg-story-miles")!;
      expect(h.reason).toContain("198,000");
      expect(milesDispute(checkReplies(text, ACCORD))).toBeTruthy();
      // The fact read from it is the claimed reading, never the ad's own number repeated back.
      expect(factsFromSentence(text).find((f) => f.kind === "miles")?.value).toBe(198_000);
    }
  });

  it("VV-044: raw (unattributed) contradictions are kept as a claim to check, not applied as the buyer's own reading", () => {
    const r = routeMessage("The ad says 98,000 miles, but the actual mileage is 198,000 miles.", null);
    expect(r.kind).toBe("said");
    const rev = routeMessage("The actual mileage is 198,000 miles, but the ad says 98,000 miles.", null);
    expect(rev.kind).toBe("said");
    // One plain reading from the buyer is still their own correction.
    expect(routeMessage("It has 126,000 miles", null).kind).toBe("facts");
  });

  it("VV-046 / VV-057: another car's miles aren't this car's, in one message or across two", () => {
    expect(ids(said("My last car had 198,000 miles. This Accord has 98,000 miles."))).not.toContain("msg-story-miles");
    expect(ids(said("My last car was a Civic.", "It had 198,000 miles when I sold it."))).not.toContain("msg-story-miles");
    expect(factsFromSentence("My last car had 198,000 miles. This Accord has 98,000 miles.").find((f) => f.kind === "miles")?.value).toBe(98_000);
    // The control: a service at 60,000 then the reading now.
    expect(ids(said("Transmission replaced at 60,000 miles. It has 98,000 miles now."))).not.toContain("msg-story-miles");
  });

  it("VV-056: a replacement engine's miles are separate from the odometer", () => {
    expect(ids(said("The replacement engine has 60,000 miles on it. The odometer reads 98,000 miles."))).not.toContain("msg-story-miles");
  });

  it("VV-047: 198,000 → 148,000 → 198,000 keeps all three, in order, with the latest last", () => {
    const t = said("The odometer reads 198,000 miles now.", "The odometer reads 148,000 miles now.", "The odometer reads 198,000 miles now.");
    const h = hitsOf(t).find((x) => x.id === "msg-story-miles")!;
    expect(h.reason).toContain("198,000, then 148,000, then 198,000");
    expect(h.quote).toBe("The odometer reads 198,000 miles now.");
    const a = applyTold(offline("2017 Honda Accord EX-L\n$13,900\n98,000 miles\nPrivate seller."), t.map((x) => ({ ...x, facts: factsFromSentence(x.reply!) })));
    expect(a.listing.miles).toBeNull();
    expect(notSure(a.listing, "miles")).toBe("Disputed: the ad says 98,000 mi; the seller says 198,000 mi, then 148,000 mi, then 198,000 mi");
  });

  it("VV-029: the warning never says pricing continues on the ad's miles", () => {
    const h = hitsOf(said("It actually has 198,000 miles.")).find((x) => x.id === "msg-story-miles")!;
    expect(h.reason).not.toMatch(/uses the ad's miles|on the ad's miles/);
  });
});

describe("payment asked for across separate messages (P0.4)", () => {
  it("VV-049 / VV-028: 'Zelle me $75.' then 'Then I'll send you the address.' is the same Stop as one message", () => {
    const first = routeMessage("Zelle me $75.", null);
    expect(first.kind).toBe("said");
    const second = routeMessage("Then I’ll send you the address.", null, { pending: "Zelle me $75." });
    expect(second).toMatchObject({ kind: "said" });
    expect(second.kind === "said" && second.demand?.purpose).toBe("address");
    expect(level(said("Zelle me $75.", "Then I’ll send you the address."))).toBe("stop");
    expect(level(said("Zelle me $75.\nThen I’ll send you the address."))).toBe("stop");
  });

  it("the link survives an unrelated line in between when the next one says 'then', and works in Spanish", () => {
    expect(level(said("Zelle me $75.", "The car is blue.", "Then I'll send you the address."))).toBe("stop");
    expect(level(said("Mándame $75 por Zelle.", "Luego te paso la dirección."))).toBe("stop");
  });

  it("negative controls: payment after the purchase, a buyer's question, a quoted example (VV-031, VV-036, VV-058)", () => {
    expect(level(said("Zelle is available after the purchase.", "I'll send you the address this evening."))).not.toBe("stop");
    expect(routeMessage("Then I'll send you the address this evening.", null, { pending: "Zelle is available after the purchase." }).kind).not.toBe("said");
    expect(moneyBeforeViewing("Is it safe if I Zelle $75 before I get the address?")).toBeNull();
    const quoted = routeMessage("My friend got a text saying 'Zelle me $75 and I'll send the address' - is that a scam?", null);
    expect(quoted.kind === "said" && quoted.demand).toBeFalsy();
    expect(level(said("Zelle me $75.", "The transmission was serviced at 60,000 miles."))).not.toBe("stop");
  });

  it("VV-055 / VV-032 / VV-035: a withdrawn demand keeps its history; undoing the second turn restores the first", () => {
    const t = said("Zelle me $75.", "Then I'll send you the address.");
    expect(level(t.slice(0, 1))).not.toBe("stop");
    const w = said("Send $150 via Zelle to hold it before you see it.", "Forget the deposit, just come see it.");
    expect(ids(w)).toContain("msg-pay-app-upfront");
  });
});

describe("required dealer products in the price (P0.5)", () => {
  const CIVIC = (line: string) => `2020 Honda Civic LX
Garden Example Motors | Newark, NJ
48,211 miles
$249/mo for 72 months
$2,995 down payment
Was $18,995
Internet Price $16,995
The advertised price of $16,995 is the remaining balance AFTER a required down payment of $2,995. Documentation fee $799 extra. Tax and registration extra.
${line}`;
  const priceOf = (line: string) => notSure(parseListing(CIVIC(line)), "price") ?? "";

  it("VV-048: a mandatory excluded $1,495 package makes $22,284 before tax and registration, $5,289 over the advertised balance", () => {
    const p = priceOf("Mandatory dealer-installed protection package $1,495 not included in advertised price.");
    expect(p).toContain("$20,789 with the $799 fee");
    expect(p).toContain("$22,284 with the required $1,495");
    expect(p).toContain("$5,289 more than the advertised $16,995");
    expect(p).not.toMatch(/out[- ]the[- ]door total/i);
  });

  it("VV-052 / VV-053: optional or already included packages add nothing; a repeated line counts once", () => {
    expect(priceOf("Optional protection package available for $1,495.")).not.toContain("$22,284");
    expect(priceOf("Optional protection package available for $1,495.")).toContain("$20,789");
    expect(priceOf("Mandatory protection package $1,495 included in the advertised price.")).not.toContain("$22,284");
    const twice = priceOf("Mandatory dealer-installed protection package $1,495 not included in advertised price.\nMandatory dealer-installed protection package $1,495 not included in advertised price.");
    expect(twice).toContain("$22,284");
    expect(twice).not.toContain("$23,779");
  });

  it("a package whose status isn't said is asked about, never added; the name alone doesn't make it mandatory", () => {
    const p = priceOf("Protection package $1,495.");
    // Never added to the ad's figure; since the Dec 24 audit the total if it's mandatory and extra is said as a possibility.
    expect(p).not.toContain("$22,284 with the required");
    expect(p).toContain("at least $20,789; potentially $22,284 if the $1,495 protection package is mandatory and not in the price");
    expect(p).toContain("$1,495");
  });

  it("with no down-payment condition, a required excluded package still makes the ad's price not the cash price", () => {
    const l = parseListing("2020 Honda Civic LX\nInternet Price $16,995\n48,211 miles\nDealer. Mandatory nitrogen and etch package $995 added to the advertised price.");
    expect(l.price).toBeNull();
    expect(notSure(l, "price")).toContain("$17,990 with the required $995");
  });
});

describe("one decision state while the miles are disputed (P1)", () => {
  it("VV-050: the summary says pricing is paused for the dispute, never that similar cars are missing", () => {
    const facts = buildEvidence({ ...input, answer: null, miles: null, milesDisputed: "the ad says 98,000 mi; the seller says 198,000 mi" });
    const price = facts.find((f) => f.id === "price")!;
    expect(price.text).toContain("Pricing paused: the mileage is disputed (the ad says 98,000 mi; the seller says 198,000 mi)");
    expect(price.text).not.toMatch(/similar cars/);
    // Without a dispute, the old wording stays.
    expect(buildEvidence({ ...input, answer: null }).find((f) => f.id === "price")!.text).toMatch(/Not priced yet/);
  });

  it("VV-030: a seller's reading never reaches the header as the ad's", () => {
    const a = applyTold(offline("2017 Honda Accord EX-L\n$13,900\n98,000 miles\nPrivate seller."), said("It actually has 198,000 miles.").map((x) => ({ ...x, facts: factsFromSentence(x.reply!) })));
    expect(adSays(a.listing, "miles")).toBe("98,000 mi");
    expect(disputeLine(a.listing, "miles")).toBe("the ad says 98,000 mi; the seller says 198,000 mi");
    // The buyer's own reading ends the dispute.
    const own = applyTold(offline("2017 Honda Accord EX-L\n$13,900\n98,000 miles\nPrivate seller."), [...said("It actually has 198,000 miles.").map((x) => ({ ...x, facts: factsFromSentence(x.reply!) })), { id: "me", label: "me", facts: factsFromSentence("The odometer shows 198,412") }]);
    expect(own.listing.miles).toBe(198_412);
    expect(disputeLine(own.listing, "miles")).toBeNull();
  });
});
