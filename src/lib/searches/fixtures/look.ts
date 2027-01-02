/** Made-up cars for the tests of "Have a look". Never drawn by a page. */
import type { LookRow, LookView } from "../look-types";
import { HIGH_MILES } from "../place";

export function lookRow(key: string, o: Partial<Omit<LookRow, "sort">> & { sort?: Partial<LookRow["sort"]> } = {}): LookRow {
  return {
    key, section: "look", group: null, high: (o.sort?.miles ?? 102_300) >= HIGH_MILES, unpriced: false, noPrice: false, brief: false, fill: "", deep: null, first: false, check: null, total: "$8,900", totalNote: "before taxes and registration", why: null, free: null, attach: `/reports/car?key=${key}#paste`, ask: null, closed: null, name: `2018 Toyota Yaris iA ${key}`, price: 8900, money: "$8,900", facts: ["102,300 mi", "35 MPG", "Raleigh, NC"],
    words: [{ text: "Fair price", tone: "plain" }, { text: "Title documented", tone: "good" }, { text: "No accidents reported", tone: "good" }],
    answers: [{ q: "Why it stands out", a: "Low estimated fuel use." }, { q: "Why it missed Best", a: "No dated accident report yet." }, { q: "What happens next", a: "Every search looks for one." }],
    url: `https://www.cars.com/vehicledetail/${key}/`, site: "Cars.com", others: [], report: `/reports/car?key=${key}`, pdf: `/reports/car?key=${key}&print=1`,
    seenAt: "2026-12-30T17:00:00Z", priceAt: "2026-12-30T13:00:00Z", until: "2026-12-31T17:00:00Z", target: null, watch: null, id: 7,
    cleanHistory: true, privateSeller: false, titled: true, rev: "r1", ...o,
    sort: { rank: 0, price: 8900, cost: 8900, home: 400, delivered: 10_100, miles: 102_300, mpg: 35, found: "2026-12-30T00:00:00Z", ...o.sort },
  };
}

export function lookView(rows: LookRow[], o: Partial<LookView> = {}): LookView {
  const counts: LookView["counts"] = { best: 0, look: 0, waiting: 0, investigating: 0, excluded: 0 };
  for (const r of rows) counts[r.section]++;
  const of = (f: (r: LookRow) => boolean) => rows.filter(f).length;
  const groups: LookView["groups"] = { pending: of((r) => r.group === "pending"), unconfirmed: of((r) => r.group === "unconfirmed"), checked: of((r) => r.check === "done"), queued: of((r) => r.check === "queued"), needed: of((r) => r.check === "needed"), apart: 0, risky: 0 };
  return { rows, counts, groups, highMiles: HIGH_MILES, records: [], blockers: [], left: {}, saidClean: 0, next: null, builtAt: "2026-12-30T18:00:00Z", ...o };
}
