import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { Analysis } from "@/lib/analyze";
import { parseListing } from "@/lib/listing/parse";
import { parseAuctionRecord } from "@/lib/listing/auction";
import { evaluateScamRules } from "@/lib/scam/rules";
import { answerIntent, SMALL_TALK, type PageContext } from "./answers";
import { applyTold, auctionHits, toldAuction, type Told } from "./apply";
import { factsFromSentence } from "./facts";
import { routeMessage } from "./route";

const VIN = "4T1B11HK8JU145889";
// Amogh's real session on vinverdict.vercel.app (2026-11-12), message by message.
const SAID = {
  buying: "I am thinking of buying this car",
  auction: "It is a auction sale and it is priced for 9,100",
  record: `2018 Toyota Camry LE FWD 4 Door Sedan 2.5 4cyl. Gasoline 1 of 9 Run: C-080 VIN: ${VIN} MMR: N/A PMR: N/A Odometer: 126,360 (Actual) Light(s): CR: Grade: N/A Announcements: N/A Scan VIN More Like This PDF Consignor: Piazza Auto Group VEHICLE DETAILS Trim LE VIN ${VIN} Color`,
  carfax: readFileSync("src/lib/assistant/fixtures/carfax-case34.txt", "utf8"),
};

describe("the router: what each message is, without AI (Amogh's real session)", () => {
  it("'thinking of buying' is answered from the page, not sent to an AI", () => {
    expect(routeMessage(SAID.buying, VIN)).toEqual({ kind: "intent", intent: "overview" });
  });

  it("'auction sale … priced for 9,100' is a fact that updates the car", () => {
    const r = routeMessage(SAID.auction, VIN);
    expect(r).toMatchObject({ kind: "facts", question: false, facts: [{ kind: "auctionSold", value: 9100 }] });
  });

  it("the pasted auction record is read as one, not summarised", () => {
    const r = routeMessage(SAID.record, VIN);
    expect(r.kind).toBe("auction");
    if (r.kind === "auction") expect(r.record).toMatchObject({ vin: VIN, run: "C-080", odometer: 126360, odometerActual: true, consignor: "Piazza Auto Group", crGrade: null, announcements: null });
  });

  it("the Carfax becomes proof for this car", () => {
    expect(routeMessage(SAID.carfax, VIN)).toEqual({ kind: "proof", source: "carfax" });
  });

  it("another car's pages are caught, and a dealer listing that mentions a free Carfax isn't a Carfax", () => {
    expect(routeMessage(SAID.record.replaceAll(VIN, "1HGCR2F8XHA000123"), VIN)).toEqual({ kind: "other-car", vin: "1HGCR2F8XHA000123" });
    const listing = `2018 Toyota Camry LE Listing Price $14,995 126,360 mi Free Carfax Report Contact Dealer VIN ${VIN} Piazza Honda of Springfield`;
    expect(routeMessage(listing, VIN).kind).toBe("listing");
  });

  it("small talk and vague messages cost nothing; open questions go to AI", () => {
    for (const s of ["hi", "thanks!", "what's the weather tomorrow", "ok"]) expect(routeMessage(s, VIN).kind, s).toBe("small-talk");
    expect(routeMessage("Is the price fair?", VIN)).toEqual({ kind: "intent", intent: "price" });
    // The quick-start buttons, and everyday ways to say them.
    for (const [q, intent] of [["What should I ask the seller?", "seller"], ["What's next?", "next"], ["what is next", "next"], ["whats next", "next"], ["What else?", "next"], ["any red flags?", "overview"], ["Should I buy it?", "overview"], ["what about recalls", "recalls"]] as const) {
      expect(routeMessage(q, VIN), q).toEqual({ kind: "intent", intent });
    }
    expect(routeMessage("What should I ask the dealer?", VIN)).toEqual({ kind: "intent", intent: "seller" });
    // A question is never read as a statement of fact ("has it been in an accident?" isn't "it has");
    // an open question goes to AI, which may return facts quoted from it.
    expect(routeMessage("Will a 2018 Camry with 126k miles be fine for 5 more years of commuting?", VIN).kind).toBe("ai");
    expect(routeMessage("Has it been in an accident?", VIN)).toEqual({ kind: "intent", intent: "history" });
    expect(routeMessage("Is 14500 too much?", VIN)).toEqual({ kind: "intent", intent: "price" });
    expect(routeMessage("The auction sold it for $9,100, is that good?", VIN)).toMatchObject({ kind: "facts", facts: [{ kind: "auctionSold", value: 9100 }] });
    expect(routeMessage("Will this engine last another 5 years of commuting?", VIN).kind).toBe("ai");
    expect(routeMessage("will it last?", VIN).kind).toBe("ai");
    expect(routeMessage("What's the weather tomorrow?", VIN).kind).toBe("small-talk");
  });
});

