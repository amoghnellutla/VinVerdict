/**
 * The Dec 16 complete review's regression list (Part I §6), the items not pinned elsewhere:
 * VV-001…008 and VV-017 are in seller-equivalence.test.ts / seller-demand.test.ts, VV-011…016 in
 * listing/camry-facts.test.ts, VV-024's export in verdict/miles-hold.test.ts. Each case names its id.
 */
import { describe, expect, it } from "vitest";
import { toldReplies, type Told } from "@/lib/assistant/apply";
import { answerIntent, type PageContext } from "@/lib/assistant/answers";
import { newProofs, summarizeProof, type Proof } from "@/lib/evidence/combine";
import { readProof } from "@/lib/evidence/parse";
import { parseListing } from "@/lib/listing/parse";
import { checkReplies } from "@/lib/seller-replies";
import { CHECK_RULES, checkAge } from "@/lib/verdict/rules-version";
import { milesDispute } from "@/lib/verdict/full-check";

const AD = parseListing("2016 Toyota Camry Hybrid XLE\n$14,998\n98,000 miles\nClean title, no accidents. Private seller.");
const ids = (text: string) => checkReplies(text, AD).map((h) => h.id);
const hit = (text: string, id: string) => checkReplies(text, AD).find((h) => h.id === id);

describe("VV-009: the seller corrects the miles again", () => {
  it("keeps every reading in order, quotes the newest, and the price stays on hold", () => {
    const h = hit("It actually has 118,000 miles.\nSorry, typo: it's 121,000 miles.", "msg-story-miles")!;
    expect(h.title).toBe("Their miles keep changing");
    expect(h.reason).toContain("their messages say 118,000, then 121,000");
    expect(h.reason).toContain("A seller's correction is another claim, not proof");
    expect(h.quote).toBe("Sorry, typo: it's 121,000 miles.");
    expect(milesDispute(checkReplies("It actually has 118,000 miles.\nSorry, typo: it's 121,000 miles.", AD))).toBeTruthy();
  });

  it("a correction back to the ad's figure keeps the conflict on record (it's a claim, not proof)", () => {
    const h = hit("It has 118,000 miles.\nMy mistake, it's 98,000 miles like the ad.", "msg-story-miles")!;
    expect(h.reason).toContain("118,000, then 98,000 (the ad's figure)");
  });

  it("one reading reads as before, and no longer says the price check uses the ad's miles", () => {
    const h = hit("It has 118,000 miles.", "msg-story-miles")!;
    expect(h.title).toBe("Their miles don't match the ad");
    expect(h.reason).toContain("118,000 (20,000 apart)");
    expect(h.reason).toContain("the price figures wait for it (the asking price stays)");
    expect(h.reason).not.toContain("uses the ad's miles");
  });
});

describe("VV-010: a report for a different VIN", () => {
  it("is set aside, never merged into this car", () => {
    const read = readProof("CARFAX Vehicle History Report\nVIN: 4T1BD1FK5GU123456\nAccident reported\nSalvage title", "history");
    const other: Proof = { id: "x", kind: "history", read: { ...read, vins: ["JHMCR6F35HC012345"] } };
    const s = summarizeProof([other], "4T1BD1FK5GU999999", 98_000);
    expect(s.otherVin).toHaveLength(1);
    expect(s.hits).toEqual([]);
    expect(s.report).toEqual({});
  });
});

describe("VV-018: undoing a seller reply", () => {
  it("restores the earlier result and leaves unrelated evidence alone", () => {
    const told: Told[] = [
      { id: "a", label: "Seller said: miles", reply: "It has 118,000 miles." },
      { id: "b", label: "Seller said: deposit", reply: "Send $150 on Zelle to hold it before you see it." },
    ];
    expect(ids(toldReplies(told))).toEqual(expect.arrayContaining(["msg-story-miles", "msg-pay-app-upfront"]));
    const undone = told.filter((t) => t.id !== "b");
    expect(ids(toldReplies(undone))).toEqual(["msg-story-miles"]);
  });
});

