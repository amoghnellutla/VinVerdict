/**
 * The audit on real saved cars, read only: a private file he saved himself, never one in the repository. Off unless
 * AUDIT_SNAPSHOT names it: { at, searches: [rows of saved_searches], found: { "<search id>": [rows of found_listings] },
 * vins?: { "<search id>": what vinInfo answered } }. Nothing is looked up. Prints counts, never a VIN or an address.
 *
 *   AUDIT_SNAPSHOT="C:/path/snapshot.json" npm run audit:picks -- snapshot
 */
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { boardGroups } from "@/lib/searches/best";
import { trainPriceModels } from "@/lib/searches/price-model";
import { reviewFound, type Reviewed } from "@/lib/searches/review";
import { foundFrom, fromRow, type FoundRow } from "@/lib/searches/store";
import type { vinInfo } from "@/lib/searches/vin-info";

type Snapshot = { at: string; searches: Parameters<typeof fromRow>[0][]; found: Record<string, FoundRow[]>; vins?: Record<string, Awaited<ReturnType<typeof vinInfo>>> };
const FILE = process.env.AUDIT_SNAPSHOT;

it.runIf(!!FILE)("every saved car has one outcome, and no pick lacks anything a pick needs", () => {
  const snap = JSON.parse(readFileSync(FILE!, "utf8")) as Snapshot;
  const now = new Date(snap.at);
  const searches = snap.searches.map(fromRow).filter((s) => s.active);
  const items = searches.map((s) => {
    const rows = (snap.found[s.id] ?? []).map(foundFrom);
    // The price model learns from every search of the same make and model, as on the board.
    const same = snap.searches.map(fromRow).filter((t) => t.make.toLowerCase() === s.make.toLowerCase() && t.model.toLowerCase() === s.model.toLowerCase());
    const models = trainPriceModels(same.flatMap((t) => (snap.found[t.id] ?? []).map(foundFrom)).filter((x) => (s.hybrid ? x.car.hybrid === true : x.car.hybrid !== true)));
    return { search: { id: s.id, name: s.name }, zip: s.zip, reviewed: reviewFound(rows, s, { vins: snap.vins?.[s.id] ?? {}, sightings: [], lastDealerRun: s.lastDealerRun, ...models, now }) };
  });
  const board = boardGroups(items, undefined, { now });
  const vinOf = (r: Reviewed) => (r.vin ?? r.car.vin ?? "").toUpperCase();
  const cars = items.flatMap((i) => i.reviewed);
  const reasons: Record<string, Record<string, number>> = {};
  for (const { decision: d } of board.every) (reasons[d.outcome] ??= {})[d.code] = (reasons[d.outcome][d.code] ?? 0) + 1;
  const bySearch = items.map((i) => {
    const mine = boardGroups([i], undefined, { now }).every;
    const n: Record<string, number> = {};
    for (const { decision: d } of mine) n[d.outcome] = (n[d.outcome] ?? 0) + 1;
    return { search: i.search.id, rows: (snap.found[i.search.id] ?? []).length, cars: i.reviewed.length, ...n };
  });
  const picks = board.every.filter((x) => x.decision.outcome === "best");
  const whole = picks.filter((x) => x.decision.accident.state === "none" && (x.decision.title.state === "record" || x.decision.title.state === "summary") && x.decision.checks.every((c) => c.status === "ok"));
  console.log(JSON.stringify({
    at: snap.at,
    savedRows: searches.map((s) => ({ search: s.id, rows: (snap.found[s.id] ?? []).length, cut: (snap.found[s.id] ?? []).length >= 500 })),
    cars: cars.length, withVin: cars.filter(vinOf).length, uniqueVins: new Set(cars.map(vinOf).filter(Boolean)).size,
    onTheBoard: board.counts, reasons, bySearch, picksWithEverything: `${whole.length} of ${picks.length}`,
  }, null, 1));
  expect(board.every).toHaveLength(cars.length);
  expect(whole).toHaveLength(picks.length);
});
