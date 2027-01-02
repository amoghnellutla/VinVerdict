/**
 * The cars of the nationwide sedan profile. `SEARCHED` is the owner's own list (his specification of 2026-12-28, its model
 * table and the line under it; "exact models and years", 2027-01-02), and the only cars the collector asks for or keeps.
 * Its years are the ones with a version EPA rates at the policy's combined MPG or more: a 2011 gas Civic (28-29) or a 2013
 * Corolla (29) isn't asked for. Each car is still judged on its own version by the profile's catalog. `SEEDS` adds other
 * sedans only so a title that names one is read as that car. `to: null` is a model still on sale: its new model years join
 * by themselves. Pure.
 */
import { alwaysHybrid } from "@/lib/cars/generations";
import { withoutNotHybrid } from "@/lib/deal/market";

export type Seed = {
  make: string;
  model: string;
  /** Model years to ask for. `to: null`: still sold, up to next year's models. */
  from: number;
  to: number | null;
  /** true: only the hybrid is worth asking for; null: every version, the hybrid included. */
  hybrid: true | null;
  /** Other words a listing's title uses for it ("Mazda 3"). */
  also?: string[];
  /** What a listing site calls it where that isn't the make and model. Not checked on the sites: a query that never returns a car is reported (./coverage). */
  sites?: Partial<Record<"autotempest" | "autotrader" | "autolist" | "truecar", { make?: string; model?: string }>>;
};

const s = (make: string, model: string, from: number, to: number | null = null, hybrid: true | null = null, more: Pick<Seed, "also" | "sites"> = {}): Seed => ({ make, model, from, to, hybrid, ...more });

export const SEARCHED: readonly Seed[] = [
  s("Scion", "iA", 2016, 2016, null, { also: ["Scion iA"] }),
  s("Toyota", "Yaris iA", 2017, 2018),
  s("Mazda", "Mazda3", 2012, null, null, { also: ["Mazda 3"] }),
  s("Honda", "Accord", 2014, null, true),
  s("Toyota", "Camry", 2010, null, true),
  s("Honda", "Civic", 2012),
  s("Honda", "Civic", 2010, 2011, true),
  s("Toyota", "Corolla", 2014),
  s("Toyota", "Corolla", 2020, null, true),
  s("Honda", "Insight", 2019, 2022),
  s("Lexus", "ES", 2013, null, true, { also: ["ES 300h", "ES300h"], sites: { autotrader: { model: "ES 300h" }, autolist: { model: "ES 300h" } } }),
];

/** Other sedans, only to read a title by: never searched for, never kept. */
const OTHERS: readonly Seed[] = [
  // Hybrids people overlook.
  s("Ford", "Fusion", 2010, 2020, true),
  s("Lincoln", "MKZ", 2011, 2020, true),
  s("Mercury", "Milan", 2010, 2011, true),
  s("Hyundai", "Sonata", 2011, null, true),
  s("Kia", "Optima", 2011, 2020, true),
  s("Toyota", "Avalon", 2013, 2022, true),
  s("Hyundai", "Elantra", 2021, null, true),
  s("Chevrolet", "Malibu", 2016, 2019, true),
  s("Volkswagen", "Jetta", 2013, 2016, true),
  s("Nissan", "Altima", 2010, 2011, true),
  s("Honda", "Clarity", 2018, 2021),
  s("Lexus", "HS", 2010, 2012, true, { also: ["HS 250h", "HS250h"] }),
  s("Acura", "ILX", 2013, 2014, true),
  s("Acura", "RLX", 2014, 2020, true),
  s("Lexus", "GS", 2013, 2018, true, { also: ["GS 450h", "GS450h"] }),
  s("Infiniti", "Q50", 2014, 2018, true),
  s("Infiniti", "Q70", 2014, 2018, true),
  s("Toyota", "Crown", 2023, null),
  // Small and midsize automatics without a battery to worry about.
  s("Hyundai", "Elantra", 2011),
  s("Kia", "Forte", 2010, 2024),
  s("Kia", "K4", 2025),
  s("Nissan", "Sentra", 2013),
  s("Nissan", "Versa", 2010),
  s("Hyundai", "Accent", 2010, 2022),
  s("Kia", "Rio", 2010, 2023),
  s("Mitsubishi", "Mirage G4", 2017, 2024),
  s("Toyota", "Yaris", 2010, 2020),
  s("Subaru", "Impreza", 2012, 2023),
  s("Subaru", "Legacy", 2013, 2025),
  s("Volkswagen", "Jetta", 2010),
  s("Volkswagen", "Passat", 2012, 2022),
  s("Chevrolet", "Cruze", 2011, 2019),
  s("Chevrolet", "Sonic", 2012, 2020),
  s("Chevrolet", "Malibu", 2013, 2025),
  s("Ford", "Fiesta", 2011, 2019),
  s("Ford", "Focus", 2012, 2018),
  s("Ford", "Fusion", 2013, 2020),
  s("Dodge", "Dart", 2013, 2016),
  s("Honda", "Accord", 2013),
  s("Toyota", "Camry", 2018, 2024),
  s("Nissan", "Altima", 2013),
  s("Hyundai", "Sonata", 2015),
  s("Kia", "Optima", 2016, 2020),
  s("Kia", "K5", 2021),
  s("Mazda", "Mazda6", 2014, 2021, null, { also: ["Mazda 6"] }),
  s("Mitsubishi", "Lancer", 2012, 2017),
  // Efficient versions of dearer cars (diesels, small turbos, hybrids): only some of each can reach the MPG.
  s("BMW", "3 Series", 2014, null, null, { also: ["328d", "330e", "320i", "330i"] }),
  s("Audi", "A3", 2015),
  s("Audi", "A4", 2017),
  s("Mercedes-Benz", "E-Class", 2011, null, null, { also: ["E250", "E300"] }),
  s("Mercedes-Benz", "CLA", 2014, null, null, { also: ["CLA250"] }),
  s("Mercedes-Benz", "A-Class", 2019, 2022, null, { also: ["A220"] }),
  s("Jaguar", "XE", 2017, 2019),
  s("Jaguar", "XF", 2017, 2019),
  s("Volvo", "S60", 2015),
];

