/**
 * AS-01: the brief's fixture families through the real selectors, one at a time and together. Every expectation is
 * written out from the brief's table and the documented rules (docs/ARCHITECTURE.md, Auto search), never read back
 * from the function under test. Run: npx vitest run src/lib/searches/replay
 */
import { describe, expect, it } from "vitest";
import { whyNot } from "../match";
import { NEW_ACCOUNT_FLAG, type Reviewed } from "../review";
import { titleText } from "../export";
import { dealNote } from "../phone";
import { runCarText } from "../run-view";
import { recommend } from "../workbook";
import { A1, A3, D1_CARD_AGAIN, E1, F1, FAMILIES, G1, obs, URL_ } from "./fixtures";
import { apply, arrival, at, keyOf, recommended, recordBackedClean, replay, roundTrip, rowFor, SEARCHES, surfaces, VIN, withinRadius, type Ev, type Obs } from "./harness";

const NOW = at("09:00");
const run = (evs: Ev[]) => replay(evs, { now: NOW });
const car = (o: Obs) => ({ ...o.car!, price: o.price, url: o.url }) as Parameters<typeof whyNot>[0];
/** Every surface that recommends, for one car key. */
const onAnySurface = (x: ReturnType<typeof run>, key: string) => {
  const r = recommended(x);
  return [...r.top, ...r.positiveAlerts, ...r.aiWinner, ...r.worth, ...x.ask.map((a) => keyOf(a.r)), ...[x.workbookPick.A, x.workbookPick.B].filter(Boolean).map((p) => keyOf(p!))].includes(key);
};
/** The surfaces that state a price judgement: Best so far, the workbook's pick, the AI's winner, Worth asking about. */
const onPricedSurface = (x: ReturnType<typeof run>, key: string) => {
  const r = recommended(x);
  return [...r.top, ...r.aiWinner, ...x.ask.map((a) => keyOf(a.r)), ...[x.workbookPick.A, x.workbookPick.B].filter(Boolean).map((p) => keyOf(p!))].includes(key);
};
const flagged = (r: Reviewed | null, text: RegExp) => !!r && r.flags.some((f) => text.test(f.text));