describe("facts in a sentence", () => {
  it("reads prices, miles, ZIP, seller, owners, accidents and title, with the words they came from", () => {
    const f = factsFromSentence("They're asking $12,500 for it, 126k miles, 2 owners, no accidents, clean title, from a dealer. I'm in 08540.");
    expect(f.map((x) => [x.kind, x.value])).toEqual([["price", 12500], ["miles", 126000], ["zip", "08540"], ["seller", "dealer"], ["owners", 2], ["accident", "none"], ["title", "clean"]]);
    expect(f[0].quote).toBe("asking $12,500");
    expect(factsFromSentence("It went for $9,100 at the Manheim auction")).toMatchObject([{ kind: "auctionSold", value: 9100 }]);
    expect(factsFromSentence("price is 9100")).toMatchObject([{ kind: "price", value: 9100 }]);
    expect(factsFromSentence("what a nice car")).toEqual([]);
  });
});

describe("telling VinVerdict changes the car the whole page shows", () => {
  const base = { text: VIN, listing: parseListing(VIN), vinCheck: null, decoded: null } as unknown as Analysis;

  it("facts win over the ad, a pasted listing only fills gaps, and undo is just leaving an item out", () => {
    const told: Told[] = [
      { id: "1", label: "listing", listing: parseListing(`2018 Toyota Camry LE $14,995 126,360 miles dealer VIN ${VIN}`), text: "pasted listing" },
      { id: "2", label: "price", facts: factsFromSentence("they're asking 13,900") },
    ];
    const a = applyTold(base, told);
    expect(a.listing).toMatchObject({ price: 13900, miles: 126360, year: 2018, model: "Camry" });
    expect(a.text).toContain("pasted listing");
    expect(applyTold(base, told.slice(0, 1)).listing.price).toBe(14995);
    expect(applyTold(base, [])).toBe(base);
  });

  it("S16: the seller's new miles against the ad's keep both (not sure), and Undo restores the ad's", () => {
    const ad = { text: "2016 Toyota Camry LE $8,900 124,300 miles", listing: parseListing("2016 Toyota Camry LE $8,900 124,300 miles"), vinCheck: null, decoded: null } as unknown as Analysis;
    const said = "Sorry the ad is wrong, the odometer actually shows 224,300 miles.";
    const told: Told[] = [{ id: "1", label: "seller said", reply: said, facts: factsFromSentence(said) }];
    const a = applyTold(ad, told);
    expect(a.listing.miles).toBeNull();
    expect(a.listing.unsure).toEqual([{ field: "miles", values: [124300, 224300], said: [224300] }]);
    expect(applyTold(ad, []).listing.miles).toBe(124300);
    // The buyer's own reading ("the odometer shows 126,000") still corrects the ad; so does a small difference.
    expect(applyTold(ad, [{ id: "2", label: "me", facts: factsFromSentence("the odometer shows 224,300") }]).listing.miles).toBe(224300);
    expect(applyTold(ad, [{ id: "3", label: "seller said", reply: "it has 125,100 miles now", facts: factsFromSentence("it has 125,100 miles now") }]).listing.miles).toBe(125100);
  });

  it("an auction record is kept apart from the asking price, fills unknown miles, and catches miles that went down", () => {
    const record = parseAuctionRecord(SAID.record)!;
    const told: Told[] = [{ id: "1", label: "auction", auction: record, text: SAID.record }, { id: "2", label: "said", facts: factsFromSentence(SAID.auction) }];
    const a = applyTold(base, told);
    expect(a.listing.price).toBeNull();
    expect(a.listing.miles).toBe(126360);
    expect(toldAuction(told)).toMatchObject({ soldPrice: 9100, record: { consignor: "Piazza Auto Group" } });
    expect(auctionHits(toldAuction(told), 98_000)[0]?.id).toBe("auction-miles-lower");
    expect(auctionHits(toldAuction(told), 126_400)).toEqual([]);
  });

  it("a dealer auction is worth knowing, not a Stop; a salvage auction still is", () => {
    const hits = (t: string) => evaluateScamRules({ text: t, listing: parseListing(t) }).hits.map((h) => h.id);
    expect(hits(SAID.record)).toContain("dealer-auction");
    expect(hits(SAID.record)).not.toContain("auction");
    expect(hits("2018 Camry sold at Copart, salvage auction, $3,000")).toContain("auction");
  });
});

