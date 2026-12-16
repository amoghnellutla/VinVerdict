import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Analysis } from "@/lib/analyze";
import { readProof } from "@/lib/evidence/parse";
import { parseListing } from "@/lib/listing/parse";
import { answerIntent, followUps, smallTalk, starters, type PageContext } from "./answers";
import { checkReplies } from "@/lib/seller-replies";
import { applyTold, toldReplies, type Told } from "./apply";
import { factsFromSentence } from "./facts";
import { knowsList, type KnowsInput } from "./knows";
import { milesAgree } from "./odometer";
import { routeMessage } from "./route";

const VIN = "4T1B11HK8JU145889";

const ctx: PageContext = {
  car: "2018 Toyota Camry LE", vin: VIN, make: "Toyota", verdict: { title: "Worth investigating", text: "Nothing wrong found in what was checked." },
  auctionDate: "10/14/2026", otherListing: null, leverage: [], stops: [], checks: [], unknowns: [], price: 14_995,
  estimate: { low: 14_000, high: 15_700, label: "Fair", open: 13_400, walk: 15_200 }, auctionSold: 9_100, priced: true, historyRead: false,
  carfax: null, recalls: 3, recallLookup: "https://www.toyota.com/recall", sellerMessage: "Hi", dealer: true, otd: null, fuel: null,
  trust: { stops: [], checks: [] }, seller: { name: null, type: "dealer", place: null, listings: null, sellers: [] }, feedHistory: [], replyTips: [], mileage: { miles: 126_360, age: 8 }, problems: { complaints: 412, top: [{ area: "AIR BAGS", count: 90 }, { area: "ELECTRICAL SYSTEM", count: 61 }], known: [] },
};

describe("What VinVerdict knows (the checklist under the verdict)", () => {
  const empty: KnowsInput = {
    car: null, vin: null, price: null, miles: null, history: null, carfax: null, estimate: null, listings: null,
    recallsChecked: false, recalls: null, recallLookup: null, sellerAnswers: 0, auctionSold: null,
  };

  it("with nothing known, every item says what to do next", () => {
    const k = knowsList(empty);
    expect(k.filter((x) => x.done)).toHaveLength(0);
    expect(k.find((x) => x.key === "price")?.action).toMatchObject({ kind: "tell", prefill: "They're asking $" });
    expect(k.find((x) => x.key === "history")?.action).toMatchObject({ kind: "attach" });
    // No VIN: the price check can't run, so a guide value is asked for instead.
    expect(k.find((x) => x.key === "estimate")?.action).toMatchObject({ kind: "tell", prefill: "KBB private party value $" });
  });

  it("fills in from the page, and a known auction sale is said without pretending it's an estimate", () => {
    const k = knowsList({ ...empty, car: "2018 Toyota Camry LE", vin: VIN, price: 14_995, miles: 126_357, auctionSold: 9_100, history: { damage: "No accidents reported", title: "Clean title", owners: 2 } });
    expect(k.filter((x) => x.done).map((x) => x.key)).toEqual(["vin", "price", "miles", "history"]);
    expect(k.find((x) => x.key === "history")?.detail).toBe("No accidents reported, Clean title, 2 owners");
    expect(k.find((x) => x.key === "estimate")).toMatchObject({ done: false, detail: "Sold at auction for $9,100; not compared yet", action: { kind: "go", target: "#price-check" } });
    // A lean price check (no listing history) doesn't offer the same check again; no VIN, no lookup.
    expect(knowsList({ ...empty, vin: VIN, priced: true }).find((x) => x.key === "listings")).toMatchObject({ detail: "Not looked up in this check", action: null });
    expect(knowsList(empty).find((x) => x.key === "listings")?.detail).toBe("Needs the VIN");
    expect(knowsList({ ...empty, feedHistory: ["History shows 1 accident"] }).find((x) => x.key === "history")?.detail).toBe("Known so far: History shows 1 accident; the report has the details");
    // The inspection is never ticked by VinVerdict: only the buyer's mechanic can do it.
    expect(k.find((x) => x.key === "inspection")?.done).toBe(false);
  });
});