describe("AS-01 fixture families, each alone", () => {
  it("A1 fits search A only among the active searches, and stays eligible when the paused C found it too", () => {
    expect(whyNot(car(A1), SEARCHES.A)).toBeNull();
    expect(whyNot(car(A1), SEARCHES.B)).toBe("price");
    for (const evs of [FAMILIES.A1, [obs({ ...A1, storedIn: ["A", "C"] })]]) {
      const x = run(evs);
      expect(rowFor(x, "A", VIN.A)?.car.miss).toBeUndefined();
      expect(recommended(x).top).toEqual([VIN.A]);
      // The run card shows it as worth a look (it fits A), not as "just outside" because B is narrower.
      expect(recommended(x).worth).toEqual([VIN.A]);
    }
  });

  it("A2: one vehicle with two source observations, in both A and B; a second site's price isn't called a drop", () => {
    const x = run(FAMILIES.A2);
    expect(x.top.map((t) => keyOf(t.r))).toEqual([VIN.A]);
    const a = rowFor(x, "A", VIN.A)!;
    expect([a.url, ...a.alsoOn.map((o) => o.url)].sort()).toEqual([URL_.A1, URL_.A2].sort());
    expect(a.drop).toBeNull();
    expect(x.reviewed.B.filter((r) => keyOf(r) === VIN.A && !r.car.miss)).toHaveLength(1);
  });

  it("A3: another seller's $11,900 for the same VIN stays its own offer, suspect and suppressed, never spliced onto A1's dealer", () => {
    for (const evs of [FAMILIES.A3, [...FAMILIES.A3].reverse(), [obs(A3), obs(A1)]]) {
      const x = replay(evs.map((e) => (e.kind === "obs" ? { ...e, obs: { ...e.obs, arrives: undefined } } : e)), { now: NOW });
      const trusted = x.reviewed.A.find((r) => r.url === URL_.A1)!;
      const suspect = x.reviewed.A.find((r) => r.url === URL_.A3)!;
      expect(trusted).toBeDefined();
      expect(suspect).toBeDefined();
      expect(suspect.stop).toBe(true);
      expect(trusted.price).toBe(14_800);
      expect(trusted.alsoOn.map((o) => o.url)).not.toContain(URL_.A3);
      expect(flagged(trusted, /ask for the lower price/)).toBe(false);
      // The identity conflict is shown on the trusted offer.
      expect(flagged(trusted, /same VIN is also listed at \$11,900/)).toBe(true);
      expect(x.top.map((t) => t.r.url)).toEqual([URL_.A1]);
      expect(x.view.worth.map((c) => c.r!.url)).toEqual([URL_.A1]);
      // Left out with the identity conflict (a dealer lists the VIN this "private seller" offers) or its deposit stop.
      const out = x.view.left.flatMap((g) => g.cars).find((c) => c.r?.url === URL_.A3);
      expect(out?.why).toMatch(/A dealer lists this same VIN|Deposit before viewing/);
    }
  });

  it("B1: exactly 15% under with only the ad's clean title: the claim is shown as the seller's, and it is no record-backed pick", () => {
    const x = run(FAMILIES.B1);
    const r = rowFor(x, "A", VIN.B)!;
    expect(r.cost / 16_000).toBe(0.85);
    expect(titleText(r)).toBe("Clean (listing says)");
    expect(dealNote(r).lines[0]).toBe("Title: Clean (seller says, not verified)");
    // The documented contract counts the ad's word as "on record" for picks (cleanTitleFrom "listing"); the brief's
    // strict buyer wants a record. MISSING: no setting for that, so the strict pick is a test predicate here.
    expect(recordBackedClean(r)).toBe(false);
    expect(recommended(x).top.filter((k) => recordBackedClean(rowFor(x, "A", k)!))).toEqual([]);
  });

  it("B2: a new account asking for payment now is raised, and never a phone alert (urgent or digest)", () => {
    const x = run(FAMILIES.B2);
    const r = rowFor(x, "A", VIN.B)!;
    expect(flagged(r, new RegExp(`^${NEW_ACCOUNT_FLAG}`))).toBe(true);
    expect(flagged(r, /payment app|rushed/i)).toBe(true);
    expect(x.alerts).toEqual({ urgent: [], digest: [] });
  });

  it("C1: no VIN, everything else fine: a closest call to ask the seller about, never a verified identity", () => {
    const x = run(FAMILIES.C1);
    const r = x.reviewed.A.find((r) => r.url === URL_.C1)!;
    expect(r.vin).toBeNull();
    expect(flagged(r, /The VIN matches/)).toBe(false);
    expect(x.view.closest.map((c) => c.r!.url)).toEqual([URL_.C1]);
    expect(recommended(x).top).toEqual([]);
  });

  it("C2: a lien and a title in another name are named, and the car isn't a 'only the VIN missing' call", () => {
    const x = run(FAMILIES.C2);
    const r = x.reviewed.A.find((r) => r.url === URL_.C2)!;
    expect(flagged(r, /Lien on the title/)).toBe(true);
    expect(flagged(r, /Title not in seller's name/)).toBe(true);
    expect(x.view.closest).toEqual([]);
    expect(x.ask).toEqual([]);
  });

  it("D1: the opened page says gasoline; the card read again later can't make it a hybrid again", () => {
    for (const evs of [FAMILIES.D1, [...FAMILIES.D1, obs(D1_CARD_AGAIN)]]) {
      const x = run(evs);
      expect(x.reviewed.A.filter((r) => r.url === URL_.D1)).toEqual([]);
      expect(onAnySurface(x, VIN.D)).toBe(false);
      expect(x.view.worth).toEqual([]);
    }
  });

  it("E1: 120,001 miles is a near miss by one mile, said, never relaxed into a pick", () => {
    expect(whyNot(car(E1), SEARCHES.A)).toBe("miles");
    const x = run(FAMILIES.E1);
    expect(rowFor(x, "A", VIN.E)?.car.miss).toBe("miles");
    expect(onAnySurface(x, VIN.E)).toBe(false);
    expect(x.view.left.map((g) => g.reason)).toEqual(["outside"]);
  });

  it("F1: $15,000, 120,000 mi and 100 miles away are all inside A's limits (inclusive)", () => {
    expect(whyNot(car(F1), SEARCHES.A)).toBeNull();
    expect(withinRadius(F1, "A")).toBe(true);
    expect(withinRadius({ ...F1, distance: 100.01 }, "A")).toBe(false);
    expect(withinRadius(F1, "B")).toBe(false);
    expect(recommended(run(FAMILIES.F1)).top).toEqual([VIN.F]);
  });

  it("G1/G2: a mandatory $799 left out of the price is added to the cost; an included one isn't", () => {
    expect(whyNot(car(G1), SEARCHES.A)).toBeNull();
    const g1 = rowFor(run(FAMILIES.G1), "A", VIN.G1)!;
    const g2 = rowFor(run(FAMILIES.G2), "A", VIN.G2)!;
    expect(g1.cost).toBe(15_699);
    expect(g2.cost).toBe(14_900);
    // MISSING: a saved search limits the asking price only; a $15k all-in limit is a test predicate.
    const allInUnder = (r: Reviewed, max: number) => r.cost <= max;
    expect(allInUnder(g1, 15_000)).toBe(false);
    expect(allInUnder(g2, 15_000)).toBe(true);
  });

  it("H1: a rebuilt record against the ad's clean title: both kept, never recommended, alerted, picked or the AI's winner", () => {
    const x = run(FAMILIES.H1);
    const r = rowFor(x, "A", VIN.H)!;
    expect(r.stop).toBe(true);
    expect(flagged(r, /Rebuilt title record/)).toBe(true);
    expect(r.car.cleanTitle).toBe(true);
    expect(onAnySurface(x, VIN.H)).toBe(false);
    expect(x.view.left.map((g) => g.reason)).toEqual(["warning"]);
  });

  it("I1: '95 miles' on a 2020 is unknown miles, never 95 or 95,000, and the car gets no typical price", () => {
    const x = run(FAMILIES.I1);
    const r = rowFor(x, "A", VIN.I)!;
    expect(r.car.miles).toBeNull();
    expect(r.typical).toBeNull();
    expect(r.tier).toBeNull();
    expect(flagged(r, /Miles not shown/)).toBe(true);
    // Nothing priced: no Best so far, no workbook pick, no AI winner. (The run card may still list an unpriced car as
    // worth a look, documented in run-view.ts: it says "miles not shown" and never gets the paid deep check.)
    expect(onPricedSurface(x, VIN.I)).toBe(false);
    expect(x.view.worth.map((c) => runCarText(c))).toEqual(["2020 Toyota Camry Hybrid LE, $14,300, miles not shown, Trenton, NJ"]);
  });

  it("J1: an auction lot's opening bid is never a retail bargain", () => {
    const x = run(FAMILIES.J1);
    expect(rowFor(x, "A", VIN.J)?.stop).toBe(true);
    expect(onAnySurface(x, VIN.J)).toBe(false);
  });

  it("K1: found only by the paused search C: out of every active recommendation", () => {
    const x = run(FAMILIES.K1);
    expect(x.reviewed.C.map(keyOf)).toEqual([VIN.K]);
    expect(onAnySurface(x, VIN.K)).toBe(false);
  });

  it("L1: a dated accident record against the seller's 'no accidents': left out with both, the record's date kept", () => {
    const x = run(FAMILIES.L1);
    const r = rowFor(x, "A", VIN.L)!;
    expect(flagged(r, /2024-03-02/)).toBe(true);
    expect(r.car.adText).toMatch(/no accidents/);
    expect(onAnySurface(x, VIN.L)).toBe(false);
    expect(recommend(x.reviewed.A).checkFirst).toEqual([]);
    expect(x.view.left.find((g) => g.reason === "accident")?.cars[0].why).toMatch(/2024-03-02/);
  });
});

/** The cars no surface may ever recommend: a record, a stop, a near miss, a paused-only find, unknown miles, gasoline. */
const NEVER = [VIN.D, VIN.E, VIN.H, VIN.J, VIN.K, VIN.L];
const ALL: Ev[] = [...Object.values(FAMILIES).flat()];

describe("AS-01 every family together, reversed, duplicated and after a JSON round trip", () => {
  const modes: [string, () => ReturnType<typeof run>][] = [
    ["together", () => run(ALL)],
    ["duplicates", () => run([...ALL, ...ALL])],
    ["JSON round trip", () => {
      const st = roundTrip(apply(arrival(ALL)));
      return { ...surfaces(st, { now: new Date(NOW) }), store: st };
    }],
  ];
  const sets = modes.map(([name, f]) => ({ name, x: f() }));

  it.each(sets.map((s) => [s.name, s.x] as const))("%s: no disqualified car on any surface", (_n, x) => {
    for (const k of NEVER) expect(onAnySurface(x, k), k).toBe(false);
    expect(onPricedSurface(x, VIN.I)).toBe(false);
    // A3 is VIN A's suspect offer: the trusted offer may be shown, the suspect one never.
    expect(x.top.map((t) => t.r.url)).not.toContain(URL_.A3);
    expect(x.view.worth.map((c) => c.r!.url)).not.toContain(URL_.A3);
    // B2's new account never reaches the phone.
    expect([...x.alerts.urgent, ...x.alerts.digest]).not.toContain(URL_.B1);
  });

  it.each(sets.map((s) => [s.name, s.x] as const))("%s: the eligible cars come only from the ones that fit A", (_n, x) => {
    const allowed = new Set<string>([VIN.A, VIN.B, VIN.F, VIN.G1, VIN.G2]);
    for (const k of recommended(x).top) expect(allowed.has(k), k).toBe(true);
    expect(recommended(x).top).toContain(VIN.A);
  });

  it("every mode recommends the same cars on every surface", () => {
    const [first, ...rest] = sets.map((s) => ({ name: s.name, r: recommended(s.x) }));
    for (const s of rest) expect(s.r, s.name).toEqual(first.r);
  });

  // Arrival order reversed, each event's own time kept: the store sees the last event first.
  const reversed = () => {
    const st = apply([...arrival(ALL)].reverse());
    return { ...surfaces(st, { now: new Date(NOW) }), store: st };
  };
  const withoutB = (r: ReturnType<typeof recommended>) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v.filter((x) => x !== VIN.B)]));

  it("reverse arrival: no other disqualified car on any surface, and the same cars recommended", () => {
    const x = reversed();
    for (const k of NEVER) expect(onAnySurface(x, k), k).toBe(false);
    expect(onPricedSurface(x, VIN.I)).toBe(false);
    expect(x.top.map((t) => t.r.url)).not.toContain(URL_.A3);
    expect(withoutB(recommended(x))).toEqual(withoutB(recommended(sets[0].x)));
  });

  // OPEN (AS-02 "arrival time wins over effective evidence time"): a stored row has no observation time (the collector
  // sends none; `seenAt` is set when the server reads it), so B1's 08:00 page arriving after B2's 08:20 page replaces it
  // and the new-account evidence is gone until the next read. Kept failing on purpose until rows carry when they were seen.
  it.fails("reverse arrival: an older page arriving late doesn't erase B2's new-account evidence (no observation time yet)", () => {
    const x = reversed();
    expect([...x.alerts.urgent, ...x.alerts.digest]).not.toContain(URL_.B1);
  });

  it("a duplicate delivery adds no row and no price history", () => {
    const once = apply(arrival(ALL));
    const twice = apply(arrival([...ALL, ...ALL]));
    for (const id of [SEARCHES.A.id, SEARCHES.B.id, SEARCHES.C.id]) {
      expect([...twice.rows.get(id)!.values()].map((r) => [r.url, r.prices.length])).toEqual([...once.rows.get(id)!.values()].map((r) => [r.url, r.prices.length]));
    }
  });
});