describe("answers built from the page", () => {
  const ctx: PageContext = {
    car: "2018 Toyota Camry LE", vin: VIN, make: "Toyota", verdict: { title: "Worth investigating", text: "Nothing wrong found in what was checked." },
    auctionDate: null, otherListing: null, leverage: [{ id: "dealer-auction", title: "Went through a dealer auction" }], trust: { stops: [], checks: [] }, seller: { name: null, type: "dealer", place: null, listings: null, sellers: [] }, feedHistory: [], replyTips: [], mileage: { miles: 126_360, age: 8 }, problems: { complaints: 412, top: [{ area: "AIR BAGS", count: 90 }, { area: "ELECTRICAL SYSTEM", count: 61 }], known: [] },
    stops: [], checks: ["Went through a dealer auction"], unknowns: [], price: null, estimate: null, auctionSold: 9100, priced: false, historyRead: false,
    carfax: `https://www.carfax.com/VehicleHistory/p/Report.cfx?vin=${VIN}&partner=FRD_2`, recalls: 8, recallLookup: "https://www.toyota.com/recall", sellerMessage: "Hi, …", dealer: true,
    otd: { total: 15742.3, state: "New Jersey", inspection: 175 }, fuel: { label: "Camry, Auto (S8), 4 cyl, 2.5 L", mpg: "34 MPG combined", perYear: 2790, perMonth: 232 },
  };

  it("'thinking of buying' gets the verdict and the next steps as buttons", () => {
    const r = answerIntent("overview", ctx);
    expect(r.text).toContain("Worth investigating");
    expect(r.actions.map((a) => a.label)).toEqual(["Open the free Carfax", "Add a history report (PDF, Word or screenshot)", "Run the price check", "Open the recall lookup"]);
  });

  it("the price answer explains a wholesale auction price instead of guessing", () => {
    const r = answerIntent("price", ctx);
    expect(r.text).toBe("VinVerdict hasn't priced it yet.");
    expect(r.points.join(" ")).toContain("sold at a dealer auction for $9,100: that's a wholesale price");
  });

  it("out the door and fuel are answered from the costs section, without AI", () => {
    expect(answerIntent("costs", ctx).text).toBe("Out the door in New Jersey: about $15,742.");
    expect(answerIntent("costs", ctx).points[0]).toContain("$175 for your own mechanic's inspection");
    expect(answerIntent("costs", { ...ctx, otd: null }).text).toContain("no price yet");
    expect(answerIntent("fuel", ctx).points[0]).toBe("Fuel and upkeep: about $2,790 a year ($232 a month) at 12,000 miles a year.");
  });

  it("his question about the Raleigh Camry leads with the accident, not 'fair price' (stated conditions, no saved rules)", async () => {
    const { fitFacts, DEFAULT_RULES } = await import("@/lib/rules/rules");
    const fitCar = fitFacts({
      year: 2015, make: "TOYOTA", model: "Camry Hybrid", hybrid: true, price: 7_995, color: "silver", adTitle: "unknown", adAccident: "none",
      report: { damage: "unknown", title: "unknown" }, sellerSaysAccident: null, feed: { name: "Auto.dev", accidentCount: 1 },
    });
    const camry = { ...ctx, price: 7_995, auctionSold: null, estimate: { low: 7_200, high: 9_800, label: "Fair price", open: 7_700, walk: 7_995, basis: "similar cars" }, fitCar };
    const q = "is this a good deal for a clean-title, no-accident buyer under $15k?";
    expect(routeMessage(q, VIN)).toMatchObject({ kind: "intent", intent: "price" });
    const r = answerIntent("price", camry, q);
    expect(r.text).toBe("No, not for what you asked for. No accidents: accident reported (Auto.dev listing data: 1 reported).");
    expect(r.points[0]).toBe("Not known yet: Clean title: no title status on record yet: ask for a history report.");
    expect(r.points[1]).toMatch(/^Fair price: \$7,995 is within/);
    // His saved rules say the same without being asked, and a plain question about the message isn't changed.
    expect(answerIntent("price", { ...camry, rules: DEFAULT_RULES }, "is the price fair?").text).toMatch(/^No, not for your rules\. No accidents/);
    expect(answerIntent("price", camry, "is the price fair?").text).toMatch(/^Fair price/);
    expect(answerIntent("seller", { ...camry, rules: DEFAULT_RULES }, "what should I ask?").text).not.toMatch(/your rules/);
  });

  it("small talk shows what you can do", () => {
    expect(SMALL_TALK.points.length).toBe(3);
  });
});

