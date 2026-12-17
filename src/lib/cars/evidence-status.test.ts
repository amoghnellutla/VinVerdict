import { describe, expect, it } from "vitest";
import { evidenceStatus, groupedTitles, type Fact } from "./evidence-status";

// What the recorded Craigslist Civic and AutoTrader Camry examples save (decision findings by title, the Save card's
// title and accidents with where each came from). Synthetic copies: no VIN, no seller details.
const CIVIC = {
  warnings: ["Title not in seller's name", "Lien on the title", "Rushed sale"],
  titleStatus: "clean" as const,
  titleFrom: "the listing says",
  accident: "unknown" as const,
};
const CAMRY = {
  warnings: ["Accident reported", "Former fleet or commercial car", "History shows 1 accident", "Price already cut from $10,900 to $9,900", "Listed by 2 sellers at once"],
  titleStatus: "unknown" as const,
  accident: "reported" as const,
  accidentFrom: "the listing says",
};
const fact = (facts: Fact[], key: Fact["key"]) => facts.find((f) => f.key === key)!;
const all = (e: ReturnType<typeof evidenceStatus>) => [e.lead ?? "", ...e.facts.flatMap((f) => [f.label, f.text, ...f.sources.map((s) => `${s.from} ${s.said}`)]), ...e.rest].join("\n");

