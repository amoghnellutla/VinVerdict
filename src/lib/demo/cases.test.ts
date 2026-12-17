import { describe, expect, it } from "vitest";
import { CASES, runCase, whyChanged, type CaseId } from "./cases";

const def = (id: CaseId) => CASES.find((c) => c.id === id)!;

describe("the public examples run the real rules on fictional inputs", () => {
  it("Civic: mandatory → optional takes the required subtotal from $22,284 to $20,789, one line changing", () => {
    const on = runCase(def("civic"), true, []);
    const off = runCase(def("civic"), false, []);
    expect(on.headline.value).toBe("$22,284, $5,289 above the advertised $16,995");
    expect(off.headline.value).toContain("$20,789");
    expect(on.lines.filter((l, i) => l.counted !== off.lines[i].counted)).toHaveLength(1);
  });

  it("Accord: a second mileage claim pauses price guidance; undo restores it", () => {
    const base = runCase(def("accord"), false, []);
    const held = runCase(def("accord"), false, def("accord").messages!);
    expect(base.headline.value).toContain("Estimate $12,000–$14,500");
    expect(held.headline.value).toMatch(/^Paused\./);
    expect(held.claims).toContain("message 1: 98,000 miles, rejected");
    expect(runCase(def("accord"), false, [])).toEqual(base);
  });

  it("Payment: Verify → Stop, quoting both messages", () => {
    const [ask, then] = def("payment").messages!;
    expect(runCase(def("payment"), false, [ask]).level).toBe("verify");
    const stop = runCase(def("payment"), false, [ask, then]);
    expect(stop.level).toBe("stop");
    expect(stop.findings.find((f) => f.id === "msg-pay-app-upfront")?.quote).toMatch(/Zelle me \$75\..*Then I.ll send you the address\./);
  });

  it("Inspection: withdrawing the permission goes Verify → Stop, quoting the newest refusal", () => {
    const m = def("inspection").messages!;
    const two = runCase(def("inspection"), false, m.slice(0, 2));
    const three = runCase(def("inspection"), false, m);
    expect(two.level).toBe("verify");
    expect(three.level).toBe("stop");
    expect(three.findings.find((f) => f.id === "msg-no-inspection")?.quote).toContain("Actually no, no inspections.");
    expect(whyChanged(two, three)).toContain("Verdict: Verify before visiting → Stop before proceeding.");
  });

  it("Camry: with the EPA response off, the listing's MPG stays, said to be the listing's", () => {
    expect(runCase(def("camry"), false, []).headline.value).toBe("40 city / 38 highway MPG (the listing's figure)");
    expect(runCase(def("camry"), true, []).headline.value).toContain("fixed example response");
  });
});

describe("no negotiation advice during a payment warning", () => {
  it("the payment Stop shows no offer, only the range as information", () => {
    const d = CASES.find((c) => c.id === "payment")!;
    const v = runCase(d, false, d.messages!);
    expect(v.headline.value).toMatch(/^No offer while the payment warning stands/);
    expect(v.headline.value).not.toContain("$12,900");
  });
});