describe("miles agree across independent sources", () => {
  it("says so when the listing, auction record and Carfax line up", () => {
    const hit = milesAgree([{ source: "This listing", miles: 126_360 }, { source: "Auction record", miles: 126_360 }, { source: "Carfax", miles: 126_357 }]);
    expect(hit).toMatchObject({ id: "miles-agree", action: "info", title: "Miles agree across 3 sources (126,357–126,360 miles)" });
    expect(hit?.reason).toContain("Still check the dashboard matches");
  });

  it("needs two different sources; one source said twice isn't agreement", () => {
    expect(milesAgree([{ source: "This listing", miles: 126_360 }])).toBeNull();
    expect(milesAgree([{ source: "Carfax", miles: 126_360 }, { source: "Carfax", miles: 126_360 }])).toBeNull();
  });

  it("stays quiet when readings are far apart (other checks raise that) or missing", () => {
    expect(milesAgree([{ source: "This listing", miles: 98_000 }, { source: "Auction record", miles: 126_360 }])).toBeNull();
    expect(milesAgree([{ source: "This listing", miles: 0 }, { source: "Carfax", miles: 126_357 }])).toBeNull();
  });

  it("normal driving between readings still agrees (within 3% or 1,000 miles)", () => {
    expect(milesAgree([{ source: "Auction record", miles: 120_000 }, { source: "This listing", miles: 123_500 }])?.id).toBe("miles-agree");
    expect(milesAgree([{ source: "Auction record", miles: 20_000 }, { source: "This listing", miles: 20_900 }])?.id).toBe("miles-agree");
    expect(milesAgree([{ source: "Auction record", miles: 20_000 }, { source: "This listing", miles: 21_500 }])).toBeNull();
  });
});

describe("the dealer's Carfax page (case 34)", () => {
  it("reads the odometer from the header line (126,357 mi | VIN)", () => {
    const read = readProof(readFileSync("src/lib/assistant/fixtures/carfax-case34.txt", "utf8"));
    expect(read.source).toBe("carfax");
    expect(read.odometer?.miles).toBe(126_357);
    expect(read.owners).toBe(2);
  });
});

describe("quick starts fit the page", () => {
  it("offers the negotiation question once there's a price and names the recall count", () => {
    expect(starters(ctx)).toEqual(["What's next?", "What should I offer?", "Is the price fair?", "What should I ask the seller?"]);
    expect(starters({ ...ctx, price: null, estimate: null, auctionSold: null })).toEqual(["What's next?", "Is the price fair?", "What should I ask the seller?", "Are the 3 recalls fixed?"]);
    expect(starters({ ...ctx, price: null, estimate: null, auctionSold: null, recalls: 1 })).toContain("Is the recall fixed?");
    // A listing with serious warnings: no negotiating button, the scam question instead.
    expect(starters({ ...ctx, trust: { stops: ["Gift card payment"], checks: [] } }).slice(0, 2)).toEqual(["What's next?", "Is this a scam?"]);
  });

  it("every quick start is answered from the page (never small talk, never the AI)", () => {
    for (const c of [ctx, { ...ctx, price: null, estimate: null, auctionSold: null }, { ...ctx, price: null, estimate: null, auctionSold: null, recalls: 1 }]) {
      for (const s of starters(c)) expect(routeMessage(s, VIN).kind, s).toBe("intent");
    }
  });

  it("'What should I offer?' gives an opening price, a walk-away price and a message to copy", () => {
    const r = answerIntent("offer", ctx);
    expect(r.text).toContain("$13,400");
    expect(r.text).toContain("don't pay more than the asking price ($14,995)");
    expect(r.actions.find((a) => a.kind === "copy")).toBeTruthy();
  });
});

