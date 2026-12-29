import { describe, expect, it } from "vitest";
import { cars, type GateSet, type Spec } from "./fixture";
import { sellerDraft } from "./message";
import { readPaste } from "@/lib/evidence/paste";

const draft = (gates: GateSet, o: Partial<Spec> = {}) => { const x = cars([{ serial: 701, trim: "Alpha", gates, ...o }]).decided[0]; return { d: sellerDraft(x.r, x.decision), vin: x.r.car.vin! }; };

describe("the one message to a seller", () => {
  it("asks only what this car's checks leave open, each thing once", () => {
    const { d, vin } = draft({ title: "pending", accidents: "pending", owners: "pending", use: "pending", service: "pending" });
    expect(d).toBe(`Hi, I'm interested in the 2020 Toyota Camry Hybrid Alpha you have listed at $12,000 (VIN ${vin}). Could you share the dated Carfax or AutoCheck report for this VIN and the service receipts you have, with their dates and miles? Thank you.`);
    expect(d!.match(/Carfax/g)).toHaveLength(1);
  });
  it("what's already answered isn't asked again, and with nothing open there's no message", () => {
    expect(draft({ service: "pending" }).d).not.toMatch(/Carfax|title|battery|automatic/);
    expect(draft({}).d).toBeNull();
    // Not something a seller can answer.
    expect(draft({ value: "pending", mpg: "pending" }).d).toBeNull();
  });
  it("a car that's out gets no message, however much is open", () => {
    expect(draft({ accidents: "fail", service: "pending" }).d).toBeNull();
    expect(draft({ service: "pending" }, { outcome: "unavailable" }).d).toBeNull();
  });
  it("records that disagree are asked about by name", () => {
    expect(draft({ title: "conflict" }).d).toContain("anything that explains the title records that disagree");
  });
  it("a listing's own text can't put words or lines in the draft beyond its name", () => {
    const { d } = draft({ service: "pending" }, { obs: { car: { trim: "Alpha" } } as never });
    expect(d).not.toMatch(/\n/);
    expect(d!.length).toBeLessThanOrEqual(1_500);
  });
});

describe("what a seller sends back goes on the right car", () => {
  const OWN = "4T1C31AK0LU500001", OTHER = "1HGCM82633A004352";
  const report = (vin: string) => `CARFAX Vehicle History Report\nVIN: ${vin}\nReport date: 12/10/2026\nNo accidents or damage reported\n2 previous owners\nPersonal vehicle\nTitle: Clean\n`;
  it("a report about another VIN is refused, also when it says it's fine without one", () => {
    for (const noVinOk of [false, true]) {
      const r = readPaste(report(OTHER), { ownVin: OWN, noVinOk });
      expect(r.ok).toBe(false);
      if (!r.ok) expect([r.message.includes(OTHER), r.confirm]).toEqual([true, undefined]);
    }
  });
  it("one with no VIN asks first, and once saved it's bound to none", () => {
    const bare = report("").replace("VIN: \n", "");
    expect(readPaste(bare, { ownVin: OWN })).toMatchObject({ ok: false, confirm: true });
    const r = readPaste(bare, { ownVin: OWN, noVinOk: true });
    expect(r).toMatchObject({ ok: true, report: { vin: null, facts: { channel: "owner-paste-novin" } } });
    if (r.ok) expect(r.summary).toContain("can't clear the car: it names no VIN");
  });
  it("service receipts for another VIN are never saved on this car", () => {
    expect(readPaste(`Service invoice\nVIN ${OTHER}\n03/02/2025 61,020 miles: transmission fluid drained and filled\n`, { ownVin: OWN, noVinOk: true }).ok).toBe(false);
  });
});
