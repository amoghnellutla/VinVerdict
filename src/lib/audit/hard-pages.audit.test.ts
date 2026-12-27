/**
 * The reader on page layouts it wasn't written for (hard-pages.ts), each in ten versions, and on the real listings of
 * lib/listing/corpus with a dealer's menu, a trade-in example or a compare block put above them.
 *
 * First run, before any fix (2026-12-26): HARD 70 of 140 versions right, 201 of 720 facts wrong, 54 false "VIN doesn't
 * match"; HELD_OUT, after the fix for HARD, 50 of 80 versions, 71 facts wrong, 19 false mismatches. The corpus: 236 facts wrong.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { settleByVin } from "@/lib/analyze";
import { makeName } from "@/lib/format";
import { parseListing } from "@/lib/listing/parse";
import type { DecodedVin } from "@/lib/nhtsa/parse";
import { evaluateScamRules } from "@/lib/scam/rules";
import { checkVin } from "@/lib/vin";
import { HARD, HELD_OUT, synth } from "./hard-pages";
import { variantsOf, type Label } from "./pages";

const decodedOf = (c: { year: number; make: string; model: string }) => ({ ...c, trim: null, clean: true, errorCode: "0", errorText: "" }) as unknown as DecodedVin;
const none = (v: unknown) => v === null || v === "unknown";
const FIELDS = ["year", "make", "model", "price", "miles", "title", "accident"] as const satisfies readonly (keyof Label)[];

describe("a layout the reader hasn't seen: every fact right, or not sure where a person would be", () => {
  for (const [k, p] of [...HARD, ...HELD_OUT].entries())
    it(p.id, () => {
      if (p.vin) expect(checkVin(p.vin).ok).toBe(true);
      const wrong: string[] = [];
      for (const v of variantsOf(p, 7_000 + k)) {
        const read = parseListing(v.text);
        const d = p.vinCar ? decodedOf(p.vinCar) : null;
        const l = d && read.vin === p.vin ? settleByVin(read, d, makeName, []) : read;
        const got: Label = { year: l.year, make: l.make, model: l.model, price: l.price, miles: l.miles, title: l.titleStatus, accident: l.accident };
        for (const f of FIELDS) if (p.is[f] !== undefined && got[f] !== p.is[f] && !(none(got[f]) && p.open?.includes(f))) wrong.push(`${v.name}: ${f} ${got[f]}, not ${p.is[f]}`);
        // Never another car's VIN: every later check would then agree on the wrong car.
        if (l.vin !== p.vin && l.vin !== null) wrong.push(`${v.name}: VIN ${l.vin}`);
        if (!p.noCar && l.vin === null) wrong.push(`${v.name}: no VIN`);
        if (evaluateScamRules({ text: v.text, listing: l, decoded: d }).hits.some((h) => h.id === "vin-mismatch")) wrong.push(`${v.name}: a VIN mismatch that isn't there`);
      }
      expect(wrong).toEqual([]);
    });
});

describe("a page that names several cars", () => {
  const VIN = synth("5YFBURHE0KP000401"); // a 2019 Corolla's, as NHTSA would say
  const page = `New arrivals\n2018 Honda Civic LX\n$14,000\n61,000 miles\n2017 Mazda Mazda3 Sport\n$12,500\n70,000 miles\nVIN: ${VIN}`;
  const said = (d: { year: number; make: string; model: string }, text = page) => evaluateScamRules({ text, listing: settleByVin(parseListing(text), decodedOf(d), makeName, []), decoded: decodedOf(d) }).hits.filter((h) => h.id === "vin-mismatch");
  it("a VIN that belongs to none of them is still a mismatch, however unclear the page", () => {
    expect(said({ year: 2019, make: "TOYOTA", model: "Corolla" })).toHaveLength(1);
  });
  it("a VIN that belongs to one of them isn't", () => expect(said({ year: 2017, make: "MAZDA", model: "Mazda3" })).toEqual([]));
  it("a menu of new cars above a car it can't name isn't the car", () => {
    const text = `2026 Subaru Outback\n2026 Subaru Forester\nThis one is priced to sell\n$8,000\n120,000 miles\nVIN: ${VIN}`;
    expect(said({ year: 2019, make: "TOYOTA", model: "Corolla" }, text)).toEqual([]);
  });
  it("'for sale or trade' is the seller's own car, not a trade-in example", () => {
    expect(parseListing("For sale or trade: 2014 Honda Civic, 85,000 miles, $9,000")).toMatchObject({ year: 2014, model: "Civic", miles: 85_000, price: 9_000 });
  });
});

const ABOVE: Record<string, string[]> = {
  "Subaru menu": ["New", "Used", "2026 Crosstrek", "2026 Outback", "2026 Subaru Forester", "Service", "Hours"],
  "Toyota menu": ["New 2026 Toyota Camry", "New 2026 Toyota RAV4", "2026 Tacoma", "Specials"],
  "Honda offers": ["The All-New 2026 Honda CR-V", "2026 Honda Accord from $29,390", "Service"],
  "trade-in example": ["What's your trade worth?", "Example: 2014 Honda Civic, 85,000 miles", "Get my offer"],
  "compare block": ["Compare with", "2018 Toyota RAV4 LE", "$17,900", "62,000 miles", "2019 Nissan Rogue S", "$15,200", "71,000 miles", "Vehicle details"],
};
/** A text message with no year or VIN the reader can place ("08 accord 165k"): nobody pastes a dealer's menu above one. */
const NOT_A_PAGE = new Set(["25-text-message-style"]);
describe("the real listings, with other cars printed above", () => {
  const DIR = join(__dirname, "../listing/corpus/cases");
  const cases = readdirSync(DIR).filter((f) => f.endsWith(".txt")).map((f) => f.slice(0, -4)).filter((n) => !NOT_A_PAGE.has(n))
    .map((name) => ({ name, text: readFileSync(join(DIR, `${name}.txt`), "utf8"), is: (JSON.parse(readFileSync(join(DIR, `${name}.json`), "utf8")) as { expect?: Record<string, unknown> }).expect ?? {} }))
    .filter((c) => c.is.kind !== "vin" && c.is.kind !== "url");
  for (const [name, lines] of Object.entries(ABOVE))
    it(name, () => {
      const wrong: string[] = [];
      let right = 0;
      let all = 0;
      for (const c of cases) {
        const l = parseListing(`${lines.join("\n")}\n${c.text}`) as unknown as Record<string, unknown>;
        for (const f of ["year", "make", "model", "price", "miles", "vin", "titleStatus", "accident"]) {
          if (!(f in c.is)) continue;
          all++;
          if (l[f] === c.is[f]) right++;
          else if (!none(l[f])) wrong.push(`${c.name}: ${f} ${l[f]}, not ${c.is[f]}`);
        }
      }
      expect(wrong).toEqual([]);
      // "Not sure" everywhere would pass the line above. A block of priced cars is the hard one: over a listing with no VIN nothing says which is for sale.
      expect(right / all).toBeGreaterThan(name === "compare block" ? 0.33 : 0.9);
    });
});