describe("scam, seller and everyday questions are answered from the page", () => {
  const scamCtx: PageContext = { ...ctx, auctionSold: null, price: 4_500, estimate: { low: 15_100, high: 19_300, label: "Great deal", open: 4_500, walk: 4_500 }, trust: { stops: ["Gift card payment", "Shipping only"], checks: [] } };

  it("routes scam, seller and thanks messages without the AI", () => {
    for (const q of ["is this a scam?", "is it legit", "is the seller legit?", "is this a fake listing"]) expect(routeMessage(q, VIN), q).toEqual({ kind: "intent", intent: "scam" });
    for (const q of ["who is the seller?", "who's selling it", "tell me about the dealer", "is it a dealer or private seller?"]) expect(routeMessage(q, VIN), q).toEqual({ kind: "intent", intent: "who" });
    expect(smallTalk("thanks!").text).toMatch(/^You're welcome/);
    expect(smallTalk("hello").text).toMatch(/^Tell VinVerdict anything/);
  });

  it("a scam ad: every answer says don't pay, and the price isn't called a deal", () => {
    expect(answerIntent("scam", scamCtx).text).toBe("Treat it as a scam until it's proven otherwise. VinVerdict found serious warning signs: Gift card payment; Shipping only.");
    expect(answerIntent("offer", scamCtx).quote).toBeUndefined();
    expect(answerIntent("offer", scamCtx).text).toMatch(/^Don't make an offer/);
    expect(answerIntent("price", scamCtx).text).toContain("a price this low is the bait");
    const next = answerIntent("next", scamCtx);
    expect(next.points[0]).toContain("Don't send any money");
    expect(next.points.join(" ")).not.toMatch(/Great deal|Carfax/);
  });

  it("no scam signs: says so without calling it safe, and gives the safe way to pay", () => {
    const r = answerIntent("scam", ctx);
    expect(r.text).toBe("No scam signs in what was checked. That isn't proof, so pay the safe way:");
    expect(r.points.join(" ")).toContain("cashier's check");
  });

  it("the price answer answers the question first", () => {
    expect(answerIntent("price", { ...ctx, price: 21_734, estimate: { low: 16_200, high: 21_200, label: "Overpriced", open: 18_000, walk: 21_200 } }).text).toBe("Overpriced: $21,734 is $534 above similar cars ($16,200–$21,200).");
    expect(answerIntent("price", ctx).text).toBe("Fair: $14,995 is within what similar cars ask ($14,000–$15,700).");
  });

  it("who is the seller, and what listing data already shows about its history", () => {
    const c = { ...ctx, seller: { name: "Piazza Honda", type: "dealer" as const, place: "Philadelphia, PA", listings: 3, sellers: ["Piazza Honda", "Fast Track Motors"] }, feedHistory: ["History shows 1 accident"] };
    expect(answerIntent("who", c).text).toBe("Piazza Honda, a dealer in Philadelphia, PA.");
    expect(answerIntent("who", c).points[0]).toBe("Listing data shows 2 sellers for this VIN: Piazza Honda, Fast Track Motors.");
    expect(answerIntent("history", c).text).toMatch(/^Already known from the ad and listing data: History shows 1 accident\./);
    expect(answerIntent("history", c).points[0]).toContain("never clears a car");
  });

  it("one recall reads as one recall", () => {
    expect(answerIntent("next", { ...ctx, recalls: 1 }).points.join(" ")).toContain("Check whether the recall for this model year is still open");
  });
});

describe("common problems and reliability, from NHTSA and the known-issue list", () => {
  it("routes the everyday phrasings here instead of to the AI", () => {
    for (const q of ["what are common problems with this car", "is the camry reliable?", "how long will it last?", "what should I watch out for", "known issues?"]) expect(routeMessage(q, VIN), q).toEqual({ kind: "intent", intent: "problems" });
  });

  it("answers with the complaint count and areas, the known issues, and no promise about lifespan", () => {
    const r = answerIntent("problems", { ...ctx, problems: { complaints: 412, top: [{ area: "AIR BAGS", count: 90 }, { area: "ELECTRICAL SYSTEM", count: 61 }], known: ["Oil burning (2.4 L 2AZ engine)"] } });
    expect(r.text).toBe("What's known about the 2018 Toyota Camry LE:");
    expect(r.points[0]).toBe("Known for this model year: Oil burning (2.4 L 2AZ engine). It's on your inspection list.");
    expect(r.points[1]).toMatch(/^412 owner complaints to NHTSA for this model year, most about air bags \(90\), electrical system \(61\)\. More cars sold/);
    expect(r.points.join(" ")).not.toMatch(/\d+ (?:years|more miles)/);
  });
});

describe("facts a buyer hears from the seller", () => {
  it("the latest price counts, and a deposit or an amount off is never the price", () => {
    expect(factsFromSentence("asking 14,995 but they said 14,500 cash").find((f) => f.kind === "price")?.value).toBe(14_500);
    expect(factsFromSentence("she said she'd take 13,500")[0]).toMatchObject({ kind: "price", value: 13_500 });
    expect(factsFromSentence("they'd take $500 off").filter((f) => f.kind === "price")).toEqual([]);
    expect(factsFromSentence("he wants $500 deposit").filter((f) => f.kind === "price")).toEqual([]);
    expect(factsFromSentence("he wants 12000 cash")[0]).toMatchObject({ kind: "price", value: 12_000 });
  });

  it("doc fee, rental use, and accident wording", () => {
    expect(factsFromSentence("the dealer added a $899 doc fee")).toMatchObject([{ kind: "docFee", value: 899 }]);
    expect(factsFromSentence("it was a rental")).toMatchObject([{ kind: "usage", value: "rental" }]);
    expect(factsFromSentence("it's not a rental")).toEqual([]);
    expect(factsFromSentence("accident-free, one owner").find((f) => f.kind === "accident")?.value).toBe("none");
    expect(factsFromSentence("carfax says 1 accident").find((f) => f.kind === "accident")?.value).toBe("reported");
  });

  it("a doc fee and rental use change the car the page shows", () => {
    const base = { text: VIN, listing: parseListing(VIN), vinCheck: null, decoded: null } as unknown as Analysis;
    const a = applyTold(base, [{ id: "1", label: "x", facts: [...factsFromSentence("doc fee is 499"), ...factsFromSentence("it was a rental")] }]);
    expect(a.listing).toMatchObject({ docFee: 499, usage: "rental" });
  });

  it("what the seller said is checked like their reply (chips carry it, Undo drops it)", () => {
    const told: Told[] = [{ id: "1", label: "Seller", reply: "he won't let my mechanic inspect it" }, { id: "2", label: "Seller", reply: "the title is in his brother's name" }];
    const hits = checkReplies(toldReplies(told), parseListing("2018 Toyota Camry LE $14,995")).map((h) => h.id);
    expect(hits).toEqual(expect.arrayContaining(["msg-no-inspection", "msg-curbstoning"]));
    expect(toldReplies(told.slice(1))).not.toContain("mechanic");
  });

  it("visiting the car: a checklist with this VIN, and a warning first for a scam ad", () => {
    const r = answerIntent("visit", ctx);
    expect(r.points.join(" ")).toContain(`Match the VIN on the dashboard and on the driver's door sticker to ${VIN}`);
    expect(answerIntent("visit", { ...ctx, trust: { stops: ["Gift card payment"], checks: [] } }).text).toMatch(/^Don't go yet/);
    expect(smallTalk("I bought it!").text).toBe("Congratulations. Three things for the first week:");
  });
});

describe("a ZIP you tell VinVerdict is yours, not the car's", () => {
  it("doesn't move the car's location", () => {
    const base = { text: VIN, listing: { ...parseListing(VIN), zip: "19103" }, vinCheck: null, decoded: null } as unknown as Analysis;
    const told: Told[] = [{ id: "1", label: "zip", facts: factsFromSentence("my zip is 08540") }];
    expect(told[0].facts?.[0]).toMatchObject({ kind: "zip", value: "08540" });
    expect(applyTold(base, told).listing.zip).toBe("19103");
  });
});

describe("the conversation is kept on this device", () => {
  it("saves and loads the last messages per car, without screenshot links, and expires after 7 days", async () => {
    const mem = new Map<string, string>();
    const ls = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
    (globalThis as { localStorage?: unknown }).localStorage = ls;
    const { loadThread, saveThread } = await import("./store");
    saveThread("vv-told:X", [{ id: "1", who: "you", text: "is it a scam?" }, { id: "2", who: "vv", text: "No scam signs", read: { text: "r", label: "l", thumb: "blob:x" } }], 1_000);
    const back = loadThread("vv-told:X", 2_000);
    expect(back.map((m) => m.text)).toEqual(["is it a scam?", "No scam signs"]);
    expect(back[1]).not.toHaveProperty("read");
    expect(loadThread("vv-told:X", 1_000 + 8 * 86_400_000)).toEqual([]);
    saveThread("vv-told:X", [], 3_000);
    expect(mem.has("vv-told:X:thread")).toBe(false);
    delete (globalThis as { localStorage?: unknown }).localStorage;
  });
});

describe("follow-up questions", () => {
  const intents = ["overview", "next", "price", "offer", "seller", "scam", "who", "history", "recalls", "problems", "visit", "costs", "fuel", "auction"];
  it("every suggestion is answered from the page by the intent it's meant for", () => {
    for (const i of intents) for (const q of followUps(i, ctx)) {
      const want: Record<string, string> = {
        "What should I offer?": "offer", "Is this a scam?": "scam", "How much out the door?": "costs", "What should I ask the seller?": "seller",
        "What should I check when I see it?": "visit", "What's next?": "next", "Who is the seller?": "who", "Any recalls?": "recalls",
        "What are common problems?": "problems", "What's the gas mileage?": "fuel",
      };
      expect(routeMessage(q, VIN), `${i}: ${q}`).toEqual({ kind: "intent", intent: want[q] });
    }
  });
  it("never suggests negotiating on a listing with serious warnings, or an offer with no price at all", () => {
    const scam = { ...ctx, trust: { stops: ["Gift card payment"], checks: [] } };
    for (const i of intents) expect(followUps(i, scam), i).not.toContain("What should I offer?");
    expect(followUps("price", { ...ctx, price: null, estimate: null, auctionSold: null })).not.toContain("What should I offer?");
  });
});

describe("the message to the seller", () => {
  it("can be copied right in the conversation, and on a listing with serious warnings it says not to pay first", () => {
    const r = answerIntent("seller", { ...ctx, sellerMessage: "Hi, is the title in your name?" });
    expect(r.quote).toBe("Hi, is the title in your name?");
    expect(r.actions[0]).toEqual({ kind: "copy", label: "Copy the message", text: "Hi, is the title in your name?" });
    expect(answerIntent("seller", { ...ctx, trust: { stops: ["Gift card payment"], checks: [] } }).text).toMatch(/^Don't send money/);
  });
});

describe("no price check left (or no VIN): a guide value is the way in", () => {
  it("the price and offer answers point to Edmunds and KBB", () => {
    const c = { ...ctx, estimate: null, auctionSold: null, priced: false };
    const price = answerIntent("price", c);
    expect(price.points.join(" ")).toContain("Or, with no quota at all: look it up on Edmunds or KBB");
    expect(price.actions.map((a) => a.label)).toEqual(["Run the price check", "Edmunds appraisal", "Kelley Blue Book"]);
    expect(answerIntent("price", { ...c, vin: null }).actions.map((a) => a.label)).toEqual(["Edmunds appraisal", "Kelley Blue Book"]);
    expect(answerIntent("offer", c).points.join(" ")).toContain("tell me a KBB or Edmunds value");
  });
});

describe("is that a lot of miles?", () => {
  it("compares with a typical car's 13,500 a year (FHWA), and never as a verdict on its own", () => {
    const r = answerIntent("miles", ctx);
    expect(r.text).toBe("126,360 miles over about 8 years is about 15,800 a year: above average. A typical car does about 13,500 a year (FHWA).");
    expect(r.points.join(" ")).toContain("service records");
    expect(answerIntent("miles", { ...ctx, mileage: { miles: 190_000, age: 5 } }).text).toContain("very high");
    expect(answerIntent("miles", { ...ctx, mileage: { miles: 1_500, age: 6 } }).points.join(" ")).toContain("rolled-back odometer");
    expect(answerIntent("miles", { ...ctx, mileage: { miles: null, age: 8 } }).text).toMatch(/^The miles aren't known yet/);
  });
});

describe("the VIN for an ad that had none", () => {
  it("is added to this ad (re-checked), a typo is caught by the check digit, and another car's VIN stays another car", () => {
    expect(routeMessage("the vin is 4T1B11HK8JU145889", null)).toEqual({ kind: "add-vin", vin: VIN, problem: null });
    expect(routeMessage("4T1B11HK8JU145889", null)).toEqual({ kind: "add-vin", vin: VIN, problem: null });
    const typo = routeMessage("VIN: 4T1B11HK9JU145889", null);
    expect(typo.kind).toBe("add-vin");
    expect(typo.kind === "add-vin" && typo.problem).toContain("check digit");
    expect(routeMessage("here's the vin 2HGFC2F69KH512345", VIN)).toEqual({ kind: "other-car", vin: "2HGFC2F69KH512345" });
    expect(routeMessage("the vin is 4T1B11HK8JU145889", VIN)).toEqual({ kind: "small-talk" });
  });
});

describe("several questions in one message", () => {
  it("each one is answered, in order, without the AI", () => {
    expect(routeMessage("is the price fair and is it a scam?", VIN)).toEqual({ kind: "intents", intents: ["price", "scam"] });
    expect(routeMessage("What should I offer? Any recalls?", VIN)).toEqual({ kind: "intents", intents: ["offer", "recalls"] });
    expect(routeMessage("how much out the door and what's the gas mileage", VIN)).toEqual({ kind: "intents", intents: ["costs", "fuel"] });
    // One question stays one answer.
    expect(routeMessage("is the price fair?", VIN)).toEqual({ kind: "intent", intent: "price" });
  });
});

describe("miles from a history report when the ad has none", () => {
  it("are known, and say where they came from", () => {
    const base: KnowsInput = { car: null, vin: VIN, price: null, miles: 126_357, milesFrom: "Carfax's last reading", history: null, carfax: null, estimate: null, listings: null, recallsChecked: false, recalls: null, recallLookup: null, sellerAnswers: 0, auctionSold: null };
    expect(knowsList(base).find((x) => x.key === "miles")).toMatchObject({ done: true, detail: "126,357 miles (Carfax's last reading)" });
  });
});

describe("what the seller said is checked against the ad, not against itself", () => {
  it("a seller's different miles, a branded title or an accident still raise the mismatch", () => {
    const ad = { text: "x", listing: parseListing("2018 Toyota Camry LE $14,995 126,000 miles clean title no accidents"), vinCheck: null, decoded: null } as unknown as Analysis;
    const said: Told[] = ["he says it has 140k miles", "the dealer says the title is rebuilt", "they said it was in a minor accident"].map((m, i) => ({ id: String(i), label: m, reply: m, facts: factsFromSentence(m) }));
    // The car the page shows takes the seller's bad news (a rebuilt title); their different miles keep both readings, not sure…
    expect(applyTold(ad, said).listing).toMatchObject({ miles: null, unsure: [{ field: "miles", values: [126_000, 140_000] }], titleStatus: "rebuilt" });
    // …but the mismatch is checked against the ad (what Result does).
    const adSide = applyTold(ad, said.filter((t) => !t.reply)).listing;
    expect(checkReplies(toldReplies(said), adSide).map((h) => h.id)).toEqual(expect.arrayContaining(["msg-story-miles", "msg-story-title", "msg-story-accident"]));
  });
});

describe("a mileage question with its own number", () => {
  it("answers for the number asked, and says what this car has", () => {
    const r = answerIntent("miles", { ...ctx, mileage: { miles: 31_000, age: 7 } }, "is 100k miles a lot?");
    expect(r.text).toBe("100,000 miles on a car this age (about 7 years) would be about 14,300 a year: about average. A typical car does about 13,500 a year (FHWA).");
    expect(r.points[0]).toBe("This car has 31,000 miles (about 4,400 a year).");
    // The car's own number (or close to it) is just this car's answer.
    expect(answerIntent("miles", ctx, "is 126k miles too much?").text).toMatch(/^126,360 miles over about 8 years/);
  });
});

describe("a screenshot VinVerdict can't place", () => {
  it("is never sent to the AI as if it were a typed question", async () => {
    const { screenshotFit } = await import("./route");
    const fit = (t: string) => screenshotFit(routeMessage(t, VIN), t);
    // Barely any text: ask for a better screenshot.
    expect(fit("~ ;; 12 ^^ ok")).toBe("unreadable");
    // Readable, but only *looks* like a question or chit-chat: ask what it is.
    expect(fit("Yes its available. Im out of the country right now, my shipping agent will deliver it to you once the deposit clears")).toBe("unclear");
    expect(fit("What do you think about the price of this car, any problems with the engine reported")).toBe("unclear");
    // Clear on its own: handled directly.
    expect(fit(readFileSync("src/lib/assistant/fixtures/carfax-case34.txt", "utf8"))).toBe("ok");
    expect(fit("Me: is it available?\nSeller: yes but send a $500 deposit by zelle first\nMe: can I see it?\nSeller: no, I'm deployed overseas")).toBe("ok");
  });
});

describe("the free NICB check", () => {
  it("is in the checklist with its link, and ticks when a result is attached", () => {
    const base: KnowsInput = { car: null, vin: VIN, price: null, miles: null, history: null, carfax: null, estimate: null, listings: null, recallsChecked: false, recalls: null, recallLookup: null, sellerAnswers: 0, auctionSold: null, nicbLink: "https://www.nicb.org/vincheck" };
    expect(knowsList(base).find((x) => x.key === "nicb")).toMatchObject({ done: false, action: { kind: "link", href: "https://www.nicb.org/vincheck" } });
    expect(knowsList({ ...base, nicb: "clear" }).find((x) => x.key === "nicb")).toMatchObject({ done: true, detail: "NICB: no theft or total-loss record" });
    expect(knowsList({ ...base, vin: null }).find((x) => x.key === "nicb")?.action).toBeNull();
  });
  it("the history answer points to it", () => {
    const r = answerIntent("history", { ...ctx, nicbLink: "https://www.nicb.org/vincheck" });
    expect(r.actions.map((a) => a.label)).toContain("Free NICB check");
  });
});

describe("your mechanic's inspection", () => {
  it("is read from what you say: passed, or what it found (questions and the inspection list aren't)", () => {
    expect(factsFromSentence("my mechanic said it's fine")).toMatchObject([{ kind: "inspection", value: "passed" }]);
    expect(factsFromSentence("inspection went well, no issues")).toMatchObject([{ kind: "inspection", value: "passed" }]);
    expect(factsFromSentence("mechanic found worn front brakes and an oil leak, about $900 to fix")).toMatchObject([{ kind: "inspection", value: "issues", quote: "worn front brakes and an oil leak, about $900 to fix" }]);
    expect(factsFromSentence("should I get an inspection?")).toEqual([]);
    expect(factsFromSentence("see the inspection list")).toEqual([]);
  });

  it("ticks the checklist, and its findings lead the offer in the buyer's own words", () => {
    const k: KnowsInput = { car: null, vin: VIN, price: null, miles: null, history: null, carfax: null, estimate: null, listings: null, recallsChecked: false, recalls: null, recallLookup: null, sellerAnswers: 0, auctionSold: null };
    expect(knowsList(k).find((x) => x.key === "inspection")?.action).toMatchObject({ kind: "tell", prefill: "My mechanic found " });
    expect(knowsList({ ...k, inspection: { status: "passed", note: "it's fine" } }).find((x) => x.key === "inspection")).toMatchObject({ done: true, detail: "Passed (as you told VinVerdict)" });
    const r = answerIntent("offer", { ...ctx, inspection: { status: "issues", note: "worn front brakes and an oil leak." } });
    expect(r.points.join(" ")).toContain("Your mechanic's findings come first: worn front brakes and an oil leak.");
    expect(r.quote).toContain("Having had it inspected: my mechanic found worn front brakes and an oil leak");
    // Already inspected: the message doesn't ask to inspect it again.
    expect(r.quote).not.toMatch(/I'd like my own mechanic to inspect/);
  });
});

describe("the recall answer", () => {
  it("says what the recalls are about, and that open ones are fixed free", () => {
    const r = answerIntent("recalls", { ...ctx, recalls: 3, recallAreas: "fuel system, gasoline: delivery: fuel pump (3 recalls)" });
    expect(r.text).toBe("3 recalls on record for this model year: fuel system, gasoline: delivery: fuel pump (3 recalls).");
    expect(r.points.join(" ")).toContain("fixed free at any dealer of the brand");
    expect(answerIntent("recalls", { ...ctx, recalls: 3, recallsChecked: true }).points[0]).toContain("A recall check for this VIN is in Check it yourself");
  });
});

describe("recall parts in plain words", () => {
  it("groups by the main part, with counts and the don't-drive flag", async () => {
    const { plainRecallAreas } = await import("@/lib/report/markdown");
    const r = [
      { component: "AIR BAGS:SIDE/WINDOW" }, { component: "AIR BAGS:KNEE BOLSTER", parkIt: true },
      { component: "SERVICE BRAKES, HYDRAULIC:ANTILOCK/TRACTION CONTROL" },
    ] as unknown as Parameters<typeof plainRecallAreas>[0];
    expect(plainRecallAreas(r)).toBe("air bags (2 recalls) (don't drive it until fixed); service brakes");
  });
});

describe("gibberish in the conversation box", () => {
  it("says it didn't understand (a greeting still gets the help)", () => {
    expect(smallTalk("asdf qwe zzz").text).toMatch(/^Didn't understand that/);
    expect(smallTalk("hello").text).toMatch(/^Tell VinVerdict anything/);
  });
});

describe("crash stars and insurance: from the page, no invented numbers", () => {
  it("the crash stars NHTSA gave, version by version", () => {
    const r = answerIntent("safety", { ...ctx, crash: [{ version: "4 DR FWD", overall: 5, front: 4, side: 5, rollover: 4 }] });
    expect(r.text).toBe("NHTSA crash-test stars: 5 of 5 overall.");
    expect(r.points[0]).toBe("4 DR FWD: overall 5, front 4, side 5, rollover 4.");
  });
  it("not rated, or couldn't be loaded: said plainly, no stars made up", () => {
    expect(answerIntent("safety", { ...ctx, crash: [] }).text).toMatch(/^NHTSA hasn't crash-tested this model year/);
    expect(answerIntent("safety", { ...ctx, crash: null }).text).toMatch(/couldn't be loaded/);
  });
  it("insurance: no number, how to get a real quote", () => {
    const r = answerIntent("costs", ctx, "how much will insurance cost");
    expect(r.text).toMatch(/^Insurance isn't in VinVerdict's numbers/);
    expect(`${r.text} ${r.points.join(" ")}`).not.toMatch(/\$\d+ (?:a|per) (?:month|year)/);
  });
});

describe("stolen or flooded: the free NICB check, by VIN", () => {
  it("leads with NICB when there's a VIN", () => {
    const r = answerIntent("history", { ...ctx, nicbLink: "https://www.nicb.org/vincheck" }, "was it ever stolen");
    expect(r.text).toMatch(/^Reported thefts and insurance total losses/);
    expect(r.actions[0]).toMatchObject({ kind: "link", label: "Free NICB check" });
  });
  it("an ordinary history question keeps the history answer", () => {
    expect(answerIntent("history", { ...ctx, nicbLink: "https://www.nicb.org/vincheck" }, "how many owners").text).not.toMatch(/^Reported thefts/);
  });
});

describe("stolen? with no VIN in the ad", () => {
  it("asks for the VIN instead of a generic history answer", () => {
    const r = answerIntent("history", { ...ctx, vin: null, nicbLink: null }, "was it ever stolen");
    expect(r.text).toMatch(/checked by VIN, and this ad doesn't have one/);
    expect(r.actions[0]).toMatchObject({ kind: "copy" });
  });
});