describe("VV-020: the same report attached twice", () => {
  const read = readProof("AutoCheck Vehicle History Report\n1 accident reported\n2 owners", "history");
  const card = (id: string) => ({ id, kind: "history" as const, read, text: "AutoCheck … same text" });

  it("is counted once: the repeat is dropped, so findings and ratings don't change", () => {
    const first = [card("a")];
    const { added, repeats } = newProofs(first, [card("b")]);
    expect(added).toEqual([]);
    expect(repeats.map((p) => p.id)).toEqual(["b"]);
    expect(summarizeProof([...first, ...added], null, 98_000)).toEqual(summarizeProof(first, null, 98_000));
  });

  it("a repeat inside one batch is dropped too, and different reports both count", () => {
    expect(newProofs([], [card("a"), card("b")]).added.map((p) => p.id)).toEqual(["a"]);
    const other = { ...card("c"), text: "Carfax … another report" };
    expect(newProofs([card("a")], [other]).added.map((p) => p.id)).toEqual(["c"]);
  });
});

describe("VV-023: a saved car checked with older rules", () => {
  it("is marked older (with no stamp, or an older one) and current with today's rules", () => {
    expect(checkAge(undefined)).toBe("older");
    expect(checkAge({ on: "2026-11-01T00:00:00Z", rules: "2026-11-01" })).toBe("older");
    expect(checkAge({ on: "2026-12-17T00:00:00Z", rules: CHECK_RULES })).toBe("current");
  });
});

describe("VV-024 (chat): price questions during a miles conflict", () => {
  const ctx = {
    car: "2016 Toyota Camry Hybrid XLE", vin: null, make: "Toyota", verdict: { title: "Check first", text: "" },
    stops: [], checks: [], unknowns: [], price: 14_998, estimate: { low: 13_000, high: 15_500, label: "Fair price", open: 13_500, walk: 14_800 },
    auctionSold: null, auctionDate: null, otherListing: null, leverage: [], trust: { stops: [], checks: [] },
    seller: { name: null, type: "private", place: null, listings: null, sellers: [] }, feedHistory: [], replyTips: [],
    mileage: { miles: 98_000, age: 10 }, problems: { complaints: null, top: [], known: [] }, priced: true, historyRead: false,
    carfax: null, recalls: null, recallLookup: null, sellerMessage: "", dealer: false, otd: null, fuel: null,
    priceHold: "Their miles don't match the ad: no fair price or offer until the real miles are proven (an odometer photo, a dated report or service record)",
  } as unknown as PageContext;

  it("give no estimate, offer or walk-away, only the asking price and how to settle it", () => {
    for (const intent of ["price", "offer"]) {
      const r = answerIntent(intent, ctx);
      const all = [r.text, ...r.points, r.quote ?? ""].join(" ");
      expect(r.text).toMatch(/^Price on hold\. Their miles don't match the ad: no fair price or offer/);
      expect(all).toContain("Asking price: $14,998.");
      expect(all).not.toMatch(/\$13,000|\$15,500|\$13,500|\$14,800|Open at|walk away/i);
    }
  });
});

describe("VV-025: an inspection refused, then allowed", () => {
  it("is reassessed (no longer a Stop) while the refusal stays on record", () => {
    const text = "No inspections, sorry.\nOk fine, you can bring your mechanic to look at it.";
    expect(ids(text)).not.toContain("msg-no-inspection");
    const h = hit(text, "msg-inspection-agreed")!;
    expect(h.action).toBe("flag");
    expect(h.reason).toContain('First they wrote "No inspections, sorry."');
    expect(h.quote).toBe("Ok fine, you can bring your mechanic to look at it.");
  });

  it("an agreement before the refusal, or a negated one, leaves the Stop", () => {
    expect(ids("Sure, bring your mechanic.\nActually no, no inspections.")).toContain("msg-no-inspection");
    expect(ids("No inspections, sorry.\nYou can't bring a mechanic either.")).toContain("msg-no-inspection");
    expect(ids("No inspections, sorry.\nCan I bring my mechanic?")).toContain("msg-no-inspection");
  });
});
