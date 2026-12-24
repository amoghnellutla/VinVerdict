import { describe, expect, it } from "vitest";
import { cleanReport, storedReport } from "./clean";
import { buildReport, type BuyerReport } from "./report";
import { accordInput } from "./accord2017.fixture";

const accord = buildReport(accordInput());
const wire = (r: unknown) => JSON.parse(JSON.stringify(r)) as Record<string, unknown>;
const copy = () => wire(accord) as BuyerReport & Record<string, unknown>;

describe("cleanReport: a stored buyer's report, read back strictly", () => {
  it("the Accord report round-trips through JSON unchanged", () => {
    expect(cleanReport(wire(accord))).toEqual(accord);
  });

  it("storedReport takes only the inbox's buyer-report detail", () => {
    expect(storedReport({ kind: "buyer-report", report: wire(accord) })).toEqual(accord);
    expect(storedReport({ kind: "shared", report: wire(accord) })).toBeNull();
    expect(storedReport(wire(accord))).toBeNull();
    expect(storedReport(null)).toBeNull();
  });

  it("junk is null", () => {
    for (const j of [null, undefined, 0, "report", [], [wire(accord)], {}, { ...wire(accord), v: 2 }]) expect(cleanReport(j)).toBeNull();
    expect(cleanReport({ ...wire(accord), call: "maybe" })).toBeNull();
    expect(cleanReport({ ...wire(accord), price: -1 })).toBeNull();
    expect(cleanReport({ ...wire(accord), price: "9995" })).toBeNull();
    expect(cleanReport({ ...wire(accord), key: "" })).toBeNull();
    expect(cleanReport({ ...wire(accord), at: "not a date" })).toBeNull();
  });

  it("drops a javascript: link (and any non-https one) but keeps the line", () => {
    const r = copy();
    r.car[0].href = "javascript:alert(1)";
    r.steps[0].href = "javascript:alert(1)";
    r.rules[0].href = "http://example.com/report";
    r.money.otd.href = "data:text/html,<script>alert(1)</script>";
    r.url = "javascript:alert(1)";
    const c = cleanReport(r)!;
    expect(c.car[0].href).toBeNull();
    expect(c.car[0].text).toBe(accord.car[0].text);
    expect(c.steps[0].href).toBeNull();
    expect(c.rules[0].href).toBeNull();
    expect(c.money.otd.href).toBeNull();
    expect(c.url).toBe("");
    expect(JSON.stringify(c)).not.toMatch(/javascript:|data:text/);
  });

  it("an alternative or a recall with a bad link: the car is dropped, the recall points at NHTSA", () => {
    const r = copy();
    r.money.alternatives[0].url = "javascript:alert(1)";
    r.recalls[0].href = "javascript:alert(1)";
    const c = cleanReport(r)!;
    expect(c.money.alternatives.map((a) => a.url)).toEqual([accord.money.alternatives[1].url]);
    expect(c.recalls[0].href).toBe("https://www.nhtsa.gov/recalls");
  });

  it("plain text: control and direction characters go, lengths are capped, unknown fields and tags are dropped", () => {
    const r = copy() as Record<string, unknown> & BuyerReport;
    r.headline = "Fine\u0000 car\u202e\nreally " + "x".repeat(2_000);
    r.why = Array.from({ length: 20 }, (_, k) => `reason ${k}`);
    (r as Record<string, unknown>).extra = "<script>alert(1)</script>";
    (r.car[0] as Record<string, unknown>).tag = "official";
    (r.car[1] as Record<string, unknown>).onclick = "x";
    const c = cleanReport(r)!;
    expect(c.headline.startsWith("Fine car really x")).toBe(true);
    expect(c.headline.length).toBe(400);
    expect(c.why).toHaveLength(6);
    expect("extra" in c).toBe(false);
    expect(c.car).toHaveLength(accord.car.length - 1);
    expect("onclick" in c.car[0]).toBe(false);
  });

  it("numbers are whole and in range; enums and formats are checked", () => {
    const r = copy();
    r.miles = 1e12;
    r.money.otd.lines[0].amount = 9_995.4;
    (r.money.otd.lines[1] as Record<string, unknown>).amount = "unknown";
    (r.rules[0] as Record<string, unknown>).status = "maybe";
    r.vin = "JHMCR6F76HC00215<";
    r.phone = "call 911";
    r.by = "nobody" as "ai";
    const c = cleanReport(r)!;
    expect(c.miles).toBeNull();
    expect(c.money.otd.lines[0].amount).toBe(9_995);
    expect(c.money.otd.lines[1].amount).toBeNull();
    expect(c.rules).toHaveLength(accord.rules.length - 1);
    expect(c.vin).toBeNull();
    expect(c.phone).toBeNull();
    expect(c.by).toBe("code");
  });
});
