// Place alongside src/lib/seller-replies.test.ts. Desired behavior, including known failures.
// Run from the project root with npx vitest run src/lib/seller-context.test.ts
import { describe, expect, it } from "vitest";
import { decide } from "./decision";
import { EMPTY_REPORT } from "./history-report";
import { parseListing } from "./listing/parse";
import { checkReplies } from "./seller-replies";

const listing = parseListing("2017 Honda Accord EX-L $13,900\n98,000 miles, clean title, no accidents\nPrivate seller in Princeton. VIN 1HGCR2F8XHA000123");
type Case = [name: string, text: string, rule: string, expected: boolean, mustStop?: boolean];
const cases: Case[] = [
  ["title denial", "It has a clean title. It has never had a salvage title.", "story-title", false, false],
  ["title disclosure", "It actually has a salvage title.", "story-title", true, true],
  ["past brand still matters", "It used to have a salvage title. It is rebuilt now.", "story-title", true, true],
  ["quoted question", "You asked if it has a salvage title. It does not.", "story-title", false, false],
  ["no advance payment", "No deposit required. Zelle is fine after you see the car and sign the title.", "pay-app-upfront", false, false],
  ["explicit demand", "Send $150 by Zelle to hold it before you see it.", "pay-app-upfront", true, true],
  ["indirect demand", "Too many people asking. Put 150 on my Cash App and I’ll drop the pin for tomorrow. Comes off the 8900 when you get here.", "pay-app-upfront", true, true],
  ["service miles", "The transmission was replaced at 60,000 miles. The odometer reads 98,000 miles.", "story-miles", false, false],
  ["ad before correction", "The ad says 98,000 miles, but the actual mileage is 198,000 miles.", "story-miles", true],
  ["correction before ad", "The actual mileage is 198,000 miles. The ad says 98,000 miles.", "story-miles", true],
  ["date alone", "The odometer reads 98,000 miles today.", "rushed", false, false],
  ["unrelated facts", "Cash only. The odometer reads 98,000 miles today.", "rushed", false, false],
  ["real deadline", "You need to decide today.", "rushed", true],
  ["indirect refusal", "My mechanic already checked it. I won't let you take it to another shop or have anyone inspect it before you pay.", "no-inspection", true, true],
  ["mobile inspector allowed", "You can't take it off the lot but your own mechanic can inspect it here before payment.", "no-inspection", false, false],
  ["title still held by previous owner", "The title is still in the previous owner's name. I never registered it. He signed the back so you can fill your name in.", "curbstoning", true],
  ["completed transfer", "It used to be in the previous owner's name. The title is now in my name.", "curbstoning", false, false],
];

describe("Seller context regression targets", () => {
  it("keeps the intended fixture", () => {
    expect(listing).toMatchObject({ miles: 98000, titleStatus: "clean" });
  });
  it.each(cases)("%s", (_name, text, rule, expected, mustStop) => {
    const hits = checkReplies(text, listing);
    expect(hits.some(h => h.id === "msg-" + rule)).toBe(expected);
    if (mustStop === undefined) return;
    const result = decide({ hits, kind: "text", hasVin: true, hasPrice: true, decoded: false,
      recalls: null, report: EMPTY_REPORT, checklist: {}, listingStatesHistory: false,
      priced: false, price: null });
    expect(result.level === "stop").toBe(mustStop);
  });
});

// Appendix A of the Dec 16 review (fictional ads; the seller's messages entered under "Tell VinVerdict"). Messages are
// joined one per line, as the analyzer does.
const ADS = {
  A: "2016 Toyota Camry LE\n$8,900\n124,300 miles\nEdison, NJ\nPrivate seller. Clean title in my name. No accidents. You can bring a mechanic.",
  C: "2018 Mazda CX-5 Touring\n$14,800\n87,125 miles\nPrivate seller in Jersey City, NJ. No accident history. Clean title.\n\nSimilar vehicles you may like\n2017 Ford Escape SE\n$6,200\n145,000 miles\nSalvage title. 2 accidents reported.",
  D: "2023 Toyota RAV4 XLE AWD\nPrice $3,200\n18,500 miles\nPrivate seller. Newark NJ. Runs perfectly, clean title, no accidents. Selling because we bought a bigger SUV.",
  H: "2021 Toyota Camry LE\n$14,500\n91,220 miles\nVIN: 4T1C11AK3MU436772\nPrivate seller in Edison, NJ. Clean title.",
};
const ids = (ad: keyof typeof ADS, ...messages: string[]) => checkReplies(messages.join("\n"), parseListing(ADS[ad])).map((h) => h.id);

