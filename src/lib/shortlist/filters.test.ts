import { describe, expect, it } from "vitest";
import { parseBudget, parseShortlistFilters, parseZip } from "./filters";

describe("parseBudget: what the Budget box accepts", () => {
  it.each([
    ["15000", 15000],
    ["$15,000", 15000],
    ["  $15,000  ", 15000],
    ["$ 15,000", 15000],
    ["15000.99", 15000],
    ["15,000.5", 15000],
    ["1000000", 1000000],
  ])("%j applies as %d", (raw, value) => {
    expect(parseBudget(raw)).toEqual({ ok: true, value });
  });

  it.each(["", "   "])("%j means no budget limit", (raw) => {
    expect(parseBudget(raw)).toEqual({ ok: true, value: null });
  });

  it.each([
    ["0", /more than \$0/],
    ["0.40", /more than \$0/],
    ["-5000", /more than \$0/],
    ["$-15,000", /more than \$0/],
    ["1e5", /whole-dollar amount/],
    ["15,00", /whole-dollar amount/],
    ["15.000.00", /whole-dollar amount/],
    ["abc", /whole-dollar amount/],
    ["1000001", /at most \$1,000,000/],
    ["99999999999999999999999", /at most \$1,000,000/],
    ["１５０００", /digits 0–9/],
    ["١٥٠٠٠", /digits 0–9/],
  ])("%j is an error, not a silent drop", (raw, msg) => {
    const r = parseBudget(raw);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(msg);
  });
});

describe("parseZip: what the ZIP box accepts", () => {
  it.each([
    ["08540", "08540"],
    [" 08540 ", "08540"],
    ["08540-1234", "08540"],
    ["01001", "01001"],
  ])("%j applies as %j, keeping the leading zero", (raw, value) => {
    expect(parseZip(raw)).toEqual({ ok: true, value });
  });

  it("empty means any location", () => expect(parseZip("")).toEqual({ ok: true, value: null }));

  it.each([
    ["123", /all 5 digits/],
    ["8540", /all 5 digits/],
    ["00000", /isn't a US ZIP/],
    ["085401", /5-digit ZIP/],
    ["08540-12", /5-digit ZIP/],
    ["0854O", /5-digit ZIP/],
    ["０８５４０", /digits 0–9/],
    ["٠٨٥٤٠", /digits 0–9/],
  ])("%j is an error", (raw, msg) => {
    const r = parseZip(raw);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(msg);
  });
});

describe("parseShortlistFilters: draft kept apart from what's applied", () => {
  it("the valid Sedan request applies all three constraints", () => {
    const f = parseShortlistFilters({ body: "Sedan", budget: "$15,000", zip: "08540" });
    expect(f.errors).toEqual([]);
    expect(f.applied).toEqual({ body: "Sedan", budget: 15000, zip: "08540" });
    expect(f.draft).toEqual({ body: "Sedan", budget: "$15,000", zip: "08540" });
  });

  it("SUV, 0 and 123: nothing is applied, each bad field says why, in form order, and the draft is kept as typed", () => {
    const f = parseShortlistFilters({ body: "SUV", budget: "0", zip: "123" });
    expect(f.applied).toBeNull();
    expect(f.errors.map((e) => e.field)).toEqual(["budget", "zip"]);
    expect(f.draft).toEqual({ body: "SUV", budget: "0", zip: "123" });
  });

  it("an unknown type or a repeated field is an error too", () => {
    expect(parseShortlistFilters({ body: "Truck" }).errors.map((e) => e.field)).toEqual(["body"]);
    expect(parseShortlistFilters({ zip: ["08540", "10001"] }).errors.map((e) => e.field)).toEqual(["zip"]);
  });

  it("nothing filled in applies no limits (and says nothing is wrong)", () => {
    const f = parseShortlistFilters({});
    expect(f.errors).toEqual([]);
    expect(f.applied).toEqual({ body: "", budget: null, zip: null });
  });
});