describe("evidenceStatus: one status per fact, each with its sources (NIGHT-04)", () => {
  it("the Craigslist Civic leads with who can sell it and the lien, and keeps the clean title a claim", () => {
    const e = evidenceStatus(CIVIC);
    expect(e.lead).toBe("Verify who can sell this car and how the lien will be cleared.");
    expect(e.facts.map((f) => f.key)).toEqual(["seller", "lien", "title", "accident", "inspection"]);
    expect(fact(e.facts, "title")).toMatchObject({ state: "claimed", text: "Seller claims clean title · Records unchecked" });
    expect(fact(e.facts, "title").sources).toEqual([{ from: "The ad", said: "Clean title" }]);
    expect(fact(e.facts, "seller")).toMatchObject({ state: "check", text: "Title isn't in the seller's name · Ask for the title and the seller's ID" });
    expect(fact(e.facts, "lien")).toMatchObject({ state: "check", text: "Loan on the title · How it will be paid off isn't confirmed" });
    expect(fact(e.facts, "accident")).toMatchObject({ state: "unchecked" });
    expect(fact(e.facts, "inspection")).toMatchObject({ state: "unchecked" });
    expect(e.rest).toEqual(["Rushed sale"]);
  });

  it("never implies fraud or declares who owns the car", () => {
    for (const c of [CIVIC, CAMRY]) {
      const t = all(evidenceStatus(c));
      expect(t).not.toMatch(/fraud|scam|curbston|stolen|owner is|owns the car|not the owner/i);
    }
  });

  it("the lead names only what's in question", () => {
    expect(evidenceStatus({ ...CIVIC, warnings: ["Lien on the title"] }).lead).toBe("Verify how the lien will be cleared.");
    expect(evidenceStatus({ ...CIVIC, warnings: ["Title not in seller's name"] }).lead).toBe("Verify who can sell this car.");
    expect(evidenceStatus({ ...CIVIC, warnings: [] }).lead).toBeNull();
  });

  it("the Camry: the ad's accident and the history data's 1 accident are one fact with both sources", () => {
    const e = evidenceStatus(CAMRY);
    const acc = fact(e.facts, "accident");
    expect(acc.state).toBe("check");
    expect(acc.text).toBe("Accident reported · Details unchecked");
    expect(acc.sources).toEqual([
      { from: "The ad or the seller", said: "Accident reported" },
      { from: "Listing history data", said: "History shows 1 accident" },
    ]);
    expect(e.rest).toEqual(["Former fleet or commercial car", "Price already cut from $10,900 to $9,900", "Listed by 2 sellers at once"]);
    expect(e.lead).toBeNull();
    // No accident label is repeated anywhere else.
    expect(all(e).match(/Accident reported/g)!.length).toBe(2); // the fact's text and the ad's own words
  });

  it("the same report imported twice counts once", () => {
    const e = evidenceStatus({ ...CAMRY, warnings: ["History shows 1 accident", "History shows 1 accident"] });
    expect(fact(e.facts, "accident").sources.filter((s) => s.said === "History shows 1 accident")).toHaveLength(1);
    expect(fact(e.facts, "accident").text).toBe("Accident reported · Details unchecked");
  });

  it("a higher count is kept, never added to the ad's mention", () => {
    const e = evidenceStatus({ ...CAMRY, warnings: ["Accident reported", "History shows 2 accidents"] });
    expect(fact(e.facts, "accident").text).toBe("2 accidents reported · Details unchecked");
  });

  it("dated accidents on different dates stay separate events; the same date twice is one", () => {
    const two = evidenceStatus({ accident: "reported", warnings: ["Accident reported on 2021-03-04", "Accident reported on 2023-07-01"] });
    expect(fact(two.facts, "accident").text).toBe("2 accidents reported · Details unchecked");
    const one = evidenceStatus({ accident: "reported", warnings: ["Accident reported on 2021-03-04", "History report: accident on 2021-03-04"] });
    expect(fact(one.facts, "accident").text).toBe("Accident reported · Details unchecked");
  });

  it("a history report the buyer checked is a record, not a claim", () => {
    const e = evidenceStatus({ warnings: [], titleStatus: "clean", titleFrom: "your history report", accident: "none", accidentFrom: "your history report" });
    expect(fact(e.facts, "title")).toMatchObject({ state: "ok", text: "History report shows a clean title" });
    expect(fact(e.facts, "accident")).toMatchObject({ state: "ok", text: "History report shows no accidents" });
  });

  it("a branded title is bad news whoever reported it, and bad news beats a clean claim", () => {
    expect(fact(evidenceStatus({ warnings: ["Salvage title"], titleStatus: "salvage", titleFrom: "the listing says" }).facts, "title")).toMatchObject({ state: "bad", text: "Salvage title" });
    const washed = evidenceStatus({ ...CIVIC, warnings: ["Title recently moved from another state"] });
    expect(fact(washed.facts, "title")).toMatchObject({ state: "check", text: "Seller claims clean title · Title recently moved from another state" });
    const fed = evidenceStatus({ warnings: ["History shows 1 accident"], accident: "none", accidentFrom: "the listing says" });
    expect(fact(fed.facts, "accident")).toMatchObject({ state: "check", text: "Accident reported · Details unchecked" });
  });

  it("a clean title saved before sources were kept, or typed by the buyer, is still unchecked", () => {
    expect(fact(evidenceStatus({ warnings: [], titleStatus: "clean" }).facts, "title").text).toBe("Saved as clean title · Records unchecked");
    expect(fact(evidenceStatus({ warnings: [], titleStatus: "clean", titleFrom: "you" }).facts, "title").text).toBe("You entered clean title · Records unchecked");
  });

  it("inspection: refused or only after paying is bad, limits are a check", () => {
    expect(fact(evidenceStatus({ warnings: ["Won't allow an inspection"] }).facts, "inspection").state).toBe("bad");
    expect(fact(evidenceStatus({ warnings: ["In their reply: an inspection only after you pay a deposit"] }).facts, "inspection")).toMatchObject({ state: "bad" });
    expect(fact(evidenceStatus({ warnings: ["They limit what you can check"] }).facts, "inspection").state).toBe("check");
  });

  it("a seller's message is named as such", () => {
    const e = evidenceStatus({ warnings: ["In their reply: Lien on the title"] });
    expect(fact(e.facts, "lien").sources).toEqual([{ from: "The seller's messages", said: "In their reply: Lien on the title" }]);
  });
});

describe("groupedTitles: a list of findings with one label per fact (the report's summary rows)", () => {
  it("the ad's accident and the history data's count are one item, saying how many sources", () => {
    expect(groupedTitles(["Accident reported", "Former fleet or commercial car", "History shows 1 accident", "Listed by 2 sellers at once"])).toEqual([
      "Accident reported (2 sources)", "Former fleet or commercial car", "Listed by 2 sellers at once",
    ]);
  });
  it("keeps a higher count, separates different dates, and drops exact repeats", () => {
    expect(groupedTitles(["Accident reported", "History shows 2 accidents"])).toEqual(["2 accidents reported (2 sources)"]);
    expect(groupedTitles(["Accident reported on 2021-03-04", "Accident reported on 2023-07-01"])).toEqual(["2 accidents reported (2 sources)"]);
    expect(groupedTitles(["Lien on the title", "Lien on the title", "Rushed sale"])).toEqual(["Lien on the title", "Rushed sale"]);
  });
  it("a negative control: unrelated findings pass through unchanged and in order", () => {
    const xs = ["Title not in seller's name", "Lien on the title", "Rushed sale"];
    expect(groupedTitles(xs)).toEqual(xs);
    expect(groupedTitles([])).toEqual([]);
  });
});
