import { describe, expect, it } from "vitest";
import { checkReplies } from "@/lib/seller-replies";
import { adAsListing, noteWithChat, pricesIn, readChat, reviewChat, type ChatAd, type ChatDecode } from "./chat";

const AD: ChatAd = { year: 2016, make: "Toyota", model: "Camry", hybrid: true, price: 13_900, miles: 98_000, cleanTitle: true, accident: "none", seller: "private" };
// A real-format VIN that passes the check digit (2016 Camry Hybrid pattern).
const VIN = "4T1BD1FK4GU191111";
const CAMRY16: ChatDecode = { year: 2016, make: "TOYOTA", model: "Camry", electrification: "Strong HEV (Hybrid Electric Vehicle)", fuel: "Gasoline" };

const review = (seller: string, decoded: ChatDecode | null = null, ad: ChatAd | null = AD, mine = "") => {
  const f = readChat(seller, ad?.price ?? null);
  return { f, r: reviewChat(ad, f, decoded, checkReplies(seller, adAsListing(ad)), seller, mine) };
};

describe("pricesIn", () => {
  it("reads the prices he names near the ad's price, not miles or deposits", () => {
    expect(pricesIn("I can do 12,500 cash. It has 98,000 miles.", 13_900)).toEqual([12_500]);
    expect(pricesIn("lowest is 12.5k, it has 98k miles", 13_900)).toEqual([12_500]);
    expect(pricesIn("Send a $500 deposit and it's yours for $13,000", 13_900)).toEqual([13_000]);
    expect(pricesIn("I paid $31,000 new", 13_900)).toEqual([]);
    expect(pricesIn("Clean title. Lowest I can do is 16,000", 16_500)).toEqual([16_000]);
    expect(pricesIn("it's a 2016, asking for 2016 parts? price is 13,000 firm", null)).toEqual([13_000]);
  });
});

describe("readChat + reviewChat", () => {
  it("confirms a VIN that NHTSA decodes as the ad's car, and asks for the title next", () => {
    const { f, r } = review(`Sure, the VIN is ${VIN}. No accidents.`, CAMRY16);
    expect(f.vin).toBe(VIN);
    expect(r.vinFits).toBe(true);
    expect(r.flags.find((x) => x.tone === "good")?.text).toBe("The VIN matches the ad: NHTSA decodes it as a 2016 Toyota Camry hybrid.");
    expect(r.facts.find((x) => x.label === "VIN")?.from).toBe("nhtsa");
    expect(r.facts.find((x) => x.label === "Accidents")?.value).toBe("None (he says)");
    expect(r.draft).toContain("title clean and in your name");
    expect(r.draft).not.toMatch(/send me the VIN/);
  });

  it("flags a VIN that decodes as another year", () => {
    const { r } = review(`VIN ${VIN}`, { ...CAMRY16, year: 2014 });
    expect(r.vinFits).toBe(false);
    expect(r.flags[0]).toMatchObject({ tone: "bad" });
    expect(r.flags.some((x) => x.text.startsWith("The VIN he sent decodes (NHTSA) as a 2014 Toyota Camry; the ad says 2016 Toyota Camry."))).toBe(true);
    expect(r.draft).toMatch(/comes up as a 2014 Toyota Camry, but the ad says 2016 Toyota Camry\./);
  });

  it("flags a VIN that fails its check digit", () => {
    const bad = `${VIN.slice(0, 8)}9${VIN.slice(9)}`;
    const { f, r } = review(`here: ${bad}`);
    expect(f.vin).toBeNull();
    expect(f.vinBad).toBe(bad);
    expect(r.flags.some((x) => x.tone === "bad" && x.text.includes("check digit"))).toBe(true);
    expect(r.draft).toMatch(/VIN plate/);
  });

  it("answers a deposit request with the safe reply only", () => {
    const { r } = review("Lots of people want it. Send a $300 deposit on Zelle to hold it.");
    expect(r.flags.some((x) => x.tone === "bad")).toBe(true);
    expect(r.draft).toMatch(/don't send money before/);
  });

  it("catches a title story that changes from the ad, once", () => {
    const { r } = review("Just so you know it has a rebuilt title, minor front damage fixed.");
    expect(r.flags.filter((x) => /title/i.test(x.text) && x.tone === "bad")).toHaveLength(1);
  });

  it("notes a lower price and a raised one", () => {
    expect(review("I could do 12,900 if you come today").r.flags.some((x) => x.tone === "good" && x.text.includes("$1,000 under"))).toBe(true);
    expect(review("Price is 15,500 now, had offers").r.flags.some((x) => x.tone === "warn" && x.text.includes("now asks $15,500"))).toBe(true);
  });

  it("asks for the VIN again as a follow-up when he already asked", () => {
    expect(review("Yes still available", null, AD, "Is it available? What's the VIN?").r.draft).toMatch(/^Thanks! Just checking: could you send the VIN/);
  });

  it("works without a known ad: the facts and the next message only", () => {
    const { r } = review(`clean title, 1 owner. VIN ${VIN}`, CAMRY16, null);
    expect(r.vinFits).toBe(false);
    expect(r.facts.find((x) => x.label === "Owners")?.value).toBe("1 (he says)");
    expect(r.draft).toMatch(/accidents/);
  });

  it("moves on to seeing the car once the basics are answered", () => {
    expect(review(`VIN ${VIN}, clean title in my name, never in an accident`, CAMRY16).r.draft).toMatch(/mechanic/);
  });
});

describe("noteWithChat", () => {
  it("replaces an older chat line and keeps his own words", () => {
    expect(noteWithChat("Call after 5pm\nChat 2026-12-01: nothing new yet", "Chat 2026-12-13: VIN X")).toBe("Call after 5pm\nChat 2026-12-13: VIN X");
    expect(noteWithChat("", "Chat 2026-12-13: VIN X")).toBe("Chat 2026-12-13: VIN X");
    expect(noteWithChat("x".repeat(600), "Chat 2026-12-13: VIN X").length).toBeLessThanOrEqual(500);
  });
});
