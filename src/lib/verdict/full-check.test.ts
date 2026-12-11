import { describe, expect, it } from "vitest";
import { loadExample, type ExampleId } from "@/lib/demo/examples";
import { fullCheck } from "./full-check";

// The server's full check (the Auto search's deep check) runs the same stages as the result page. On the recorded
// demo examples it must reach what the page shows for them (the page's text was captured in the browser).
async function check(id: ExampleId) {
  const d = await loadExample(id);
  return fullCheck({ a: d.analysis, done: d.price, web: null, dealerWeb: null, rules: null, zip: null });
}

describe("the full check from the server", () => {
  it("the 2021 Camry: verify before going further, the reported accident first", async () => {
    const r = await check("camry");
    expect(r.decision.level).toBe("verify");
    expect(r.decision.title).toBe("Verify before going further");
    expect(r.decision.findings.map((f) => f.title).slice(0, 3)).toEqual(["Accident reported", "Former fleet or commercial car", "History shows 1 accident"]);
    expect(r.facts.length).toBeGreaterThan(5);
  });

  it("the $4,500 Civic: stop, the gift-card scam pattern", async () => {
    const r = await check("scam");
    expect(r.decision.level).toBe("stop");
    expect(r.decision.title).toBe("Stop: serious warning");
    expect(r.decision.findings[0].title).toBe("Gift card payment");
  });

  it("is deterministic: the same inputs give the same answer", async () => {
    const [a, b] = [await check("accord"), await check("accord")];
    expect(a.decision).toEqual(b.decision);
    expect(a.facts).toEqual(b.facts);
  });
});
