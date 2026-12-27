/**
 * A search's Excel download, with the page's rule (lib/searches/standing): only a car on Best so far carries a deal
 * label, a saving or a good sign. Every other car keeps its facts, its status and the first thing that holds it. The
 * listing tabs are `workbook.ts`'s; its "Our pick" tab chose cars by another rule, so "Best so far" replaces it. Pure.
 */
import { carName } from "@/lib/deal/market";
import type { Cell, Sheet, Style } from "@/lib/xlsx";
import type { ExportRow } from "./export";
import { cleanTitleFrom, SEARCH_TIER_TEXT } from "./review";
import { checkShown, flagsShown, titleSaid, type Standing } from "./standing";
import { searchWorkbook } from "./workbook";

/** The row as the listing tabs may show it: a held car loses its label, its saving and its good signs. */
function plain(r: ExportRow, s: Standing): ExportRow {
  const check = checkShown(r, s);
  const shown = { ...r, check: check && r.check ? { ...r.check, ...check } : undefined };
  const flags = flagsShown(r, s);
  if (s.best) return { ...shown, flags: flags.flatMap((f) => (f.level === "note" ? [] : [{ level: f.level, text: f.text }])) };
  return { ...shown, tier: null, below: null, flags: [{ level: "check", text: `${s.status}: ${s.reason}` }, ...flags.flatMap((f) => (f.level === "note" || f.level === "good" ? [] : [{ level: f.level, text: f.text }]))] };
}

export function standingWorkbook(o: { searchName: string; rows: ExportRow[]; site: string; state: string | null; when: Date; standing: Record<number, Standing> }): Sheet[] {
  const rows = o.rows.map((r) => ({ r, s: o.standing[r.id] }));
  const [, dealers, privates] = searchWorkbook({ ...o, rows: rows.map(({ r, s }) => plain(r, s)) });
  const fix = (sheet: Sheet, own: typeof rows): Sheet => {
    const col = (h: string) => sheet.rows[0].findIndex((c) => !!c && typeof c === "object" && c.v === h);
    const deal = col("Deal");
    const title = col("Title");
    return {
      ...sheet,
      rows: sheet.rows.map((row, i) => {
        if (!i) return row;
        const { r, s } = own[i - 1];
        const out = [...row];
        if (s.best && r.tier) out[deal] = { v: SEARCH_TIER_TEXT[r.tier], s: r.tier };
        else if (!r.stop && !r.titleRisk) out[deal] = { v: s.status, s: "muted" };
        if (s.title || cleanTitleFrom(r)) out[title] = { v: titleSaid(r, s), s: s.best ? "good" : /brand/i.test(titleSaid(r, s)) ? "overpay" : "muted" };
        return out;
      }),
    };
  };
  return [
    summary(o, rows),
    fix(dealers, rows.filter(({ r }) => r.car.seller !== "private")),
    fix(privates, rows.filter(({ r }) => r.car.seller === "private")),
  ];
}

function summary(o: { searchName: string; state: string | null; when: Date }, all: { r: ExportRow; s: Standing }[]): Sheet {
  const best = all.filter((x) => x.s.best).sort((a, b) => a.s.rank! - b.s.rank!);
  const rows: Cell[][] = [];
  const wide: number[] = [];
  const line = (v: string, s: Style) => {
    wide.push(rows.length + 1);
    rows.push([{ v, s }]);
  };
  line(`VinVerdict: ${o.searchName}`, "title");
  line(`${all.length} different cars, ${o.when.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}. Out the door is for ${o.state ?? "your state (save your ZIP on VinVerdict to include tax)"}.`, "subtitle");
  rows.push([]);
  if (best.length) {
    line(`On Best so far (${best.length}): every check a pick needs is in`, "section");
    rows.push(["Car", "Out the door", "Miles", "History", "Title", "Next step", "Open"].map((h) => ({ v: h, s: "header" as const })));
    for (const { r, s } of best)
      rows.push([
        { v: carName(r.car), s: "bold" },
        { v: r.otd ?? r.cost, s: "money" },
        { v: r.car.miles, s: "miles" },
        { v: s.accident, s: "wrap" },
        { v: s.title, s: "wrap" },
        { v: s.next, s: "wrap" },
        { v: "Open", link: r.url },
      ]);
  } else line("No car in this download is on Best so far", "section");
  rows.push([]);
  const held = new Map<string, number>();
  for (const { s } of all) if (!s.best) held.set(s.status, (held.get(s.status) ?? 0) + 1);
  if (held.size) {
    line("Every other car, by what holds it", "section");
    for (const [status, n] of held) rows.push([{ v: status, s: "bold" }, { v: n, s: "miles" }]);
    line("Each car's status is in the Deal column of its tab, and the first thing holding it starts \"Check before buying\".", "muted");
    rows.push([]);
  }
  line("How to read this workbook", "section");
  if (best.length) line(`Deal labels compare a price with the other cars found: Great deal is the lowest 1% (20 or more cars), Good deal the lowest quarter, Fair price the middle half. Only a car on Best so far has one.`, "muted");
  line("Title says who states it. A seller's \"clean title\" is the seller's word until a dated record says the same.", "muted");
  line("Out the door is the price plus the dealer's fee, tax, title and registration. A dealer fee marked \"not known\" isn't included: ask for it.", "muted");
  return { name: "Best so far", widths: [36, 14, 12, 44, 36, 44, 12], rows, merges: wide.map((n) => `A${n}:G${n}`), rowHeights: rows.map((row, i) => (i === 0 ? 30 : row.length === 7 && i > 0 && typeof row[0] === "object" && row[0]?.s === "bold" ? 48 : undefined)) };
}