describe("the seller's words quoted on one line are recorded, not just answered (Dec 16 review)", () => {
  it("routes a labelled seller line as a chat, with the label taken off", () => {
    const r = routeMessage("Seller: I need a $500 deposit on Zelle before I show you the car", VIN);
    expect(r).toMatchObject({ kind: "chat", seller: "I need a $500 deposit on Zelle before I show you the car" });
    expect(routeMessage("Me: is the title clean?\nSeller: yes, in my name", VIN)).toMatchObject({ kind: "chat", seller: "yes, in my name" });
    // A plain question or a fact stays what it was.
    expect(routeMessage("is a $500 deposit on Zelle normal?", VIN).kind).not.toBe("chat");
    expect(routeMessage("he'd take 8,000", VIN).kind).not.toBe("chat");
  });
});

describe("what you told VinVerdict is kept on this device, per car, for a week", () => {
  it("is kept per ad: another seller's ad for the same VIN starts clean (Dec 16 review, test isolation)", async () => {
    const { parseListing } = await import("@/lib/listing/parse");
    const { sellerPrint, toldKey } = await import("./store");
    const ad = (s: string) => parseListing(s);
    const first = ad(`2016 Toyota Camry SE\nPrice $8,900\n124,300 miles\nPrivate seller, Newark NJ 07102. Call 973-555-0142. VIN ${VIN}`);
    const again = ad(`2016 Toyota Camry SE\n$8,400 (price drop)\n124,300 miles\nPrivate seller, Newark NJ 07102. Call 973-555-0142. VIN ${VIN}`);
    const other = ad(`2016 Toyota Camry SE\nPrice $8,500\n124,900 miles\nDealer: Route 1 Auto Sales, Edison NJ 08817. Call 732-555-0199. VIN ${VIN}`);
    expect(toldKey(VIN, "x", sellerPrint(again))).toBe(toldKey(VIN, "y", sellerPrint(first)));
    expect(toldKey(VIN, "x", sellerPrint(other))).not.toBe(toldKey(VIN, "x", sellerPrint(first)));
    expect(toldKey(VIN, "x", sellerPrint(first)).startsWith(`vv-told:${VIN}:`)).toBe(true);
  });

  it("saves, loads, expires and survives blocked storage", async () => {
    const { loadTold, saveTold, toldKey } = await import("./store");
    const mem = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) });
    const key = toldKey(VIN, "x");
    expect(key).toBe(`vv-told:${VIN}`);
    expect(toldKey(null, "some ad")).toBe(toldKey(null, "some ad"));
    const told: Told[] = [{ id: "1", label: "Sold at auction for $9,100", facts: factsFromSentence(SAID.auction) }];
    saveTold(key, told, 1_000);
    expect(loadTold(key, 2_000)).toEqual(told);
    expect(loadTold(key, 1_000 + 8 * 86_400_000)).toEqual([]);
    saveTold(key, [], 3_000);
    expect(mem.has(key)).toBe(false);
    mem.set(key, "{not json");
    expect(loadTold(key)).toEqual([]);
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); }, removeItem: () => {} });
    expect(loadTold(key)).toEqual([]);
    expect(() => saveTold(key, told)).not.toThrow();
    vi.unstubAllGlobals();
  });
});

