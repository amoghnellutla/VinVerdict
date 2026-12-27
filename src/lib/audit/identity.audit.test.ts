import { describe, expect, it } from "vitest";
import { settleByVin } from "@/lib/analyze";
import { makeName } from "@/lib/format";
import { carIdentity } from "@/lib/identity";
import { parseListing } from "@/lib/listing/parse";
import type { DecodedVin } from "@/lib/nhtsa/parse";
import { evaluateScamRules } from "@/lib/scam/rules";
import { checkVin } from "@/lib/vin";
import { PAGES, variantsOf } from "./pages";

/** Which car a page is about, over every labelled page and every change around it. A miss prints the smallest failing text. */
const SEED = 20261226;
const decodedOf = (c: { year: number; make: string; model: string }): DecodedVin =>
  ({ year: c.year, make: c.make, model: c.model, trim: null, clean: true, errorCode: "0", errorText: "", body: null, driveType: null, fuel: null, electrification: null, displacementL: null, cylinders: null, transmission: null, transmissionKind: "unknown" }) as unknown as DecodedVin;

describe("the page's own car, whatever is around it", () => {
  it("a history report's list of title brands isn't a salvage title", () => {
    expect(parseListing("2013 Toyota Camry $8,027 204,109 miles\nSalvage | Junk | Rebuilt | Fire | Flood | Hail | Lemon\nGuaranteed\nNo Problem").titleStatus).toBe("clean");
  });
  it("has enough cases, each VIN real", () => {
    expect(PAGES.length).toBeGreaterThanOrEqual(20);
    for (const p of PAGES) if (p.vin) expect(checkVin(p.vin).ok, p.id).toBe(true);
  });

  for (const [k, p] of PAGES.entries())
    it(p.id, () => {
      const wrong: string[] = [];
      for (const v of variantsOf(p, SEED + k)) {
        const read = parseListing(v.text);
        const d = p.vinCar ? decodedOf(p.vinCar) : null;
        const l = d ? settleByVin(read, d, makeName, []) : read;
        const got = { year: l.year, make: l.make, model: l.model, price: l.price, miles: l.miles, ...(p.is.title ? { title: l.titleStatus } : {}), ...(p.is.accident ? { accident: l.accident } : {}), vin: l.vin };
        const want = { ...p.is, vin: p.vin };
        if (JSON.stringify(got) !== JSON.stringify({ year: want.year, make: want.make, model: want.model, price: want.price, miles: want.miles, ...(want.title ? { title: want.title } : {}), ...(want.accident ? { accident: want.accident } : {}), vin: want.vin })) wrong.push(`${v.name}: ${JSON.stringify(got)}\n${v.text.slice(0, 400)}`);
        // A mismatch is said exactly when the ad's own car isn't the VIN's.
        const found = evaluateScamRules({ text: v.text, listing: l, decoded: d }).hits;
        const hits = found.map((h) => h.id);
        // Which side says what: the ad's car first, then the VIN's.
        if (p.mismatch && !found.some((h) => h.reason.includes(`listing says ${p.is.year} ${p.is.make} ${p.is.model}. NHTSA says this VIN is a ${p.vinCar!.year}`))) wrong.push(`${v.name}: the two sides aren't named right`);
        if (hits.includes("vin-mismatch") !== !!p.mismatch) wrong.push(`${v.name}: mismatch ${hits.includes("vin-mismatch")}`);
        // One record names the car: a VIN's make never goes with a page's model.
        const id = carIdentity({ listing: l, decoded: d, vinCheck: { ok: true } });
        if (p.vinCar && `${id.year} ${id.make} ${id.model}` !== `${p.vinCar.year} ${p.vinCar.make} ${p.vinCar.model}`) wrong.push(`${v.name}: named ${id.year} ${id.make} ${id.model}`);
      }
      expect(wrong).toEqual([]);
    });
});
