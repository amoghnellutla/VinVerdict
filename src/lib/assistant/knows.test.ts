import { describe, expect, it } from "vitest";
import { knowsList, type KnowsInput } from "./knows";

const base: KnowsInput = { car: null, vin: "4T1C31AK7PU053724", price: 18_790, miles: 85_515, history: null, carfax: null, estimate: null, listings: null, recallsChecked: false, recalls: null, recallLookup: null, sellerAnswers: 0, auctionSold: null };

describe("what the ad claims about its own history (CarGurus' AutoCheck summary)", () => {
  it("is said as the ad's word, never ticked as known", () => {
    const h = knowsList({ ...base, adClaims: "clean title, no accidents, 1 owner" }).find((x) => x.key === "history")!;
    expect(h.done).toBe(false);
    expect(h.detail).toBe("The ad says clean title, no accidents, 1 owner: confirm it with the report");
  });
  it("bad news from listing data still comes first", () => {
    const h = knowsList({ ...base, adClaims: "clean title", feedHistory: ["History shows 1 accident"] }).find((x) => x.key === "history")!;
    expect(h.detail).toBe("Known so far: History shows 1 accident; the report has the details");
  });
});