export const SEEDS: readonly Seed[] = [...SEARCHED, ...OTHERS];

const squash = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, "");
/** "toyota-camry-hybrid": one id per seed, the same in every run (the collector's rotation remembers it). */
export const seedId = (x: Pick<Seed, "make" | "model" | "hybrid">) => `${x.make} ${x.model}${x.hybrid ? " hybrid" : ""}`.toLowerCase().replace(/[^a-z0-9]+/g, "-");
/** A seed's years now: one still on sale runs to next year's models, which are sold from the summer before. */
export const seedYears = (x: Pick<Seed, "from" | "to">, now = new Date()): [number, number] => [x.from, x.to ?? now.getUTCFullYear() + 1];

/**
 * The seed a listing's own title names ("2016 Scion iA Sedan 4D", "2018 Toyota Yaris iA LE"), for a card whose make or
 * model the ad reader doesn't know: right after the year only, so a dealer's name or another car on the page is never it.
 */
export function seedNamed(title: string): { make: string; model: string } | null {
  const after = title.split("\n").map((l) => /\b(?:19|20)\d\d\b[\s,:-]*(.{2,60})/.exec(l)?.[1]).find((x) => x != null);
  if (!after) return null;
  const words = ` ${after.toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
  const names = (x: Seed) => [x.model, ...(x.also ?? [])];
  const hits = SEEDS.flatMap((x) => names(x).flatMap((m) => {
    const said = m.toLowerCase().replace(/[^a-z0-9]+/g, " ");
    // With its make in front; a name that is a word of its own ("Elantra") may stand alone, a short one ("ES") may not.
    const at = words.startsWith(` ${x.make.toLowerCase().replace(/[^a-z0-9]+/g, " ")} ${said} `) ? 2 : squash(m).length >= 5 && words.startsWith(` ${said} `) ? 1 : 0;
    return at ? [{ make: x.make, model: x.model, n: squash(m).length, at }] : [];
  }));
  const best = hits.sort((a, b) => b.at - a.at || b.n - a.n)[0];
  return best ? { make: best.make, model: best.model } : null;
}

/** A model's name without its make or its spaces: "MAZDA3 4-Door" and "3" are both the Mazda3. */
const bare = (make: string, model: string) => { const m = squash(model), k = squash(make); return k && m.startsWith(k) && m.length > k.length ? m.slice(k.length) : m; };
const MINE = SEARCHED.map((x) => ({ x, make: squash(x.make), name: bare(x.make, x.model) }));

/**
 * Why a car isn't one of his (`SEARCHED`): another model, a year outside that model's, or, for a model he wants only as a
 * hybrid, nothing that says it is one. A year the ad doesn't give is no reason: its page may say it. Null when it's his.
 */
export function notSearched(c: { year: number | null; make: string | null; model: string | null; trim?: string | null; hybrid?: boolean | null }, title = "", now = new Date()): "model" | "year" | "powertrain" | null {
  if (!c.model) return "model";
  const name = bare(c.make ?? "", `${c.model} ${c.trim ?? ""}`);
  const make = squash(c.make ?? "");
  const mine = MINE.flatMap((m) => ((!make || make === m.make) && name.startsWith(m.name) ? [m.x] : []));
  if (!mine.length) return "model";
  const inYears = mine.filter((x) => { const [from, to] = seedYears(x, now); return c.year == null || (c.year >= from && c.year <= to); });
  if (!inYears.length) return "year";
  const hybrid = c.hybrid === true || alwaysHybrid(c.make, c.model, c.year) || /\bhybrid\b|\bes ?\d{3}h\b/i.test(withoutNotHybrid(`${c.model} ${c.trim ?? ""} ${title.split("\n").slice(0, 2).join(" ")}`));
  return hybrid || inYears.some((x) => !x.hybrid) ? null : "powertrain";
}

/** His list in words, for the pages: "Honda Civic, 2012 and newer". A model's hybrid is only named where the gas car isn't wanted. */
export const searchedWords = (): string[] => SEARCHED.filter((x) => !(x.hybrid && SEARCHED.some((y) => y !== x && y.model === x.model && !y.hybrid && y.from <= x.from)))
  .map((x) => `${squash(x.model).startsWith(squash(x.make)) ? "" : `${x.make} `}${x.model}${x.hybrid ? " Hybrid" : ""}, ${x.to == null ? `${x.from} and newer` : x.to === x.from ? x.from : `${x.from} to ${x.to}`}`);