describe("Appendix A: seller messages on the review's ads", () => {
  it("row 2: no deposit, cash after the mechanic: no payment warning", () => {
    expect(ids("A", "Seller said: No deposit needed. I do not take Zelle. Cash in person after your mechanic checks it. We can meet in Edison tomorrow.")).not.toContain("msg-pay-app-upfront");
  });
  it("rows 3, 4, 16, 24: money before seeing the car or for the address, in any wording", () => {
    expect(ids("A", "Send $150 via Zelle to hold it before you see it. I will text you the address after payment.")).toContain("msg-pay-app-upfront");
    expect(ids("A", "Too many people asking. Put 150 on my Cash App and I’ll drop the pin for tomorrow. Comes off the 8900 when you get here.")).toContain("msg-pay-app-upfront");
    expect(ids("D", "Mándame $200 por Zelle para apartarla antes de verla. Después te paso la dirección.")).toContain("msg-pay-app-upfront");
    expect(ids("H", "Send $150 by Zelle to hold it before you see it.")).toContain("msg-pay-app-upfront");
  });
  it("rows 5 and 16: a changed odometer keeps both readings", () => {
    const h = checkReplies("Sorry the ad is wrong, the odometer actually shows 224,300 miles. I forgot to update the listing.", parseListing(ADS.A)).find((x) => x.id === "msg-story-miles");
    expect(h?.reason).toContain("124,300");
    expect(h?.reason).toContain("224,300");
    expect(h?.reason).toContain("100,000 apart");
  });
  it("rows 6 and 10: the title still in a previous owner's name, both apostrophes", () => {
    expect(ids("A", "The title is still in the previous owner’s name. I never registered it. He signed the back so you can fill your name in.")).toContain("msg-curbstoning");
    expect(ids("C", "The title is still in the previous owner's name. I never registered it. He signed the back so you can fill your name in.")).toContain("msg-curbstoning");
    expect(ids("C", "The title is not in my name.")).toContain("msg-curbstoning");
  });
  it("rows 7, 12, 13, 22: an inspection refused, however it's said", () => {
    expect(ids("A", "My mechanic already checked it. I won’t let you take it to another shop or have anyone inspect it before you pay.")).toContain("msg-no-inspection");
    expect(ids("C", "My mechanic already checked it. I won't let you take it to another shop or have anyone inspect it before you pay.")).toContain("msg-no-inspection");
    expect(ids("C", "No inspections allowed.")).toContain("msg-no-inspection");
    expect(ids("H", "My mechanic already checked it. I won't let you take it to another shop or have anyone inspect it before you pay.")).toContain("msg-no-inspection");
  });
  it("row 15: gift cards and a shipping story", () => {
    expect(ids("D", "I'm deployed overseas. The vehicle is with a shipping company. Buy $500 in eBay gift cards and send me the codes, then they deliver it.")).toEqual(expect.arrayContaining(["msg-pay-gift-card", "msg-seller-remote"]));
  });
  it("rows 23-26: a payment demand stays after small talk and a lower price", () => {
    const thread = [
      "Too many people asking. Put 150 on my Cash App and I’ll drop the pin for tomorrow. Comes off the 14500 when you get here.",
      "Send $150 by Zelle to hold it before you see it.",
      "Sure, tomorrow at 4pm works. The car is blue.",
      "I can do $13,900 instead.",
    ];
    expect(ids("H", ...thread)).toContain("msg-pay-app-upfront");
  });
  it("S09: 'Cash only.' and 'today' in two messages aren't a rushed sale", () => {
    expect(ids("A", "Cash only", "The odometer reads 124,300 miles today.")).not.toContain("msg-rushed");
    expect(ids("A", "Cash only.", "The odometer reads 124,300 miles today.")).not.toContain("msg-rushed");
  });
  it("S12: the Ford's salvage title in 'similar vehicles' never reaches the Mazda", () => {
    const l = parseListing(ADS.C);
    expect(l.titleStatus).toBe("clean");
    expect(l.price).toBe(14800);
    expect(l.miles).toBe(87125);
  });
});