describe("facts are about this car, not the buyer's driving or another car (sweep 2026-11-13)", () => {
  const read = (t: string) => factsFromSentence(t).map((f) => `${f.kind}=${"value" in f ? f.value : ""}`);
  it.each([
    ["I drive 15,000 miles a year", []],
    ["the timing belt was replaced at 90,000 miles", []],
    ["it's 300 miles away", []],
    ["my last car had an accident", []],
    ["I offered 13,000 and he said no", []],
    ["it has 98,000 miles, timing belt done at 90,000 miles", ["miles=98000"]],
    ["oil changed every 5,000 miles, it has 80k miles", ["miles=80000"]],
    ["it's at 126k miles", ["miles=126000"]],
    ["he dropped the price to 13,900", ["price=13900"]],
    ["she lowered it to 12,500", ["price=12500"]],
    ["price dropped to $12,900", ["price=12900"]],
    ["the car had an accident in 2019", ["accident=reported"]],
  ] as [string, string[]][])("%s → %j", (t, want) => expect(read(t)).toEqual(want));
});

describe("the seller's price, said the ways buyers relay it; the buyer's own offer never is (sweep 2026-11-13)", () => {
  const price = (t: string) => factsFromSentence(t).find((f) => f.kind === "price")?.value ?? null;
  it.each([
    ["he said 13k is his lowest", 13_000],
    ["she said 12,500 is the lowest she'll go", 12_500],
    ["lowest he'll go is 12,800", 12_800],
    ["he won't go below 13,000", 13_000],
    ["he can't go under 12k", 12_000],
    ["his bottom line is 12,900", 12_900],
    ["the dealer said 15,999 plus fees", 15_999],
    ["they knocked it down to 14,200", 14_200],
    ["he accepted my offer of 12,000", 12_000],
    ["he countered at 13,400", 13_400],
    ["he countered my 12k at 13,400", 13_400],
    ["dealer came back with 14,800", 14_800],
    ["he'd take 13 grand", 13_000],
  ])("%s → %d", (t, want) => expect(price(t)).toBe(want));
  it.each([
    "my final offer is 12,000", "my best offer is 12k", "I countered at 12,500", "I came back with 12,200", "we countered at 12,000",
    "the lowest I can pay is 11,000", "I won't go above 12k", "my budget is 13 grand", "they knocked 500 off", "out the door 16,200",
  ])("%s → no price", (t) => expect(price(t)).toBeNull());
});
