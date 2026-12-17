import { describe, expect, it } from "vitest";
import { headOf } from "@/components/analyzer/VerdictSummary";
import { parseListing } from "@/lib/listing/parse";
import { codeVerdict } from "./analyst";
import type { Fact } from "./evidence";

// Dec 16 complete review, P1.2: the concern, its evidence and the next step without opening the whole report.
describe("the first screen", () => {
  it("a long reason closes to its first sentence, without its aside", () => {
    expect(headOf("Hybrid battery warranty: past Toyota's 8-year/100,000-mile term (107,886 miles is 7,886 past its 100,000-mile limit). Other coverage may still apply (a certified or extended warranty): ask the dealer to check by VIN, and get a battery health test before buying."))
      .toBe("Hybrid battery warranty: past Toyota's 8-year/100,000-mile term");
    expect(headOf("Accident or damage reported. The listing's history summary says \"Accident or Damage Reported\": it doesn't say which it was, how bad, or how well it was repaired. That isn't a deal-breaker on its own."))
      .toBe("Accident or damage reported");
    expect(headOf("Your rule \"No accidents\": NOT met. Accident or damage reported (the ad).")).toBe("Your rule \"No accidents\": NOT met. Accident or damage reported (the ad).");
  });
  it("the car's history comes before an equally weighted warranty or listing point", () => {
    const facts: Fact[] = [
      { id: "battery", topic: "car", trust: "official", weight: "warn", source: "maker", text: "Hybrid battery warranty: past the term." },
      { id: "f:no-vin", topic: "listing", trust: "computed", weight: "warn", source: "VinVerdict", text: "No VIN." },
      { id: "f:accident-reported", topic: "history", trust: "ad", weight: "warn", source: "The ad", text: "Accident or damage reported." },
    ];
    expect(codeVerdict(facts).reasons.map((r) => r.cites[0])).toEqual(["f:accident-reported", "battery", "f:no-vin"]);
  });
  it("reads where the car is from the ad's own place line, and nothing from a dealer's name", () => {
    expect(parseListing("Used 2016 Toyota Camry XLE FWD\nSan Jose, CA\n(2,517 mi away)\n107,886 mi\n$14,998").place).toBe("San Jose, CA");
    expect(parseListing("2016 Toyota Camry LE\n$8,900\n124,300 miles\nEdison, NJ\nPrivate seller.").place).toBe("Edison, NJ");
    expect(parseListing("2019 Honda Accord\nListed 2 weeks ago in Jersey City, NJ\n$14,500").place).toBe("Jersey City, NJ");
    expect(parseListing("2016 Toyota Camry LE $8,900 124,300 miles Mercedes-Benz of San Jose").place).toBeNull();
  });
});

describe("a short first sentence", () => {
  it("'No VIN' is enough as the line", () => {
    expect(headOf("No VIN. Without a VIN nothing can be checked (title, recalls, history). Ask the seller for it before going further; a real seller will share it.")).toBe("No VIN");
  });
});
